import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import express from 'express';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { hashReceiptSource, insertReceiptDraft, receiptDraftValues } from '../utils/receiptDrafts';

const router = express.Router();
const scope = 'https://www.googleapis.com/auth/gmail.readonly';
const labelName = 'LifeOS Receipts';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const redirectPath = '/api/integrations/gmail/callback';

function configuration() {
  const { GMAIL_PILOT_USER_ID: userId, GMAIL_PILOT_MAILBOX: mailbox, GMAIL_CLIENT_ID: clientId,
    GMAIL_CLIENT_SECRET: clientSecret, GMAIL_REDIRECT_URI: redirectUri, GMAIL_PILOT_RETURN_URL: returnUrl,
    GMAIL_TOKEN_KEY: encodedKey } = process.env;
  if (!userId || !mailbox || !clientId || !clientSecret || !redirectUri || !returnUrl || !encodedKey) return null;
  const key = Buffer.from(encodedKey, 'base64');
  if (key.length !== 32) return null;
  for (const uri of [redirectUri, returnUrl]) {
    if (!URL.canParse(uri)) return null;
    const url = new URL(uri);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return null;
    if (url.username || url.password || url.search || url.hash) return null;
  }
  if (new URL(redirectUri).pathname !== redirectPath) return null;
  return { userId, mailbox: mailbox.toLowerCase(), clientId, clientSecret, redirectUri, returnUrl, key };
}

type Settings = NonNullable<ReturnType<typeof configuration>>;
type Connection = { id: string; mailbox: string; refresh_credential: string; label_id: string; connected_at: Date; paused: boolean };
type Tokens = { access_token: string; refresh_token?: string; scope?: string };
type MessageRef = { id: string };
type Part = { mimeType?: string; filename?: string; body?: { attachmentId?: string; data?: string }; parts?: Part[] };
type Message = { internalDate: string; labelIds?: string[]; payload?: Part };

function encrypt(value: string, { key, userId }: Settings) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(userId));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

function decrypt(value: string, { key, userId }: Settings) {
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
  if (!response.ok) throw new Error('Google token exchange failed');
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
  if (!response.ok) throw new Error('Gmail request failed');
  return await response.json() as T;
}

async function revoke(token: string) {
  const response = await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST', body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Google access revocation could not be confirmed');
}

const connection = async (userId: string) => (await pool.query<Connection>(
  'SELECT * FROM gmail_receipt_connections WHERE user_id = $1', [userId])).rows[0];

function plainText(part?: Part): string | null {
  if (!part || part.filename || part.body?.attachmentId) return null;
  if (part.mimeType === 'text/plain' && part.body?.data && part.body.data.length <= 64_000) {
    const text = Buffer.from(part.body.data, 'base64url').toString('utf8').trim();
    return text && text.length <= 12_000 ? text : null;
  }
  if (!part.mimeType?.startsWith('multipart/')) return null;
  const texts = (part.parts ?? []).map(plainText).filter(value => value !== null);
  return texts.length === 1 ? texts[0] : null;
}

router.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});

router.get('/callback', async (req, res) => {
  const settings = configuration();
  if (!settings) { res.sendStatus(404); return; }
  let success = false;
  let unclaimedToken: string | undefined;
  try {
    const { state, code } = req.query;
    if (typeof state === 'string' && /^[A-Za-z0-9_-]{43}$/.test(state)) {
      const { rows } = await pool.query<{ verifier: string }>(`UPDATE gmail_receipt_oauth_attempts SET consumed = TRUE
        WHERE user_id = $1 AND state_hash = $2 AND NOT consumed AND expires_at > clock_timestamp() RETURNING verifier`,
      [settings.userId, hashReceiptSource(state)]);
      if (rows[0] && typeof code === 'string' && !await connection(settings.userId)) {
        const tokens = await exchange(settings, { grant_type: 'authorization_code', code,
          redirect_uri: settings.redirectUri, code_verifier: rows[0].verifier });
        unclaimedToken = tokens.refresh_token;
        if (!tokens.refresh_token || tokens.scope?.trim() !== scope) throw new Error('Incorrect Gmail grant');
        const profile = await gmail<{ emailAddress: string }>(tokens.access_token, 'profile');
        if (profile.emailAddress.toLowerCase() !== settings.mailbox) throw new Error('Wrong pilot mailbox');
        const { labels } = await gmail<{ labels?: { id: string; name: string; type: string }[] }>(tokens.access_token, 'labels');
        const label = labels?.find(item => item.name === labelName && item.type === 'user');
        if (!label) throw new Error('Pilot label missing');
        const result = await pool.query(`WITH confirmed AS (
          DELETE FROM gmail_receipt_oauth_attempts WHERE user_id = $1 AND state_hash = $5
          AND consumed AND expires_at > clock_timestamp() RETURNING user_id
        ) INSERT INTO gmail_receipt_connections (user_id, mailbox, refresh_credential, label_id)
          SELECT user_id, $2, $3, $4 FROM confirmed ON CONFLICT (user_id) DO NOTHING`,
        [settings.userId, settings.mailbox, encrypt(tokens.refresh_token, settings), label.id, hashReceiptSource(state)]);
        success = result.rowCount === 1;
      }
    }
  } catch {
    console.error('Gmail pilot connection was not completed');
  }
  if (!success && unclaimedToken) {
    try {
      if (!await connection(settings.userId)) await revoke(unclaimedToken);
    } catch { console.error('Could not confirm cleanup of unused Gmail pilot grant'); }
  }
  const destination = new URL(settings.returnUrl);
  destination.searchParams.set('gmail', success ? 'connected' : 'error');
  res.redirect(303, destination.toString());
});

router.use(authenticate);
router.get('/', async (req: AuthRequest, res, next) => {
  const settings = configuration();
  if (!settings || req.userId !== settings.userId) { res.json({ available: false }); return; }
  try {
    const current = await connection(settings.userId);
    res.json({ available: true, connected: !!current, paused: current?.paused ?? false });
  } catch { next(new Error('Could not load Gmail pilot status')); }
});

router.post('/:action', async (req: AuthRequest, res) => {
  const settings = configuration();
  if (!settings || req.userId !== settings.userId) { res.sendStatus(404); return; }
  const { userId } = settings;
  try {
    switch (req.params.action) {
      case 'connect': {
        if (await connection(userId)) { res.status(409).json({ error: 'Disconnect Gmail before reconnecting.' }); return; }
        const state = randomBytes(32).toString('base64url');
        const verifier = randomBytes(32).toString('base64url');
        await pool.query(`INSERT INTO gmail_receipt_oauth_attempts (user_id, state_hash, verifier, expires_at)
          VALUES ($1, $2, $3, clock_timestamp() + INTERVAL '10 minutes')
          ON CONFLICT (user_id) DO UPDATE SET state_hash = EXCLUDED.state_hash,
          verifier = EXCLUDED.verifier, consumed = FALSE, expires_at = EXCLUDED.expires_at`, [userId, hashReceiptSource(state), verifier]);
        const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.search = new URLSearchParams({ client_id: settings.clientId, redirect_uri: settings.redirectUri,
          response_type: 'code', scope, state, access_type: 'offline', prompt: 'consent',
          login_hint: settings.mailbox, code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
        res.json({ url: url.toString() });
        return;
      }
      case 'pause':
      case 'resume': {
        const result = await pool.query(`UPDATE gmail_receipt_connections SET paused = $2,
          id = gen_random_uuid() WHERE user_id = $1`,
        [userId, req.params.action === 'pause']);
        res.sendStatus(result.rowCount ? 204 : 404);
        return;
      }
      case 'disconnect': {
        const { rows } = await pool.query<{ refresh_credential: string }>(`WITH cancelled AS (
          DELETE FROM gmail_receipt_oauth_attempts WHERE user_id = $1
        ) DELETE FROM gmail_receipt_connections WHERE user_id = $1 RETURNING refresh_credential`, [userId]);
        if (!rows[0]) { res.sendStatus(204); return; }
        try { await revoke(decrypt(rows[0].refresh_credential, settings)); }
        catch {
          res.status(502).json({ error: 'Disconnected in LifeOS. Google revocation could not be confirmed; remove LifeOS access in your Google Account.' });
          return;
        }
        res.sendStatus(204);
        return;
      }
      case 'delete-drafts': {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('UPDATE gmail_receipt_connections SET id = gen_random_uuid() WHERE user_id = $1', [userId]);
          await client.query('DELETE FROM finance_receipt_drafts WHERE user_id = $1 AND gmail_source', [userId]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally { client.release(); }
        res.sendStatus(204);
        return;
      }
      case 'sync': {
        const current = await connection(userId);
        if (!current || current.paused) { res.status(409).json({ error: 'Connect and resume Gmail before syncing.' }); return; }
        if (current.mailbox !== settings.mailbox) { res.status(409).json({ error: 'Pilot mailbox changed. Disconnect and reconnect Gmail.' }); return; }
        const tokens = await exchange(settings, {
          grant_type: 'refresh_token', refresh_token: decrypt(current.refresh_credential, settings),
        });
        const refs: MessageRef[] = [];
        let nextPageToken: string | undefined;
        for (let pageNumber = 0; pageNumber < 5; pageNumber++) {
          const query = new URLSearchParams({ labelIds: current.label_id,
            q: `after:${Math.floor(current.connected_at.getTime() / 1000)}`, maxResults: '100' });
          if (nextPageToken) query.set('pageToken', nextPageToken);
          const page = await gmail<{ messages?: MessageRef[]; nextPageToken?: string }>(tokens.access_token, 'messages', query);
          refs.push(...(page.messages ?? []));
          nextPageToken = page.nextPageToken;
          if (!nextPageToken) break;
        }
        if (nextPageToken) { res.status(409).json({ error: 'Too many labeled messages for the pilot. Narrow the LifeOS Receipts label and retry.' }); return; }
        const sources = refs.map(ref => ({ ...ref, hash: hashReceiptSource(`${current.mailbox}:${ref.id}`) }));
        const { rows } = await pool.query<{ source_hash: string }>(`SELECT source_hash FROM gmail_receipt_processed
          WHERE user_id = $1 AND source_hash = ANY($2::text[])`, [userId, sources.map(source => source.hash)]);
        const processed = new Set(rows.map(row => row.source_hash));
        const pending = sources.filter(source => !processed.has(source.hash));
        const batch = await Promise.all(pending.slice(0, 10).map(async source => ({
          source,
          message: await gmail<Message>(tokens.access_token, `messages/${encodeURIComponent(source.id)}`, new URLSearchParams({
            format: 'full', fields: 'internalDate,labelIds,payload(mimeType,filename,body(attachmentId,data),parts(mimeType,filename,body(attachmentId,data),parts(mimeType,filename,body(attachmentId,data))))',
          })),
        })));
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const active = await client.query('SELECT 1 FROM gmail_receipt_connections WHERE user_id = $1 AND id = $2 AND NOT paused FOR UPDATE',
            [userId, current.id]);
          if (!active.rowCount) {
            await client.query('ROLLBACK');
            res.status(409).json({ error: 'The Gmail connection changed while syncing. No drafts were saved.' });
            return;
          }
          let created = 0;
          let skipped = 0;
          for (const { source, message } of batch) {
            if (!message.labelIds?.includes(current.label_id)) { skipped++; continue; }
            const result = await client.query(`INSERT INTO gmail_receipt_processed (user_id, source_hash)
              VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, source.hash]);
            if (!result.rowCount) { skipped++; continue; }
            const text = Number(message.internalDate) > current.connected_at.getTime() ? plainText(message.payload) : null;
            if (!text) { skipped++; continue; }
            const draft = await client.query(insertReceiptDraft, receiptDraftValues(userId, text, true));
            if (draft.rowCount) created++;
            else skipped++;
          }
          await client.query('COMMIT');
          res.json({ created, skipped, more: pending.length > batch.length });
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally { client.release(); }
        return;
      }
      default: res.sendStatus(404);
    }
  } catch {
    console.error('Gmail pilot operation failed');
    res.status(502).json({ error: 'Gmail operation failed. Retry, or disconnect and reconnect if access expired.' });
  }
});

export default router;
