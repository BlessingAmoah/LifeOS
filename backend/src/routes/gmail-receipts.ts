import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import express from 'express';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { hashReceiptSource, insertReceiptDraft, receiptDraftValues } from '../utils/receiptDrafts';
import { gmailDiscoverySearch, gmailHtmlText, inspectGmailDraft } from '../utils/gmailDrafts';

const router = express.Router();
const scope = 'https://www.googleapis.com/auth/gmail.readonly';
const labelName = 'LifeOS Receipts';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const redirectPath = '/api/integrations/gmail/callback';

function configuration() {
  const { GMAIL_INTEGRATION_ENABLED: enabled, GMAIL_CLIENT_ID: clientId,
    GMAIL_CLIENT_SECRET: clientSecret, GMAIL_REDIRECT_URI: redirectUri, GMAIL_RETURN_URL: returnUrl,
    GMAIL_TOKEN_KEY: encodedKey } = process.env;
  if (enabled !== 'true' || !clientId || !clientSecret || !redirectUri || !returnUrl || !encodedKey) return null;
  const key = Buffer.from(encodedKey, 'base64');
  if (key.length !== 32) return null;
  for (const uri of [redirectUri, returnUrl]) {
    if (!URL.canParse(uri)) return null;
    const url = new URL(uri);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return null;
    if (url.username || url.password || url.search || url.hash) return null;
  }
  if (new URL(redirectUri).pathname !== redirectPath) return null;
  return { clientId, clientSecret, redirectUri, returnUrl, key };
}

type Settings = NonNullable<ReturnType<typeof configuration>>;
type Connection = {
  id: string; sync_version: string; mailbox: string; refresh_credential: string; label_id: string | null;
  connected_at: Date; paused: boolean; discovery_enabled_at: Date | null;
  full_history: boolean; scan_after: string | null; scan_before: string | null; scan_page_token: string | null;
  expanded_scan_pending: boolean; reconnect_required: boolean;
};
type Tokens = { access_token: string; refresh_token?: string; scope?: string };
type MessageRef = { id: string };
type Part = {
  mimeType?: string; filename?: string; body?: { attachmentId?: string; data?: string }; parts?: Part[];
  headers?: { name: string; value: string }[];
};
type Message = { internalDate: string; labelIds?: string[]; payload?: Part };

function encrypt(value: string, key: Buffer, userId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(userId));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function decrypt(value: string, key: Buffer, userId: string) {
  const encrypted = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
    .setAAD(Buffer.from(userId)).setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8');
}

async function exchange(settings: Settings, params: Record<string, string>): Promise<Tokens> {
  const response = await fetch(tokenUrl, {
    method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
    body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, ...params }),
  });
  if (!response.ok) {
    if (response.status === 400 && params.grant_type === 'refresh_token') {
      const body: unknown = await response.json();
      if (body && typeof body === 'object' && 'error' in body && body.error === 'invalid_grant') {
        throw new GmailReconnectRequired();
      }
    }
    throw new Error('Google token exchange failed');
  }
  const tokens = await response.json();
  if (!tokens || typeof tokens !== 'object' || !('access_token' in tokens)
    || typeof tokens.access_token !== 'string' || !tokens.access_token) {
    throw new Error('Google did not return an access token');
  }
  return {
    access_token: tokens.access_token,
    refresh_token: 'refresh_token' in tokens && typeof tokens.refresh_token === 'string' ? tokens.refresh_token : undefined,
    scope: 'scope' in tokens && typeof tokens.scope === 'string' ? tokens.scope : undefined,
  };
}

async function gmail<T>(accessToken: string, path: string, params = new URLSearchParams()): Promise<T> {
  const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`);
  url.search = params.toString();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new GmailRequestError(response.status);
  return await response.json() as T;
}

async function revoke(token: string) {
  const response = await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST', body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Google access revocation could not be confirmed');
}

const connection = async (userId: string, connectionId: string, db: Pick<typeof pool, 'query'> = pool) => (await db.query<Connection>(
  'SELECT * FROM gmail_receipt_connections WHERE user_id = $1 AND id = $2', [userId, connectionId])).rows[0];

function messageText(part: Part | undefined, mime: 'text/plain' | 'text/html'): string | null {
  if (!part || part.filename || part.body?.attachmentId) return null;
  if (part.mimeType === mime && part.body?.data && part.body.data.length <= 64_000) {
    const body = Buffer.from(part.body.data, 'base64url').toString('utf8').trim();
    const text = mime === 'text/html' ? gmailHtmlText(body) : body;
    return text && text.length <= 12_000 ? text : null;
  }
  if (!part.mimeType?.startsWith('multipart/')) return null;
  const texts = (part.parts ?? []).map(child => messageText(child, mime)).filter(value => value !== null);
  return texts.length === 1 ? texts[0] : null;
}

const excludedLabels = new Set(['SPAM', 'TRASH', 'DRAFT', 'SENT']);
const discoveryWindowMs = 7 * 24 * 60 * 60 * 1000;

class GmailRequestError extends Error {
  constructor(readonly status: number) { super('Gmail request failed'); }
}

async function historyPage(accessToken: string, before: number, after: number | null, token: string | null) {
  const query = new URLSearchParams({
    q: `before:${before} ${after === null ? '' : `after:${after - 1} `}${gmailDiscoverySearch}`, maxResults: '10',
  });
  if (token) query.set('pageToken', token);
  const load = () => gmail<{ messages?: MessageRef[]; nextPageToken?: string }>(accessToken, 'messages', query);
  try { return await load(); }
  catch (error) {
    if (!token || !(error instanceof GmailRequestError) || error.status !== 400) throw error;
    console.warn('Gmail history page expired; restarting the current search window');
    query.delete('pageToken');
    return load();
  }
}

async function listMessages(accessToken: string, query: URLSearchParams) {
  const refs: MessageRef[] = [];
  query.set('maxResults', '100');
  for (let pageNumber = 0; pageNumber < 5; pageNumber++) {
    const page = await gmail<{ messages?: MessageRef[]; nextPageToken?: string }>(accessToken, 'messages', query);
    refs.push(...(page.messages ?? []));
    if (!page.nextPageToken) return { refs, capped: false };
    query.set('pageToken', page.nextPageToken);
  }
  return { refs, capped: true };
}

class SyncConflict extends Error {}
class GmailReconnectRequired extends Error {}

async function syncReceipts(settings: Settings, userId: string, connectionId: string, automatic = false) {
  const client = await pool.connect();
  let current: Connection | undefined;
  try {
    await client.query('BEGIN');
    const { rows: [lock] } = await client.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtext('lifeos-gmail-receipts'), hashtext($1)) AS acquired`, [connectionId]);
    if (!lock.acquired) {
      await client.query('ROLLBACK');
      if (automatic) return null;
      throw new SyncConflict('A Gmail sync is already running. Try again shortly.');
    }
    current = await connection(userId, connectionId, client);
    if (automatic && (!current?.discovery_enabled_at || current.paused || current.reconnect_required)) {
      await client.query('ROLLBACK');
      return null;
    }
    if (current?.reconnect_required) throw new GmailReconnectRequired();
    if (!current || current.paused) throw new SyncConflict('Connect and resume Gmail before syncing.');
    if (!current.label_id && !current.discovery_enabled_at) {
      throw new SyncConflict('Enable automatic discovery to find receipts without a label.');
    }
    const tokens = await exchange(settings, {
      grant_type: 'refresh_token', refresh_token: decrypt(current.refresh_credential, settings.key, userId),
    });
    const discoveryCutoff = !current.full_history && current.discovery_enabled_at ? Math.max(
      current.discovery_enabled_at.getTime(), current.connected_at.getTime(), Date.now() - discoveryWindowMs) : null;
    const lastScan = current.expanded_scan_pending || current.scan_after === null ? null : Number(current.scan_after);
    const scanAfter = lastScan === null ? null : lastScan - 3600;
    const scanBefore = current.expanded_scan_pending || current.scan_before === null ? Math.floor(Date.now() / 1000) : Number(current.scan_before);
    const searchHistory = current.full_history && (lastScan === null || scanBefore > lastScan);
    const searches = [];
    if (current.label_id) {
      searches.push(listMessages(tokens.access_token, new URLSearchParams({ labelIds: current.label_id,
        q: `after:${Math.floor(current.connected_at.getTime() / 1000)}` })).then(page => ({ ...page, explicit: true })));
    }
    if (discoveryCutoff !== null) {
      searches.push(listMessages(tokens.access_token, new URLSearchParams({
        q: `after:${Math.floor(discoveryCutoff / 1000)} ${gmailDiscoverySearch}` })).then(page => ({ ...page, explicit: false })));
    }
    const [pages, history] = await Promise.all([
      Promise.all(searches),
      searchHistory ? historyPage(tokens.access_token, scanBefore, scanAfter, current.expanded_scan_pending ? null : current.scan_page_token) : null,
    ]);
    const historicalIds = new Set((history?.messages ?? []).map(ref => ref.id));
    const explicit = new Set(pages.filter(page => page.explicit).flatMap(page => page.refs.map(ref => ref.id)));
    const sources = [...new Set([...historicalIds, ...pages.flatMap(page => page.refs.map(ref => ref.id))])].map(id => ({
      id, explicit: explicit.has(id), hash: hashReceiptSource(`${current.mailbox}:${id}`),
    }));
    const { rows } = await client.query<{ source_hash: string; discovery_only: boolean; history_checked: boolean; expanded_checked: boolean }>(`SELECT source_hash, discovery_only, history_checked, expanded_checked FROM gmail_receipt_processed
      WHERE user_id = $1 AND source_hash = ANY($2::text[])`, [userId, sources.map(source => source.hash)]);
    const processed = new Map(rows.map(row => [row.source_hash, row]));
    const pending = sources.filter(source => {
      const previous = processed.get(source.hash);
      return !previous || (previous.discovery_only && source.explicit)
        || (historicalIds.has(source.id) && (!previous.history_checked || previous.discovery_only && !previous.expanded_checked));
    });
    const selected = current.full_history
      ? [...pending.filter(source => historicalIds.has(source.id)), ...pending.filter(source => !historicalIds.has(source.id)).slice(0, 10)]
      : pending.slice(0, 10);
    const batch = await Promise.all(selected.map(async source => {
      try {
        const message = await gmail<Message>(tokens.access_token, `messages/${encodeURIComponent(source.id)}`, new URLSearchParams({
          format: 'full', fields: 'internalDate,labelIds,payload(headers(name,value),mimeType,filename,body(attachmentId,data),parts(mimeType,filename,body(attachmentId,data),parts(mimeType,filename,body(attachmentId,data))))',
        }));
        return { source, message };
      } catch (error) {
        if (!(error instanceof GmailRequestError) || error.status !== 404) throw error;
        return { source, message: null };
      }
    }));
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('lifeos-gmail-drafts'), hashtext($1))`, [userId]);
    const active = await client.query(`SELECT 1 FROM gmail_receipt_connections
      WHERE user_id = $1 AND id = $2 AND sync_version = $3 AND NOT paused FOR UPDATE`,
    [userId, current.id, current.sync_version]);
    if (!active.rowCount) throw new SyncConflict('The Gmail connection changed while syncing. No drafts were saved.');

    let created = 0;
    const skipReasons = { duplicate: 0, unreadable: 0, missingAmount: 0, outsideSearch: 0 };
    const skipExamples: Partial<Record<keyof typeof skipReasons, string[]>> = {};
    const skip = (reason: keyof typeof skipReasons, subject = '') => {
      skipReasons[reason]++;
      if (automatic || !subject) return;
      const examples = skipExamples[reason] ?? [];
      if (examples.length >= 2) return;
      const preview = subject.replace(/https?:\/\/\S+/gi, '[link]')
        .replace(/\S+@\S+\.\S+/g, '[email]')
        .replace(/\d(?:[ -]?\d){5,}/g, '[number]')
        .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 100);
      if (preview && !examples.includes(preview)) skipExamples[reason] = [...examples, preview];
    };
    for (const { source, message } of batch) {
      if (!message) { skip('outsideSearch'); continue; }
      const labels = message.labelIds ?? [];
      const labeled = current.label_id !== null && labels.includes(current.label_id);
      const received = Number(message.internalDate);
      const subject = message.payload?.headers?.find(header => header.name.toLowerCase() === 'subject')?.value ?? '';
      const sender = message.payload?.headers?.find(header => header.name.toLowerCase() === 'from')?.value ?? '';
      const messageId = message.payload?.headers?.find(header => header.name.toLowerCase() === 'message-id')?.value.trim();
      const inHistory = historicalIds.has(source.id) && received < scanBefore * 1000
        && (scanAfter === null || received >= scanAfter * 1000);
      if (!source.explicit && historicalIds.has(source.id) && !inHistory) { skip('outsideSearch', subject); continue; }
      const eligible = (inHistory || (discoveryCutoff !== null && received > discoveryCutoff))
        && !labels.some(label => excludedLabels.has(label));
      const blocked = labels.includes('SPAM') || labels.includes('TRASH');
      if (source.explicit && (blocked || (!labeled && !eligible))) {
        skip('outsideSearch', blocked ? '' : subject);
        continue;
      }
      const readBody = !blocked && (eligible || received > current.connected_at.getTime());
      let text = readBody ? messageText(message.payload, 'text/plain') : null;
      let notice = eligible || (labeled && text) ? inspectGmailDraft(subject, text ?? '', sender) : undefined;
      if (readBody && (!text || (eligible && !notice?.amount && !notice?.date && !/^\s*Amount:/im.test(text)))) {
        const html = messageText(message.payload, 'text/html');
        if (html) {
          const htmlNotice = inspectGmailDraft(subject, html, sender);
          if (!text || htmlNotice.amount || htmlNotice.date) {
            text = html;
            notice = htmlNotice;
          }
        }
      }
      const discovered = eligible && !!notice?.kind;
      const subjectEvidence = discovered && (notice?.kind === 'scheduled_transfer' || !!notice?.date
        || notice?.recognizableSubject || notice?.kind === 'transfer' && !!notice.amount
        || (notice?.kind === 'purchase' || notice?.kind === 'credit') && !!(notice.merchant || notice.amount));
      const values = text || subjectEvidence
        ? receiptDraftValues(userId, text ?? '', current.mailbox, notice, subject, messageId || source.hash, sender) : null;
      const hasEvidence = !!values?.[3] || subjectEvidence;
      const rejected = blocked || (!labeled && (!discovered || !hasEvidence));
      const result = await client.query(`INSERT INTO gmail_receipt_processed AS processed (user_id, source_hash, discovery_only, history_checked, expanded_checked)
        VALUES ($1, $2, $3, $4, $4) ON CONFLICT (user_id, source_hash) DO UPDATE
        SET discovery_only = processed.discovery_only AND EXCLUDED.discovery_only, history_checked = processed.history_checked OR EXCLUDED.history_checked,
          expanded_checked = processed.expanded_checked OR EXCLUDED.expanded_checked
        WHERE (processed.discovery_only AND NOT EXCLUDED.discovery_only)
          OR (NOT processed.history_checked AND EXCLUDED.history_checked)
          OR (processed.discovery_only AND NOT processed.expanded_checked AND EXCLUDED.expanded_checked)`, [userId, source.hash, rejected, inHistory]);
      if (blocked || (!labeled && !discovered) || (!discovered && !(received > current.connected_at.getTime()))) {
        skip('outsideSearch', blocked ? '' : subject);
        continue;
      }
      if (!values) { skip('unreadable', subject); continue; }
      if (rejected) { skip('missingAmount', subject); continue; }
      if (!result.rowCount) { skip('duplicate', subject); continue; }
      const fingerprint = await client.query(`INSERT INTO gmail_receipt_fingerprints (user_id, fingerprint)
        VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, values[1]]);
      if (!fingerprint.rowCount) { skip('duplicate', subject); continue; }
      const draft = await client.query(insertReceiptDraft, values);
      if (draft.rowCount) created++;
      else skip('duplicate', subject);
    }
    if (history) {
      await client.query(`UPDATE gmail_receipt_connections SET
        scan_after = CASE WHEN $3::text IS NULL THEN $4::bigint WHEN expanded_scan_pending THEN NULL ELSE scan_after END,
        scan_before = CASE WHEN $3::text IS NULL THEN NULL ELSE $4::bigint END,
        scan_page_token = $3, expanded_scan_pending = FALSE,
        next_sync_at = clock_timestamp() + CASE WHEN $3::text IS NULL THEN INTERVAL '15 minutes' ELSE INTERVAL '1 minute' END
        WHERE user_id = $1 AND id = $2`, [userId, connectionId, history.nextPageToken ?? null, scanBefore]);
    }
    await client.query('COMMIT');
    const skipped = Object.values(skipReasons).reduce((total, count) => total + count, 0);
    return { created, skipped, ...(skipped ? { skipReasons } : {}),
      ...(Object.keys(skipExamples).length ? { skipExamples } : {}),
      search: { olderHistory: !!history && lastScan === null, candidates: sources.length, alreadyChecked: sources.length - pending.length },
      more: !!history?.nextPageToken || pending.length > batch.length, ...(pages.some(page => page.capped) ? { capped: true } : {}) };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof GmailReconnectRequired && current && !current.reconnect_required) {
      const updated = await client.query(`UPDATE gmail_receipt_connections SET reconnect_required = TRUE
        WHERE user_id = $1 AND id = $2 AND sync_version = $3`, [userId, connectionId, current.sync_version]);
      if (!updated.rowCount) throw new SyncConflict('The Gmail connection changed while syncing. Try again.');
    }
    throw error;
  } finally { client.release(); }
}

export async function runScheduledGmailReceiptSync() {
  const settings = configuration();
  if (!settings) return;
  try {
    const { rows } = await pool.query<{ id: string; user_id: string }>(`WITH due AS (
      SELECT id FROM gmail_receipt_connections WHERE discovery_enabled_at IS NOT NULL AND NOT paused AND NOT reconnect_required
      AND next_sync_at <= clock_timestamp() ORDER BY next_sync_at, id LIMIT 5 FOR UPDATE SKIP LOCKED
    ) UPDATE gmail_receipt_connections AS connections SET next_sync_at = clock_timestamp() + INTERVAL '15 minutes'
      FROM due WHERE connections.id = due.id RETURNING connections.id, connections.user_id`);
    for (let index = 0; index < rows.length; index += 2) {
      await Promise.all(rows.slice(index, index + 2).map(({ id, user_id }) => syncReceipts(settings, user_id, id, true).catch(error => {
        if (!(error instanceof SyncConflict || error instanceof GmailReconnectRequired)) console.error('Scheduled Gmail mailbox sync failed');
      })));
    }
  } catch (error) {
    console.error('Could not schedule Gmail receipt sync');
  }
}

router.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});

const validState = (state: unknown): state is string => typeof state === 'string' && /^[A-Za-z0-9_-]{43}$/.test(state);
const validCode = (code: unknown): code is string => typeof code === 'string' && code.length > 0 && code.length <= 2048;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

router.get('/callback', (req, res) => {
  const settings = configuration();
  if (!settings) { res.sendStatus(404); return; }
  const { state, code } = req.query;
  const destination = new URL(settings.returnUrl);
  if (validState(state) && validCode(code) && !req.query.error) {
    destination.searchParams.set('gmail', 'finish');
    destination.hash = new URLSearchParams({ state, code }).toString();
  } else {
    destination.searchParams.set('gmail', 'error');
  }
  res.redirect(303, destination.toString());
});

router.use(authenticate);
router.get('/', async (req: AuthRequest, res, next) => {
  if (!configuration()) { res.json({ available: false }); return; }
  try {
    const { rows } = await pool.query(`SELECT id, mailbox, paused, discovery_enabled_at IS NOT NULL AS "autoDiscovery",
      full_history AS "fullHistory", full_history AND (scan_after IS NULL OR expanded_scan_pending) AS "backfilling",
      label_id IS NOT NULL AS "hasReceiptLabel", reconnect_required AS "reconnectRequired" FROM gmail_receipt_connections
      WHERE user_id = $1 ORDER BY connected_at, id`, [req.userId]);
    res.json({ available: true, connections: rows });
  } catch { next(new Error('Could not load Gmail connections')); }
});

router.post('/:action', async (req: AuthRequest, res, next) => {
  if (!['connect', 'finish', 'delete-drafts'].includes(req.params.action)) { next(); return; }
  const settings = configuration();
  const userId = req.userId;
  if (!settings || !userId) { res.sendStatus(404); return; }
  try {
    switch (req.params.action) {
      case 'connect': {
        const reconnectId: unknown = req.body?.reconnectId;
        if (reconnectId != null && (typeof reconnectId !== 'string' || !uuid.test(reconnectId))) {
          res.status(400).json({ error: 'Invalid Gmail connection.' });
          return;
        }
        const reconnect = typeof reconnectId === 'string' ? await connection(userId, reconnectId) : null;
        if (reconnectId != null && !reconnect) { res.sendStatus(404); return; }
        const state = randomBytes(32).toString('base64url');
        const verifier = randomBytes(32).toString('base64url');
        await pool.query(`INSERT INTO gmail_receipt_oauth_attempts (user_id, state_hash, verifier, expires_at, reconnect_connection_id)
          VALUES ($1, $2, $3, clock_timestamp() + INTERVAL '10 minutes', $4)
          ON CONFLICT (user_id) DO UPDATE SET state_hash = EXCLUDED.state_hash,
          verifier = EXCLUDED.verifier, consumed = FALSE, expires_at = EXCLUDED.expires_at,
          reconnect_connection_id = EXCLUDED.reconnect_connection_id`, [userId, hashReceiptSource(state), verifier, reconnect?.id ?? null]);
        const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.search = new URLSearchParams({ client_id: settings.clientId, redirect_uri: settings.redirectUri,
          response_type: 'code', scope, state, access_type: 'offline', prompt: 'select_account consent',
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
        if (reconnect) url.searchParams.set('login_hint', reconnect.mailbox);
        res.json({ url: url.toString() });
        return;
      }
      case 'finish': {
        const { state, code, fullHistory } = req.body ?? {};
        if (!validState(state) || !validCode(code)) {
          res.status(400).json({ error: 'Invalid Gmail response. Start a new connection.' });
          return;
        }
        const hash = hashReceiptSource(state);
        const { rows: [attempt] } = await pool.query<{ verifier: string; reconnect_connection_id: string | null }>(`UPDATE gmail_receipt_oauth_attempts SET consumed = TRUE
          WHERE user_id = $1 AND state_hash = $2 AND NOT consumed AND expires_at > clock_timestamp()
          RETURNING verifier, reconnect_connection_id`, [userId, hash]);
        if (!attempt) { res.status(409).json({ error: 'Gmail authorization expired or does not match your session. Start again.' }); return; }
        const tokens = await exchange(settings, { grant_type: 'authorization_code', code,
          redirect_uri: settings.redirectUri, code_verifier: attempt.verifier });
        if (!tokens.refresh_token || tokens.scope?.trim() !== scope) {
          res.status(422).json({ error: 'Google did not grant the required read-only access. Reconnect and approve access.' });
          return;
        }
        const profile = await gmail<{ emailAddress: string }>(tokens.access_token, 'profile');
        const mailbox = profile.emailAddress?.trim().toLowerCase();
        if (!mailbox || mailbox.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(mailbox)) throw new Error('Invalid Gmail profile');
        const { labels } = await gmail<{ labels?: { id: string; name: string; type: string }[] }>(tokens.access_token, 'labels');
        const label = labels?.find(item => item.name === labelName && item.type === 'user');
        const credential = encrypt(tokens.refresh_token, settings.key, userId);
        if (attempt.reconnect_connection_id) {
          const result = await pool.query(`WITH confirmed AS (
            DELETE FROM gmail_receipt_oauth_attempts WHERE user_id = $1 AND state_hash = $5
            AND consumed AND expires_at > clock_timestamp() RETURNING user_id, reconnect_connection_id
          ) UPDATE gmail_receipt_connections AS connections SET refresh_credential = $3, label_id = $4,
            reconnect_required = FALSE, sync_version = gen_random_uuid(), next_sync_at = clock_timestamp()
            FROM confirmed WHERE connections.user_id = confirmed.user_id AND connections.id = confirmed.reconnect_connection_id
            AND connections.mailbox = $2`, [userId, mailbox, credential, label?.id ?? null, hash]);
          if (!result.rowCount) {
            res.status(409).json({ error: 'Gmail was not reconnected. Start again and choose the same Gmail address.' });
            return;
          }
          res.sendStatus(204);
          return;
        }
        const result = await pool.query(`WITH confirmed AS (
          DELETE FROM gmail_receipt_oauth_attempts WHERE user_id = $1 AND state_hash = $5
          AND consumed AND expires_at > clock_timestamp() RETURNING user_id
        ) INSERT INTO gmail_receipt_connections AS connections (user_id, mailbox, refresh_credential, label_id, full_history, discovery_enabled_at)
          SELECT user_id, $2, $3, $4, $6, CASE WHEN $6 THEN clock_timestamp() ELSE NULL END FROM confirmed ON CONFLICT (mailbox) DO UPDATE SET
          refresh_credential = EXCLUDED.refresh_credential, label_id = EXCLUDED.label_id,
          full_history = connections.full_history OR EXCLUDED.full_history,
          discovery_enabled_at = COALESCE(connections.discovery_enabled_at, EXCLUDED.discovery_enabled_at),
          reconnect_required = FALSE, sync_version = gen_random_uuid(), next_sync_at = clock_timestamp()
          WHERE connections.user_id = EXCLUDED.user_id`,
        [userId, mailbox, credential, label?.id ?? null, hash, fullHistory === true]);
        if (!result.rowCount) { res.status(409).json({ error: 'This Gmail account could not be linked. Check that it is not linked to another LifeOS account, then retry.' }); return; }
        res.sendStatus(204);
        return;
      }
      case 'delete-drafts': {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SELECT pg_advisory_xact_lock(hashtext('lifeos-gmail-drafts'), hashtext($1))`, [userId]);
          await client.query('UPDATE gmail_receipt_connections SET sync_version = gen_random_uuid() WHERE user_id = $1', [userId]);
          await client.query('DELETE FROM finance_receipt_drafts WHERE user_id = $1 AND gmail_source', [userId]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally { client.release(); }
        res.sendStatus(204);
        return;
      }
    }
  } catch {
    console.error('Gmail authorization or draft management failed');
    res.status(502).json({ error: 'Gmail operation failed. Try again.' });
  }
});

router.post('/:id/:action', async (req: AuthRequest, res) => {
  const settings = configuration();
  const userId = req.userId;
  const { id, action } = req.params;
  if (!settings || !userId || !uuid.test(id)) { res.sendStatus(404); return; }
  try {
    if (!await connection(userId, id)) { res.sendStatus(404); return; }
    switch (action) {
      case 'pause':
      case 'resume': {
        const result = await pool.query(`UPDATE gmail_receipt_connections SET paused = $2,
          sync_version = gen_random_uuid(), next_sync_at = clock_timestamp() WHERE user_id = $1 AND id = $3`,
        [userId, action === 'pause', id]);
        res.sendStatus(result.rowCount ? 204 : 404);
        return;
      }
      case 'enable-discovery':
      case 'disable-discovery': {
        const result = await pool.query(`UPDATE gmail_receipt_connections SET
          discovery_enabled_at = CASE WHEN $2 THEN COALESCE(discovery_enabled_at, clock_timestamp()) ELSE NULL END,
          sync_version = gen_random_uuid(), next_sync_at = clock_timestamp() WHERE user_id = $1 AND id = $3`,
        [userId, action === 'enable-discovery', id]);
        res.sendStatus(result.rowCount ? 204 : 404);
        return;
      }
      case 'disconnect': {
        const { rows } = await pool.query<{ refresh_credential: string }>(`DELETE FROM gmail_receipt_connections
          WHERE user_id = $1 AND id = $2 RETURNING refresh_credential`, [userId, id]);
        if (!rows[0]) { res.sendStatus(404); return; }
        try { await revoke(decrypt(rows[0].refresh_credential, settings.key, userId)); }
        catch {
          res.status(502).json({ error: 'Disconnected in LifeOS. Google revocation could not be confirmed; remove LifeOS access in your Google Account.' });
          return;
        }
        res.sendStatus(204);
        return;
      }
      case 'sync': {
        res.json(await syncReceipts(settings, userId, id));
        return;
      }
      default: res.sendStatus(404);
    }
  } catch (error) {
    if (error instanceof GmailReconnectRequired) {
      res.status(409).json({ code: 'GMAIL_RECONNECT_REQUIRED', error: 'Gmail access expired or was revoked. Reconnect this mailbox in Manage Gmail.' });
      return;
    }
    if (error instanceof SyncConflict) {
      res.status(409).json({ error: error.message });
      return;
    }
    console.error('Gmail mailbox operation failed');
    res.status(502).json({ error: 'Gmail operation failed. Try again.' });
  }
});

export default router;
