import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { categoryGroup, debtCategories, spendingGroups, useBudgetCategoryGroup, type SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents, financialCurrencies } from '../utils/finance';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import ManualFinancialReview, { type ManualEntry } from './ManualFinancialReview';
import './BudgetPlanner.css';

const periods = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'quarterly', label: 'Quarterly' },
  { key: 'yearly', label: 'Yearly' },
] as const;
type Period = typeof periods[number]['key'];
type ReviewLine = {
  entry_type: 'income' | 'expense';
  category_key: string;
  category: string;
  planned: string | null;
  actual: string | null;
  spending_group: SpendingGroup | null;
};
type Totals = { planned: bigint | null; actual: bigint };
type Category = Totals & Pick<ReviewLine, 'category' | 'category_key' | 'spending_group'> & { recorded: boolean };
const debtKeys: ReadonlySet<string> = new Set(debtCategories);
const defaultGroup = (key: string) => debtKeys.has(key) ? 'debt' : null;
const groupFor = (row: Category) => row.spending_group ?? defaultGroup(row.category_key);
const emptyTotals = (): Totals => ({ planned: null, actual: 0n });
const reviewModes = [
  { key: 'manual', label: 'Manual report' },
  { key: 'automatic', label: 'Automatic figures' },
  { key: 'worksheets', label: 'Budget worksheets' },
] as const;

function add<T extends Totals>(target: T, source: Totals): T {
  if (source.planned !== null) target.planned = (target.planned ?? 0n) + source.planned;
  target.actual += source.actual;
  return target;
}

function reviewDates(value: string, period: Period) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const start = new Date(`${value}T00:00:00Z`);
  const dateString = (date: Date) => date.toISOString().slice(0, 10);
  if (!Number.isFinite(start.getTime()) || dateString(start) !== value) return null;
  if (period === 'weekly') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  else {
    const month = start.getUTCMonth();
    start.setUTCMonth(period === 'yearly' ? 0 : period === 'quarterly' ? month - month % 3 : month, 1);
  }
  const end = new Date(start);
  if (period === 'weekly') end.setUTCDate(end.getUTCDate() + 6);
  else end.setUTCMonth(end.getUTCMonth() + (period === 'yearly' ? 12 : period === 'quarterly' ? 3 : 1), 0);
  const first = dateString(start);
  const last = dateString(end);
  return /^\d{4}-\d{2}-\d{2}$/.test(first) && !first.startsWith('0000-') && /^\d{4}-\d{2}-\d{2}$/.test(last)
    ? { first, last } : null;
}

function collectCategories(lines: ReviewLine[]) {
  const income = new Map<string, Category>();
  const expenses = new Map<string, Category>();
  for (const line of lines) {
    const rows = line.entry_type === 'income' ? income : expenses;
    const category = rows.get(line.category_key) ?? {
      ...emptyTotals(), category_key: line.category_key, category: line.category || 'Uncategorized',
      spending_group: line.spending_group, recorded: false,
    };
    category.recorded ||= line.actual !== null;
    rows.set(line.category_key, add(category, {
      planned: line.planned === null ? null : financeCents(line.planned),
      actual: financeCents(line.actual ?? '0'),
    }));
  }
  return { income, expenses };
}

function copyEntries(lines: ReviewLine[]): ManualEntry[] {
  const { income, expenses } = collectCategories(lines);
  const entries = (rows: Map<string, Category>, type: ManualEntry['type']): ManualEntry[] =>
    [...rows.values()].filter(row => row.recorded).map(row => {
      const absolute = row.actual < 0n ? -row.actual : row.actual;
      return {
        type, category: row.category, group: type === 'expense' ? groupFor(row) : null,
        amount: `${row.actual < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`,
      };
    });
  return [...entries(income, 'income'), ...entries(expenses, 'expense')];
}

function ReviewTotals({ lines, currency }: { lines: ReviewLine[]; currency: string }) {
  const { income, expenses } = collectCategories(lines);
  const sum = (rows: Iterable<Category>) => [...rows].reduce(add, emptyTotals());
  const sorted = (rows: Map<string, Category>) => [...rows.values()].sort((a, b) => a.category.localeCompare(b.category));
  const expenseCategories = sorted(expenses);
  const incomeTotals = sum(income.values());
  const expenseTotals = sum(expenseCategories);
  const cashFlow = {
    planned: incomeTotals.planned === null && expenseTotals.planned === null
      ? null : (incomeTotals.planned ?? 0n) - (expenseTotals.planned ?? 0n),
    actual: incomeTotals.actual - expenseTotals.actual,
  };
  const money = (value: bigint) => financeMoneyFromCents(currency, value);
  const planned = (value: bigint | null) => value === null ? 'No plan' : `Planned ${money(value)}`;
  const classify = useBudgetCategoryGroup();

  const cards = (rows: Category[]) => <ul className="dashboard-card-list" role="list">
    {rows.map(row => <li key={row.category_key}>
      <strong className="dashboard-card-title">{row.category}</strong>
      <span className="dashboard-card-value">{money(row.actual)} actual · {planned(row.planned)}</span>
    </li>)}
  </ul>;
  return <>
    {!lines.length && <p>No saved plans or recorded transactions in this period and currency.</p>}
    <dl className="finance-metrics" aria-label="Financial review totals">
      {([['Income', incomeTotals], ['Spending', expenseTotals], ['Net cash flow', cashFlow]] as const).map(([label, total]) =>
        <div key={label}><dt>{label}</dt><dd><strong>{money(total.actual)}</strong><small>{planned(total.planned)}</small></dd></div>)}
    </dl>
    {expenseTotals.planned !== null && <p>{expenseTotals.actual > expenseTotals.planned
      ? `${money(expenseTotals.actual - expenseTotals.planned)} over the spending plan`
      : `${money(expenseTotals.planned - expenseTotals.actual)} left in the spending plan`}</p>}
    {!!income.size && <details><summary>Income categories</summary>{cards(sorted(income))}</details>}
    <h3>Spending by group</h3>
    {[...spendingGroups, { key: null, label: 'Unclassified' }].map(group => {
      const rows = expenseCategories.filter(row => groupFor(row) === group.key);
      const totals = sum(rows);
      return <details key={group.label}>
        <summary><strong>{group.label}</strong> · {money(totals.actual)} actual · {planned(totals.planned)}</summary>
        {rows.length ? cards(rows) : <p>No categories in this group for this period and currency.</p>}
      </details>;
    })}
    {!!expenseCategories.some(row => row.category_key) && <DetailPanel title="Spending groups" trigger="Group expense categories">{() => <>
      <p>Changes apply to this category in every period and currency. Default puts debt and loan payments and interest in Debt; other categories stay unclassified.</p>
      <ul className="dashboard-card-list" role="list">
        {expenseCategories.filter(row => row.category_key).map(row => <li key={row.category_key}>
          <label>{row.category} spending group <select value={row.spending_group ?? ''} disabled={classify.isPending}
            onChange={event => classify.mutate({ category: row.category, spending_group: categoryGroup(event.target.value) })}>
            <option value="">Default ({defaultGroup(row.category_key) ? 'Debt' : 'Unclassified'})</option>
            {spendingGroups.map(group => <option key={group.key} value={group.key}>{group.label}</option>)}
          </select></label>
        </li>)}
      </ul>
      {classify.isError && <p role="alert">{financeErrorMessage(classify.error)}</p>}
      {classify.isSuccess && <p role="status">Category group saved.</p>}
    </>}</DetailPanel>}
  </>;
}

export default function FinancialReview({ initialDate }: { initialDate: string }) {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const mode = reviewModes.find(item => item.key === params.get('review_mode'))?.key ?? 'manual';
  const period = periods.find(item => item.key === params.get('review_period'))?.key ?? 'monthly';
  const currency = financialCurrencies.find(code => code === params.get('review_currency')) ?? 'USD';
  const date = params.get('review_date') ?? initialDate;
  const bounds = reviewDates(date, period);
  const selection = { period, date: bounds?.first, currency };
  const options = {
    queryKey: ['budget-planner', 'review', selection],
    queryFn: async ({ signal }: { signal: AbortSignal }) => (await api.get<ReviewLine[]>('/budgets/review', { params: selection, signal })).data,
  };
  const review = useQuery({ ...options, enabled: bounds !== null && mode === 'automatic' });
  const set = (key: string, value: string) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set(key, value);
      return next;
    }, { replace: true });
  };
  return <section className="budget-planner financial-review" aria-labelledby="financial-review-title">
    <h2 id="financial-review-title">Financial Review</h2>
    <nav className="daily-actions" aria-label="Financial Review views">
      {reviewModes.map(item => <button key={item.key} type="button" className="btn-secondary"
        aria-pressed={mode === item.key} onClick={() => set('review_mode', item.key)}>{item.label}</button>)}
    </nav>
    {mode !== 'worksheets' && <>
    <div className="budget-planner-controls">
      <label>Review period <select value={period} onChange={event => set('review_period', event.target.value)}>
        {periods.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </select></label>
      <label>Day in the period <input type="date" value={date} onChange={event => set('review_date', event.target.value)} /></label>
      <label>Review currency <select value={currency} onChange={event => set('review_currency', event.target.value)}>
        {financialCurrencies.map(code => <option key={code}>{code}</option>)}
      </select></label>
    </div>
    {!bounds ? <p role="status">Choose a valid date to see the review.</p> : <>
      <p><time dateTime={bounds.first}>{bounds.first}</time> through <time dateTime={bounds.last}>{bounds.last}</time> · {currency}</p>
    </>}
    </>}
    {bounds && <div hidden={mode !== 'manual'}><ManualFinancialReview key={`${period}:${bounds.first}:${currency}`}
      active={mode === 'manual'} selection={{ ...selection, date: bounds.first }} copyFigures={async () => copyEntries(await client.fetchQuery(options))} />
    </div>}
    {bounds && mode === 'automatic' && <>
      {review.isLoading && <LoadingSpinner message="Loading financial review..." />}
      {review.error && <ErrorMessage message={review.data ? 'Could not refresh the review. Last loaded amounts are shown.' : financeErrorMessage(review.error)}
        onRetry={() => void review.refetch()} />}
      {review.data && <ReviewTotals lines={review.data} currency={currency} />}
      <details>
        <summary>What’s included?</summary>
        <p>Each recorded income or expense is counted once in this currency, even when it appears in more than one worksheet. Refunds reduce spending.
          Transfers, account balances, holdings, and recurring budget limits are not counted as income or spending.</p>
        <p>Weeks run Monday to Sunday and use weekly plans. Monthly, quarterly, and yearly reviews use monthly plans.
          A category belongs to only one group. Net cash flow is income minus spending, not your bank balance.</p>
      </details>
    </>}
  </section>;
}
