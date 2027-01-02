import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import StatementImportReport, { statementSourceLabel, type StatementBatchSummary, type StatementReport } from './StatementImportReport';
import StatementReconciliation from './StatementReconciliation';
import CloseButton from './CloseButton';

type Batch = StatementBatchSummary & { format: 'CSV' | 'PDF' };
type HistoryPage = { batches: Batch[]; hasMore: boolean };
type UndoResult = { undone_at: string; removed: number };
const undoReasons = { edited: 'Edited', receipt: 'Linked receipt', refund: 'Linked refund', paystub: 'Linked paystub',
  habit: 'Linked habit check-in', missing: 'Missing or removed' };
type UndoConflict = { blockers?: { id?: string; line?: number; page?: number; description?: string | null;
  reasons: (keyof typeof undoReasons)[] }[]; missing?: number };
export const statementImportsKey = ['statement-imports'] as const;
const batchesPath = '/transactions-import/batches';

function BatchDetails({ batch, onBack, onUndone, setUndoPending }: {
  batch: Batch; onBack: () => void; onUndone: () => void; setUndoPending: (pending: boolean) => void;
}) {
  const { id } = batch;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = [...statementImportsKey, 'batch', id] as const;
  const detail = useQuery({
    queryKey,
    queryFn: async () => (await api.get<StatementReport>(`${batchesPath}/${id}`)).data,
  });
  const undo = useMutation({
    mutationFn: async () => (await api.post<UndoResult>(`${batchesPath}/${id}/undo`)).data,
    onMutate: () => { setUndoPending(true); },
    onSettled: () => { setUndoPending(false); },
    onSuccess: ({ undone_at }) => {
      queryClient.setQueryData<StatementReport>(queryKey, previous => previous && { ...previous, undone_at });
      setConfirming(false);
      onUndone();
    },
  });
  const report = detail.data;
  const conflict = isAxiosError<UndoConflict>(undo.error) && undo.error.response?.status === 409 ? undo.error.response.data : undefined;
  return <section className="statement-card statement-history-detail" id="statement-history-report" aria-labelledby="statement-report-heading">
    <p className="statement-kicker">Selected report</p>
    <h3 id="statement-report-heading" ref={heading} tabIndex={-1}>{(report ?? batch).account.name}</h3>
    <p className="finance-muted">{batch.account.currency} · {batch.format} · <time dateTime={batch.created_at}>{format(new Date(batch.created_at), 'MMM d, yyyy')}</time></p>
    <button type="button" className="btn-secondary" disabled={undo.isPending} onClick={onBack}>Back to import history</button>
    {detail.isPending && <p role="status">Loading import report…</p>}
    {detail.isError && <ErrorMessage message={financeErrorMessage(detail.error)} onRetry={() => { void detail.refetch(); }} />}
    {report && <>
      <StatementImportReport report={report} compact />
      {report.reconciliation_supported ? <details className="statement-report-disclosure">
        <summary>Check statement balances</summary>
        <StatementReconciliation report={report} />
      </details> : <p>Balance checks are available for checking, savings, and cash accounts only.</p>}
      {undo.isSuccess && <p role="status">{undo.data.removed} {undo.data.removed === 1 ? 'transaction' : 'transactions'} removed. You can import the same file again.</p>}
      {!report.undone_at && <div className="statement-undo">
      {confirming ? <section aria-label="Confirm undo import">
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
      </section> : <>
        <button type="button" className="btn-danger" disabled={detail.isError} onClick={() => setConfirming(true)}>Undo import</button>
        <p className="finance-muted">Requires confirmation. Edited or linked transactions can block undo.</p>
      </>}
      </div>}
    </>}
  </section>;
}

export default function StatementImportHistory({ onClose, onUndone }: { onClose: () => void; onUndone: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Batch | null>(null);
  const [undoPending, setUndoPending] = useState(false);
  const reportTrigger = useRef<HTMLButtonElement | null>(null);
  const closeReport = () => {
    setSelected(null);
    reportTrigger.current?.focus();
  };
  const history = useQuery({
    queryKey: [...statementImportsKey, 'page', page],
    queryFn: async () => (await api.get<HistoryPage>(batchesPath, { params: { page } })).data,
  });

  return <section className="finance-panel statement-history" aria-label="Statement import history">
    <div className="finance-panel-heading statement-workspace-heading">
      <div>
        <p className="statement-kicker">Finance / Imports &amp; receipts</p>
        <h2 ref={heading} tabIndex={-1}>Import history</h2>
        <p className="finance-muted">See what each statement import added, skipped, or rejected.</p>
      </div>
      <CloseButton label="Close import history" onClick={onClose} />
    </div>
    <div className="statement-history-layout" data-report-open={!!selected}>
    <section className="statement-card statement-history-list" aria-labelledby="statement-history-list-heading">
      <h3 id="statement-history-list-heading">Saved imports</h3>
      {history.isPending && <p role="status">Loading import history…</p>}
      {history.isError && <ErrorMessage message={financeErrorMessage(history.error)} onRetry={() => { void history.refetch(); }} />}
      {history.data && (history.data.batches.length ? <div className="statement-table" tabIndex={0} role="region" aria-label="Scrollable import history">
        <table className="statement-history-table" role="table">
          <caption>Saved statement imports, newest first</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col">Account / format</th><th scope="col">Imported on</th><th scope="col">Original outcomes</th><th scope="col">Status</th><th scope="col">Report</th></tr></thead>
          <tbody role="rowgroup">{history.data.batches.map(batch => <tr key={batch.id} role="row" data-selected={selected?.id === batch.id}>
            <th scope="row" role="rowheader">{batch.account.name}<small>{batch.account.currency} · {batch.format}</small></th>
            <td role="cell"><time dateTime={batch.created_at}>{new Date(batch.created_at).toLocaleString()}</time></td>
            <td role="cell"><strong>{batch.imported} imported</strong><small>{batch.skipped} skipped · {batch.rejected} rejected</small></td>
            <td role="cell"><span className="statement-history-status" data-undone={!!batch.undone_at}>{batch.undone_at ? 'Undone' : 'Imported'}</span></td>
            <td role="cell"><button type="button" className="btn-secondary" disabled={undoPending} aria-expanded={selected?.id === batch.id}
              aria-controls={selected?.id === batch.id ? 'statement-history-report' : undefined} onClick={event => {
                if (selected?.id === batch.id) closeReport();
                else { reportTrigger.current = event.currentTarget; setSelected(batch); }
              }}>{selected?.id === batch.id ? 'Viewing report' : 'View report'}</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>{page === 1 ? 'No saved statement imports yet.' : 'No imports on this page.'}</p>)}
      {(page > 1 || history.data?.hasMore) && <div className="finance-actions">
        <button type="button" className="btn-secondary" disabled={page === 1 || undoPending}
          onClick={() => { setSelected(null); setPage(current => current - 1); }}>Previous imports</button>
        <button type="button" className="btn-secondary" disabled={!history.data?.hasMore || undoPending}
          onClick={() => { setSelected(null); setPage(current => current + 1); }}>Next imports</button>
      </div>}
    </section>
    {selected && <BatchDetails key={selected.id} batch={selected} onBack={closeReport} onUndone={onUndone} setUndoPending={setUndoPending} />}
    </div>
  </section>;
}
