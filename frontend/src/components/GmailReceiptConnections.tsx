import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';

type Mailbox = { id: string; mailbox: string; paused: boolean; autoDiscovery: boolean; hasReceiptLabel: boolean };
type Status = { available: boolean; connections?: Mailbox[] };
type SyncResult = { created: number; skipped: number; more: boolean; capped?: boolean };
type Action = 'connect' | 'sync' | 'pause' | 'resume' | 'disconnect' | 'delete-drafts' | 'enable-discovery' | 'disable-discovery';
type Operation = { action: Action; mailbox?: Mailbox };
const path = '/integrations/gmail';

export default function GmailReceiptConnections({ connectionResult, connectionError }: {
  connectionResult?: 'connected' | 'error' | 'finish'; connectionError?: string;
}) {
  const userId = useAuthStore(state => state.user?.id);
  const key = ['gmail-receipt-connections', userId] as const;
  const client = useQueryClient();
  const [confirm, setConfirm] = useState<Operation | null>(null);
  const status = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Status>(path, { signal }).then(res => res.data),
  });
  const operation = useMutation({
    mutationFn: async ({ action, mailbox }: Operation) => {
      if (action === 'connect') {
        const { data } = await api.post<{ url: string }>(`${path}/connect`);
        const url = new URL(data.url);
        const state = url.searchParams.get('state');
        if (url.origin !== 'https://accounts.google.com' || !state) throw new Error('Invalid Gmail authorization link.');
        sessionStorage.setItem('lifeos-gmail-state', state);
        window.location.assign(url.toString());
      } else if (action === 'sync') {
        return (await api.post<SyncResult>(`${path}/${mailbox?.id}/sync`)).data;
      } else {
        await api.post(mailbox ? `${path}/${mailbox.id}/${action}` : `${path}/${action}`);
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
  const backgroundActive = status.data?.connections?.some(mailbox => mailbox.autoDiscovery && !mailbox.paused);
  useEffect(() => {
    if (!backgroundActive) return;
    const timer = window.setInterval(() => {
      void client.invalidateQueries({ queryKey: ['finance-receipt-drafts', userId] });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [backgroundActive, client, userId]);
  if (status.isError) return <ErrorMessage message="Could not load Gmail connection status." onRetry={() => void status.refetch()} />;
  if (!status.data?.available) return null;
  const mailboxes = status.data.connections ?? [];
  const busy = operation.isPending || connectionResult === 'finish';
  return <section aria-label="Gmail receipt connections">
    {connectionResult === 'error' && <p role="alert">{connectionError || 'Gmail was not connected. Start a new connection to try again.'}</p>}
    {connectionResult === 'finish' && <p role="status">Connecting Gmail...</p>}
    {connectionResult === 'connected' && <p role="status">Gmail account connected.</p>}
    <div className="finance-actions">
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => operation.mutate({ action: 'connect' })}>
        {mailboxes.length ? 'Add Gmail account' : 'Connect Gmail'}
      </button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirm({ action: 'delete-drafts' })}>Delete Gmail drafts</button>
    </div>
    {!mailboxes.length && <p>Read-only Google access. No label is required if you enable automatic discovery after connecting.</p>}
    {!!mailboxes.length && <ul className="finance-sources">{mailboxes.map(mailbox => (
      <li key={mailbox.id} className="finance-source-row">
        <div><strong>{mailbox.mailbox}</strong>
          <p>{mailbox.paused ? 'Paused' : mailbox.autoDiscovery ? 'Automatic receipt discovery on' : 'Automatic discovery off'}</p>
        </div>
        <div className="finance-actions">
          <button type="button" className="btn-primary" disabled={busy || mailbox.paused || (!mailbox.autoDiscovery && !mailbox.hasReceiptLabel)}
            onClick={() => operation.mutate({ action: 'sync', mailbox })}>Sync now</button>
          <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => operation.mutate({ action: mailbox.paused ? 'resume' : 'pause', mailbox })}>{mailbox.paused ? 'Resume' : 'Pause'}</button>
          <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => mailbox.autoDiscovery ? operation.mutate({ action: 'disable-discovery', mailbox }) : setConfirm({ action: 'enable-discovery', mailbox })}>
            {mailbox.autoDiscovery ? 'Turn off automatic discovery' : 'Enable automatic discovery'}
          </button>
          <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => setConfirm({ action: 'disconnect', mailbox })}>Disconnect</button>
        </div>
      </li>
    ))}</ul>}
    {operation.data && <p role="status">{operation.variables?.mailbox?.mailbox}: {operation.data.created} drafts created; {operation.data.skipped} skipped.
      {operation.data.more && ' Select Sync now again for more.'}
      {operation.data.capped && ' Only the first 500 matches per search were checked.'}</p>}
    {operation.isError && <div role="alert"><ErrorMessage message={financeErrorMessage(operation.error)} /></div>}
    {confirm && <div className="finance-actions">
      <p>{confirm.action === 'enable-discovery'
        ? `Search new mail for ${confirm.mailbox?.mailbox} about every 15 minutes, including archived mail and other labels? LifeOS reads likely plain-text receipts. It skips Spam and Trash and never posts transactions.`
        : confirm.action === 'disconnect' ? `Disconnect ${confirm.mailbox?.mailbox}? Existing drafts will stay.` : 'Delete all Gmail drafts? Manual drafts and transactions will stay.'}</p>
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => operation.mutate(confirm)}>Confirm</button>
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => setConfirm(null)}>Cancel</button>
    </div>}
  </section>;
}
