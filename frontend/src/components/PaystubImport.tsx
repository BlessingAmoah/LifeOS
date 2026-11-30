import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import ErrorMessage from './ErrorMessage';

type Summary = {
  pay_date: string;
  gross: string;
  taxes: string;
  net: string;
  deductions: { label: string; amount: string }[];
  deposits: { suffix: string; amount: string }[];
};
type SavedPaystub = Summary & { id: string };
const path = '/transactions-import/paystubs';
const key = ['paystub-imports'];
const usd = (amount: string) => financeMoney('USD', amount);

function PayDetails({ summary }: { summary: Summary }) {
  return <>
    <dl className="finance-metrics">
      <div><dt>Gross pay</dt><dd>{usd(summary.gross)}</dd></div>
      <div><dt>Taxes withheld</dt><dd>{usd(summary.taxes)}</dd></div>
      <div><dt>Net pay</dt><dd>{usd(summary.net)}</dd></div>
    </dl>
    <ul>
      {summary.deductions.map(item => <li key={item.label}>{item.label} deduction: {usd(item.amount)}</li>)}
      {summary.deposits.map((deposit, i) => <li key={i}>Deposit to account ending {deposit.suffix}: {usd(deposit.amount)}</li>)}
    </ul>
  </>;
}

export default function PaystubImport({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const client = useQueryClient();
  const history = useQuery({ queryKey: key, queryFn: async () => (await api.get<SavedPaystub[]>(path)).data });
  const upload = <T,>(stage: 'preview' | 'import', source: File) => {
    const body = new FormData();
    body.append('file', source);
    return api.post<T>(`${path}/${stage}`, body, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then(result => result.data);
  };
  const preview = useMutation({ mutationFn: (source: File) => upload<Summary>('preview', source) });
  const save = useMutation({
    mutationFn: (source: File) => upload<SavedPaystub>('import', source),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const busy = preview.isPending || save.isPending;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (file && !busy) preview.mutate(file);
  };
  return <section className="finance-panel" aria-label="Paystub import">
    <div className="finance-panel-heading"><h2>Import paystub</h2>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onBack}>Back to statement import</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Close import</button>
    </div>
    <p>Preview a supported USD PDF paystub. Only current-period amounts and masked deposit endings are saved, not the PDF or year-to-date amounts.</p>
    <p>Cash flow uses the net deposits from your bank statement. Saving pay details does not create another deposit or deduct taxes again.</p>
    <form className="financial-form" onSubmit={submit}>
      <label htmlFor="paystub-pdf">Paystub PDF</label>
      <input id="paystub-pdf" type="file" accept=".pdf,application/pdf" disabled={busy} required onChange={event => {
        setFile(event.target.files?.[0] ?? null); preview.reset(); save.reset();
      }} />
      <button type="submit" className="btn-primary" disabled={busy || !file}>{preview.isPending ? 'Reading…' : 'Preview paystub'}</button>
    </form>
    {preview.error && <ErrorMessage message={financeErrorMessage(preview.error)} />}
    {preview.data && <section aria-label="Paystub preview">
      <h3>Pay date: {preview.data.pay_date}</h3>
      <PayDetails summary={preview.data} />
      <button type="button" className="btn-primary" disabled={busy || save.isSuccess} onClick={() => { if (file) save.mutate(file); }}>
        {save.isPending ? 'Saving…' : 'Save paystub details'}
      </button>
      {save.isSuccess && <p role="status">Paystub saved. No transactions were added.</p>}
      {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
    </section>}
    <h3>Saved paystubs</h3>
    {history.isLoading && <p role="status">Loading paystubs…</p>}
    {history.error && <ErrorMessage message={financeErrorMessage(history.error)} onRetry={() => void history.refetch()} />}
    {history.isSuccess && (!history.data.length ? <p>No saved paystubs.</p> : history.data.map(item => <details key={item.id}>
      <summary>{item.pay_date} · Net pay {usd(item.net)}</summary>
      <PayDetails summary={item} />
    </details>))}
  </section>;
}
