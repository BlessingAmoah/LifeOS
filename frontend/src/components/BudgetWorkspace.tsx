import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { historyDateRange } from '../utils/history';
import { useQuery } from '@tanstack/react-query';
import { unclassifiedGroup, useBudgetCategoryGroup, useCreateSpendingGroup, useSpendingGroups, type SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import { useBudgetCategoryNames } from '../hooks/useBudgetCategoryNames';
import { budgetTrackerCategories as matching } from '../data/budgetCategories';
import api from '../services/api';
import { financeAverageCents, financeCents, financeErrorMessage, financeMoney, financeMoneyFromCents, financialCurrencies } from '../utils/finance';
import BudgetPlanner from './BudgetPlanner';
import MonthlyBudgetSheet, { type BudgetSheetField } from './MonthlyBudgetSheet';
import ErrorMessage from './ErrorMessage';
import DetailPanel from './DetailPanel';
import LoadingSpinner from './LoadingSpinner';
import ShortHelp from './ShortHelp';
import UsdReport from './UsdReport';
import { budgetTabs, workspacePeriods, type SavedBudgetView } from '../utils/budgetWorkspace';
import { BudgetExpenseTracker, BudgetTracker, type WorkspaceSelection } from './BudgetWorkspaceTracking';
import { BudgetCategoryView, SavedBudgetViewForm } from './BudgetWorkspaceViews';
import { BudgetWorkspaceColumns, workspaceApi } from './BudgetWorkspaceColumns';
import './BudgetWorkspaceTabs.css';
import './FinanceReports.css';

export const budgetGroups = [
  { label: 'Planning', items: [{ id: 'overview', label: 'Overview' }, { id: 'planner', label: 'Budget planner' },
    { id: 'income', label: 'Income' }, { id: 'limits', label: 'Recurring limits' }, { id: 'start', label: 'Start here' }] },
  { label: 'Reports', items: [{ id: 'cashflow', label: 'Spending & cash flow' }, { id: 'spending-groups', label: 'Needs, wants & debt' }] },
  { label: 'Investments', items: [{ id: 'ghana', label: 'Ghana investments' }, { id: 'portfolio', label: 'Personal portfolio' }] },
] as const;
export type BudgetView = typeof budgetGroups[number]['items'][number]['id'] | TrackerView | 'needs' | 'wants' | 'tithe' | 'custom';
export const sharedBudgetRoutes = ['needs', 'debt', 'family', 'savings', 'investments', 'car'] as const;
export const budgetViews = [...budgetGroups.flatMap<{ id: BudgetView }>(group => group.items),
  ...(['needs', 'wants', 'tithe', 'custom', 'debt', 'rent', 'car', 'tax', 'giving', 'family', 'loans', 'savings', 'investments'] as const).map(id => ({ id }))];
type Destination = 'accounts' | 'transactions' | 'goals' | 'investments';
export type ReportFilters = { start_date: string; end_date: string; currency: string };
type Filters = ReportFilters;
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
  debt: { title: 'Debt payments', keys: matching.debt, destination: 'accounts', link: 'Open debt accounts' },
  rent: { title: 'Rent & utilities', keys: matching.rent, destination: 'transactions', link: 'Open transactions' },
  car: { title: 'Car maintenance', keys: matching.car, destination: 'transactions', link: 'Open transactions' },
  tax: { title: 'Tax Payments', keys: matching.tax, destination: 'transactions', link: 'Open transactions' },
  giving: { title: 'Tithe & offering', keys: matching.giving, destination: 'transactions', link: 'Open transactions' },
  family: { title: 'Family support', keys: matching.family, destination: 'transactions', link: 'Open transactions' },
  loans: { title: 'Money lent & repaid', keys: matching.loans, destination: 'transactions', link: 'Open transactions' },
  savings: { title: 'Savings contributions', keys: matching.savings, destination: 'goals', link: 'Open savings goals' },
  investments: { title: 'Investment contributions', keys: matching.investments, destination: 'investments', link: 'Open investment activity' },
} as const satisfies Record<string, { title: string; keys: readonly string[]; destination: Destination; link: string }>;
type TrackerView = keyof typeof trackers;
type ActivityView = 'summary' | 'cashflow' | 'categories' | 'trends' | 'needs' | TrackerView;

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

function ReportCategoryBreakdown({ entries, kind, currency, renderDetails }: {
  entries: CategoryTotal[]; kind: Activity['type']; currency: string; renderDetails?: (entry: CategoryTotal) => ReactNode;
}) {
  const heading = kind === 'income' ? 'Income by category' : 'Expenses by category';
  const magnitude = (value: bigint) => value < 0n ? -value : value;
  const largest = entries.reduce((max, entry) => magnitude(entry.total) > max ? magnitude(entry.total) : max, 0n);
  return <section className="finance-report-breakdown" aria-label={heading}>
    <h4>{heading}</h4>
    {!entries.length ? <p className="finance-muted">No {kind === 'income' ? 'income' : 'expenses'} in this range.</p> :
      <table aria-label={heading}>
        <thead><tr><th scope="col">Category</th><th scope="col">Amount</th>
          {renderDetails && <th scope="col" aria-label="Transaction details" />}</tr></thead>
        <tbody>{[...entries].sort((a, b) => a.total === b.total ? a.category.localeCompare(b.category) : a.total > b.total ? -1 : 1)
          .map(entry => <tr key={entry.category_key}>
            <th scope="row">{entry.category || 'Uncategorized'}
              {kind === 'expense' && largest > 0n && <span className="finance-report-category-bar" aria-hidden="true"
                data-negative={entry.total < 0n}><span style={{ width: `${Number(magnitude(entry.total) * 1000n / largest) / 10}%` }} /></span>}
            </th>
            <td>{financeMoneyFromCents(currency, entry.total)}</td>
            {renderDetails && <td>{renderDetails(entry)}</td>}
          </tr>)}</tbody>
      </table>}
  </section>;
}

function BudgetActivity({ view, filters, openFinance, openInvestment, trackerCategory }: {
  view: ActivityView; filters: Filters; openFinance: (view: Destination) => void;
  openInvestment?: (currency: string, activity: boolean, range?: ReportFilters) => void; trackerCategory?: string;
}) {
  const [detail, setDetail] = useState<CategoryChoice | null>(null);
  const { original } = useBudgetCategoryNames(Boolean(trackers[view as TrackerView]));
  const [customCategory, setCustomCategory] = useState(() => {
    const config = trackers[view as TrackerView];
    return config && trackerCategory && !(config.keys as readonly string[]).includes(trackerCategory) ? trackerCategory : '';
  });
  const analysis = useQuery({
    queryKey: ['budget-activity', filters],
    queryFn: async ({ signal }) => (await api.get<Activity[]>('/budgets/report', { params: filters, signal })).data,
  });
  const classify = useBudgetCategoryGroup();
  const createGroup = useCreateSpendingGroup();
  const { groups, catalog } = useSpendingGroups(view === 'needs');
  const [newGroup, setNewGroup] = useState<{ key: string; label: string } | null>(null);
  const [groupName, setGroupName] = useState('');
  const groupInput = useRef<HTMLInputElement>(null);
  const groupTrigger = useRef<HTMLSelectElement | null>(null);
  useLayoutEffect(() => {
    if (newGroup) groupInput.current?.focus();
    else if (!createGroup.isPending && groupTrigger.current) {
      groupTrigger.current.focus();
      groupTrigger.current = null;
    }
  }, [newGroup, createGroup.isPending]);
  const closeNewGroup = () => setNewGroup(null);
  if (analysis.isLoading) return <LoadingSpinner message="Loading spending activity..." />;
  if (analysis.error) return <ErrorMessage message={financeErrorMessage(analysis.error)} onRetry={() => void analysis.refetch()} />;
  if (!analysis.data) return null;
  if (view === 'cashflow') return <CashFlow activity={analysis.data} currency={filters.currency} />;

  const combined = new Map<string, CategoryTotal>();
  for (const item of analysis.data) {
    const key = `${item.type}:${item.category_key}`;
    const prior = combined.get(key);
    if (prior) prior.total += financeCents(item.amount);
    else combined.set(key, { ...item, spending_group: item.spending_group ?? null, total: financeCents(item.amount) });
  }
  const entries = [...combined.values()].sort((a, b) => a.category.localeCompare(b.category));
  const money = (value: bigint) => financeMoneyFromCents(filters.currency, value);
  const sum = (rows: CategoryTotal[]) => rows.reduce((total, category) => total + category.total, 0n);
  const income = entries.filter(row => row.type === 'income');
  const expense = entries.filter(row => row.type === 'expense');
  const unresolvedGroups = [...new Set(expense.map(row => row.spending_group)
    .filter(key => key !== null && !groups.some(group => group.key === key)))];
  const detailButton = (row: CategoryChoice) => <button type="button" className="btn-secondary"
    aria-label={`View ${row.category} ${row.type} transactions`} onClick={() => setDetail(row)}>View transactions</button>;
  const breakdown = (withDetails = false) => <div className="finance-report-breakdowns">
    <ReportCategoryBreakdown kind="income" entries={income} currency={filters.currency} renderDetails={withDetails ? detailButton : undefined} />
    <ReportCategoryBreakdown kind="expense" entries={expense} currency={filters.currency} renderDetails={withDetails ? detailButton : undefined} />
  </div>;
  if (view === 'summary') return <section aria-label="Income and spending summary">
    {!entries.length ? <p>No income or expense transactions in this range and currency.</p>
      : <>
      <dl className="finance-report-totals" aria-label="Report totals">
        <div><dt>Income</dt><dd>{money(sum(income))}</dd></div>
        <div><dt>Expenses</dt><dd>{money(sum(expense))}</dd></div>
        <div data-negative={sum(income) < sum(expense)}><dt>Net cash flow</dt>
          <dd>{sum(income) > sum(expense) ? '+' : ''}{money(sum(income) - sum(expense))}</dd></div>
      </dl>
      {breakdown()}
      </>}
  </section>;
  if (view === 'trends') return <section aria-label="Spending trends">
    <h3>Spending trends</h3>
    {!expense.length ? <p>No expenses in this range and currency.</p> : <ul className="dashboard-card-list" role="list">
      {expense.sort((a, b) => a.total === b.total ? a.category.localeCompare(b.category) : a.total > b.total ? -1 : 1)
        .map(row => <li key={row.category_key}><strong>{row.category || 'Uncategorized'}</strong>
          <div>{analysis.data.filter(item => item.type === 'expense' && item.category_key === row.category_key)
            .map(item => <div key={item.month}>{item.month}: {financeMoney(filters.currency, item.amount)}</div>)}</div></li>)}
    </ul>}
  </section>;
  const tracker = view === 'needs' || view === 'categories' ? null : trackers[view];
  const aliases = new Set<string>(tracker?.keys);
  const matchesAlias = (row: CategoryTotal) => aliases.has(original(row.type, row.category_key));
  const tracked = entries.filter(row => (view === 'loans' || row.type === 'expense') &&
    (matchesAlias(row) || row.category_key === customCategory));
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
        <label>Adjust categories <select value={customCategory} onChange={event => {
          setCustomCategory(event.target.value);
          setDetail(null);
        }}>
          <option value="">None</option>
          {customCategory && !entries.some(row => row.category_key === customCategory && !matchesAlias(row)) &&
            <option value={customCategory}>{customCategory} (no matching activity)</option>}
          {[...new Map(entries.filter(row => (view === 'loans' || row.type === 'expense') && !matchesAlias(row))
            .map(row => [row.category_key, row.category])).entries()].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <DetailPanel title={`${tracker.title} categories`} trigger="Matching categories">
          {() => <>
            {view === 'tax' && <p>Use Tax Payments for taxes paid separately so they match the planner row.</p>}
            <ul>{tracker.keys.map(key => <li key={key}>{key}</li>)}</ul>
            {customCategory && <p>Additional matching category: {customCategory}</p>}
          </>}
        </DetailPanel>
        <button type="button" className="btn-secondary" onClick={() => {
          if (view === 'investments' && openInvestment) openInvestment(filters.currency, true, filters);
          else openFinance(tracker.destination);
        }}>{view === 'investments' ? 'Open investment activity' : tracker.link}</button>
      </div>
    </section> : view === 'categories' ? <section aria-label="Report categories">
      <h3>Categories</h3>
      {!entries.length ? <p>No income or expense transactions in this range and currency.</p>
        : breakdown(true)}
    </section> : <section aria-label="Needs, wants and debt">
      <div className="section-help">
        <h3>Needs, wants & debt</h3>
        <ShortHelp term="spending groups">Classification applies across all dates and currencies. Unclassified activity counts in total spending.</ShortHelp>
      </div>
      <dl className="finance-metrics">
        {[...groups.filter(group => ['needs', 'wants', 'debt'].includes(group.key) || expense.some(row => row.spending_group === group.key)),
          ...unresolvedGroups.map(key => ({ key, label: 'Custom group' })), unclassifiedGroup]
          .map(group => <div key={group.key ?? 'unclassified'}><dt>{group.label}</dt>
          <dd>{money(sum(expense.filter(row => row.spending_group === group.key)))}</dd></div>)}
        <div><dt>Total spending</dt><dd>{money(sum(expense))}</dd></div>
      </dl>
      {catalog.isError && <ErrorMessage message="Could not load custom spending groups." onRetry={() => void catalog.refetch()} />}
      {!expense.length ? <p>No expenses in this range and currency.</p> :
        <div className="budget-planner-scroll" role="region" aria-label="Expense categories" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Category</th><th scope="col">Net spending</th><th scope="col">Group</th><th scope="col">Details</th></tr></thead>
            <tbody>{expense.map(row => <tr key={row.category_key}><th scope="row">{row.category}</th><td>{money(row.total)}</td>
              <td>{row.category_key ? <select aria-label={`${row.category} spending group`} value={row.spending_group ?? ''}
                disabled={classify.isPending || createGroup.isPending} onChange={event => {
                  const selected = event.currentTarget.value;
                  if (selected === 'add-new') {
                    classify.reset();
                    createGroup.reset();
                    groupTrigger.current = event.currentTarget;
                    setGroupName('');
                    setNewGroup({ key: row.category_key, label: row.category });
                  } else {
                    const group = groups.find(group => group.key === selected);
                    if (group || !selected) {
                      createGroup.reset();
                      groupTrigger.current = null;
                      closeNewGroup();
                      classify.mutate({ category: row.category, spending_group: group?.key ?? null });
                    }
                  }
                }}>
                {[...groups, unclassifiedGroup].map(group => <option key={group.key ?? 'unclassified'} value={group.key ?? ''}>{group.label}</option>)}
                {row.spending_group && !groups.some(group => group.key === row.spending_group) &&
                  <option value={row.spending_group}>Custom group</option>}
                <option value="add-new">+ Add new group</option>
              </select> : 'Unclassified'}</td><td>{detailButton(row)}</td></tr>)}</tbody>
          </table>
        </div>}
      {classify.isError && <p role="alert">{financeErrorMessage(classify.error)}</p>}
      {classify.isSuccess && <p role="status">Category group saved.</p>}
      {createGroup.isSuccess && !newGroup && <p role="status">Spending group created and assigned.</p>}
      {newGroup && expense.some(row => row.category_key === newGroup.key) && <form className="finance-report-new-group"
        aria-label="Add new spending group" onSubmit={event => {
          event.preventDefault();
          if (!createGroup.isPending && groupName.trim()) createGroup.mutate({ category: newGroup.label, label: groupName },
            { onSuccess: closeNewGroup });
        }} onKeyDown={event => {
          if (event.key === 'Escape' && !createGroup.isPending) { event.preventDefault(); closeNewGroup(); }
        }}>
        <p>New spending group for <strong>{newGroup.label}</strong></p>
        <label>Group name <input ref={groupInput} required maxLength={60} value={groupName} disabled={createGroup.isPending}
          onChange={event => setGroupName(event.target.value)} /></label>
        <div className="finance-actions">
          <button type="submit" className="btn-primary" disabled={!groupName.trim() || createGroup.isPending}>
            {createGroup.isPending ? 'Saving...' : 'Create and assign'}</button>
          <button type="button" className="btn-secondary" disabled={createGroup.isPending} onClick={closeNewGroup}>Cancel</button>
        </div>
        {createGroup.isError && <p role="alert">{financeErrorMessage(createGroup.error)}</p>}
      </form>}
    </section>}
    {detail && <Transactions category={detail} filters={filters} key={`${detail.type}:${detail.category_key}`} onClose={() => setDetail(null)} />}
  </>;
}

const reportTabs = [['summary', 'Summary'], ['cashflow', 'Cash Flow'], ['categories', 'Categories'], ['trends', 'Trends'], ['needs', 'Needs, Wants & Debt']] as const;
const reportRangeValid = (range: Filters) => /^\d{4}-\d{2}-\d{2}$/.test(range.start_date)
  && /^\d{4}-\d{2}-\d{2}$/.test(range.end_date) && range.start_date <= range.end_date;

function ReportScope({ range, setRange, children }: { range: Filters; setRange: (range: Filters) => void; children?: ReactNode }) {
  return <div className="budget-planner-controls">
    <label>From <input type="date" value={range.start_date} onChange={e => setRange({ ...range, start_date: e.target.value })} /></label>
    <label>Through <input type="date" value={range.end_date} onChange={e => setRange({ ...range, end_date: e.target.value })} /></label>
    <label>Report currency <select value={range.currency} onChange={e => setRange({ ...range, currency: e.target.value })}>
      {financialCurrencies.map(code => <option key={code}>{code}</option>)}
    </select></label>
    {children}
  </div>;
}

export function FinanceReports({ today, yearRange, params, onChange, onLegacy, openFinance }: {
  today: string; yearRange?: Omit<Filters, 'currency'>; params: URLSearchParams;
  onChange: (tab: string, range: Filters) => void; onLegacy: (view: 'summary' | 'cashflow') => void;
  openFinance: (view: Destination) => void;
}) {
  const [estimates, setEstimates] = useState(false);
  const tab = reportTabs.find(([key]) => key === params.get('report'))?.[0] ?? 'summary';
  const range = {
    start_date: params.get('report_from') ?? yearRange?.start_date ?? `${today.slice(0, 4)}-01-01`,
    end_date: params.get('report_to') ?? yearRange?.end_date ?? today,
    currency: financialCurrencies.find(code => code === params.get('report_currency')) ?? 'USD',
  };
  return <section className="budget-planner finance-reports" aria-label="Finance reports">
    <header className="finance-overview-title">
      <h2>Reports</h2>
      <p className="finance-muted">Explore recorded income and spending by period and currency.</p>
    </header>
    <div className="finance-report-scope">
      <ReportScope range={range} setRange={next => onChange(tab, next)}>
        <DetailPanel title="Report display settings" triggerLabel="Report display settings" trigger={<>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6" />
          </svg> {estimates ? 'Display · USD estimate on' : 'Display'}
        </>}>{() => <label><input type="checkbox" checked={estimates} onChange={event => setEstimates(event.target.checked)} /> Show separate estimated USD report</label>}</DetailPanel>
      </ReportScope>
    </div>
    <div className="finance-report-tabs" role="group" aria-label="Report views">
      {reportTabs.map(([key, label]) => <button key={key} type="button" className="btn-secondary" aria-pressed={tab === key}
        onClick={() => onChange(key, range)}>{label}</button>)}
    </div>
    <p className="finance-muted">{range.currency} transactions only · Refunds reduce expenses · Transfers and manual worksheets excluded</p>
    {reportRangeValid(range) ? <>
      <div className="finance-report-content" data-report={tab}>
        <BudgetActivity key={tab} view={tab} filters={range} openFinance={openFinance} />
      </div>
      {estimates && <UsdReport scope="cashflow" reportingDate={today} range={{ start_date: range.start_date, end_date: range.end_date }} />}
    </> : <p role="status">Choose a valid date range to view this report.</p>}
    <div className="finance-report-footer">
    <DetailPanel title="USD-only saved report views" trigger="USD-only report views">{() => <div className="finance-actions">
      <button type="button" className="btn-secondary" onClick={() => onLegacy('summary')}>Income &amp; spending history</button>
      <button type="button" className="btn-secondary" onClick={() => onLegacy('cashflow')}>Cash flow history</button>
    </div>}</DetailPanel>
    </div>
  </section>;
}

export default function BudgetWorkspace({ today, openFinance, view, setView, children, plannerDisplay, openReport, openInvestment, params }: {
  today: string; openFinance: (view: Destination) => void; view: BudgetView; setView: (view: BudgetView, id?: string) => void;
  children: ReactNode; plannerDisplay?: ReactNode;
  openReport: (tab: string, range: Filters) => void; openInvestment: (currency: string, activity: boolean, range?: ReportFilters) => void;
  params: URLSearchParams;
}) {
  const year = useHistoryYear()?.year ?? null;
  const [filters, setFilters] = useState<{ key: string; range: Filters }>();
  const from = params.get('report_from');
  const through = params.get('report_to');
  const currency = params.get('report_currency');
  const scopeKey = JSON.stringify([year, from, through, currency]);
  const defaultRange = historyDateRange(year);
  const range = filters?.key === scopeKey ? filters.range : {
    start_date: from ?? defaultRange?.start_date ?? `${today.slice(0, 4)}-01-01`,
    end_date: through ?? defaultRange?.end_date ?? today,
    currency: financialCurrencies.find(code => code === currency) ?? filters?.range.currency ?? 'USD',
  };
  const setRange = (next: Filters) => setFilters({ key: scopeKey, range: next });
  const validRange = reportRangeValid(range);
  const [scope, setScope] = useState<WorkspaceSelection>({ date: today, period: 'yearly', currency: range.currency });
  const [reviewField, setReviewField] = useState<BudgetSheetField>('actual');
  const selection = scope;
  const select = setScope;
  const selectedYear = Number(selection.date.slice(0, 4));
  const latestYear = Math.max(Number(today.slice(0, 4)) + 5, selectedYear);
  const yearPicker = <label>Year<select aria-label="Year" value={selectedYear}
    onChange={event => select({ ...selection, date: `${event.target.value}-01-01` })}>
    {Array.from({ length: latestYear - 1899 }, (_, index) => latestYear - index).map(year =>
      <option key={year} value={year}>{year}</option>)}
  </select></label>;
  const currencyPicker = <label>Currency<select aria-label="Currency" value={selection.currency}
    onChange={event => select({ ...selection, currency: event.target.value })}>
    {financialCurrencies.map(code => <option key={code}>{code}</option>)}
  </select></label>;
  const views = useQuery({
    queryKey: ['budget-workspace', 'views'],
    queryFn: async ({ signal }) => (await api.get<SavedBudgetView[]>(`${workspaceApi}/views`, { signal })).data,
  });
  const savedViews = Array.isArray(views.data) ? views.data : [];
  const activeSaved = view === 'custom' ? savedViews.find(item => item.id === params.get('budget_tab')) : undefined;
  const mobileTabs = useRef<HTMLDetailsElement>(null);
  const recordedTracker = sharedBudgetRoutes.some(id => id === view) && params.get('budget_mode') !== 'workspace';
  const overview = view === 'overview';
  const workspaceTab = !recordedTracker && !overview && (view === 'custom' || budgetTabs.some(([id]) => id === view));
  const report = !workspaceTab && !overview && view !== 'planner' && view !== 'limits' && view !== 'start' && view !== 'ghana' && view !== 'portfolio';

  const chooseTab = (id: BudgetView, savedId?: string) => {
    if (mobileTabs.current) mobileTabs.current.open = false;
    setView(id, savedId);
  };
  const tabNavigation = <nav className="budget-workspace-tabs" aria-label="Budget tabs">
      {budgetTabs.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id && !recordedTracker}
        onClick={() => chooseTab(id)}>{label}</button>)}
      {savedViews.map(item => <button key={item.id} type="button" aria-pressed={activeSaved?.id === item.id}
        onClick={() => chooseTab('custom', item.id)}>{item.name}</button>)}
      {!overview && <DetailPanel title="New Budget tab" trigger="+ New tab">
        {close => <SavedBudgetViewForm selection={selection} onSave={item => { close(); chooseTab('custom', item.id); }} />}
      </DetailPanel>}
    </nav>;
  const compactTabs = <details className="budget-overview-mobile-tabs" ref={mobileTabs} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open && !event.defaultPrevented && !(event.target as Element).closest('dialog')) {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary>Budget tabs</summary>{tabNavigation}
  </details>;

  return <section className="budget-workspace" aria-label="Budget workspace">
    <div className={overview || view === 'planner' ? 'budget-overview-desktop-tabs' : undefined}>{tabNavigation}</div>
    {views.error && <ErrorMessage message={financeErrorMessage(views.error)} onRetry={() => void views.refetch()} />}
    {overview && <>
      {compactTabs}
      <section className="budget-tracker-workspace budget-overview" aria-labelledby="annual-budget-title">
        <header className="budget-workspace-heading">
          <div>
            <h2 id="annual-budget-title">Annual budget</h2>
            <p className="budget-tracker-note">Changes in Income and Transactions appear here automatically. For other targets, use the{' '}
              <Link to="?view=budgets&budget=planner">Budget planner</Link>.</p>
          </div>
          <div className="budget-tracker-scope">
            {yearPicker}
            {currencyPicker}
            <div className="budget-tracker-switch" role="group" aria-label="Amounts to show">
              <button type="button" className="btn-secondary" aria-pressed={reviewField === 'planned'}
                onClick={() => setReviewField('planned')}>Planned</button>
              <button type="button" className="btn-secondary" aria-pressed={reviewField === 'actual'}
                onClick={() => setReviewField('actual')}>Actual</button>
            </div>
          </div>
        </header>
        <MonthlyBudgetSheet key={`${selectedYear}:${selection.currency}`} year={String(selectedYear)}
          currency={selection.currency} reviewField={reviewField} />
      </section>
    </>}
    <div hidden={view !== 'planner'}>
      <BudgetWorkspaceColumns scope="planner" inline>
        {(columns, tools) => <BudgetPlanner initialDate={today} displayOptions={<>{plannerDisplay}{tools}</>} openReport={openReport} columns={columns}
          mobileTabs={view === 'planner' ? compactTabs : undefined} />}
      </BudgetWorkspaceColumns>
    </div>
    {workspaceTab && <div className="budget-tracker-workspace">
      <div className="budget-tracker-scope">
        {selection.period === 'yearly' ? yearPicker
          : <label>{selection.period === 'monthly' ? 'Month' : 'Date in period'}
            <input key={selection.period} type={selection.period === 'monthly' ? 'month' : 'date'}
              min={selection.period === 'monthly' ? '1900-01' : '1900-01-01'} max={selection.period === 'monthly' ? '9998-12' : '9998-12-31'}
              value={selection.period === 'monthly' ? selection.date.slice(0, 7) : selection.date}
              onChange={event => {
                if (event.target.value && event.target.validity.valid) select({ ...selection,
                  date: selection.period === 'monthly' ? `${event.target.value}-01` : event.target.value });
              }} />
          </label>}
        <div className="budget-tracker-switch" role="group" aria-label="Budget period">
          {workspacePeriods.map(period => <button key={period} type="button" className="btn-secondary"
            aria-pressed={selection.period === period} onClick={() => select({ ...selection, period })}>
            {period[0].toUpperCase() + period.slice(1)}
          </button>)}
        </div>
        {currencyPicker}
      </div>
      {activeSaved && <DetailPanel title={`Edit ${activeSaved.name} tab`} trigger="Edit tab">
        {close => <SavedBudgetViewForm selection={selection} existing={activeSaved} onSave={close}
          onDelete={() => { close(); setView('overview'); }} />}
      </DetailPanel>}
      {view === 'custom' && !activeSaved ? (views.isLoading ? <LoadingSpinner message="Loading Budget tabs…" />
        : !views.error && <p role="status">This saved Budget tab is unavailable.</p>) :
        <BudgetWorkspaceColumns key={activeSaved?.id ?? view} scope={activeSaved?.id ?? view}>{columns =>
          view === 'family' || view === 'car' ? <BudgetExpenseTracker tracker={view} selection={selection} columns={columns} today={today} />
            : view === 'debt' || view === 'tithe' || view === 'savings' || view === 'investments' ?
              <BudgetTracker tracker={view} selection={selection} columns={columns} today={today} />
              : <BudgetCategoryView selection={selection} columns={columns} saved={activeSaved} incomeToday={view === 'income' ? today : undefined}
                group={view === 'needs' || view === 'wants' ? view : undefined} />
        }</BudgetWorkspaceColumns>}
    </div>}
    {view === 'limits' && children}
    {view === 'start' && <section aria-label="Getting started with budgets">
      <h3>Start with your current month</h3>
      <button type="button" className="btn-primary" onClick={() => setView('planner')}>Open budget planner</button>
      <DetailPanel title="How budgeting works" trigger="How budgeting works">
        {() => <ol>
          <li>Pick a currency and enter your planned income and expenses in the planner.</li>
          <li>Record transactions once. Actuals, cash flow, and expense trackers use the same records.</li>
          <li>Group spending under Needs, wants &amp; debt, and select linked cash accounts to reconcile statement balances.</li>
        </ol>}
      </DetailPanel>
    </section>}
    {report && <div className="budget-planner budget-workspace-report">
      <DetailPanel title="Report scope" trigger={validRange
        ? `${range.start_date} – ${range.end_date} · ${range.currency}`
        : `Set report dates · ${range.currency}`}>
        {() => <ReportScope range={range} setRange={setRange} />}
      </DetailPanel>
      {validRange && (view === 'cashflow' || view === 'spending-groups') && <button type="button" className="btn-secondary"
        onClick={() => openReport(view === 'spending-groups' ? 'needs' : view, range)}>Open in Finance Reports</button>}
      {validRange
        ? <BudgetActivity key={`${view}:${params.get('tracker_category') ?? ''}`}
          view={view === 'spending-groups' ? 'needs' : view as ActivityView} filters={range} openFinance={openFinance}
          openInvestment={openInvestment} trackerCategory={params.get('tracker_category') ?? undefined} />
        : <p role="status">Choose a valid date range to view this report.</p>}
    </div>}
  </section>;
}
