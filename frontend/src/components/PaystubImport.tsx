import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoney, financeMoneyFromCents } from '../utils/finance';
import { downloadBlob } from '../utils/exportUtils';
import ErrorMessage from './ErrorMessage';

type Summary = {
  pay_date: string;
  gross: string;
  taxes: string;
  net: string;
  deductions: { label: string; amount: string }[];
  deposits: { suffix: string; amount: string }[];
  items?: { kind: keyof typeof itemLabels; label: string; amount: string }[];
};
type SavedPaystub = Summary & { id: string };
type DepositMatch = {
  index: number;
  linked_id: string | null;
  candidates: { id: string; date: string; description: string | null; account_name: string | null }[];
};
const path = '/transactions-import/paystubs';
const key = ['paystub-imports'];
const usd = (amount: string) => financeMoney('USD', amount);
const itemLabels = {
  earnings: 'Earnings detail', tax: 'Tax detail', deduction: 'Deduction / adjustment detail',
  employee_contribution: 'Employee contribution', employer_contribution: 'Employer contribution',
};
const totals = [
  ['gross', 'Gross pay'], ['taxes', 'Taxes withheld'], ['net', 'Net pay'],
] as const;

export function payrollCsv(paystubs: SavedPaystub[]) {
  const rows = paystubs.flatMap(item => {
    const row = (type: string, label: string, amount: string, ending = '') =>
      [item.id, item.pay_date, 'USD', type, /^[\s]*[=+\-@]|^[\t\r\n]/.test(label) ? `'${label}` : label, amount, ending];
    return [
      ...totals.map(([key, label]) => row('Paystub total', label, item[key])),
      ...item.deductions.map(({ label, amount }) => row('Deduction subtotal', label, amount)),
      ...(item.items ?? []).map(({ kind, label, amount }) => row(itemLabels[kind], label, amount)),
      ...item.deposits.map(({ suffix, amount }) => row('Direct deposit', 'Net deposit', amount, suffix)),
    ];
  });
  return [['Paystub ID', 'Pay date', 'Currency', 'Type', 'Description', 'Amount', 'Account ending'], ...rows]
    .map(row => row.map(value => `"${value.replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

function PayDetails({ summary }: { summary: Summary }) {
  const items = summary.items ?? [];
  const otherDetails = items.filter(item => item.kind !== 'employee_contribution' && item.kind !== 'employer_contribution');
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
    {otherDetails.length > 0 && <ul>
      {otherDetails.map((item, index) => <li key={index}>{itemLabels[item.kind]}: {item.label} · {usd(item.amount)}</li>)}
    </ul>}
    {(['employee_contribution', 'employer_contribution'] as const).map(kind => {
      const contributions = items.filter(item => item.kind === kind);
      return contributions.length > 0 && <div key={kind}>
        <h4>{itemLabels[kind]}s</h4>
        <ul>{contributions.map((item, index) => <li key={index}>{item.label} · {usd(item.amount)}</li>)}</ul>
      </div>;
    })}
    {!items.length && <p className="finance-muted">No itemized payroll details were read. For older saved entries, preview and save the original PDF again to pick up any supported details.</p>}
  </>;
}

function DepositMatches({ item }: { item: SavedPaystub }) {
  const client = useQueryClient();
  const url = `${path}/${item.id}/deposits`;
  const queryKey = [...key, item.id, 'deposits'];
  const matches = useQuery({ queryKey, queryFn: () => api.get<DepositMatch[]>(url).then(result => result.data) });
  const save = useMutation({
    mutationFn: ({ index, id }: { index: number; id: string | null }) => api.put(`${url}/${index}`, { transaction_id: id }),
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  return <section aria-label="Match bank deposits">
    <h4>Match bank deposits</h4>
    <p>Link existing USD income transactions with the same amount within three days of payday. This never adds or edits a transaction.</p>
    {matches.isPending && <p role="status">Finding matching deposits…</p>}
    {matches.error && <ErrorMessage message={financeErrorMessage(matches.error)} onRetry={() => void matches.refetch()} />}
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {matches.data?.map(({ index, linked_id, candidates }) => {
      const deposit = item.deposits[index];
      if (!deposit) return null;
      return <div key={index}>
        <label>{usd(deposit.amount)} to account ending {deposit.suffix}{' '}
          <select value={linked_id ?? ''} disabled={save.isPending || !candidates.length}
            onChange={event => save.mutate({ index, id: event.target.value || null })}>
            <option value="">{candidates.length ? 'Not linked' : 'No matching transaction'}</option>
            {candidates.map(candidate => <option key={candidate.id} value={candidate.id}>
              {candidate.date} · {candidate.description || 'Income deposit'}{candidate.account_name ? ` · ${candidate.account_name}` : ''}
              {candidate.id === linked_id ? ' (linked)' : ''}
            </option>)}
          </select>
        </label>
      </div>;
    })}
  </section>;
}

function SavedPaystubDetails({ item }: { item: SavedPaystub }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{item.pay_date} · Net pay {usd(item.net)}</summary>
    <PayDetails summary={item} />
    {open && item.deposits.length > 0 && <DepositMatches item={item} />}
  </details>;
}

type PaystubProps = { onBack: () => void; onClose: () => void; reportingDate?: never } |
  { reportingDate: string; onBack?: never; onClose?: never };

export default function PaystubImport({ onBack, onClose, reportingDate }: PaystubProps) {
  const [file, setFile] = useState<File | null>(null);
  const client = useQueryClient();
  const [year, setYear] = useState(reportingDate?.slice(0, 4));
  const [yearInput, setYearInput] = useState(year);
  const history = useQuery({
    queryKey: year ? [...key, { year }] : key,
    queryFn: async () => (await api.get<SavedPaystub[]>(path, { params: year ? { year } : undefined })).data,
  });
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
    <div className="finance-panel-heading"><h2>{reportingDate ? 'Payroll' : 'Import paystub'}</h2>
      {onBack && <button type="button" className="btn-secondary" disabled={busy} onClick={onBack}>Back to statement import</button>}
      {onClose && <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Close import</button>}
    </div>
    {reportingDate && <>
      <form className="finance-actions" onSubmit={event => { event.preventDefault(); setYear(yearInput); }}>
        <label htmlFor="payroll-year">Pay year</label>
        <input id="payroll-year" type="number" min="1900" max="9998" required value={yearInput ?? ''}
          onChange={event => setYearInput(event.target.value)} />
        <button className="btn-secondary" type="submit">Show year</button>
        <button className="btn-secondary" type="button" disabled={!history.data?.length} onClick={() => {
          if (history.data?.length) downloadBlob(new Blob([payrollCsv(history.data)], { type: 'text/csv;charset=utf-8;' }), `payroll-${year}.csv`);
        }}>Download payroll CSV</button>
      </form>
      {!!history.data?.length && <dl className="finance-metrics" aria-label={`${year} payroll totals`}>
        {totals.map(([field, label]) => <div key={field}><dt>{label}{field === 'net' ? ' (per paystub)' : ''}</dt>
          <dd>{financeMoneyFromCents('USD', history.data.reduce((sum, item) => sum + financeCents(item[field]), 0n))}</dd></div>)}
      </dl>}
      <p className="finance-muted">Totals cover saved paystubs for {year}. Net pay is reported on the paystub; linked bank deposits verify receipt. CSV totals and itemized rows are separate to avoid counting the same amounts twice.</p>
    </>}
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
    {history.isSuccess && (!history.data.length ? <p>No saved paystubs.</p> : history.data.map(item => <SavedPaystubDetails key={item.id} item={item} />))}
  </section>;
}
