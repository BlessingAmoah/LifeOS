import { useState, type ReactNode } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import type { ReportFilters } from './BudgetWorkspace';
import { formatDateRange } from '../utils/dateRange';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

export type CategoryChoice = { type: 'income' | 'expense'; category_key: string; category: string };
export type CategoryActivity = CategoryChoice & {
  amount: string;
  transaction_count?: number;
  purchases?: string;
  refunds?: string;
};
type Totals = { total: bigint; count?: number; purchases?: bigint; refunds?: bigint };
const countLabel = (count: number, singular: string, plural = `${singular}s`) => `${count} ${count === 1 ? singular : plural}`;
const addDetail = (total: bigint | undefined, amount: string | undefined) =>
  total === undefined || amount === undefined ? undefined : total + financeCents(amount);

export default function FinanceCategories({ activity, filters, pending, error, retry, renderTransactions }: {
  activity?: CategoryActivity[]; filters: ReportFilters; pending: boolean; error: Error | null; retry: () => void;
  renderTransactions: (category: CategoryChoice) => ReactNode;
}) {
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-finance-categories-layout:${ownerId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [kind, setKind] = useState<CategoryChoice['type']>('expense');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('amount');
  const { currency, start_date, end_date } = filters;
  const money = (value: bigint) => financeMoneyFromCents(currency, value);
  const categories = new Map<string, CategoryChoice & Totals>();
  const totals: Totals = { total: 0n, purchases: 0n, refunds: 0n };
  for (const row of activity ?? []) {
    if (row.type !== kind) continue;
    const category = categories.get(row.category_key) ?? {
      type: kind, category_key: row.category_key, category: row.category || 'Uncategorized',
      total: 0n, count: 0, refunds: 0n,
    };
    const amount = financeCents(row.amount);
    category.total += amount;
    category.count = category.count === undefined || row.transaction_count === undefined ? undefined : category.count + row.transaction_count;
    category.refunds = addDetail(category.refunds, row.refunds);
    categories.set(row.category_key, category);
    totals.total += amount;
    totals.purchases = addDetail(totals.purchases, row.purchases);
    totals.refunds = addDetail(totals.refunds, row.refunds);
  }
  const query = search.trim().toLocaleLowerCase();
  const visible = [...categories.values()].filter(row => row.category.toLocaleLowerCase().includes(query))
    .sort((a, b) => sort === 'amount' && a.total !== b.total ? a.total > b.total ? -1 : 1 : a.category.localeCompare(b.category));
  const expense = kind === 'expense';
  const totalLabel = expense ? 'Net spending' : 'Recorded income';
  const summary: [string, bigint | undefined][] = expense
    ? [[totalLabel, totals.total], ['Purchases', totals.purchases], ['Refunds', totals.refunds]]
    : [[totalLabel, totals.total]];

  if (pending) return <LoadingSpinner message="Loading category activity..." />;
  if (error) return <ErrorMessage message={financeErrorMessage(error)} onRetry={retry} />;
  return <section className="finance-categories" aria-label="Report categories">
    <div className="finance-cash-heading">
      <h3>Category breakdown</h3>
      <div className="finance-cash-actions" role="group" aria-label="Transaction type">
        <button type="button" className="btn-secondary" aria-pressed={expense} onClick={() => setKind('expense')}>Spending</button>
        <button type="button" className="btn-secondary" aria-pressed={!expense} onClick={() => setKind('income')}>Income</button>
      </div>
    </div>
    <dl className="finance-report-totals" aria-label="Totals for the selected period">
      {summary.map(([label, amount]) => <div key={label}>
        <dt>{label}</dt><dd>{!categories.size ? 'No activity' : amount === undefined ? 'Unavailable' : money(amount)}</dd>
      </div>)}
    </dl>
    <div className="finance-cash-actions finance-categories-controls">
      <label>Find a category <input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Sort by <select value={sort} onChange={event => setSort(event.target.value)}>
        <option value="amount">Highest amount</option><option value="name">Name A–Z</option>
      </select></label>
      <div className="finance-cash-actions" role="group" aria-label="Category layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>
    </div>
    <p className="finance-muted" role="status">{visible.length} of {countLabel(categories.size, 'category', 'categories')}</p>
    {visible.length ? <div className="finance-category-cards" data-layout={layout}>
      {visible.map(row => {
        const status = !expense ? undefined : row.total < 0n ? 'Net credit' : row.total === 0n ? 'Balanced at zero' :
          row.refunds && row.refunds > 0n ? `${money(row.refunds)} refunded` : undefined;
        const context = [row.count === undefined ? null : countLabel(row.count, 'transaction'), status].filter(Boolean).join(' · ');
        return <article className="finance-category-card" aria-label={row.category}
          key={`${currency}:${start_date}:${end_date}:${kind}:${row.category_key}`}>
          <div>
            <h4>{row.category}</h4>
            <strong data-credit={expense && row.total < 0n || undefined}>{money(row.total)}</strong>
            {context && <p className="finance-muted">{context}</p>}
          </div>
          <DetailPanel centered title={`${row.category} transactions`} trigger="View transactions"
            triggerLabel={`View transactions for ${row.category}`}>
            {() => <>
              <p className="finance-muted">{formatDateRange(start_date, end_date)} · {currency}</p>
              <p><strong>{totalLabel}: {money(row.total)}</strong></p>
              {renderTransactions(row)}
            </>}
          </DetailPanel>
        </article>;
      })}
    </div> : <p>{categories.size ? 'No categories match your search.' : `No ${expense ? 'spending' : 'income'} recorded for this period and currency.`}</p>}
    <details className="finance-cash-table">
      <summary>How totals are calculated</summary>
      <p>Net spending is purchases minus refunds. Transfers and manual budget plans are excluded. Currencies are not combined, and searching categories does not change period totals.</p>
    </details>
  </section>;
}
