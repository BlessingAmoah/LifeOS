import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { financeAverageCents, financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import RecordDialog from './RecordDialog';
import ShortHelp from './ShortHelp';
import type { ReportFilters } from './BudgetWorkspace';

type Activity = { month: string; type: 'income' | 'expense'; amount: string };
type Amounts = Partial<Record<Activity['type'], bigint>>;
const columns = ['income', 'expense', 'net'] as const;
const pageSize = 12;
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthLabel = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));
const absolute = (value: bigint) => value < 0n ? -value : value;
const tone = (value: bigint) => value > 0n ? 'positive' : value < 0n ? 'negative' : undefined;
const netStatus = (value: bigint | undefined) => value === undefined ? 'No recorded activity'
  : value > 0n ? 'Surplus' : value < 0n ? 'Deficit' : 'Balanced';

export const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
export const monthKey = (index: number) => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}`;
const monthStart = (index: number) => `${monthKey(index)}-01`;
const monthEnd = (index: number) => {
  const year = Math.floor(index / 12), month = index % 12;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return `${monthKey(index)}-${[31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month]}`;
};

export function cashFlowDatePresets(today: string) {
  const current = monthIndex(today);
  const quarter = current - current % 3;
  return [
    { label: 'This month to date', start_date: monthStart(current), end_date: today },
    { label: 'Last month', start_date: monthStart(current - 1), end_date: monthEnd(current - 1) },
    { label: 'This quarter to date', start_date: monthStart(quarter), end_date: today },
    { label: 'Last quarter', start_date: monthStart(quarter - 3), end_date: monthEnd(quarter - 1) },
    { label: 'This year to date', start_date: `${today.slice(0, 4)}-01-01`, end_date: today },
  ];
}

export function reportMonthFilters(filters: ReportFilters, month: string): ReportFilters {
  const start = `${month}-01`, end = monthEnd(monthIndex(month));
  return {
    currency: filters.currency,
    start_date: filters.start_date > start ? filters.start_date : start,
    end_date: filters.end_date < end ? filters.end_date : end,
  };
}

export function MonthTransactions({ filters, type, categoryKey }: {
  filters: ReportFilters; type: Activity['type']; categoryKey?: string;
}) {
  const size = 25;
  const [offset, setOffset] = useState(0);
  const heading = useId();
  const params = { ...filters, type, category_key: categoryKey, limit: size, offset, view: 'page', scope: 'report' };
  const transactions = useQuery({
    queryKey: ['transactions', 'cash-flow-detail', params],
    queryFn: async ({ signal }) => (await api.get<{
      rows: { id: string; transaction_date: string; amount: string; description: string | null; category: string; refund_of_id: string | null }[];
      total: number;
    }>('/transactions', { params, signal })).data,
  });
  const title = type === 'income' ? 'Income transactions' : 'Expense and refund transactions';
  return <section className="finance-cash-month-transactions" aria-labelledby={heading}>
    <h4 id={heading}>{title}</h4>
    {transactions.isPending ? <LoadingSpinner message="Loading transactions..." />
      : transactions.isError ? <ErrorMessage message={financeErrorMessage(transactions.error)} onRetry={() => void transactions.refetch()} />
        : transactions.data.rows.length ? <table aria-label={title}>
          <thead><tr><th scope="col">Record</th><th scope="col">Amount</th></tr></thead>
          <tbody>{transactions.data.rows.map(row => <tr key={row.id}>
            <th scope="row">{row.description || row.category || 'Uncategorized'}
              <small>{row.refund_of_id ? 'Refund · ' : ''}<time dateTime={row.transaction_date}>{row.transaction_date}</time></small>
            </th>
            <td>{financeMoneyFromCents(filters.currency, financeCents(row.amount))}</td>
          </tr>)}</tbody>
        </table> : <p>No {type === 'income' ? 'income' : 'expense or refund'} transactions on this page.</p>}
    {transactions.isSuccess && (offset > 0 || transactions.data.total > size) &&
      <nav className="finance-cash-actions" aria-label={`${title} pages`}>
        <button type="button" className="btn-secondary" disabled={!offset} onClick={() => setOffset(offset - size)}>Previous</button>
        <span role="status">{transactions.data.rows.length ? `${offset + 1}–${Math.min(offset + size, transactions.data.total)} of ${transactions.data.total}` : 'No records on this page'}</span>
        <button type="button" className="btn-secondary" disabled={offset + size >= transactions.data.total}
          onClick={() => setOffset(offset + size)}>Next</button>
      </nav>}
  </section>;
}

export default function FinanceCashFlow({ activity, filters }: { activity: Activity[]; filters: ReportFilters }) {
  const id = useId();
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-finance-cash-flow-layout:${ownerId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!detail && trigger.current) {
      trigger.current.focus();
      trigger.current = null;
    }
  }, [detail]);

  const { currency, start_date, end_date } = filters;
  const first = monthIndex(start_date);
  const last = monthIndex(end_date);
  const count = last - first + 1;
  const start = first + page * pageSize;
  const end = Math.min(start + pageSize - 1, last);
  const rows = new Map<string, Amounts>();
  for (const item of activity) {
    if (item.month < start_date.slice(0, 7) || item.month > end_date.slice(0, 7)) continue;
    const row = rows.get(item.month) ?? {};
    row[item.type] = (row[item.type] ?? 0n) + financeCents(item.amount);
    rows.set(item.month, row);
  }
  const values = [...rows.values()].map(({ income, expense }) => ({ income, expense, net: (income ?? 0n) - (expense ?? 0n) }));
  const totals = columns.map(key => {
    const observed = values.flatMap(row => row[key] === undefined ? [] : [row[key]]);
    const sum = observed.reduce((total, value) => total + value, 0n);
    return { sum, average: financeAverageCents(sum, observed.length), count: observed.length };
  });
  const largest = values.reduce((max, row) => [row.income, row.expense].reduce<bigint>((peak, amount) =>
    amount !== undefined && absolute(amount) > peak ? absolute(amount) : peak, max), 0n);
  const money = (amount: bigint | undefined, signed = false) => amount === undefined ? '—'
    : `${signed && amount > 0n ? '+' : ''}${financeMoneyFromCents(currency, amount)}`;
  const monthValues = (month: string) => {
    const row = rows.get(month);
    return { ...row, net: row && (row.income ?? 0n) - (row.expense ?? 0n) };
  };
  const shown = Array.from({ length: end - start + 1 }, (_, index) => monthKey(start + index));
  const net = rows.size ? totals[2].sum : undefined;
  const detailFilters = detail ? reportMonthFilters(filters, detail) : null;

  return <section className="finance-cash-flow" aria-labelledby={`${id}-heading`}>
    <div className="section-help">
      <h3 id={`${id}-heading`}>Spending &amp; cash flow</h3>
      <ShortHelp term="cash flow calculations">Income minus expenses gives net cash flow. Refunds reduce expenses in the month they are recorded. Transfers and manual budget plans are excluded. Monthly averages skip missing amounts but count recorded zeros.</ShortHelp>
    </div>
    <dl className="finance-report-totals finance-cash-totals" aria-label="Cash flow period totals">
      <div data-tone={tone(net ?? 0n)}><dt>Net cash flow</dt><dd>{money(net, true)}</dd><small>{netStatus(net)}</small></div>
      <div><dt>Income</dt><dd>{money(rows.size ? totals[0].sum : undefined)}</dd></div>
      <div><dt>Expenses after refunds</dt><dd>{money(rows.size ? totals[1].sum : undefined)}</dd></div>
    </dl>
    <div className="finance-cash-heading">
      <h3>Monthly breakdown</h3>
      <div className="finance-cash-actions" role="group" aria-label="Month layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
          aria-pressed={mode === layout} onClick={() => { writeLocalWorkspace(layoutKey, mode); setLayout(mode); }}>
          {mode === 'list' ? 'List' : 'Grid'}
        </button>)}
      </div>
    </div>
    <p className="finance-muted">Bars compare the size of recorded amounts on one scale. Open a month to see the transactions behind it.</p>
    <div className="finance-cash-months" data-layout={layout}>
      {shown.map(month => {
        const row = monthValues(month);
        const title = monthLabel(month);
        return <article className="finance-cash-month" key={month} aria-label={title}>
          <div className="finance-cash-heading"><h4>{title}</h4><span className="finance-badge" data-tone={tone(row.net ?? 0n)}>{netStatus(row.net)}</span></div>
          {row.net === undefined ? <p className="finance-muted">No income or expense records in this range and currency.</p> : <>
            <dl className="finance-cash-metrics">
              {(['income', 'expense'] as const).map(key => {
                const amount = row[key];
                return <div key={key}><dt>{key === 'income' ? 'Income' : 'Expenses'}</dt><dd>{money(amount)}</dd>
                  {largest > 0n && amount !== undefined && <span className="finance-cash-bar" aria-hidden="true" data-kind={key}>
                    <span style={{ width: `${Number(absolute(amount) * 1000n / largest) / 10}%` }} />
                  </span>}
                </div>;
              })}
              <div><dt>Net cash flow</dt><dd data-tone={tone(row.net)}>{money(row.net, true)}</dd></div>
            </dl>
            <button type="button" className="btn-secondary" aria-label={`Review ${title}`} aria-haspopup="dialog"
              onClick={event => { trigger.current = event.currentTarget; setDetail(month); }}>Review month</button>
          </>}
        </article>;
      })}
    </div>
    {count > pageSize && <nav className="finance-cash-actions" aria-label="Cash flow months pages">
      <button type="button" className="btn-secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous months</button>
      <span role="status">{monthLabel(monthKey(start))}–{monthLabel(monthKey(end))}</span>
      <button type="button" className="btn-secondary" disabled={end === last} onClick={() => setPage(page + 1)}>Next months</button>
    </nav>}
    {rows.size > 0 && <details className="finance-cash-table">
      <summary>Totals and monthly averages</summary>
      <div className="budget-planner-scroll" role="region" aria-label="Cash flow totals and monthly averages" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Measure</th><th scope="col">Income</th><th scope="col">Expenses</th><th scope="col">Net cash flow</th></tr></thead>
          <tbody>
            <tr><th scope="row">Total</th>{totals.map(({ sum }, index) => <td key={columns[index]}>{money(sum)}</td>)}</tr>
            <tr><th scope="row">Monthly average</th>{totals.map(({ average, count: entries }, index) =>
              <td key={columns[index]}>{money(average)}{entries ? <small> · {entries} mo.</small> : null}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </details>}
    {detail && detailFilters && <RecordDialog title={monthLabel(detail)} focusTitle className="finance-cash-dialog"
      close={() => setDetail(null)}>
      <p>{currency} · {detailFilters.start_date} through {detailFilters.end_date} · <strong>{money(monthValues(detail).net, true)} net</strong></p>
      <button type="button" className="btn-secondary" onClick={() => setDetail(null)}>Close month details</button>
      <MonthTransactions filters={detailFilters} type="income" />
      <MonthTransactions filters={detailFilters} type="expense" />
    </RecordDialog>}
  </section>;
}
