import { useState, type ReactNode } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import type { ReportFilters } from './BudgetWorkspace';
import type { CategoryActivity, CategoryChoice } from './FinanceCategories';
import { formatDateRange } from '../utils/dateRange';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

const topCount = 3;
type CategoryTotal = CategoryChoice & { total: bigint; count?: number };

export default function FinanceSummary({ activity, filters, pending, error, retry, renderTransactions }: {
  activity?: CategoryActivity[]; filters: ReportFilters; pending: boolean; error: Error | null; retry: () => void;
  renderTransactions: (category: CategoryChoice) => ReactNode;
}) {
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-finance-summary-layout:${ownerId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [kind, setKind] = useState<CategoryChoice['type']>('expense');
  const [expandedScope, setExpandedScope] = useState<string | null>(null);
  const { start_date, end_date, currency } = filters;
  const scope = `${start_date}:${end_date}:${currency}:${kind}`;
  const expanded = expandedScope === scope;

  if (pending) return <LoadingSpinner message="Loading report summary..." />;
  if (error) return <ErrorMessage message={financeErrorMessage(error)} onRetry={retry} />;
  const money = (amount: bigint) => financeMoneyFromCents(currency, amount);
  const totals = { income: 0n, expense: 0n };
  const groups = new Map<string, CategoryTotal>();
  for (const row of activity ?? []) {
    const total = financeCents(row.amount);
    totals[row.type] += total;
    if (row.type !== kind) continue;
    const previous = groups.get(row.category_key);
    if (previous) {
      previous.total += total;
      previous.count = previous.count === undefined || row.transaction_count === undefined ? undefined : previous.count + row.transaction_count;
    } else {
      groups.set(row.category_key, { type: kind, category_key: row.category_key,
        category: row.category || 'Uncategorized', total, count: row.transaction_count });
    }
  }
  const net = totals.income - totals.expense;
  const expense = kind === 'expense';
  const categories = [...groups.values()].sort((a, b) => a.total === b.total
    ? a.category.localeCompare(b.category) : a.total > b.total ? -1 : 1);
  const visible = expanded ? categories : categories.slice(0, topCount);
  const totalLabel = expense ? 'Net spending' : 'Income';

  return <section className="finance-summary" aria-label="Income and spending summary">
    <section className="finance-categories finance-summary-snapshot" aria-label="Cash flow at a glance">
      <h3>Cash flow at a glance</h3>
      {activity?.length ? <dl className="finance-report-totals finance-summary-totals" aria-label="Report totals">
        <div className="finance-summary-net" data-negative={net === 0n ? undefined : net < 0n}>
          <dt>Net cash flow</dt><dd>{net > 0n ? '+' : ''}{money(net)}</dd>
          <small>{net < 0n ? 'Spending exceeded income' : net > 0n ? 'Income exceeded spending' : 'Income and spending were equal'}</small>
        </div>
        <div><dt>Income</dt><dd>{money(totals.income)}</dd><small>Money received</small></div>
        <div><dt>Net spending</dt><dd>{money(totals.expense)}</dd><small>Purchases minus refunds</small></div>
      </dl> : <p role="status">No income or spending was recorded for this period and currency.</p>}
    </section>
    {!!activity?.length && <section className="finance-categories" aria-label="Summary category breakdown">
      <h3>Category breakdown</h3>
      <div className="finance-cash-heading">
        <div className="finance-cash-actions" role="group" aria-label="Transaction type">
          {(['expense', 'income'] as const).map(type => <button key={type} type="button" className="btn-secondary"
            aria-pressed={kind === type} onClick={() => { if (kind !== type) { setKind(type); setExpandedScope(null); } }}>
            {type === 'expense' ? 'Spending' : 'Income'}
          </button>)}
        </div>
        <div className="finance-cash-actions" role="group" aria-label="Category layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
            aria-pressed={layout === mode} onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>
            {mode === 'list' ? 'List' : 'Grid'}
          </button>)}
        </div>
      </div>
      <p className="finance-muted" role="status">{categories.length
        ? `${visible.length} of ${categories.length} ${categories.length === 1 ? 'category' : 'categories'} · Select a category to view transactions.`
        : `No ${expense ? 'spending' : 'income'} categories in this period and currency.`}</p>
      {!!visible.length && <ul className="finance-category-cards finance-summary-cards" data-layout={layout} role="list">
        {visible.map(row => {
          const context = [row.count === undefined ? null : `${row.count} ${row.count === 1 ? 'transaction' : 'transactions'}`,
            expense && row.total < 0n ? 'Net refund' : expense && row.total === 0n ? 'Balanced at zero' : null].filter(Boolean).join(' · ');
          return <li key={`${scope}:${row.category_key}`}>
            <DetailPanel centered title={`${row.category} transactions`} triggerLabel={`View ${row.category} ${expense ? 'spending' : 'income'} transactions`}
              triggerClassName="finance-summary-row" trigger={<>
                <span><strong>{row.category}</strong>{context && <small className="finance-muted">{context}</small>}</span>
                <strong className="finance-summary-amount">{money(row.total)} <span aria-hidden="true">›</span></strong>
              </>}>{() => <>
                <p className="finance-muted">{formatDateRange(start_date, end_date)} · {currency}</p>
                <p><strong>{totalLabel}: {money(row.total)}</strong></p>
                {renderTransactions(row)}
              </>}</DetailPanel>
          </li>;
        })}
      </ul>}
      {categories.length > topCount && <div>
        <button type="button" className="btn-secondary" aria-expanded={expanded} onClick={() => setExpandedScope(expanded ? null : scope)}>
          {expanded ? `Show top ${topCount} categories` : `Show all ${categories.length} categories`}
        </button>
      </div>}
    </section>}
  </section>;
}
