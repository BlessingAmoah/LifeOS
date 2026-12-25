import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import StatementImportReport, { statementSourceLabel, type StatementBatchSummary, type StatementReport } from './StatementImportReport';
import StatementReconciliation from './StatementReconciliation';

type Batch = StatementBatchSummary & { format: 'CSV' | 'PDF' };
type HistoryPage = { batches: Batch[]; hasMore: boolean };
type UndoResult = { undone_at: string; removed: number };
const undoReasons = { edited: 'Edited', receipt: 'Linked receipt', refund: 'Linked refund', paystub: 'Linked paystub',
  habit: 'Linked habit check-in', missing: 'Missing or removed' };
type UndoConflict = { blockers?: { id?: string; line?: number; page?: number; description?: string | null;
  reasons: (keyof typeof undoReasons)[] }[]; missing?: number };
export const statementImportsKey = ['statement-imports'] as const;
const batchesPath = '/transactions-import/batches';

function BatchDetails({ id, onBack, onUndone }: { id: string; onBack: () => void; onUndone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = [...statementImportsKey, 'batch', id] as const;
  const detail = useQuery({
    queryKey,
    queryFn: async () => (await api.get<StatementReport>(`${batchesPath}/${id}`)).data,
  });
  const undo = useMutation({
    mutationFn: async () => (await api.post<UndoResult>(`${batchesPath}/${id}/undo`)).data,
    onSuccess: ({ undone_at }) => {
      queryClient.setQueryData<StatementReport>(queryKey, previous => previous && { ...previous, undone_at });
      setConfirming(false);
      onUndone();
    },
  });
  const report = detail.data;
  const conflict = isAxiosError<UndoConflict>(undo.error) && undo.error.response?.status === 409 ? undo.error.response.data : undefined;
  return <>
    <button type="button" className="btn-secondary" disabled={undo.isPending} onClick={onBack}>Back to import history</button>
    {detail.isPending && <p role="status">Loading import report…</p>}
    {detail.isError && <ErrorMessage message={financeErrorMessage(detail.error)} onRetry={() => { void detail.refetch(); }} />}
    {report && <>
      <h3>{report.account.name} ({report.account.currency})</h3>
      <StatementImportReport report={report} />
      {undo.isSuccess && <p role="status">{undo.data.removed} {undo.data.removed === 1 ? 'transaction' : 'transactions'} removed. You can import the same file again.</p>}
      {!report.undone_at && (confirming ? <section className="finance-panel" aria-label="Confirm undo import">
        <p>Remove {report.imported} {report.imported === 1 ? 'transaction' : 'transactions'} from this import into {report.account.name}? Other transactions and recorded balances won’t change.</p>
        <p>If any of these transactions were edited, linked, or already removed, the entire undo will be blocked.</p>
        {undo.isError && <ErrorMessage message={financeErrorMessage(undo.error)} />}
        {!!conflict?.blockers?.length && <ul aria-label="Transactions blocking undo">
          {conflict.blockers.map((item, index) => <li key={item.id ?? item.line ?? index}>
            {item.line !== undefined && <>{statementSourceLabel({ line: item.line, page: item.page })} · </>}
            {item.id && <><a href={`/dashboard/finance?view=transactions&transaction=${encodeURIComponent(item.id)}`}
              target="_blank" rel="noopener noreferrer">{item.description || 'Open saved transaction'} (new tab)</a> · </>}
            {item.reasons.map(reason => undoReasons[reason]).join(', ')}
          </li>)}
        </ul>}
        {!!conflict?.missing && <p>{conflict.missing} {conflict.missing === 1 ? 'original transaction is' : 'original transactions are'} missing.</p>}
        <div className="finance-actions">
          <button type="button" className="btn-primary" disabled={undo.isPending} onClick={() => undo.mutate()}>
            {undo.isPending ? 'Undoing import…' : 'Confirm undo'}
          </button>
          <button type="button" className="btn-secondary" disabled={undo.isPending} onClick={() => { undo.reset(); setConfirming(false); }}>Cancel</button>
        </div>
      </section> : <button type="button" className="btn-secondary" disabled={detail.isError} onClick={() => setConfirming(true)}>Undo import</button>)}
      {report.reconciliation_supported ? <StatementReconciliation report={report} />
        : <p>Balance checks are available for checking, savings, and cash accounts only.</p>}
    </>}
  </>;
}

export default function StatementImportHistory({ onClose, onUndone }: { onClose: () => void; onUndone: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const history = useQuery({
    queryKey: [...statementImportsKey, 'page', page],
    queryFn: async () => (await api.get<HistoryPage>(batchesPath, { params: { page } })).data,
  });

  return <section className="finance-panel" aria-label="Statement import history">
    <div className="finance-panel-heading">
      <h2 ref={heading} tabIndex={-1}>Import history</h2>
      <button type="button" className="btn-secondary" onClick={onClose}>Close import history</button>
    </div>
    {selectedId ? <BatchDetails key={selectedId} id={selectedId} onBack={() => setSelectedId(null)} onUndone={onUndone} /> : <>
      {history.isPending && <p role="status">Loading import history…</p>}
      {history.isError && <ErrorMessage message={financeErrorMessage(history.error)} onRetry={() => { void history.refetch(); }} />}
      {history.data && (history.data.batches.length ? <div className="statement-table" tabIndex={0} role="region" aria-label="Scrollable import history">
        <table>
          <caption>Saved statement imports, newest first</caption>
          <thead><tr><th scope="col">Account</th><th scope="col">Imported on</th><th scope="col">Format</th><th scope="col">Original outcomes</th><th scope="col">Status</th><th scope="col">Report</th></tr></thead>
          <tbody>{history.data.batches.map(batch => <tr key={batch.id}>
            <th scope="row">{batch.account.name} ({batch.account.currency})</th>
            <td><time dateTime={batch.created_at}>{new Date(batch.created_at).toLocaleString()}</time></td>
            <td>{batch.format}</td>
            <td>{batch.imported} imported, {batch.skipped} skipped, {batch.rejected} rejected</td>
            <td>{batch.undone_at ? 'Undone' : 'Imported'}</td>
            <td><button type="button" className="btn-secondary" onClick={() => setSelectedId(batch.id)}>View report</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>{page === 1 ? 'No saved statement imports yet.' : 'No imports on this page.'}</p>)}
      {(page > 1 || history.data?.hasMore) && <div className="finance-actions">
        <button type="button" className="btn-secondary" disabled={page === 1} onClick={() => setPage(current => current - 1)}>Previous imports</button>
        <button type="button" className="btn-secondary" disabled={!history.data?.hasMore} onClick={() => setPage(current => current + 1)}>Next imports</button>
      </div>}
    </>}
  </section>;
}
