import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  manual_actual?: string | null;
  records?: { id: string; date: string; currency: string; amount: string; description: string | null; source: string }[];
};
type PlanChange = Pick<BudgetLine, 'entry_type' | 'category' | 'planned'>;
const amountPattern = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/;

function ManualActual({ line, selection, close }: { line: BudgetLine; selection: BudgetSelection; close: () => void }) {
  const client = useQueryClient();
  const [amount, setAmount] = useState(line.manual_actual ?? '');
  const recorded = line.records?.length;
  const save = useMutation({
    mutationFn: (value: string | null) => api.put('/budgets/planner/actual', {
      category: line.category, entry_type: line.entry_type, amount: value,
    }, { params: selection }),
    onSuccess: close,
    onSettled: () => client.invalidateQueries({ queryKey: ['budget-planner'] }),
  });
  return <form className="plan-card" onSubmit={event => {
    event.preventDefault();
    if (!recorded && amountPattern.test(amount)) save.mutate(amount);
  }}>
    {!recorded && <>
      <label>Manual actual ({selection.currency})
        <input required inputMode="decimal" pattern={amountPattern.source.slice(1, -1)} value={amount}
          disabled={save.isPending} onChange={event => setAmount(event.target.value)} />
      </label>
      <small>Planner only. Matching transactions replace this amount, never add to it. Financial Review and source records won’t change.</small>
      <button className="btn-primary" disabled={save.isPending || amount === line.manual_actual}>
        {line.manual_actual == null ? 'Save manual actual' : 'Correct manual actual'}
      </button>
    </>}
    {line.manual_actual != null && <button type="button" className="btn-secondary" disabled={save.isPending}
      onClick={() => {
        if (window.confirm('Remove this manual actual? Recorded transactions will not change.')) save.mutate(null);
      }}>{recorded ? 'Reconcile: remove manual actual' : 'Remove manual actual'}</button>}
    {save.error && <p role="alert">{financeErrorMessage(save.error)}</p>}
  </form>;
}

function Actual({ line, selection }: { line: BudgetLine; selection: BudgetSelection }) {
  const { currency, period } = selection;
  const editable = period === 'weekly' || period === 'monthly';
  const manual = line.manual_actual != null;
  const recorded = !!line.records?.length;
  const value = line.actual === null ? 'No activity' : money(currency, cents(line.actual));
  const title = `${line.category} · ${line.entry_type} actual · ${line.period_start} · ${currency}`;
  return <DetailPanel title={title} triggerClassName="btn-secondary budget-actual" trigger={<>
    <span className="budget-actual-context">{title}: </span>{value}
    {manual && <small>{recorded ? 'Reconcile manual actual' : 'Manual actual'}</small>}
  </>}>{close => <>
    <p><strong>{value}</strong> · {period === 'weekly' ? 'Week' : 'Month'} starting {line.period_start}</p>
    <p>Only recorded {line.entry_type} transactions matching this category, period and currency count.
      A saved paystub can link to a deposit but doesn’t create one.</p>
    {recorded ? <ul>{line.records!.map(record => <li key={record.id}>
      <a href={`?view=transactions&transaction=${encodeURIComponent(record.id)}`}>{record.description || line.category}</a>
      {' · '}{record.date} · {record.source} · {money(record.currency, cents(record.amount))} {record.currency}
    </li>)}</ul> : line.actual !== null && !manual ? <p>Transaction details unavailable.</p> : <p>
      No matching transactions. <a href="?view=transactions">Record transaction</a> or <a href="?view=transactions&panel=import">Import statement</a>.
    </p>}
    {manual && <p>Manual actual: {money(currency, cents(line.manual_actual!))}.
      {recorded ? ' Superseded and excluded. Reconcile by removing it after checking the transactions. Otherwise it applies again if all matches disappear.'
        : ' Used instead of missing activity.'}</p>}
    {!editable && manual && <p>Open the corresponding month to manage this manual actual.</p>}
    {editable && (manual || line.actual === null) && <ManualActual line={line} selection={selection} close={close} />}
  </>}</DetailPanel>;
}

function useBudgetPlan(selection: BudgetSelection) {
  return useQuery({
    queryKey: ['budget-planner', selection],
    queryFn: async () => (await api.get<BudgetLine[]>('/budgets/planner', { params: selection })).data,
  });
}

function sumBudgetLines(lines: BudgetLine[], field: AmountField) {
  return lines.reduce((total, line) => total + cents(line[field] ?? '0'), 0n);
}

const hasActivity = (lines: BudgetLine[]) => lines.some(line => line.actual !== null);
const hasPlan = (lines: BudgetLine[]) => lines.some(line => line.planned !== null);
const incomplete = (lines: BudgetLine[]) => lines.some(line => line.planned !== null && line.actual === null);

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
    { label: 'Actual income', lines: income, actual: actualIncome, planned: hasIncomePlan ? plannedIncome : null },
    { label: 'Actual cash left', lines: data, actual: actualIncome - actualSpending, planned: hasIncomePlan || hasSpendingPlan ? plannedIncome - plannedSpending : null },
  ];
  return <>
    {data.some(line => line.manual_actual != null && !line.records?.length) &&
      <p>Totals include labeled manual actuals where transactions are missing.</p>}
    <dl className="finance-metrics" aria-label="Budget period totals">
      {metrics.map(({ label, lines, actual, planned }) => <div key={label}>
        <dt>{label}</dt>
        <dd><strong>{hasActivity(lines) ? money(currency, actual) : 'No activity'}</strong>
          {hasActivity(lines) && incomplete(lines) && <small>Recorded so far</small>}
          <small>{planned === null ? 'Not planned' : `Planned ${money(currency, planned)}`}</small></dd>
      </div>)}
    </dl>
    <section className="budget-spending" aria-label="Spent versus planned">
      <h4>Spent versus planned</h4>
      <div className="budget-spending-line">
        <span>Spent <strong>{hasActivity(expenses) ? money(currency, actualSpending) : 'No activity'}</strong></span>
        {hasSpendingPlan && hasActivity(expenses) && actualSpending >= 0n && <span className="budget-spending-track" aria-hidden="true"><span style={{ width: `${share(actualSpending)}%` }} /></span>}
      </div>
      {hasSpendingPlan ? <>
        <div className="budget-spending-line">
          <span>Planned <strong>{money(currency, plannedSpending)}</strong></span>
          {actualSpending >= 0n && <span className="budget-spending-track" aria-hidden="true"><span style={{ width: `${share(plannedSpending)}%` }} /></span>}
        </div>
        {hasActivity(expenses) && (incomplete(expenses) ? <p>Recorded so far</p> :
          <p><strong>{money(currency, remaining < 0n ? -remaining : remaining)}</strong> {remaining < 0n ? 'over budget' : 'remaining'}</p>)}
      </> : <p><strong>No budget set.</strong> Set a planned expense to compare it with spending.</p>}
      <DetailPanel title="Budget breakdown" trigger="View breakdown">{() => <>
        <p><strong>{periods[period]} · {date} · {currency}</strong></p>
        <p>Actuals include recorded income and expense transactions in this period and currency. Transfers and other currencies are excluded.
          {period === 'quarterly' || period === 'yearly' ? ' The plan sums saved monthly amounts, not weekly plans.' : ' The plan uses only amounts saved for this period.'}</p>
        <p>Manual actuals fill missing activity only. Remaining is planned expenses minus actual expenses. Cash left is income minus expenses, not the bank balance.
          Uncategorized or unplanned spending still counts toward total spending; blank plans are not shown as zero.</p>
        <p>Income difference is actual minus planned. Expense difference is planned minus actual.
          Missing activity is not zero. Paystubs alone do not record income.</p>
        {data.length ? <ul className="dashboard-card-list" role="list">
          {data.map(line => <li key={`${line.period_start}:${line.entry_type}:${line.category_key}`}>
            <strong>{line.category}</strong> · {line.entry_type === 'income' ? 'Income' : 'Expense'} · {line.period_start}
            <br />Planned: {line.planned === null ? 'Not planned' : money(currency, cents(line.planned))}
            {' · '}Actual: <Actual line={line} selection={selection} />
          </li>)}
        </ul> : <p>No saved plans or activity for this selection.</p>}
      </>}</DetailPanel>
    </section>
  </>;
}

const budgetDiscardMessage = 'Discard unsaved budget amounts?';

function EditablePlan({ selection, data, onDirty, onBusy }: {
  selection: BudgetSelection; data: BudgetLine[]; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
}) {
  const { currency, date, period } = selection;
  const client = useQueryClient();
  const [category, setCategory] = useState('');
  const [entryType, setEntryType] = useState<EntryType>('expense');
  const [newAmount, setNewAmount] = useState('');
  const [editor, setEditor] = useState<BudgetLine | 'new' | null>(null);
  const [showAll, setShowAll] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const close = () => { setEditor(null); setCategory(''); setNewAmount(''); };
  const open = (type: EntryType, line: BudgetLine | 'new', button?: HTMLButtonElement) => {
    if (button) trigger.current = button;
    save.reset();
    setSaved('');
    setEntryType(type);
    setEditor(line);
    setCategory(line === 'new' ? '' : line.category);
    setNewAmount(line === 'new' ? '' : line.planned ?? '');
  };
  const [saved, setSaved] = useState('');
  const save = useMutation({
    mutationFn: async (payload: PlanChange) => {
      await api.put('/budgets/planner', payload, { params: selection });
    },
    onSuccess: async (_, change) => {
      await client.invalidateQueries({ queryKey: ['budget-planner'] });
      close();
      setSaved(`${change.category}: ${change.planned === null ? 'plan cleared' : 'plan saved'}.`);
      requestAnimationFrame(() => {
        if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus();
        else notice.current?.focus();
      });
    },
  });
  const rows = (type: EntryType) => {
    const matching = new Map(data.filter(line => line.entry_type === type).map(line => [line.category_key, line]));
    if (showAll) for (const name of categories[type]) {
      const key = name.toLowerCase();
      if (!matching.has(key)) matching.set(key, { period_start: date, entry_type: type, category_key: key, category: name, planned: null, actual: null });
    }
    return [...matching.values()].sort((a, b) => a.category.localeCompare(b.category));
  };
  const income = rows('income');
  const expenses = rows('expense');
  const dirty = editor === 'new' ? Boolean(category.trim() || newAmount) : !!editor && newAmount !== (editor.planned ?? '');
  const discard = () => { close(); save.reset(); };
  useDraftNavigationWarning(dirty ? budgetDiscardMessage : null, discard);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { onBusy(save.isPending); return () => onBusy(false); }, [save.isPending, onBusy]);
  const format = (amount: bigint) => money(currency, amount);
  const difference = (lines: BudgetLine[], amount: bigint, expense = false) => {
    if (!hasPlan(lines) || !hasActivity(lines)) return '—';
    if (incomplete(lines)) return 'Recorded so far';
    if (!amount) return 'On plan';
    return <span className={amount < 0n ? 'budget-planner-negative' : undefined}>
      {format(amount < 0n ? -amount : amount)} {expense ? (amount < 0n ? 'over plan' : 'left') : (amount < 0n ? 'below plan' : 'above plan')}
    </span>;
  };
  const plannedNet = sumBudgetLines(income, 'planned') - sumBudgetLines(expenses, 'planned');
  const actualNet = sumBudgetLines(income, 'actual') - sumBudgetLines(expenses, 'actual');
  const name = category.trim();
  const existing = data.find(line => line.entry_type === entryType && line.category_key === name.toLowerCase());
  const duplicate = editor === 'new' && existing && existing.planned !== null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name || duplicate || save.isPending || !amountPattern.test(newAmount)) return;
    save.mutate({ entry_type: entryType, category: existing?.category ?? name, planned: newAmount });
  };

  return <>
    <div className="plan-actions" hidden={!!editor}>
      {(['income', 'expense'] as const).map(type => <button key={type} type="button" className="btn-primary"
        onClick={event => open(type, 'new', event.currentTarget)}>+ Plan {type}</button>)}
    </div>
    {editor && <form className="plan-card" key={editor === 'new' ? 'new' : `line:${editor.category_key}`} onSubmit={submit}>
      <strong>{editor === 'new' ? `Plan ${entryType}` : category} · {periods[period]} · {date} · {currency}</strong>
      {editor === 'new' && <label>Category
        <input autoFocus required pattern=".*\S.*" maxLength={100} list="plan-options" placeholder="Choose or type a category"
          disabled={save.isPending} value={category} onChange={event => setCategory(event.target.value)} />
        <datalist id="plan-options">{[...new Set([...categories[entryType], ...data.filter(line => line.entry_type === entryType)
          .map(line => line.category)])].map(item => <option key={item} value={item} />)}</datalist>
      </label>}
      {duplicate && existing ? <button type="button" className="btn-secondary" onClick={() => open(entryType, existing)}>
        Edit {existing.category} · {format(cents(existing.planned!))}
      </button> : <label>Planned amount ({currency})
        <input autoFocus={editor !== 'new'} required inputMode="decimal" pattern={amountPattern.source.slice(1, -1)}
          aria-label={`${category} planned ${entryType}`} disabled={save.isPending} value={newAmount}
          onChange={event => setNewAmount(event.target.value)} />
      </label>}
      {name.toLowerCase() === 'rsu sale proceeds' && <small>Use spendable sale proceeds, not vesting.</small>}
      {save.error && <p role="alert">{financeErrorMessage(save.error)}</p>}
      <div className="plan-actions">
        {!duplicate && <button className="btn-primary" type="submit" disabled={save.isPending || !dirty || !name}>
          {save.isPending ? 'Saving…' : editor !== 'new' && editor.planned !== null ? 'Save changes' : 'Save plan'}</button>}
        <button className="btn-secondary" type="button" disabled={save.isPending} onClick={() => {
          discard(); requestAnimationFrame(() => trigger.current?.focus());
        }}>Cancel</button>
        {editor !== 'new' && editor.planned !== null && <button type="button" className="btn-secondary" disabled={save.isPending}
          onClick={() => {
            if (window.confirm(`Remove the ${category} plan for this ${period === 'weekly' ? 'week' : 'month'}? Transactions will not change.`))
              save.mutate({ category, entry_type: entryType, planned: null });
          }}>Remove plan</button>}
      </div>
    </form>}
    <p role="status" tabIndex={-1} ref={notice}>{saved}</p>
    <BudgetSummary data={data} selection={selection} />
    <button type="button" className="btn-secondary" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}>
      {showAll ? 'Hide unused categories' : 'Show all categories'}
    </button>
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
                {line.planned === null ? 'Not planned' : format(cents(line.planned))}{' '}
                <button type="button" className="btn-secondary" disabled={!!editor}
                  aria-label={`${line.planned === null ? 'Set plan for' : 'Edit'} ${line.category} ${line.entry_type}`}
                  onClick={event => open(line.entry_type, line, event.currentTarget)}>{line.planned === null ? 'Set plan' : 'Edit'}</button></td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Actual</span><Actual line={line} selection={selection} /></td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Difference</span>{difference([line], (cents(line.actual ?? '0') - cents(line.planned ?? '0')) * direction, direction < 0n)}</td>
            </tr>)}
            <tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Total {label.toLowerCase()}</th>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Planned</span>{hasPlan(lines) ? format(planned) : 'Not planned'}</td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Actual</span>{hasActivity(lines) ? format(actual) : 'No activity'}</td>
              <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Difference</span>{difference(lines, (actual - planned) * direction, direction < 0n)}</td></tr>
          </tbody>;
        })}
        <tfoot role="rowgroup"><tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Net cash flow</th>
          <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Planned</span>{hasPlan(data) ? format(plannedNet) : 'Not planned'}</td>
          <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Actual</span>{hasActivity(data) ? format(actualNet) : 'No activity'}</td>
          <td role="cell"><span className="budget-mobile-label" aria-hidden="true">Difference</span>{difference(data, actualNet - plannedNet)}</td></tr></tfoot>
      </table>
    </div>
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
  const byMonth = new Map(data.map(line => [`${line.entry_type}:${line.category_key}:${line.period_start}`, line]));
  const cell = (key: string, index: number, value?: bigint) => {
    const line = byMonth.get(`${key}:${months[index]}`);
    return field === 'actual' && line?.records ? <Actual line={line} selection={selection} /> : display(value);
  };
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
      {values.map((value, i) => <td key={months[i]}>{cell(key, i, value)}</td>)}
      <td>{display(total)}</td><td>{display(average)}{count > 0 && <small className="budget-planner-count"> · {count} mo.</small>}</td>
    </tr>;
  };
  return <>
    <div className="budget-planner-controls" role="group" aria-label="Rollup amounts">
      <button type="button" className="btn-secondary" aria-pressed={field === 'actual'} onClick={() => setField('actual')}>Actual</button>
      <button type="button" className="btn-secondary" aria-pressed={field === 'planned'} onClick={() => setField('planned')}>Planned</button>
    </div>
    <p>{field === 'planned' ? 'Saved monthly plans' : 'Monthly actuals'} only. Weekly amounts are not added again. Averages skip blanks and include recorded zeros.</p>
    <div className="budget-rollup-details" aria-label={`${periods[selection.period]} budget categories`}>
      {[...groups.flat(), net].map(({ label, key, count, total, values, average }) => <details key={key}>
        <summary><span>{label}</span> <strong>{display(total)}</strong></summary>
        <dl>
          {values.map((value, i) => <div key={months[i]}><dt>{monthLabels[i]}</dt><dd>{cell(key, i, value)}</dd></div>)}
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
    {data && (period === 'quarterly' || period === 'yearly') && <BudgetSummary data={data} selection={selection} />}
    {error && data && <ErrorMessage message="Could not refresh the budget. Last loaded amounts are still shown."
      onRetry={() => void refetch()} />}
    {isLoading ? <LoadingSpinner message="Loading budget plan..." />
      : error && !data ? <ErrorMessage message={financeErrorMessage(error)} onRetry={() => void refetch()} />
      : data && (period === 'weekly' || period === 'monthly'
        ? <EditablePlan key={`${period}:${date}:${currency}`} selection={selection} data={data} onDirty={onDirty} onBusy={onBusy} />
        : <RollupPlan selection={selection} data={data} />)}
    <details className="budget-planner-reconcile">
      <summary>Reconcile statement balances</summary>
      <BudgetBalances key={currency} selection={selection} today={today} />
    </details>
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
    {period === 'weekly' && date && <p>Week of {date} · Separate from monthly plans</p>}
    {(period === 'quarterly' || period === 'yearly') && <label>Read-only · Edit a month
      <select value="" onChange={event => {
        if (event.target.value) { setMonth(event.target.value); setPeriod('monthly'); }
      }}>
        <option value="">Choose month</option>
        {Array.from({ length: period === 'yearly' ? 12 : 3 }, (_, offset) => {
          const value = `${year}-${String(Number(date.slice(5, 7)) + offset).padStart(2, '0')}`;
          return <option key={value} value={value}>{value}</option>;
        })}
      </select>
    </label>}
    {/^(?!0000)\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)
      ? <BudgetPlan selection={selection} today={initialDate} onDirty={setDirty} onBusy={setBusy} />
      : <p role="status">Choose a valid budget date to view your plan.</p>}
  </section>;
}
