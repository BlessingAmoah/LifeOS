import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import CardActions from './CardActions';
import ErrorMessage from './ErrorMessage';

type Mailbox = { id: string; mailbox: string; paused: boolean; autoDiscovery: boolean; hasReceiptLabel: boolean;
  fullHistory: boolean; backfilling: boolean; reconnectRequired: boolean };
type Status = { available: boolean; connections?: Mailbox[] };
const skipLabels = {
  duplicate: 'Already seen',
  unreadable: 'No readable email body',
  missingAmount: 'No recognizable amount or schedule details',
  outsideSearch: 'Unavailable or outside the search criteria',
};
type SkipReason = keyof typeof skipLabels;
const skipReasonKeys = ['duplicate', 'unreadable', 'missingAmount', 'outsideSearch'] as const satisfies readonly SkipReason[];
type SkipExamples = Partial<Record<SkipReason, string[]>>;
type SyncResult = { created: number; skipped: number; more: boolean; capped?: boolean;
  search?: { olderHistory: boolean; candidates: number; alreadyChecked: number };
  skipReasons?: Record<SkipReason, number>; skipExamples?: SkipExamples };
type Operation =
  | { action: 'connect'; mailbox?: Mailbox }
  | { action: 'delete-drafts' }
  | { action: 'pause' | 'resume' | 'disconnect'; mailbox: Mailbox }
  | { action: 'sync'; ids: string[] };
const path = '/integrations/gmail';

export default function GmailReceiptConnections({ connectionResult, connectionError }: {
  connectionResult?: 'connected' | 'error' | 'finish'; connectionError?: string;
}) {
  const userId = useAuthStore(state => state.user?.id);
  const key = ['gmail-receipt-connections', userId] as const;
  const client = useQueryClient();
  const [confirm, setConfirm] = useState<Operation | null>(null);
  const [managing, setManaging] = useState(false);
  const status = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Status>(path, { signal }).then(res => res.data),
    refetchInterval: query => query.state.data?.connections?.some(item =>
      (item.backfilling || item.autoDiscovery) && !item.paused && !item.reconnectRequired) ? 60_000 : false,
  });
  const operation = useMutation({
    mutationFn: async (request: Operation) => {
      const { action } = request;
      if (action === 'connect') {
        const { data } = await api.post<{ url: string }>(`${path}/connect`,
          request.mailbox ? { reconnectId: request.mailbox.id } : undefined);
        const url = new URL(data.url);
        const state = url.searchParams.get('state');
        if (url.origin !== 'https://accounts.google.com' || !state) throw new Error('Invalid Gmail authorization link.');
        sessionStorage.setItem('lifeos-gmail-state', state);
        window.location.assign(url.toString());
      } else if (action === 'sync') {
        const skipExamples: SkipExamples = {};
        const summary = { created: 0, skipped: 0, succeeded: 0, failed: 0, more: false, capped: false, skipExamples,
          reported: 0, olderHistory: 0, candidates: 0, alreadyChecked: 0,
          skipReasons: { duplicate: 0, unreadable: 0, missingAmount: 0, outsideSearch: 0 } };
        for (const id of request.ids) {
          try {
            const { data } = await api.post<SyncResult>(`${path}/${id}/sync`);
            summary.succeeded++;
            summary.created += data.created;
            summary.skipped += data.skipped;
            summary.more ||= data.more;
            summary.capped ||= !!data.capped;
            if (data.search) {
              summary.reported++;
              if (data.search.olderHistory) summary.olderHistory++;
              summary.candidates += data.search.candidates;
              summary.alreadyChecked += data.search.alreadyChecked;
            }
            for (const reason of skipReasonKeys) {
              summary.skipReasons[reason] += data.skipReasons?.[reason] ?? 0;
              const examples = data.skipExamples?.[reason];
              if (examples?.length) skipExamples[reason] = [...new Set([...(skipExamples[reason] ?? []), ...examples])].slice(0, 2);
            }
          } catch (error) {
            if (isAxiosError<{ code?: string }>(error) && error.response?.data?.code === 'GMAIL_RECONNECT_REQUIRED') continue;
            if (request.ids.length === 1) throw error;
            summary.failed++;
          }
        }
        return summary;
      } else {
        await api.post('mailbox' in request ? `${path}/${request.mailbox.id}/${action}` : `${path}/${action}`);
      }
    },
    onSettled: async (_, __, { action }) => {
      setConfirm(null);
      if (action !== 'connect') await client.invalidateQueries({ queryKey: key });
      if (action === 'sync' || action === 'delete-drafts') {
        await client.invalidateQueries({ queryKey: ['finance-receipt-drafts', userId] });
      }
    },
  });
  const backgroundActive = status.data?.connections?.some(mailbox => mailbox.autoDiscovery && !mailbox.paused && !mailbox.reconnectRequired);
  useEffect(() => {
    if (!backgroundActive) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void client.invalidateQueries({ queryKey: ['finance-receipt-drafts', userId], exact: true });
      }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [backgroundActive, client, userId]);
  if (status.isError) return <ErrorMessage message="Could not load Gmail connection status." onRetry={() => void status.refetch()} />;
  if (!status.data?.available) return null;
  const mailboxes = status.data.connections ?? [];
  const ready = mailboxes.filter(mailbox => !mailbox.paused && !mailbox.reconnectRequired && (mailbox.autoDiscovery || mailbox.hasReceiptLabel));
  const busy = operation.isPending || connectionResult === 'finish';
  const syncSummary = operation.data;
  const needsHistoryAccess = mailboxes.some(mailbox => !mailbox.paused && !mailbox.fullHistory && !mailbox.reconnectRequired);
  return <section className="finance-intake-card" aria-label="Gmail receipt connections">
    <div className="finance-intake-card-heading"><h3>Gmail</h3>
      {ready.length > 0 && <span className="receipt-gmail-ready">Connected</span>}</div>
    <p className="finance-muted">Matching messages arrive as drafts, not transactions.</p>
    {connectionResult === 'error' && <p role="alert">{connectionError || 'Gmail was not connected. Start a new connection to try again.'}</p>}
    {connectionResult === 'finish' && <p role="status">Connecting Gmail...</p>}
    <div className="finance-actions">
      {mailboxes.length ? <>
        <button type="button" className="btn-secondary" aria-expanded={managing} onClick={() => {
          setManaging(!managing);
          setConfirm(null);
        }}>Manage Gmail ({mailboxes.length})</button>
        <button type="button" className="btn-secondary" disabled={busy || !ready.length}
          onClick={() => operation.mutate({ action: 'sync', ids: ready.map(mailbox => mailbox.id) })}>
          {operation.isPending && operation.variables?.action === 'sync' ? 'Syncing...' : 'Sync now'}
        </button>
      </> : <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirm({ action: 'connect' })}>Connect Gmail</button>}
    </div>
    {mailboxes.some(mailbox => mailbox.reconnectRequired) && <p role="status">Gmail access expired or was revoked. Reconnect the affected mailbox in Manage Gmail. Saved drafts are unchanged.</p>}
    {mailboxes.some(mailbox => mailbox.backfilling && !mailbox.paused && !mailbox.reconnectRequired) && <p role="status">Checking older Gmail receipts in the background. New drafts appear here automatically.</p>}
    {needsHistoryAccess && !managing && <p>Some Gmail accounts need to be reconnected in Manage Gmail before older emails can be checked.</p>}
    {managing && mailboxes.length > 0 && <>
      <ul className="finance-sources">{mailboxes.map(mailbox => (
      <li key={mailbox.id} className="finance-source-row">
        <div><strong>{mailbox.mailbox}</strong>
          <p>{mailbox.reconnectRequired ? 'Reconnect required' : mailbox.paused ? 'Paused' : mailbox.backfilling ? 'Checking older receipts' : mailbox.fullHistory ? 'Connected' : 'Reconnect to scan full history'}</p>
        </div>
        <div className="finance-actions">
          {mailbox.reconnectRequired && <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => setConfirm({ action: 'connect', mailbox })}>Reconnect</button>}
          <CardActions name={mailbox.mailbox}>{close => <>
            {!mailbox.reconnectRequired && <button type="button" className="btn-secondary" disabled={busy}
              onClick={() => { close(); operation.mutate({ action: mailbox.paused ? 'resume' : 'pause', mailbox }); }}>{mailbox.paused ? 'Resume' : 'Pause'}</button>}
            <button type="button" className="btn-secondary" disabled={busy}
              onClick={() => { close(); setConfirm({ action: 'disconnect', mailbox }); }}>Disconnect</button>
          </>}</CardActions>
        </div>
      </li>
      ))}</ul>
      {mailboxes.some(mailbox => !mailbox.fullHistory) && <p>To update an existing connection, select Add Gmail account and choose the same address. This won’t create another connection.</p>}
      <div className="finance-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirm({ action: 'connect' })}>Add Gmail account</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirm({ action: 'delete-drafts' })}>Delete Gmail drafts</button>
      </div>
    </>}
    {!mailboxes.length && <details>
      <summary>Gmail draft settings</summary>
      <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => setConfirm({ action: 'delete-drafts' })}>Delete Gmail drafts</button>
    </details>}
    {!!syncSummary?.succeeded && <div>
      <p role="status">{syncSummary.created ? `Drafts added: ${syncSummary.created}.` : 'No new drafts in this check.'}
        {syncSummary.more && ' More email candidates are waiting to be checked.'}
        {syncSummary.capped && ' The optional receipt label search reached its limit.'}
        {syncSummary.reported === syncSummary.succeeded && <>
          {' '}{syncSummary.olderHistory
            ? `Older history was checked in ${syncSummary.olderHistory} of ${syncSummary.reported} Gmail accounts in this batch.`
            : 'This check did not scan older history.'}
          {' '}{syncSummary.candidates
            ? `Matching emails in this batch: ${syncSummary.candidates}${syncSummary.alreadyChecked ? ` (${syncSummary.alreadyChecked} already checked)` : ''}.`
            : 'No emails matched the search in this batch.'}
        </>}</p>
      {syncSummary.skipped > 0 && <details>
        <summary>Why emails were skipped ({syncSummary.skipped})</summary>
        <p>Examples are from this sync only. Subjects are shortened and common identifiers are masked.</p>
        <ul className="dashboard-card-list" role="list">{skipReasonKeys.filter(reason => syncSummary.skipReasons[reason] > 0).map(reason =>
          <li key={reason}><strong className="dashboard-card-title">{skipLabels[reason]}: {syncSummary.skipReasons[reason]}</strong>
            {!!syncSummary.skipExamples[reason]?.length && <ul>
              {syncSummary.skipExamples[reason]?.map(subject => <li key={subject}>{subject}</li>)}
            </ul>}
          </li>)}</ul>
      </details>}
    </div>}
    {!!operation.data?.failed && <p role="alert">{operation.data.failed} Gmail accounts could not sync. Try again.</p>}
    {operation.isError && <div role="alert"><ErrorMessage message={financeErrorMessage(operation.error)} /></div>}
    {confirm && <div className="finance-actions">
      <p>{confirm.action === 'connect'
        ? `${confirm.mailbox ? `Reconnect ${confirm.mailbox.mailbox} by choosing the same Gmail address. Saved drafts will stay. ` : ''}Google grants read-only access to your mailbox, not just receipts. LifeOS looks for likely receipts and payment notices across your Gmail history, including inbox and archives. It skips Spam and Trash, saves drafts for review, and never posts transactions.`
        : confirm.action === 'disconnect' ? `Disconnect ${confirm.mailbox.mailbox}? Existing drafts will stay.` : 'Delete all Gmail drafts? Manual drafts and transactions will stay.'}</p>
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => operation.mutate(confirm)}>Confirm</button>
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => setConfirm(null)}>Cancel</button>
    </div>}
  </section>;
}
