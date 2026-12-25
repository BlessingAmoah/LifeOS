import { useCallback, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoney, financeMoneyFromCents } from '../utils/finance';
import { downloadBlob } from '../utils/exportUtils';
import ErrorMessage from './ErrorMessage';
import FinanceRecordCard from './FinanceRecordCard';
import ShortHelp from './ShortHelp';
import DetailPanel from './DetailPanel';
import { useHistoryYear } from '../hooks/useHistoryYear';

type PayAmounts = {
  gross: string;
  taxes: string;
  net: string;
  deductions: { label: string; amount: string }[];
  items?: { kind: keyof typeof itemLabels; label: string; amount: string }[];
};
type Summary = PayAmounts & {
  pay_date: string;
  deposits: { suffix: string; amount: string }[];
  ytd?: PayAmounts;
};
type SavedPaystub = Summary & { id: string; linked_deposits?: number; matched_accounts?: number };
type AccountMatch = { account_match_count: number; matched_account: string | null };
type DepositMatch = AccountMatch & {
  index: number;
  linked_id: string | null;
  candidates: { id: string; date: string; description: string | null; account_name: string | null }[];
};
const path = '/transactions-import/paystubs';
const key = ['paystub-imports'];
const yearsKey = [...key, 'years'];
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
    const amountRows = (amounts: PayAmounts, prefix: string) => [
      ...totals.map(([key, label]) => row(`${prefix}Paystub total`, label, amounts[key])),
      ...amounts.deductions.map(({ label, amount }) => row(`${prefix}Deduction subtotal`, label, amount)),
      ...(amounts.items ?? []).map(({ kind, label, amount }) => row(`${prefix}${itemLabels[kind]}`, label, amount)),
    ];
    return [
      ...amountRows(item, ''),
      ...(item.ytd ? amountRows(item.ytd, 'YTD ') : []),
      ...item.deposits.map(({ suffix, amount }) => row('Direct deposit', 'Net deposit', amount, suffix)),
    ];
  });
  return [['Paystub ID', 'Pay date', 'Currency', 'Type', 'Description', 'Amount', 'Account ending'], ...rows]
    .map(row => row.map(value => `"${value.replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

function PayTotals({ summary }: { summary: Summary }) {
  const periods = [
    { label: 'Current pay period', amounts: summary, current: true },
    { label: 'Reported year to date', amounts: summary.ytd, current: false },
  ];
  return <>
    <p className="finance-muted">Paystub totals as of <time dateTime={summary.pay_date}>{summary.pay_date}</time></p>
    <div className="payroll-periods">
      {periods.map(({ label, amounts, current }) => <section key={label} className="payroll-period" data-current={current} aria-label={label}>
        <p className="payroll-period-title">{label}</p>
        {amounts ? <dl>
          <div><dt>Gross pay</dt><dd>{usd(amounts.gross)}</dd></div>
          <div className="payroll-net"><dt>Net pay</dt><dd>{usd(amounts.net)}</dd></div>
          <div><dt>Taxes withheld</dt><dd>{usd(amounts.taxes)}</dd></div>
          {amounts.deductions.length > 0 && <div><dt>Reported deduction subtotals</dt>
            <dd>{financeMoneyFromCents('USD', amounts.deductions.reduce((total, item) => total + financeCents(item.amount), 0n))}</dd></div>}
        </dl> : <p className="finance-muted">Not available. Preview and save the original PDF again to add year-to-date amounts.</p>}
      </section>)}
    </div>
  </>;
}

function PayLineCards({ lines }: { lines: { label: string; caption: string; amount: string }[] }) {
  return <ul className="dashboard-card-list" role="list">
    {lines.map(({ label, caption, amount }, index) => <li key={index}>
      <strong className="dashboard-card-title">{label}</strong>
      <small>{caption}</small>
      <span className="dashboard-card-value">{usd(amount)}</span>
    </li>)}
  </ul>;
}

function PayAmountDetails({ amounts }: { amounts: PayAmounts }) {
  const lines = [
    ...amounts.deductions.map(({ label, amount }) => ({ label, amount, caption: 'Deduction subtotal' })),
    ...(amounts.items ?? []).map(({ kind, label, amount }) => ({ label, amount, caption: itemLabels[kind] })),
  ];
  return lines.length ? <PayLineCards lines={lines} />
    : <p className="finance-muted">No itemized payroll details are available for this period.</p>;
}

function accountMatchLabel({ matched_account, account_match_count }: AccountMatch) {
  if (matched_account) return `Bank account: ${matched_account}`;
  if (account_match_count > 1) return 'Multiple active USD accounts share this ending';
  return 'No active USD checking or savings account with this ending';
}

function accountMatchHint({ account_match_count }: AccountMatch) {
  return account_match_count > 1 ? 'Check for duplicate account endings in Finance → Accounts.'
    : account_match_count === 0 ? 'Add or check the last four digits on your active bank account in Finance → Accounts.'
    : '';
}

function MatchingHelp() {
  return <DetailPanel title="How payroll deposit matching works" trigger="How matching works">{() =>
    <p>LifeOS uses the last four digits to find one active USD checking or savings account. It only auto-links one
      recorded income deposit with the exact amount in that account within three days before or after payday.
      It never adds a transaction or replaces an existing link.</p>
  }</DetailPanel>;
}

function PayDetails({ summary }: { summary: Summary }) {
  return <>
    <h4>Current pay period details</h4>
    <PayAmountDetails amounts={summary} />
    {summary.ytd && <>
      <h4>Year-to-date details</h4>
      <PayAmountDetails amounts={summary.ytd} />
    </>}
  </>;
}

function DepositMatches({ item }: { item: SavedPaystub }) {
  const client = useQueryClient();
  const url = `${path}/${item.id}/deposits`;
  const queryKey = [...key, item.id, 'deposits'];
  const matches = useQuery({ queryKey, queryFn: () => api.get<DepositMatch[]>(url).then(result => result.data) });
  const save = useMutation({
    mutationFn: ({ index, id }: { index: number; id: string | null }) => api.put(`${url}/${index}`, { transaction_id: id }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const autoMatch = useMutation({
    mutationFn: () => api.post<{ auto_linked_deposits: number }>(url).then(result => result.data),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const busy = save.isPending || autoMatch.isPending || matches.isFetching || matches.isError;
  return <section aria-label="Match bank deposits">
    <h4>Match bank deposits</h4>
    {matches.isPending && <p role="status">Finding matching deposits…</p>}
    {matches.error && <ErrorMessage message={matches.data
      ? 'Could not refresh deposit links. Showing previous matches. Retry before editing.'
      : financeErrorMessage(matches.error)} onRetry={() => void matches.refetch()} retrying={matches.isFetching} />}
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {autoMatch.error && <ErrorMessage message={financeErrorMessage(autoMatch.error)} />}
    {matches.data?.some(row => !row.linked_id) && <button type="button" className="btn-secondary" disabled={busy}
      onClick={() => autoMatch.mutate()}>{autoMatch.isPending ? 'Checking deposits…' : 'Check for new matches'}</button>}
    {autoMatch.isSuccess && <p role="status">{autoMatch.data.auto_linked_deposits > 0
      ? `${autoMatch.data.auto_linked_deposits} ${autoMatch.data.auto_linked_deposits === 1 ? 'deposit' : 'deposits'} linked.`
      : 'No new unambiguous deposits found.'}</p>}
    {matches.data?.map(({ index, linked_id, candidates, ...account }) => {
      const deposit = item.deposits[index];
      if (!deposit) return null;
      return <div key={index}>
        <p>{accountMatchLabel(account)} · <strong>{linked_id ? 'Transaction linked' : 'Transaction not linked'}</strong></p>
        {accountMatchHint(account) && <p className="finance-muted">{accountMatchHint(account)}</p>}
        {!linked_id && candidates.length > 1 && <p className="finance-muted">Compare the candidates below before linking a transaction.</p>}
        {!linked_id && account.matched_account && !candidates.length &&
          <p>Your paystub is saved. Import or record the bank deposit, then check for new matches.</p>}
        <label>{usd(deposit.amount)} to account ending {deposit.suffix}{' '}
          <select value={linked_id ?? ''} disabled={busy || !candidates.length}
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
    <MatchingHelp />
  </section>;
}

function SavedPaystubDetails({ item }: { item: SavedPaystub }) {
  const total = item.deposits.length;
  const linked = item.linked_deposits;
  const linkStatus = total === 0 ? 'No direct deposits' : linked === undefined ? 'Transaction links unavailable'
    : `Transactions linked: ${linked} of ${total}`;
  return <FinanceRecordCard title={`Paystub: ${item.pay_date}`} panel
    summary={<><span>Reported net pay: {usd(item.net)}</span>
      {total > 0 && item.matched_accounts !== undefined && <span>Bank accounts matched: {item.matched_accounts} of {total} deposits</span>}
      <span className="finance-badge">{linkStatus}</span>
      <span className="finance-muted">{linked !== undefined && linked < total ? 'Review deposit matches' : 'View paystub details'}</span></>}>
    {() => <>
      {item.deposits.length > 0 && <DepositMatches item={item} />}
      <PayTotals summary={item} />
      <details><summary>Pay breakdown</summary><PayDetails summary={item} /></details>
    </>}
  </FinanceRecordCard>;
}

type PaystubProps = { onBack: () => void; onClose: () => void; reportingDate?: never; focusUpload?: never } |
  { reportingDate: string; focusUpload?: boolean; onBack?: never; onClose?: never };

export default function PaystubImport({ onBack, onClose, reportingDate, focusUpload }: PaystubProps) {
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const client = useQueryClient();
  const focusFile = useCallback((element: HTMLInputElement | null) => element?.focus(), []);
  const currentYear = reportingDate?.slice(0, 4);
  const historyYear = useHistoryYear();
  const [selectedYear, setYear] = useState<string>();
  const years = useQuery({
    queryKey: yearsKey,
    queryFn: async () => (await api.get<number[]>(`${path}/years`)).data,
    enabled: Boolean(currentYear),
  });
  const year = selectedYear ?? (currentYear && historyYear?.year ? String(historyYear.year) : currentYear);
  const yearOptions = [...new Set([currentYear, currentYear ? String(Number(currentYear) + 1) : undefined, year, ...(years.data ?? []).map(String)])]
    .filter((value): value is string => value !== undefined).sort((a, b) => Number(b) - Number(a));
  const history = useQuery({
    queryKey: year ? [...key, { year }] : key,
    queryFn: async () => (await api.get<SavedPaystub[]>(path, { params: year ? { year } : undefined })).data,
  });
  const latest = history.data?.[0];
  const upload = <T,>(stage: 'preview' | 'import', source: File) => {
    const body = new FormData();
    body.append('file', source);
    return api.post<T>(`${path}/${stage}`, body, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then(result => result.data);
  };
  const preview = useMutation({ mutationFn: (source: File) => upload<Summary & { deposit_accounts: AccountMatch[] }>('preview', source) });
  const save = useMutation({
    mutationFn: (source: File) => upload<SavedPaystub & { auto_linked_deposits: number }>('import', source),
    onSuccess: item => {
      if (currentYear) setYear(item.pay_date.slice(0, 4));
      return client.invalidateQueries({ queryKey: key });
    },
  });
  const busy = preview.isPending || save.isPending;
  const selectFile = (files: FileList | null) => {
    if (busy) return;
    const source = files?.item(0);
    const valid = files?.length === 1 && source && (source.type === 'application/pdf' || /\.pdf$/i.test(source.name));
    setFile(valid ? source : null);
    setFileError(files?.length && !valid ? 'Choose or drop one USD paystub PDF.' : '');
    preview.reset();
    save.reset();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (file && !busy) preview.mutate(file);
  };
  return <section className="finance-panel payroll-workspace" aria-label="Paystub import">
    <div className="finance-panel-heading finance-intake-heading">
      <div>
        {reportingDate && <p className="finance-intake-kicker">Finance / Imports &amp; Receipts</p>}
        <h2>{reportingDate ? 'Payroll' : 'Import paystub'}</h2>
        {reportingDate && <p className="finance-muted payroll-heading-copy">Review current pay and reported year-to-date amounts from saved paystubs.</p>}
      </div>
      {reportingDate && <div className="finance-actions payroll-controls">
        <label htmlFor="payroll-year">Pay year</label>
        <select id="payroll-year" value={year} onChange={event => setYear(event.target.value)}>
          {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
        <button className="btn-secondary" type="button" disabled={!history.isSuccess || !history.data.length} onClick={() => {
          if (history.data?.length) downloadBlob(new Blob([payrollCsv(history.data)], { type: 'text/csv;charset=utf-8;' }), `payroll-${year}.csv`);
        }}>Download payroll CSV</button>
      </div>}
      {onBack && <button type="button" className="btn-secondary" disabled={busy} onClick={onBack}>Back to statement import</button>}
      {onClose && <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Close import</button>}
    </div>
    <div className="payroll-layout" data-full={!!reportingDate}>
    <section className="finance-intake-card payroll-upload" aria-label="Upload a paystub">
    {reportingDate && <h3>Import paystub</h3>}
    <form className="financial-form" onSubmit={submit}>
      <div className="section-help paystub-upload">
        <label className="paystub-drop-zone" onDragOver={event => {
          event.preventDefault();
          event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
        }} onDrop={event => {
          event.preventDefault();
          selectFile(event.dataTransfer.files);
        }}>
          <strong>Choose paystub PDF</strong>
          <span>USD only · or drop it here</span>
          <input ref={focusUpload ? focusFile : undefined} type="file" accept=".pdf,application/pdf"
            aria-label="USD paystub PDF" aria-describedby="paystub-upload-note paystub-file-name" aria-invalid={Boolean(fileError)}
            disabled={busy} onChange={event => {
              selectFile(event.currentTarget.files);
              event.currentTarget.value = '';
            }} />
        </label>
        <ShortHelp term="what is saved from a paystub">The PDF is not saved. LifeOS stores current and year-to-date amounts and masked deposit endings. Saving can link unambiguous deposits already recorded in your matched accounts. Taxes are not deducted again.</ShortHelp>
      </div>
      <span id="paystub-file-name" className="paystub-file-name" role="status">{file?.name}</span>
      {fileError && <ErrorMessage message={fileError} />}
      <small id="paystub-upload-note" className="finance-muted">No transactions are created.</small>
      <button type="submit" className="btn-primary" disabled={busy || !file}>{preview.isPending ? 'Reading…' : 'Preview paystub'}</button>
    </form>
    {preview.error && <ErrorMessage message={financeErrorMessage(preview.error)} />}
    {preview.data && <section aria-label="Paystub preview">
      <h3>Pay date: {preview.data.pay_date}</h3>
      <p>Reported net pay: <strong>{usd(preview.data.net)}</strong></p>
      {preview.data.deposits.length > 0 && <>
        <PayLineCards lines={preview.data.deposits.map(({ suffix, amount }, index) => {
          const account = preview.data?.deposit_accounts[index];
          return { label: `Account ending ${suffix}`, amount,
            caption: account ? [accountMatchLabel(account), 'Transaction links checked on save', accountMatchHint(account)].filter(Boolean).join(' · ')
              : 'Bank account check unavailable' };
        })} />
        <MatchingHelp />
      </>}
      <button type="button" className="btn-primary" disabled={busy || save.isSuccess} onClick={() => { if (file) save.mutate(file); }}>
        {save.isPending ? 'Saving…' : 'Save paystub details'}
      </button>
      {save.isSuccess && <p role="status">Paystub saved. {save.data.auto_linked_deposits > 0
        ? `${save.data.auto_linked_deposits} of ${save.data.deposits.length} deposits automatically linked. `
        : save.data.deposits.length > 0 ? 'No deposits were automatically linked. Open the saved paystub to review matches. ' : ''}
        No transactions were added.</p>}
      {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
      <details><summary>Pay breakdown</summary><PayTotals summary={preview.data} /><PayDetails summary={preview.data} /></details>
    </section>}
    </section>
    <div className="payroll-records">
    {reportingDate && <>
      {years.isError && <ErrorMessage message="Could not load other payroll years." onRetry={() => void years.refetch()} />}
      {history.isFetching && <p role="status">Loading {year} paystubs…</p>}
      {latest && history.isSuccess && <section className="finance-intake-card payroll-latest" aria-label={`Latest paystub for ${year}`}>
        <div className="finance-intake-card-heading"><h3>Latest saved paystub</h3><span className="finance-badge">USD</span></div>
        <PayTotals summary={latest} />
        <details><summary>About year-to-date totals</summary>
          <p>Figures are from the latest saved paystub for {year}. Year-to-date amounts are reported by payroll, not added across paystubs or employers. CSV YTD rows are cumulative snapshots; do not sum them across pay dates.</p>
        </details>
      </section>}
    </>}
    <section className="finance-intake-card payroll-history" aria-labelledby="payroll-history-heading">
    <h3 id="payroll-history-heading">Saved paystubs</h3>
    {!currentYear && history.isLoading && <p role="status">Loading paystubs…</p>}
    {history.error && <ErrorMessage message={history.isRefetchError
      ? 'Could not refresh payroll. Retry to see current paystubs and deposit links.'
      : financeErrorMessage(history.error)} onRetry={() => void history.refetch()} retrying={history.isFetching} />}
    {history.isSuccess && (!history.data.length ? <p>{year ? `No saved paystubs for ${year}. Choose another year or upload a paystub.` : 'No saved paystubs.'}</p> :
      <ul className="dashboard-card-list" role="list">
        {history.data.map(item => <li key={item.id} className="dashboard-card-action"><SavedPaystubDetails item={item} /></li>)}
      </ul>)}
    </section>
    </div>
    </div>
  </section>;
}
