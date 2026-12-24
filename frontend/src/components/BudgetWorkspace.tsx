import { useState, type ReactNode } from 'react';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { historyDateRange } from '../utils/history';
import { useQuery } from '@tanstack/react-query';
import { categoryGroup, debtCategories, expenseGroups, useBudgetCategoryGroup, type SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import api from '../services/api';
import { financeAverageCents, financeCents, financeErrorMessage, financeMoney, financeMoneyFromCents, financialCurrencies } from '../utils/finance';
import BudgetPlanner from './BudgetPlanner';
import ErrorMessage from './ErrorMessage';
import DetailPanel from './DetailPanel';
import LoadingSpinner from './LoadingSpinner';
import ShortHelp from './ShortHelp';
import type { Investment } from './InvestmentValuations';

export const budgetGroups = [
  { label: 'Planning', items: [{ id: 'planner', label: 'Budget planner' }, { id: 'limits', label: 'Recurring limits' }, { id: 'start', label: 'Start here' }] },
  { label: 'Reports', items: [{ id: 'cashflow', label: 'Spending & cash flow' }, { id: 'needs', label: 'Needs, wants & debt' }] },
  { label: 'Bills & obligations', items: [{ id: 'debt', label: 'Debt' }, { id: 'rent', label: 'Rent & utilities' },
    { id: 'car', label: 'Car maintenance' }, { id: 'tax', label: 'Tax Payments' }] },
  { label: 'Giving & support', items: [{ id: 'giving', label: 'Tithe & offering' }, { id: 'family', label: 'Family support' }, { id: 'loans', label: 'Money lent' }] },
  { label: 'Savings & investments', items: [{ id: 'savings', label: 'Savings' }, { id: 'investments', label: 'Contributions' },
    { id: 'ghana', label: 'Ghana investments' }, { id: 'portfolio', label: 'Personal portfolio' }] },
] as const;
export type BudgetView = typeof budgetGroups[number]['items'][number]['id'];
export const budgetViews = budgetGroups.flatMap<{ id: BudgetView }>(group => group.items);
type Destination = 'accounts' | 'transactions' | 'goals' | 'investments';
type Filters = { start_date: string; end_date: string; currency: string };
type Activity = {
  month: string;
  type: 'income' | 'expense';
  category_key: string;
  category: string;
  amount: string;
  spending_group: SpendingGroup | null;
};
type CategoryChoice = Pick<Activity, 'type' | 'category_key' | 'category'>;
type CategoryTotal = CategoryChoice & Pick<Activity, 'spending_group'> & { total: bigint };

const trackers = {
  debt: { title: 'Debt payments', keys: debtCategories, destination: 'accounts', link: 'Open debt accounts' },
  rent: { title: 'Rent & utilities', keys: ['rent', 'utilities', 'rent & utilities', 'rent and utilities', 'electricity', 'water', 'gas bill', 'internet'], destination: 'transactions', link: 'Open transactions' },
  car: { title: 'Car maintenance', keys: ['car maintenance', 'car maintainance', 'vehicle maintenance', 'auto maintenance', 'car repairs', 'auto repair'], destination: 'transactions', link: 'Open transactions' },
  tax: { title: 'Tax Payments', keys: ['tax payments', 'taxes', 'tax payment', 'estimated taxes', 'estimated tax payment'], destination: 'transactions', link: 'Open transactions' },
  giving: { title: 'Tithe & offering', keys: ['tithe', 'offering', 'giving', 'donation', 'donations'], destination: 'transactions', link: 'Open transactions' },
  family: { title: 'Family support', keys: ['family', 'family support'], destination: 'transactions', link: 'Open transactions' },
  loans: { title: 'Money lent & repaid', keys: ['money lent', 'loan given', 'loan repayment received', 'money repaid'], destination: 'transactions', link: 'Open transactions' },
  savings: { title: 'Savings contributions', keys: ['savings', 'savings contribution', 'emergency fund'], destination: 'goals', link: 'Open savings goals' },
  investments: { title: 'Investment contributions', keys: ['investment', 'investments', 'investment contribution', 'ghana investment'], destination: 'investments', link: 'Open investment holdings' },
} as const satisfies Record<string, { title: string; keys: readonly string[]; destination: Destination; link: string }>;
type TrackerView = keyof typeof trackers;
type ActivityView = 'cashflow' | 'needs' | TrackerView;

const drilldownSize = 25;

function Transactions({ category, filters, onClose }: { category: CategoryChoice; filters: Filters; onClose: () => void }) {
  const [offset, setOffset] = useState(0);
  const params = { ...filters, category_key: category.category_key, type: category.type, limit: drilldownSize, offset, view: 'page' };
  const transactions = useQuery({
    queryKey: ['transactions', 'budget-detail', params],
    queryFn: async ({ signal }) => (await api.get<{
      rows: { id: string; transaction_date: string; amount: string; description: string | null }[]; total: number;
    }>('/transactions', { params, signal })).data,
  });
  return <section className="budget-balance-panel" aria-label={`${category.category} transactions`}>
    <div className="budget-workspace-heading">
      <h4>{category.category} {category.type === 'expense' ? 'spending' : 'income'} transactions</h4>
      <button type="button" className="btn-secondary" onClick={onClose}>Close transaction details</button>
    </div>
    {transactions.isLoading && <LoadingSpinner message="Loading transactions..." />}
    {transactions.error && <ErrorMessage message={financeErrorMessage(transactions.error)} onRetry={() => void transactions.refetch()} />}
    {transactions.isSuccess && (!transactions.data.rows.length ? <p>No transactions on this page.</p> : <ul className="dashboard-card-list" role="list">
      {transactions.data.rows.map(row => <li key={row.id}>
        <strong className="dashboard-card-title">{row.description || category.category}</strong>
        <time dateTime={row.transaction_date}>{row.transaction_date}</time>
        <strong className="dashboard-card-value">{financeMoney(filters.currency, row.amount)}</strong></li>)}
    </ul>)}
    {transactions.isSuccess && transactions.data.total > drilldownSize && <nav aria-label="Budget transaction pages" className="budget-planner-controls">
      <button type="button" className="btn-secondary" disabled={!offset} onClick={() => setOffset(offset - drilldownSize)}>Previous</button>
      <span>{offset + 1}–{Math.min(offset + drilldownSize, transactions.data.total)} of {transactions.data.total}</span>
      <button type="button" className="btn-secondary" disabled={offset + drilldownSize >= transactions.data.total}
        onClick={() => setOffset(offset + drilldownSize)}>Next</button>
    </nav>}
  </section>;
}

export function CashFlow({ activity, currency }: { activity: Activity[]; currency: string }) {
  const rows = new Map<string, { income?: bigint; expense?: bigint }>();
  const field = (value: bigint | undefined) => value === undefined ? '—' : financeMoneyFromCents(currency, value);
  for (const item of activity) {
    const row = rows.get(item.month) ?? {};
    row[item.type] = (row[item.type] ?? 0n) + financeCents(item.amount);
    rows.set(item.month, row);
  }
  const months = [...rows.entries()].sort(([a], [b]) => a.localeCompare(b));
  const values = months.map(([month, { income, expense }]) => ({ month, income, expense, net: (income ?? 0n) - (expense ?? 0n) }));
  const totals = (key: 'income' | 'expense' | 'net') => {
    const observed = values.flatMap(row => row[key] === undefined ? [] : [row[key]]);
    const sum = observed.reduce((total, value) => total + value, 0n);
    return { sum, average: financeAverageCents(sum, observed.length), count: observed.length };
  };
  return <section aria-label="Spending and cash flow">
    <div className="section-help">
      <h4>Spending & cash flow</h4>
      <ShortHelp term="cash flow calculations">Income minus expenses gives net cash flow. Refunds reduce expenses. Transfers are excluded. Only months with activity are listed; averages skip blank amounts but count recorded zeros.</ShortHelp>
    </div>
    {!months.length ? <p>No income or expense transactions in this range and currency.</p> :
      <div className="budget-planner-scroll" role="region" aria-label="Cash flow by month" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Month</th><th scope="col">Income</th><th scope="col">Expenses</th><th scope="col">Net cash flow</th></tr></thead>
          <tbody>{values.map(row => <tr key={row.month}><th scope="row">{row.month}</th><td>{field(row.income)}</td>
            <td>{field(row.expense)}</td><td>{field(row.net)}</td></tr>)}</tbody>
          <tfoot>
            <tr className="budget-planner-subtotal"><th scope="row">Total</th>{(['income', 'expense', 'net'] as const).map(key =>
              <td key={key}>{field(totals(key).sum)}</td>)}</tr>
            <tr><th scope="row">Monthly average</th>{(['income', 'expense', 'net'] as const).map(key => {
              const { average, count } = totals(key);
              return <td key={key}>{field(average)}{count ? <small> · {count} mo.</small> : null}</td>;
            })}</tr>
          </tfoot>
        </table>
      </div>}
  </section>;
}

function BudgetActivity({ view, filters, openFinance }: {
  view: ActivityView; filters: Filters; openFinance: (view: Destination) => void;
}) {
  const [detail, setDetail] = useState<CategoryChoice | null>(null);
  const [customCategory, setCustomCategory] = useState('');
  const analysis = useQuery({
    queryKey: ['budget-activity', filters],
    queryFn: async ({ signal }) => (await api.get<Activity[]>('/budgets/report', { params: filters, signal })).data,
  });
  const classify = useBudgetCategoryGroup();
  if (analysis.isLoading) return <LoadingSpinner message="Loading spending activity..." />;
  if (analysis.error) return <ErrorMessage message={financeErrorMessage(analysis.error)} onRetry={() => void analysis.refetch()} />;
  if (!analysis.data) return null;
  if (view === 'cashflow') return <CashFlow activity={analysis.data} currency={filters.currency} />;

  const combined = new Map<string, CategoryTotal>();
  for (const item of analysis.data) {
    const key = `${item.type}:${item.category_key}`;
    const prior = combined.get(key);
    if (prior) prior.total += financeCents(item.amount);
    else combined.set(key, { ...item, total: financeCents(item.amount) });
  }
  const entries = [...combined.values()].sort((a, b) => a.category.localeCompare(b.category));
  const money = (value: bigint) => financeMoneyFromCents(filters.currency, value);
  const sum = (rows: CategoryTotal[]) => rows.reduce((total, category) => total + category.total, 0n);
  const expense = entries.filter(row => row.type === 'expense');
  const detailButton = (row: CategoryChoice) => <button type="button" className="btn-secondary"
    aria-label={`View ${row.category} ${row.type} transactions`} onClick={() => setDetail(row)}>View transactions</button>;
  const tracker = view === 'needs' ? null : trackers[view];
  const aliases = new Set<string>(tracker?.keys);
  const tracked = entries.filter(row => (view === 'loans' || row.type === 'expense') &&
    (aliases.has(row.category_key) || row.category_key === customCategory));
  return <>
    {tracker ? <section aria-label={tracker.title}>
      <div className="section-help">
        <h3>{tracker.title}</h3>
        <ShortHelp term={`${tracker.title} calculations`}>{view === 'loans'
          ? 'Shows recorded amounts lent and repaid, not balances owed by borrower.'
          : 'Refunds reduce expenses. Transfers are excluded.'}</ShortHelp>
      </div>
      <div className="budget-report-result" aria-live="polite">
        {!tracked.length ? <p>No matching activity in this range and currency.</p>
          : view === 'loans'
            ? <p><strong>Total lent:</strong> {money(sum(tracked.filter(row => row.type === 'expense')))}{' · '}
              <strong>Total repayments:</strong> {money(sum(tracked.filter(row => row.type === 'income')))}</p>
            : <p><strong>Total:</strong> {money(sum(tracked))}</p>}
      </div>
      {view === 'tax' && <p>If your salary is recorded after tax, do not enter payroll withholding again as an expense.</p>}
      {!!tracked.length && <ul className="dashboard-card-list" role="list">{tracked.map(row => <li key={`${row.type}:${row.category_key}`}>
        <strong className="dashboard-card-title">{row.category}{view === 'loans' && ` (${row.type === 'income' ? 'received' : 'outgoing'})`}</strong>
        <span className="dashboard-card-value">{money(row.total)}</span>{detailButton(row)}
      </li>)}</ul>}
      <div className="budget-planner-controls">
        <label>Also show a category <select value={customCategory} onChange={event => {
          setCustomCategory(event.target.value);
          setDetail(null);
        }}>
          <option value="">None</option>
          {[...new Map(entries.filter(row => (view === 'loans' || row.type === 'expense') && !aliases.has(row.category_key))
            .map(row => [row.category_key, row.category])).entries()].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <DetailPanel title={`${tracker.title} categories`} trigger="Matching categories">
          {() => <>
            {view === 'tax' && <p>Use Tax Payments for taxes paid separately so they match the planner row.</p>}
            <ul>{tracker.keys.map(key => <li key={key}>{key}</li>)}</ul>
          </>}
        </DetailPanel>
        <button type="button" className="btn-secondary" onClick={() => openFinance(tracker.destination)}>{tracker.link}</button>
      </div>
    </section> : <section aria-label="Needs, wants and debt">
      <div className="section-help">
        <h3>Needs, wants & debt</h3>
        <ShortHelp term="spending groups">Classification applies across all dates and currencies. Unclassified activity counts in total spending.</ShortHelp>
      </div>
      <dl className="finance-metrics">
        {expenseGroups.map(group => <div key={group.label}><dt>{group.label}</dt>
          <dd>{money(sum(expense.filter(row => row.spending_group === group.key)))}</dd></div>)}
        <div><dt>Total spending</dt><dd>{money(sum(expense))}</dd></div>
      </dl>
      {!expense.length ? <p>No expenses in this range and currency.</p> :
        <div className="budget-planner-scroll" role="region" aria-label="Expense categories" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Category</th><th scope="col">Net spending</th><th scope="col">Group</th><th scope="col">Details</th></tr></thead>
            <tbody>{expense.map(row => <tr key={row.category_key}><th scope="row">{row.category}</th><td>{money(row.total)}</td>
              <td>{row.category_key ? <select aria-label={`${row.category} spending group`} value={row.spending_group ?? ''}
                disabled={classify.isPending} onChange={event => {
                  classify.mutate({ category: row.category, spending_group: categoryGroup(event.target.value) });
                }}>
                {expenseGroups.map(group => <option key={group.label} value={group.key ?? ''}>{group.label}</option>)}
              </select> : 'Unclassified'}</td><td>{detailButton(row)}</td></tr>)}</tbody>
          </table>
        </div>}
      {classify.isError && <p role="alert">{financeErrorMessage(classify.error)}</p>}
      {classify.isSuccess && <p role="status">Category group saved.</p>}
    </section>}
    {detail && <Transactions category={detail} filters={filters} key={`${detail.type}:${detail.category_key}`} onClose={() => setDetail(null)} />}
  </>;
}

function Portfolio({ ghana, today, openFinance }: { ghana: boolean; today: string; openFinance: (view: Destination) => void }) {
  const investments = useQuery({
    queryKey: ['investments', 'all', today],
    queryFn: async () => (await api.get<Investment[]>('/investments')).data,
  });
  const rows = investments.data?.filter(item => !ghana || item.currency === 'GHS') ?? [];
  return <section aria-label={ghana ? 'Ghana investments' : 'Personal portfolio'}>
    <div className="section-help">
      <h3>{ghana ? 'Ghana investments' : 'Personal portfolio'}</h3>
      <ShortHelp term="portfolio scope">{ghana ? 'Shows holdings denominated in Ghanaian cedis (GHS), not holdings identified by country.'
        : 'Current recorded holdings and market values in their native currencies. These are balances, not budget income or contributions.'}</ShortHelp>
    </div>
    {investments.isLoading && <LoadingSpinner message="Loading holdings..." />}
    {investments.error && <ErrorMessage message={financeErrorMessage(investments.error)} onRetry={() => void investments.refetch()} />}
    {investments.isSuccess && (rows.length === 0 ? <p>No matching holdings recorded.</p> :
      <ul className="dashboard-card-list" role="list">{rows.map(item => <li key={item.id}>
        <strong className="dashboard-card-title">{item.name}</strong>{item.account_name}
        <span className="dashboard-card-value">{financeMoney(item.currency, item.market_value, 'Awaiting price')}
          {item.valuation_stale && ' (stale valuation)'}</span></li>)}</ul>)}
    <button type="button" className="btn-secondary" onClick={() => openFinance('investments')}>Manage investments</button>
  </section>;
}

export default function BudgetWorkspace({ today, openFinance, view, setView, children, plannerDisplay }: {
  today: string; openFinance: (view: Destination) => void; view: BudgetView; setView: (view: BudgetView) => void;
  children: ReactNode; plannerDisplay?: ReactNode;
}) {
  const year = useHistoryYear()?.year ?? null;
  const [filters, setFilters] = useState<{ year: number | null; range: Filters }>();
  const range = filters?.year === year ? filters.range : {
    ...(historyDateRange(year) ?? { start_date: `${today.slice(0, 4)}-01-01`, end_date: today }),
    currency: filters?.range.currency ?? 'USD',
  };
  const setRange = (next: Filters) => setFilters({ year, range: next });
  const validRange = range.start_date && range.end_date && range.start_date <= range.end_date;
  const report = view !== 'planner' && view !== 'limits' && view !== 'start' && view !== 'ghana' && view !== 'portfolio';

  return <section className="budget-workspace" aria-label="Budget workspace">
    <div hidden={view !== 'planner'}><BudgetPlanner initialDate={today} displayOptions={plannerDisplay} /></div>
    {view === 'limits' && children}
    {view === 'start' && <section aria-label="Getting started with budgets">
      <h3>Start with your current month</h3>
      <button type="button" className="btn-primary" onClick={() => setView('planner')}>Open budget planner</button>
      <ol className="dashboard-card-list">
        <li>Pick a currency and enter your planned income and expenses in the planner.</li>
        <li>Record transactions once. Actuals, cash flow, and expense trackers use the same records.</li>
        <li>Group spending under Needs, wants &amp; debt, and select linked cash accounts to reconcile statement balances.</li>
      </ol>
    </section>}
    {report && <div className="budget-planner budget-workspace-report">
      <DetailPanel title="Report scope" trigger={validRange
        ? `${range.start_date} – ${range.end_date} · ${range.currency}`
        : `Set report dates · ${range.currency}`}>
        {() => <div className="budget-planner-controls">
          <label>From <input type="date" value={range.start_date} onChange={e => setRange({ ...range, start_date: e.target.value })} /></label>
          <label>Through <input type="date" value={range.end_date} onChange={e => setRange({ ...range, end_date: e.target.value })} /></label>
          <label>Report currency <select value={range.currency} onChange={e => setRange({ ...range, currency: e.target.value })}>
            {financialCurrencies.map(code => <option key={code}>{code}</option>)}
          </select></label>
          {!validRange && <p role="status">Choose a valid date range to view this report.</p>}
        </div>}
      </DetailPanel>
      {validRange
        ? <BudgetActivity key={`${view}:${range.start_date}:${range.end_date}:${range.currency}`} view={view} filters={range} openFinance={openFinance} />
        : <p role="status">Choose a valid date range to view this report.</p>}
    </div>}
    {(view === 'ghana' || view === 'portfolio') && <Portfolio ghana={view === 'ghana'} today={today} openFinance={openFinance} />}
  </section>;
}
