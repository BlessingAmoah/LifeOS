import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';

type Status = { available: boolean; connected?: boolean; paused?: boolean };
type SyncResult = { created: number; skipped: number; more: boolean };
type Action = 'connect' | 'sync' | 'pause' | 'resume' | 'disconnect' | 'delete-drafts';
const path = '/integrations/gmail';

export default function GmailReceiptPilot({ connectionResult }: { connectionResult?: 'connected' | 'error' }) {
  const userId = useAuthStore(state => state.user?.id);
  const key = ['gmail-receipt-pilot', userId] as const;
  const client = useQueryClient();
  const [confirm, setConfirm] = useState<'disconnect' | 'delete-drafts' | null>(null);
  const status = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Status>(path, { signal }).then(res => res.data),
  });
  const operation = useMutation({
    mutationFn: async (action: Action) => {
      if (action === 'connect') {
        const { data } = await api.post<{ url: string }>(`${path}/connect`);
        window.location.assign(data.url);
      } else if (action === 'sync') {
        return (await api.post<SyncResult>(`${path}/sync`)).data;
      } else {
        await api.post(`${path}/${action}`);
      }
    },
    onSettled: async (_, __, action) => {
      setConfirm(null);
      if (action !== 'connect') await client.invalidateQueries({ queryKey: key });
      if (action === 'sync' || action === 'delete-drafts') {
        await client.invalidateQueries({ queryKey: ['finance-receipt-drafts', userId] });
      }
    },
  });
  if (status.isError) return <ErrorMessage message="Could not load Gmail connection status." onRetry={() => void status.refetch()} />;
  if (!status.data?.available) return null;
  const { connected, paused } = status.data;
  return <section aria-label="Gmail receipt pilot">
    {connectionResult === 'error' && !connected && <p role="alert">Gmail was not connected. Check your pilot mailbox and its LifeOS Receipts label, then try again.</p>}
    <div className="finance-actions">
      {!connected ? <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => operation.mutate('connect')}>Connect Gmail</button> : <>
        <span>{paused ? 'Gmail paused' : 'Gmail connected'}</span>
        <button type="button" className="btn-primary" disabled={paused || operation.isPending} onClick={() => operation.mutate('sync')}>
          {operation.isPending && operation.variables === 'sync' ? 'Syncing...' : 'Sync now'}
        </button>
        <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => operation.mutate(paused ? 'resume' : 'pause')}>
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => setConfirm('disconnect')}>Disconnect</button>
      </>}
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => setConfirm('delete-drafts')}>Delete Gmail drafts</button>
    </div>
    {!connected && <p>Read-only Google access. LifeOS only imports new plain-text mail labeled <strong>LifeOS Receipts</strong>.</p>}
    {operation.data && <p role="status">{operation.data.created} drafts created; {operation.data.skipped} skipped.
      {operation.data.more && ' Select Sync now again for more.'}</p>}
    {operation.isError && <div role="alert"><ErrorMessage message={financeErrorMessage(operation.error)} /></div>}
    {confirm && <div className="finance-actions">
      <p>{confirm === 'disconnect' ? 'Disconnect Gmail? Existing drafts will stay.' : 'Delete all Gmail drafts? Manual drafts and transactions will stay.'}</p>
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => operation.mutate(confirm)}>Confirm</button>
      <button type="button" className="btn-secondary" disabled={operation.isPending} onClick={() => setConfirm(null)}>Cancel</button>
    </div>}
  </section>;
}
