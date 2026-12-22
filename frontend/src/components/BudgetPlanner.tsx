import { useEffect, useState, type FormEvent } from 'react';
import { confirmDraftDiscard, useDraftNavigationWarning } from './DraftNavigationGuard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeAverageCents, financeCents as cents, financeErrorMessage, financeMoneyFromCents as money, financialCurrencies } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import BudgetBalances from './BudgetBalances';
import DetailPanel from './DetailPanel';
import { budgetCategories as categories } from '../data/budgetCategories';
import './BudgetPlanner.css';

type EntryType = 'income' | 'expense';
type EditablePeriod = 'weekly' | 'monthly';
type BudgetPeriod = EditablePeriod | 'quarterly' | 'yearly';
type AmountField = 'planned' | 'actual';
const periods = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
export type BudgetSelection = { period: BudgetPeriod; date: string; currency: string };
type BudgetLine = {
  period_start: string;
  entry_type: EntryType;
  category_key: string;
  category: string;
  planned: string | null;
  actual: string | null;
};
type PlanChange = Pick<BudgetLine, 'entry_type' | 'category' | 'planned'>;
const amountPattern = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/;

function useBudgetPlan(selection: BudgetSelection) {
  return useQuery({
    queryKey: ['budget-planner', selection],
    queryFn: async () => (await api.get<BudgetLine[]>('/budgets/planner', { params: selection })).data,
  });
}

function sumBudgetLines(lines: BudgetLine[], field: AmountField) {
  return lines.reduce((total, line) => total + cents(line[field] ?? '0'), 0n);
}

function BudgetSummary({ data, selection }: { data: BudgetLine[]; selection: BudgetSelection }) {
  const { currency, date, period } = selection;
  const income = data.filter(line => line.entry_type === 'income');
  const expenses = data.filter(line => line.entry_type === 'expense');
  const actualIncome = sumBudgetLines(income, 'actual');
  const plannedIncome = sumBudgetLines(income, 'planned');
  const actualSpending = sumBudgetLines(expenses, 'actual');
  const plannedSpending = sumBudgetLines(expenses, 'planned');
  const hasSpendingPlan = expenses.some(line => line.planned !== null);
  const hasIncomePlan = income.some(line => line.planned !== null);
  const remaining = plannedSpending - actualSpending;
  const scale = plannedSpending > actualSpending ? plannedSpending : actualSpending;
  const share = (value: bigint) => scale > 0n && value > 0n ? Number(value * 10000n / scale) / 100 : 0;
  const metrics = [
    { label: 'Actual income', actual: actualIncome, planned: hasIncomePlan ? plannedIncome : null },
    { label: 'Actual cash left', actual: actualIncome - actualSpending, planned: hasIncomePlan || hasSpendingPlan ? plannedIncome - plannedSpending : null },
  ];
  return <>
    <dl className="finance-metrics" aria-label="Budget period totals">
      {metrics.map(({ label, actual, planned }) => <div key={label}>
        <dt>{label}</dt>
        <dd><strong>{money(currency, actual)}</strong><small>{planned === null ? 'Not planned' : `Planned ${money(currency, planned)}`}</small></dd>
      </div>)}
    </dl>
    <section className="budget-spending" aria-label="Spent versus planned">
      <h4>Spent versus planned</h4>
      <div className="budget-spending-line">
        <span>Spent <strong>{money(currency, actualSpending)}</strong></span>
        {hasSpendingPlan && actualSpending >= 0n && <span className="budget-spending-track" aria-hidden="true"><span style={{ width: `${share(actualSpending)}%` }} /></span>}
      </div>
      {hasSpendingPlan ? <>
        <div className="budget-spending-line">
          <span>Planned <strong>{money(currency, plannedSpending)}</strong></span>
          {actualSpending >= 0n && <span className="budget-spending-track" aria-hidden="true"><span style={{ width: `${share(plannedSpending)}%` }} /></span>}
        </div>
        <p><strong>{money(currency, remaining < 0n ? -remaining : remaining)}</strong> {remaining < 0n ? 'over budget' : 'remaining'}</p>
      </> : <p><strong>No budget set.</strong> Set a planned expense to compare it with spending.</p>}
      <DetailPanel title="Budget breakdown" trigger="View breakdown">{() => <>
        <p><strong>{periods[period]} · {date} · {currency}</strong></p>
        <p>Actuals include recorded income and expense transactions in this period and currency. Transfers and other currencies are excluded.
          {period === 'quarterly' || period === 'yearly' ? ' The plan sums saved monthly amounts, not weekly plans.' : ' The plan uses only amounts saved for this period.'}</p>
        <p>Remaining is planned expenses minus recorded expenses. Cash left is income minus expenses, not the bank balance.
          Uncategorized or unplanned spending still counts toward total spending; blank plans are not shown as zero.</p>
        <p>In category rows, income difference is actual minus planned; expense difference is planned minus actual. No activity counts as zero when comparing a saved plan.</p>
        {data.length ? <ul className="dashboard-card-list" role="list">
          {data.map(line => <li key={`${line.period_start}:${line.entry_type}:${line.category_key}`}>
            <strong>{line.category}</strong> · {line.entry_type === 'income' ? 'Income' : 'Expense'} · {line.period_start}
            <br />Planned: {line.planned === null ? 'Not planned' : money(currency, cents(line.planned))}
            {' · '}Actual: {line.actual === null ? 'No activity' : money(currency, cents(line.actual))}
          </li>)}
        </ul> : <p>No saved plans or activity for this selection.</p>}
      </>}</DetailPanel>
    </section>
  </>;
}

function LineEditor({ line, busy, onSave, draft, setDraft }: {
  line: BudgetLine;
  busy: boolean;
  onSave: (change: PlanChange) => void;
  draft: string;
  setDraft: (value: string) => void;
}) {
  const label = `${line.category} planned ${line.entry_type === 'income' ? 'income' : 'expense'}`;
  return <form className="budget-planner-editor" onSubmit={event => {
    event.preventDefault();
    onSave({ entry_type: line.entry_type, category: line.category, planned: draft || null });
  }}>
    <input aria-label={label} disabled={busy} inputMode="decimal" pattern={amountPattern.source.slice(1, -1)} placeholder="Not planned"
      value={draft} onChange={event => setDraft(event.target.value)} />
    <button className="btn-secondary" type="submit" disabled={busy || draft === (line.planned ?? '')}
      aria-label={`Save ${label}`}>Save</button>
  </form>;
}

const budgetDiscardMessage = 'Discard unsaved budget amounts?';
const draftKey = (type: EntryType, categoryKey: string) => `${type}:${categoryKey}`;

function EditablePlan({ selection, data, onDirty, onBusy }: {
  selection: BudgetSelection; data: BudgetLine[]; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
}) {
  const { currency, date, period } = selection;
  const client = useQueryClient();
  const [category, setCategory] = useState('');
  const [entryType, setEntryType] = useState<EntryType>('expense');
  const [newAmount, setNewAmount] = useState('');
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: async (change: PlanChange & { newCategory?: boolean }) => {
      const { newCategory: _newCategory, ...payload } = change;
      await api.put('/budgets/planner', payload, { params: selection });
    },
    onMutate: () => { setSaved(''); setFormError(''); },
    onSuccess: async (_, change) => {
      await client.invalidateQueries({ queryKey: ['budget-planner'] });
      if (change.newCategory) { setCategory(''); setNewAmount(''); }
      setDrafts(previous => {
        const next = { ...previous };
        delete next[draftKey(change.entry_type, change.category.toLowerCase())];
        return next;
      });
      setSaved(`${change.category}: ${change.planned === null ? 'plan cleared' : 'plan saved'}.`);
    },
  });
  const rows = (type: EntryType) => {
    const matching = new Map(data.filter(line => line.entry_type === type).map(line => [line.category_key, line]));
    for (const name of categories[type]) {
      const key = name.toLowerCase();
      if (!matching.has(key)) matching.set(key, { period_start: date, entry_type: type, category_key: key, category: name, planned: null, actual: null });
    }
    return [...matching.values()].sort((a, b) => a.category.localeCompare(b.category));
  };
  const income = rows('income');
  const expenses = rows('expense');
  const dirty = Boolean(category.trim() || newAmount || [...income, ...expenses].some(line => {
    const draft = drafts[draftKey(line.entry_type, line.category_key)];
    return draft !== undefined && draft !== (line.planned ?? '');
  }));
  const discard = () => { setDrafts({}); setCategory(''); setNewAmount(''); setEntryType('expense'); save.reset(); setFormError(''); };
  useDraftNavigationWarning(dirty ? budgetDiscardMessage : null, discard);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { onBusy(save.isPending); return () => onBusy(false); }, [save.isPending, onBusy]);
  const format = (amount: bigint) => money(currency, amount);
  const difference = (amount: bigint) => <span className={amount < 0n ? 'budget-planner-negative' : undefined}>{format(amount)}</span>;
  const plannedNet = sumBudgetLines(income, 'planned') - sumBudgetLines(expenses, 'planned');
  const actualNet = sumBudgetLines(income, 'actual') - sumBudgetLines(expenses, 'actual');
  const addCategory = (event: FormEvent) => {
    event.preventDefault();
    save.reset();
    setSaved('');
    const name = category.trim();
    if (!name || (entryType === 'income' ? income : expenses).some(line => line.category_key === name.toLowerCase())) {
      setFormError(name ? 'That category already exists in this section. Edit its row instead.' : 'Enter a category name.');
      return;
    }
    save.mutate({ entry_type: entryType, category: name, planned: newAmount, newCategory: true });
  };

  return <>
    <div className="budget-planner-scroll" tabIndex={0} role="region" aria-label={`${periods[period]} budget table`}>
      <table className="budget-planner-editable" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Category</th><th scope="col" role="columnheader">Planned</th><th scope="col" role="columnheader">Actual</th><th scope="col" role="columnheader">Difference</th></tr></thead>
        {([['Income', income], ['Expenses', expenses]] as const).map(([label, lines]) => {
          const planned = sumBudgetLines(lines, 'planned');
          const actual = sumBudgetLines(lines, 'actual');
          const direction = label === 'Income' ? 1n : -1n;
          return <tbody key={label} role="rowgroup">
            <tr className="budget-planner-subtotal" role="row"><th colSpan={4} scope="rowgroup" role="rowheader">{label}</th></tr>
            {lines.map(line => <tr key={line.category_key} role="row">
              <th scope="row" role="rowheader">{line.category}{line.category_key === 'rsu sale proceeds' &&
                <small className="budget-planner-entry-note">Budget spendable sale proceeds, not vesting.</small>}</th>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Planned</span>
                <LineEditor line={line} busy={save.isPending} onSave={save.mutate}
                  draft={drafts[draftKey(line.entry_type, line.category_key)] ?? line.planned ?? ''}
                  setDraft={value => setDrafts(previous => ({ ...previous, [draftKey(line.entry_type, line.category_key)]: value }))} /></td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Actual</span>{line.actual === null ? '—' : format(cents(line.actual))}</td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Difference</span>{line.planned === null ? '—' : difference((cents(line.actual ?? '0') - cents(line.planned)) * direction)}</td>
            </tr>)}
            <tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Total {label.toLowerCase()}</th>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Planned</span>{format(planned)}</td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Actual</span>{format(actual)}</td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Difference</span>{difference((actual - planned) * direction)}</td></tr>
          </tbody>;
        })}
        <tfoot role="rowgroup"><tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Net cash flow</th>
          <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Planned</span>{format(plannedNet)}</td>
          <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Actual</span>{format(actualNet)}</td>
          <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Difference</span>{difference(actualNet - plannedNet)}</td></tr></tfoot>
      </table>
    </div>
    <form className="budget-planner-controls" onSubmit={addCategory}>
      <label>Category type <select value={entryType} onChange={event => setEntryType(event.target.value === 'income' ? 'income' : 'expense')}>
        <option value="expense">Expense</option><option value="income">Income</option>
      </select></label>
      <label>Custom category <input required maxLength={100} value={category} onChange={event => setCategory(event.target.value)} /></label>
      <label>Planned amount <input required inputMode="decimal" pattern={amountPattern.source.slice(1, -1)} value={newAmount}
        onChange={event => setNewAmount(event.target.value)} /></label>
      <button className="btn-secondary" type="submit" disabled={save.isPending}>Add planned category</button>
    </form>
    {formError && <p role="alert">{formError}</p>}
    {save.error && <p role="alert">{financeErrorMessage(save.error)}</p>}
    <p role="status">{save.isPending ? 'Saving planned amount...' : saved}</p>
  </>;
}

const monthFormat = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
function monday(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
}

export function RollupPlan({ selection, data }: { selection: BudgetSelection; data: BudgetLine[] }) {
  const [field, setField] = useState<AmountField>('actual');

  const year = selection.date.slice(0, 4);
  const first = Number(selection.date.slice(5, 7));
  const months = Array.from({ length: selection.period === 'quarterly' ? 3 : 12 }, (_, i) =>
    `${year}-${String(first + i).padStart(2, '0')}-01`);
  const series = new Map<string, { label: string; type: EntryType; values: Map<string, bigint> }>();
  for (const line of data) {
    const key = `${line.entry_type}:${line.category_key}`;
    if (!series.has(key)) series.set(key, { label: line.category, type: line.entry_type, values: new Map() });
    const value = line[field];
    if (value !== null) series.get(key)?.values.set(line.period_start, cents(value));
  }
  const sum = (values: bigint[]) => values.reduce((total, value) => total + value, 0n);
  const subtotal = (type: EntryType) => months.map(month => {
    const values = [...series.values()].flatMap(row => {
      const value = row.values.get(month);
      return row.type === type && value !== undefined ? [value] : [];
    });
    return values.length ? sum(values) : undefined;
  });
  const income = subtotal('income');
  const expenses = subtotal('expense');
  const display = (amount?: bigint) => amount === undefined ? '—' : money(selection.currency, amount);
  const monthLabels = months.map(month => monthFormat.format(new Date(`${month}T00:00:00Z`)));
  const rollupRow = (label: string, values: (bigint | undefined)[], key: string, isSubtotal = false) => {
    const observed = values.filter(value => value !== undefined);
    const total = observed.length ? sum(observed) : undefined;
    const average = total === undefined ? undefined : financeAverageCents(total, observed.length);
    return { label, values, key, isSubtotal, count: observed.length, total, average };
  };
  const groups = (['income', 'expense'] as const).map(type => [
    ...[...series.entries()].filter(([, row]) => row.type === type && row.values.size)
      .sort(([, a], [, b]) => a.label.localeCompare(b.label))
      .map(([key, row]) => rollupRow(row.label, months.map(month => row.values.get(month)), key)),
    rollupRow(type === 'income' ? 'Total income' : 'Total expenses', type === 'income' ? income : expenses, `subtotal-${type}`, true),
  ]);
  const net = rollupRow('Net cash flow', income.map((value, i) =>
    value === undefined && expenses[i] === undefined ? undefined : (value ?? 0n) - (expenses[i] ?? 0n)), 'net', true);
  const renderRow = ({ label, values, key, isSubtotal, count, total, average }: typeof net) => {
    return <tr key={key} className={isSubtotal ? 'budget-planner-subtotal' : undefined}>
      <th scope="row">{label}</th>
      {values.map((value, i) => <td key={months[i]}>{display(value)}</td>)}
      <td>{display(total)}</td><td>{display(average)}{count > 0 && <small className="budget-planner-count"> · {count} mo.</small>}</td>
    </tr>;
  };
  return <>
    <div className="budget-planner-controls" role="group" aria-label="Rollup amounts">
      <button type="button" className="btn-secondary" aria-pressed={field === 'actual'} onClick={() => setField('actual')}>Actual</button>
      <button type="button" className="btn-secondary" aria-pressed={field === 'planned'} onClick={() => setField('planned')}>Planned</button>
    </div>
    <p>{field === 'planned' ? 'Saved monthly plans' : 'Recorded monthly activity'} only. Weekly plans are not added again. Averages skip blanks and include recorded zeros.</p>
    <div className="budget-rollup-details" aria-label={`${periods[selection.period]} budget categories`}>
      {[...groups.flat(), net].map(({ label, key, count, total, values, average }) => <details key={key}>
        <summary><span>{label}</span> <strong>{display(total)}</strong></summary>
        <dl>
          {values.map((value, i) => <div key={months[i]}><dt>{monthLabels[i]}</dt><dd>{display(value)}</dd></div>)}
          <div><dt>Monthly average{count > 0 ? ` (${count} mo.)` : ''}</dt><dd>{display(average)}</dd></div>
        </dl>
      </details>)}
    </div>
    <div className="budget-planner-scroll budget-rollup-wide" tabIndex={0} role="region" aria-label={`${periods[selection.period]} budget rollup`}>
      <table className="budget-planner-rollup">
        <thead><tr><th scope="col">Category</th>{months.map((month, i) =>
          <th key={month} scope="col">{monthLabels[i]}</th>)}
          <th scope="col">Total</th><th scope="col">Monthly average</th></tr></thead>
        {groups.map(rows => <tbody key={rows[rows.length - 1].key}>{rows.map(renderRow)}</tbody>)}
        <tfoot>{renderRow(net)}</tfoot>
      </table>
    </div>
  </>;
}

function BudgetPlan({ selection, today, onDirty, onBusy }: {
  selection: BudgetSelection; today: string; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
}) {
  const { data, isLoading, error, refetch } = useBudgetPlan(selection);
  const { period, date, currency } = selection;
  return <>
    {data && <BudgetSummary data={data} selection={selection} />}
    <details className="budget-planner-reconcile">
      <summary>Reconcile statement balances</summary>
      <BudgetBalances key={currency} selection={selection} today={today} />
    </details>
    {error && data && <ErrorMessage message="Could not refresh the budget. Last loaded amounts are still shown."
      onRetry={() => void refetch()} />}
    {isLoading ? <LoadingSpinner message="Loading budget plan..." />
      : error && !data ? <ErrorMessage message={financeErrorMessage(error)} onRetry={() => void refetch()} />
      : data && (period === 'weekly' || period === 'monthly'
        ? <EditablePlan key={`${period}:${date}:${currency}`} selection={selection} data={data} onDirty={onDirty} onBusy={onBusy} />
        : <RollupPlan selection={selection} data={data} />)}
  </>;
}

export default function BudgetPlanner({ initialDate }: { initialDate: string }) {
  const [period, setPeriod] = useState<BudgetPeriod>('monthly');
  const [month, setMonth] = useState(initialDate.slice(0, 7));
  const [week, setWeek] = useState(initialDate);
  const [year, setYear] = useState(initialDate.slice(0, 4));
  const [quarter, setQuarter] = useState(String(Math.ceil(Number(initialDate.slice(5, 7)) / 3)));
  const [currency, setCurrency] = useState<string>('USD');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const latestYear = Number(initialDate.slice(0, 4)) + 5;
  const yearOptions = Array.from({ length: latestYear - 1899 }, (_, index) => latestYear - index);
  const validWeek = /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(week) && Number.isFinite(Date.parse(week));
  const date = period === 'weekly' ? validWeek ? monday(week) : ''
    : period === 'monthly' ? `${month}-01`
    : `${year}-${String(period === 'yearly' ? 1 : (Number(quarter) - 1) * 3 + 1).padStart(2, '0')}-01`;
  const selection = { date, currency, period };
  const changePlan = <T,>(current: T, next: T, apply: (value: T) => void) => {
    if (!busy && current !== next && confirmDraftDiscard(dirty ? budgetDiscardMessage : null)) apply(next);
  };
  return <section className="budget-planner" aria-labelledby="budget-planner-title">
    <h3 id="budget-planner-title">Budget planner</h3>
    <div className="budget-planner-controls" role="group" aria-label="Budget period">
      {(Object.keys(periods) as BudgetPeriod[]).map(option => <button key={option} type="button" className="btn-secondary"
        disabled={busy} aria-pressed={option === period} onClick={() => changePlan(period, option, setPeriod)}>{periods[option]}</button>)}
    </div>
    <div className="budget-planner-controls">
      {period === 'weekly' && <label>Pick a day in the week <input type="date" value={week} disabled={busy}
        onChange={event => validWeek && /^\d{4}-\d{2}-\d{2}$/.test(event.target.value) && monday(event.target.value) === date
          ? setWeek(event.target.value) : changePlan(week, event.target.value, setWeek)} /></label>}
      {period === 'monthly' && <label>Budget month <input type="month" value={month} disabled={busy}
        onChange={event => changePlan(month, event.target.value, setMonth)} /></label>}
      {(period === 'quarterly' || period === 'yearly') && <label>
        <span id="budget-year-label">Budget year</span>
        <select aria-labelledby="budget-year-label" value={year} onChange={event => setYear(event.target.value)}>
          {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>}
      {period === 'quarterly' && <label>Quarter <select value={quarter} onChange={event => setQuarter(event.target.value)}>
        {['1', '2', '3', '4'].map(q => <option key={q} value={q}>Q{q}</option>)}
      </select></label>}
      <label>Budget currency <select value={currency} disabled={busy} onChange={event => changePlan(currency, event.target.value, setCurrency)}>
        {financialCurrencies.map(code => <option key={code} value={code}>{code}</option>)}
      </select></label>
    </div>
    {period === 'weekly' && date && <p>Week starting {date} (Monday–Sunday). Edit this week independently of History year and monthly plans.</p>}
    {period !== 'weekly' && <p className="finance-muted">{period === 'monthly'
      ? 'Edit the selected month here. History year does not change this plan.'
      : 'Read-only totals from monthly plans in the selected budget year.'}</p>}
    {/^(?!0000)\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)
      ? <BudgetPlan selection={selection} today={initialDate} onDirty={setDirty} onBusy={setBusy} />
      : <p role="status">Choose a valid budget date to view your plan.</p>}
  </section>;
}
