import { useId, useState } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { financeCents, financeMoneyFromCents } from '../utils/finance';
import type { ReportFilters } from './BudgetWorkspace';
import type { CategoryActivity } from './FinanceCategories';
import { MonthTransactions, monthIndex, monthKey, monthLabel, reportMonthFilters } from './FinanceCashFlow';
import { formatDateRange } from '../utils/dateRange';
import DetailPanel from './DetailPanel';

const pageSize = 12;
const abs = (value: bigint) => value < 0n ? -value : value;

export default function FinanceTrends({ activity, filters, categoryKey, onCategoryChange }: {
  activity: (CategoryActivity & { month: string })[]; filters: ReportFilters;
  categoryKey: string | null; onCategoryChange: (key: string | null) => void;
}) {
  const id = useId();
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-finance-trends-layout:${ownerId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [page, setPage] = useState(0);
  const first = monthIndex(filters.start_date), last = monthIndex(filters.end_date);
  const count = last - first + 1;
  const categories = new Map<string, string>();
  const expenses = activity.filter(row => row.type === 'expense' && row.month >= monthKey(first) && row.month <= monthKey(last));
  for (const row of expenses) categories.set(row.category_key, row.category || 'Uncategorized');
  const selected = categoryKey !== null && categories.has(categoryKey) ? categoryKey : null;
  const categoryLabel = selected === null ? 'All spending' : categories.get(selected);
  const options = [...categories].sort(([, a], [, b]) => a.localeCompare(b));
  const months = new Map<string, { amount: bigint; count?: number }>();
  for (const row of expenses) {
    if (selected !== null && row.category_key !== selected) continue;
    const month = months.get(row.month) ?? { amount: 0n, count: 0 };
    month.amount += financeCents(row.amount);
    month.count = month.count === undefined || row.transaction_count === undefined ? undefined : month.count + row.transaction_count;
    months.set(row.month, month);
  }
  let total = 0n, peak = 0n;
  for (const { amount: value } of months.values()) {
    total += value;
    if (abs(value) > peak) peak = abs(value);
  }
  const latest = months.get(monthKey(last))?.amount, previous = months.get(monthKey(last - 1))?.amount;
  const change = latest !== undefined && previous !== undefined ? latest - previous : undefined;
  const money = (value: bigint) => financeMoneyFromCents(filters.currency, value);
  const end = last - page * pageSize;
  const start = Math.max(first, end - pageSize + 1);

  return <section className="finance-trends" aria-labelledby={`${id}-heading`}>
    <div className="finance-cash-heading">
      <div><h3 id={`${id}-heading`}>Spending trends</h3>
        <p className="finance-muted">Monthly net spending · {filters.currency}</p>
      </div>
      <label className="finance-trends-filter">Category
        <select value={selected === null ? '' : `category:${selected}`} onChange={event => {
          const value = event.target.value;
          onCategoryChange(value ? value.slice('category:'.length) : null);
          setPage(0);
        }}>
          <option value="">All spending</option>
          {options.map(([key, label]) => <option key={key} value={`category:${key}`}>{label}</option>)}
        </select>
      </label>
    </div>
    <dl className="finance-report-totals" aria-label="Spending trend totals">
      <div><dt>Period net spending</dt><dd>{months.size ? money(total) : 'No activity'}</dd></div>
      <div><dt>Months with records</dt><dd>{months.size} of {count}</dd></div>
      <div><dt>{count > 1 ? `${monthLabel(monthKey(last))} vs ${monthLabel(monthKey(last - 1))}` : 'Month-over-month change'}</dt>
        <dd>{change === undefined ? 'Not comparable' : `${change > 0n ? '+' : ''}${money(change)}`}</dd></div>
    </dl>
    <p className="finance-muted">Only dates in the selected period count, even for partial months. Refunds reduce spending in the month recorded.</p>
    <div className="finance-cash-actions finance-trends-layout" role="group" aria-label="Month layout">
      {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
        aria-pressed={layout === mode} aria-controls={`${id}-months`}
        onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
    </div>
    <div className="finance-trends-legend" data-layout={layout} aria-hidden="true"><span>Net credit ←</span><span>→ Net spending</span></div>
    <ol className="finance-trends-months" id={`${id}-months`} data-layout={layout} role="list" aria-label="Exact monthly breakdown">
      {Array.from({ length: end - start + 1 }, (_, index) => {
        const month = monthKey(start + index), label = monthLabel(month), record = months.get(month);
        const value = record?.amount;
        const tone = value === undefined ? undefined : value < 0n ? 'credit' : value > 0n ? 'spending' : 'zero';
        const scope = reportMonthFilters(filters, month);
        return <li key={`${selected === null ? 'all' : `category:${selected}`}:${month}`}>
          <div><h4>{label}</h4>
            <p data-tone={tone}>{value === undefined ? 'No activity' : <strong>{money(value)}</strong>}</p>
            {tone === 'zero' && <p className="finance-muted">Balanced at zero</p>}
            {tone === 'credit' && <p className="finance-muted">Net credit</p>}
            {tone === 'spending' && record?.count !== undefined && <p className="finance-muted">
              {record.count} {record.count === 1 ? 'transaction' : 'transactions'}
            </p>}
          </div>
          <div className="finance-trends-track" aria-hidden="true">
            {value !== undefined && <span data-tone={tone}
              style={peak > 0n && value !== 0n ? { width: `${Number(abs(value) * 5000n / peak) / 100}%` } : undefined} />}
          </div>
          {value !== undefined && <DetailPanel centered title={label} trigger="Review transactions"
            triggerLabel={`Review ${label} transactions`}>
            {() => <div className="finance-cash-dialog">
              <p className="finance-muted">{categoryLabel} · {filters.currency} · {formatDateRange(scope.start_date, scope.end_date)}</p>
              <p><strong>Net spending: {money(value)}</strong></p>
              <MonthTransactions type="expense" categoryKey={selected ?? undefined} filters={scope} />
            </div>}
          </DetailPanel>}
        </li>;
      })}
    </ol>
    {count > pageSize && <nav className="finance-cash-actions" aria-label="Trend months">
      <button type="button" className="btn-secondary" disabled={start === first} onClick={() => setPage(page + 1)}>Earlier months</button>
      <span role="status">{monthLabel(monthKey(start))} – {monthLabel(monthKey(end))}</span>
      <button type="button" className="btn-secondary" disabled={!page} onClick={() => setPage(page - 1)}>Later months</button>
    </nav>}
  </section>;
}
