import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeAverageCents, financeCents as cents, financeErrorMessage, financeMoneyFromCents as money, financialCurrencies } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import BudgetBalances from './BudgetBalances';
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
const categories = {
  income: ['Salary', 'Bonus', 'RSU sale proceeds', 'Relocation stipend', 'Relocation reimbursement', 'Other income'],
  expense: ['Housing', 'Utilities', 'Groceries', 'Transportation', 'Insurance', 'Dining', 'Tax Payments', 'Tithe', 'Offering', 'Family support'],
};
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

function BudgetSummary({ data, currency }: { data: BudgetLine[]; currency: string }) {
  const income = data.filter(line => line.entry_type === 'income');
  const expenses = data.filter(line => line.entry_type === 'expense');
  const actualIncome = sumBudgetLines(income, 'actual');
  const plannedIncome = sumBudgetLines(income, 'planned');
  const actualSpending = sumBudgetLines(expenses, 'actual');
  const plannedSpending = sumBudgetLines(expenses, 'planned');
  const metrics = [
    { label: 'Actual income', actual: actualIncome, planned: plannedIncome },
    { label: 'Actual spending', actual: actualSpending, planned: plannedSpending },
    { label: 'Actual cash left', actual: actualIncome - actualSpending, planned: plannedIncome - plannedSpending },
  ];
  return <dl className="finance-metrics" aria-label="Budget period totals">
    {metrics.map(({ label, actual, planned }) => <div key={label}>
      <dt>{label}</dt>
      <dd><strong>{money(currency, actual)}</strong><small>Planned {money(currency, planned)}</small></dd>
    </div>)}
  </dl>;
}

function LineEditor({ line, busy, onSave }: {
  line: BudgetLine;
  busy: boolean;
  onSave: (change: PlanChange) => void;
}) {
  const [draft, setDraft] = useState(line.planned ?? '');
  const label = `${line.category} planned ${line.entry_type === 'income' ? 'income' : 'expense'}`;
  return <form className="budget-planner-editor" onSubmit={event => {
    event.preventDefault();
    onSave({ entry_type: line.entry_type, category: line.category, planned: draft || null });
  }}>
    <input aria-label={label} inputMode="decimal" pattern={amountPattern.source.slice(1, -1)} placeholder="Not planned"
      value={draft} onChange={event => setDraft(event.target.value)} />
    <button className="btn-secondary" type="submit" disabled={busy || draft === (line.planned ?? '')}
      aria-label={`Save ${label}`}>Save</button>
  </form>;
}

function EditablePlan({ selection, data }: { selection: BudgetSelection; data: BudgetLine[] }) {
  const { currency, date, period } = selection;
  const client = useQueryClient();
  const [category, setCategory] = useState('');
  const [entryType, setEntryType] = useState<EntryType>('expense');
  const [newAmount, setNewAmount] = useState('');
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState('');
  const save = useMutation({
    mutationFn: async (change: PlanChange & { newCategory?: boolean }) => {
      const { newCategory: _newCategory, ...payload } = change;
      await api.put('/budgets/planner', payload, { params: selection });
    },
    onMutate: () => { setSaved(''); setFormError(''); },
    onSuccess: async (_, change) => {
      await client.invalidateQueries({ queryKey: ['budget-planner'] });
      if (change.newCategory) { setCategory(''); setNewAmount(''); }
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
      <table>
        <thead><tr><th scope="col">Category</th><th scope="col">Planned</th><th scope="col">Actual</th><th scope="col">Difference</th></tr></thead>
        {([['Income', income], ['Expenses', expenses]] as const).map(([label, lines]) => {
          const planned = sumBudgetLines(lines, 'planned');
          const actual = sumBudgetLines(lines, 'actual');
          const direction = label === 'Income' ? 1n : -1n;
          return <tbody key={label}>
            <tr className="budget-planner-subtotal"><th colSpan={4} scope="rowgroup">{label}</th></tr>
            {lines.map(line => <tr key={line.category_key}>
              <th scope="row">{line.category}</th>
              <td><LineEditor key={line.planned ?? 'blank'} line={line} busy={save.isPending} onSave={save.mutate} /></td>
              <td>{line.actual === null ? '—' : format(cents(line.actual))}</td>
              <td>{line.planned === null ? '—' : difference((cents(line.actual ?? '0') - cents(line.planned)) * direction)}</td>
            </tr>)}
            <tr className="budget-planner-subtotal"><th scope="row">Total {label.toLowerCase()}</th><td>{format(planned)}</td>
              <td>{format(actual)}</td><td>{difference((actual - planned) * direction)}</td></tr>
          </tbody>;
        })}
        <tfoot><tr className="budget-planner-subtotal"><th scope="row">Net cash flow</th><td>{format(plannedNet)}</td>
          <td>{format(actualNet)}</td><td>{difference(actualNet - plannedNet)}</td></tr></tfoot>
      </table>
    </div>
    <p>Income difference is actual minus planned. Expense difference is planned minus actual.
      A dash means no amount was entered or recorded. Where a plan exists, no recorded activity counts as zero actual.</p>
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
  const renderRow = (label: string, values: (bigint | undefined)[], key: string, isSubtotal = false) => {
    const observed = values.filter(value => value !== undefined);
    const total = observed.length ? sum(observed) : undefined;
    const average = total === undefined ? undefined : financeAverageCents(total, observed.length);
    return <tr key={key} className={isSubtotal ? 'budget-planner-subtotal' : undefined}>
      <th scope="row">{label}</th>
      {values.map((value, i) => <td key={months[i]}>{display(value)}</td>)}
      <td>{display(total)}</td><td>{display(average)}{observed.length > 0 && <small className="budget-planner-count"> · {observed.length} mo.</small>}</td>
    </tr>;
  };
  return <>
    <div className="budget-planner-controls" role="group" aria-label="Rollup amounts">
      <button type="button" className="btn-secondary" aria-pressed={field === 'actual'} onClick={() => setField('actual')}>Actual</button>
      <button type="button" className="btn-secondary" aria-pressed={field === 'planned'} onClick={() => setField('planned')}>Planned</button>
    </div>
    <p>{field === 'planned' ? 'Saved monthly plans' : 'Recorded monthly activity'} only. Weekly plans are not added again. Averages skip blanks and include recorded zeros.</p>
    <div className="budget-planner-scroll" tabIndex={0} role="region" aria-label={`${periods[selection.period]} budget rollup`}>
      <table className="budget-planner-rollup">
        <thead><tr><th scope="col">Category</th>{months.map(month =>
          <th key={month} scope="col">{monthFormat.format(new Date(`${month}T00:00:00Z`))}</th>)}
          <th scope="col">Total</th><th scope="col">Monthly average</th></tr></thead>
        {(['income', 'expense'] as const).map(type => <tbody key={type}>
          {[...series.entries()].filter(([, row]) => row.type === type && row.values.size)
            .sort(([, a], [, b]) => a.label.localeCompare(b.label))
            .map(([key, row]) => renderRow(row.label, months.map(month => row.values.get(month)), key))}
          {renderRow(type === 'income' ? 'Total income' : 'Total expenses', type === 'income' ? income : expenses, `subtotal-${type}`, true)}
        </tbody>)}
        <tfoot>{renderRow('Net cash flow', income.map((value, i) =>
          value === undefined && expenses[i] === undefined ? undefined : (value ?? 0n) - (expenses[i] ?? 0n)), 'net', true)}</tfoot>
      </table>
    </div>
  </>;
}

function BudgetPlan({ selection, today }: { selection: BudgetSelection; today: string }) {
  const { data, isLoading, error, refetch } = useBudgetPlan(selection);
  const { period, date, currency } = selection;
  return <>
    {!error && data && <BudgetSummary data={data} currency={currency} />}
    <BudgetBalances key={currency} selection={selection} today={today} />
    {isLoading ? <LoadingSpinner message="Loading budget plan..." />
      : error ? <ErrorMessage message={financeErrorMessage(error)} onRetry={() => void refetch()} />
      : data && (period === 'weekly' || period === 'monthly'
        ? <EditablePlan key={`${period}:${date}:${currency}`} selection={selection} data={data} />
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
  const latestYear = Number(initialDate.slice(0, 4)) + 5;
  const yearOptions = Array.from({ length: latestYear - 1899 }, (_, index) => latestYear - index);
  const validWeek = /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(week) && Number.isFinite(Date.parse(week));
  const date = period === 'weekly' ? validWeek ? monday(week) : ''
    : period === 'monthly' ? `${month}-01`
    : `${year}-${String(period === 'yearly' ? 1 : (Number(quarter) - 1) * 3 + 1).padStart(2, '0')}-01`;
  const selection = { date, currency, period };
  return <section className="budget-planner" aria-labelledby="budget-planner-title">
    <h3 id="budget-planner-title">Budget planner</h3>
    <p>Compare plans with recorded transactions in the selected currency. Transfers are excluded.
      For RSUs, record only spendable sale proceeds as budget income, not vesting.</p>
    <div className="budget-planner-controls" role="group" aria-label="Budget period">
      {(Object.keys(periods) as BudgetPeriod[]).map(option => <button key={option} type="button" className="btn-secondary"
        aria-pressed={option === period} onClick={() => setPeriod(option)}>{periods[option]}</button>)}
    </div>
    <div className="budget-planner-controls">
      {period === 'weekly' && <label>Pick a day in the week <input type="date" value={week} onChange={event => setWeek(event.target.value)} /></label>}
      {period === 'monthly' && <label>Budget month <input type="month" value={month} onChange={event => setMonth(event.target.value)} /></label>}
      {(period === 'quarterly' || period === 'yearly') && <label>
        <span id="budget-year-label">Budget year</span>
        <select aria-labelledby="budget-year-label" value={year} onChange={event => setYear(event.target.value)}>
          {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>}
      {period === 'quarterly' && <label>Quarter <select value={quarter} onChange={event => setQuarter(event.target.value)}>
        {['1', '2', '3', '4'].map(q => <option key={q} value={q}>Q{q}</option>)}
      </select></label>}
      <label>Budget currency <select value={currency} onChange={event => setCurrency(event.target.value)}>
        {financialCurrencies.map(code => <option key={code} value={code}>{code}</option>)}
      </select></label>
    </div>
    {period === 'weekly' && date && <p>Week starting {date} (Monday–Sunday). Weekly plans are saved separately from monthly plans.</p>}
    {/^(?!0000)\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)
      ? <BudgetPlan selection={selection} today={initialDate} />
      : <p role="status">Choose a valid budget date to view your plan.</p>}
  </section>;
}
