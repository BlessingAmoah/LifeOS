import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from './DraftNavigationGuard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeAverageCents, financeCents as cents, financeDecimalFromCents, financeErrorMessage, financeMoneyFromCents as money, financialCurrencies } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import BudgetBalances from './BudgetBalances';
import DetailPanel from './DetailPanel';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import ConfirmButton from './ConfirmButton';
import BudgetBulkTools from './BudgetBulkTools';
import MonthlyBudgetSheet, { type ComparisonMonth } from './MonthlyBudgetSheet';
import { columnCells, columnFields, columnHeads, type WorkspaceColumn } from './BudgetWorkspaceColumns';
import { budgetAmountPattern as amountPattern } from '../utils/budgetPlan';
import { budgetHouseholdGroup, budgetTrackerFor } from '../data/budgetCategories';
import { useBudgetCategoryNames } from '../hooks/useBudgetCategoryNames';
import type { ReportFilters } from './BudgetWorkspace';
import { unclassifiedGroup, useSpendingGroups, type SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import ShortHelp from './ShortHelp';
import { AddFinanceCategory, FinanceCategoryOptions } from './FinanceCategoryCatalog';
import './BudgetPlanner.css';

type EntryType = 'income' | 'expense';
type EditablePeriod = 'weekly' | 'monthly';
type BudgetPeriod = EditablePeriod | 'quarterly' | 'yearly';
type AmountField = 'planned' | 'actual';
type PlanLayout = 'compact' | 'wide';
const periods = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
export type BudgetSelection = { period: BudgetPeriod; date: string; currency: string };
function reportScope({ period, date, currency }: BudgetSelection): ReportFilters {
  const end = new Date(`${date}T00:00:00Z`);
  if (period === 'weekly') end.setUTCDate(end.getUTCDate() + 6);
  else {
    end.setUTCMonth(end.getUTCMonth() + (period === 'monthly' ? 1 : period === 'quarterly' ? 3 : 12));
    end.setUTCDate(0);
  }
  return { start_date: date, end_date: end.toISOString().slice(0, 10), currency };
}
function trackerLocation(tracker: string, selection: BudgetSelection, category?: string) {
  const { start_date, end_date, currency } = reportScope(selection);
  const params = new URLSearchParams({ view: 'budgets', budget: tracker, report_from: start_date, report_to: end_date, report_currency: currency });
  if (category) params.set('tracker_category', category);
  return `?${params}`;
}
type BudgetLine = {
  period_start: string;
  entry_type: EntryType;
  category_key: string;
  category: string;
  planned: string | null;
  actual: string | null;
  spending_group?: SpendingGroup | null;
  manual_actual?: string | null;
  records?: { id: string; date: string; currency: string; amount: string; description: string | null; source: string }[];
  months?: (BudgetLine & { actual: string })[];
};
type PlanChange = Pick<BudgetLine, 'entry_type' | 'category' | 'planned'>;
type PlanTarget = Pick<BudgetLine, 'period_start' | 'category_key' | 'spending_group'> & PlanChange;
const isLongPeriod = (period: BudgetPeriod) => period === 'quarterly' || period === 'yearly';
const usesManualActual = (line: BudgetLine) => line.manual_actual != null && !line.records?.length;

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
    {line.manual_actual != null && <ConfirmButton className="btn-secondary" disabled={save.isPending}
      confirmationTitle="Remove this manual actual?" consequence="Recorded transactions will not change."
      confirmLabel="Remove manual actual" onConfirm={() => save.mutate(null)}>
      {recorded ? 'Reconcile: remove manual actual' : 'Remove manual actual'}
    </ConfirmButton>}
    {save.error && <p role="alert">{financeErrorMessage(save.error)}</p>}
  </form>;
}

const actualKey = (line: BudgetLine) => `${line.entry_type}:${line.category_key}`;

function ActualDetails({ line, selection, close, origin = line, returned = false }: {
  line: BudgetLine; selection: BudgetSelection; close: () => void; origin?: BudgetLine; returned?: boolean;
}) {
  const [params] = useSearchParams();
  const { original } = useBudgetCategoryNames();
  const { currency, period } = selection;
  const editable = period === 'weekly' || period === 'monthly';
  const manual = line.manual_actual != null;
  const recorded = !!line.records?.length;
  const value = line.actual === null ? 'No matching activity' : money(currency, cents(line.actual));
  const tracker = budgetTrackerFor(original(line.entry_type, line.category_key)) ?? (line.spending_group === 'debt' ? 'debt' : undefined);
  const dismissForLink = returned ? undefined : close;
  const trackerLink = tracker && <Link onClick={dismissForLink} to={trackerLocation(tracker, selection, line.category_key)}>Open category tracker</Link>;
  const transactionLink = (id: string) => `?${new URLSearchParams({
    view: 'transactions', transaction: id, actual_period: period, actual_date: selection.date,
    actual_currency: currency, budget_actual: actualKey(origin),
    ...(origin !== line && { actual_month: line.period_start }),
  })}`;
  const variance = line.planned != null && line.actual != null ? cents(line.actual) - cents(line.planned) : null;
  const breakdown = variance !== null && <p>Planned: {money(currency, cents(line.planned!))} · Actual is{' '}
    {variance === 0n ? 'on plan' : `${money(currency, variance < 0n ? -variance : variance)} ${variance > 0n ? 'above' : 'below'} plan`}.</p>;
  if (line.months) return <>
    <p><strong>{value}</strong> · {periods[period]} starting {line.period_start}</p>
    {breakdown}
    {trackerLink}
    <p>Actuals add monthly activity, including manual actuals where no matching transactions exist. Weekly activity is not counted again.</p>
    {line.months.length ? line.months.map(month => <details className="budget-row-records" key={month.period_start}
      open={params.get('budget_actual') === actualKey(line) && params.get('actual_month') === month.period_start ? true : undefined}>
      <summary>{month.period_start.slice(0, 7)} · {money(currency, cents(month.actual))}</summary>
      <ActualDetails line={month} selection={selection} close={close} origin={origin} returned={returned} />
    </details>) : <p>No matching activity for this period. Add manual actuals in the corresponding month.</p>}
  </>;
  return <>
    <p><strong>{value}</strong> · {period === 'weekly' ? 'Week' : 'Month'} starting {line.period_start}</p>
    {breakdown}
    {trackerLink}
    <p>Only recorded {line.entry_type} transactions matching this category, period and currency count.
      {' '}Transfers are excluded. Linked refunds reduce expense actuals in the period when the refund was recorded.
      {' '}A saved paystub can link to a deposit but doesn’t create one.</p>
    {recorded ? <ul>{line.records!.map(record => <li key={record.id}>
      <Link onClick={dismissForLink} to={transactionLink(record.id)}>{record.description || line.category}</Link>
      {' · '}{record.date} · {record.source} · {money(record.currency, cents(record.amount))} {record.currency}
    </li>)}</ul> : line.actual !== null && !manual ? <p>Transaction details unavailable.</p> : <p>
      No matching transactions. <a href="?view=transactions">Record transaction</a> or <a href="?view=transactions&panel=import">Import statement</a>.
    </p>}
    {manual && <p>Manual actual: {money(currency, cents(line.manual_actual!))}.
      {recorded ? ' Superseded and excluded. Reconcile by removing it after checking the transactions. Otherwise it applies again if all matches disappear.'
        : ' Used instead of missing activity.'}</p>}
    {!editable && manual && <p>Open the corresponding month to manage this manual actual.</p>}
    {editable && (manual || line.actual === null) && <ManualActual line={line} selection={selection} close={close} />}
  </>;
}

function Actual({ line, selection }: { line: BudgetLine; selection: BudgetSelection }) {
  const { currency } = selection;
  const title = `${line.category} · ${line.entry_type} actual · ${line.period_start} · ${currency}`;
  return <DetailPanel title={title} triggerClassName="btn-secondary budget-actual" trigger={<>
    <span className="budget-actual-context">{title}: </span>{line.actual === null ? 'No activity' : money(currency, cents(line.actual))}
    {line.manual_actual != null && <small>{line.records?.length ? 'Reconcile manual actual' : 'Manual actual'}</small>}
    {line.months?.some(usesManualActual) && <small>Includes manual actuals</small>}
  </>}>{close => <ActualDetails line={line} selection={selection} close={close} />}</DetailPanel>;
}

function PlanRowActions({ line, unit, disabled, onRemove }: {
  line: BudgetLine; unit: string; disabled: boolean; onRemove: (button: HTMLButtonElement, close: () => void) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return <DetailPanel title={`${line.category} · ${line.entry_type} actions`} triggerRef={trigger}
    triggerClassName="btn-secondary budget-row-menu"
    trigger={<><span className="budget-actual-context">Actions for {line.category} {line.entry_type}</span><span aria-hidden="true">⋯</span></>}>
    {close => <ConfirmButton className="btn-secondary" disabled={disabled}
      confirmationTitle={`Remove the ${line.category} plan for this ${unit}?`} consequence="Transactions will not change."
      confirmLabel="Remove plan" onConfirm={() => {
      if (trigger.current) onRemove(trigger.current, close);
    }}>Remove plan</ConfirmButton>}
  </DetailPanel>;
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

function periodPlan(selection: BudgetSelection, targets: PlanTarget[], monthly: BudgetLine[]) {
  const key = (line: PlanTarget) => `${line.entry_type}:${line.category_key}`;
  const grouped = new Map<string, BudgetLine>(targets.map(line => [key(line), { ...line, actual: null, months: [] }]));
  for (const month of monthly) {
    if (month.actual === null) continue;
    const id = key(month);
    const line = grouped.get(id) ?? { period_start: selection.date, entry_type: month.entry_type,
      category: month.category, category_key: month.category_key, planned: null, actual: null,
      spending_group: month.spending_group, months: [] };
    const months = line.months ?? [];
    months.push({ ...month, actual: month.actual });
    grouped.set(id, { ...line, months, actual: financeDecimalFromCents(cents(line.actual ?? '0') + cents(month.actual)) });
  }
  return [...grouped.values()];
}

const hasActivity = (lines: BudgetLine[]) => lines.some(line => line.actual !== null);
const hasPlan = (lines: BudgetLine[]) => lines.some(line => line.planned !== null);
const incomplete = (lines: BudgetLine[]) => lines.some(line => line.planned !== null && line.actual === null);

function BudgetSummary({ data, selection }: { data: BudgetLine[]; selection: BudgetSelection }) {
  const { currency } = selection;
  const income = data.filter(line => line.entry_type === 'income');
  const expenses = data.filter(line => line.entry_type === 'expense');
  const actualIncome = sumBudgetLines(income, 'actual');
  const plannedIncome = sumBudgetLines(income, 'planned');
  const actualSpending = sumBudgetLines(expenses, 'actual');
  const plannedSpending = sumBudgetLines(expenses, 'planned');
  const hasSpendingPlan = expenses.some(line => line.planned !== null);
  const hasIncomePlan = income.some(line => line.planned !== null);
  const metrics = [
    { label: 'Actual income', lines: income, actual: actualIncome, planned: hasIncomePlan ? plannedIncome : null },
    { label: 'Actual spending', lines: expenses, actual: actualSpending, planned: hasSpendingPlan ? plannedSpending : null },
    { label: 'Net cash flow', lines: data, actual: actualIncome - actualSpending, planned: hasIncomePlan || hasSpendingPlan ? plannedIncome - plannedSpending : null },
  ];
  const remaining = hasSpendingPlan && hasActivity(expenses) && !incomplete(expenses) ? plannedSpending - actualSpending : null;
  return <details className="budget-period-summary">
    <summary>
      <span>Net cash flow <strong>{hasActivity(data) ? money(currency, actualIncome - actualSpending) : 'No activity'}</strong>
        {hasActivity(data) && incomplete(data) ? ' so far' : ''}</span>
      <span>Budget remaining <strong>{remaining !== null ? money(currency, remaining)
        : !hasSpendingPlan ? 'Not planned' : hasActivity(expenses) ? 'Incomplete' : 'No activity'}</strong></span>
      <span className="visually-hidden">Show period totals</span>
    </summary>
    <dl className="finance-metrics" aria-label="Budget period totals">
      {metrics.map(({ label, lines, actual, planned }) => <div key={label}>
        <dt>{label}</dt>
        <dd><strong>{hasActivity(lines) ? money(currency, actual) : 'No activity'}</strong>
          {hasActivity(lines) && incomplete(lines) && <small>Recorded so far</small>}
          <small>{planned === null ? 'Not planned' : `Planned ${money(currency, planned)}`}</small></dd>
      </div>)}
    </dl>
  </details>;
}

function ExpenseGroupSummary({ data, currency }: { data: BudgetLine[]; currency: string }) {
  const expenses = data.filter(line => line.entry_type === 'expense' && (line.planned !== null || line.actual !== null));
  const { groups } = useSpendingGroups(expenses.some(line => line.spending_group?.startsWith('custom:')));
  const unknownGroups = [...new Set(expenses.flatMap(line => line.spending_group &&
    !groups.some(group => group.key === line.spending_group) ? [line.spending_group] : []))];
  const expenseGroups = [...groups, ...unknownGroups.map(key => ({ key, label: 'Custom group' })), unclassifiedGroup];
  if (!expenses.length) return null;
  return <section className="budget-expense-groups" aria-labelledby="budget-expense-groups-title">
    <div className="section-help">
      <h4 id="budget-expense-groups-title">Spending by group</h4>
      <ShortHelp term="spending remaining">Remaining is the group’s period target minus recorded spending, not your account balance or net cash flow. Unplanned expenses count toward group spending. A comparison needs a target and activity for the planned categories.</ShortHelp>
    </div>
    <table aria-label="Planned and actual spending by group" role="table">
      <thead role="rowgroup"><tr role="row">{['Group', 'Planned', 'Actual', 'Remaining'].map(column =>
        <th key={column} scope="col" role="columnheader">{column}</th>)}</tr></thead>
      <tbody role="rowgroup">{expenseGroups.map(group => {
        const lines = expenses.filter(line => (line.spending_group ?? null) === group.key);
        if (!lines.length) return null;
        const planned = hasPlan(lines) ? sumBudgetLines(lines, 'planned') : null;
        const actual = hasActivity(lines) ? sumBudgetLines(lines, 'actual') : null;
        const partial = actual !== null && incomplete(lines);
        const remaining = planned === null || actual === null || partial ? null : planned - actual;
        return <tr key={group.key ?? 'unclassified'} role="row">
          <th scope="row" role="rowheader">{group.label}</th>
          <td role="cell">{planned === null ? 'Not planned' : money(currency, planned)}</td>
          <td role="cell">{actual === null ? 'No activity' : money(currency, actual)}{partial && <small>Recorded so far</small>}</td>
          <td role="cell">{remaining === null ? '—' : remaining < 0n
            ? <strong className="budget-planner-negative">{money(currency, -remaining)} over plan</strong>
            : <strong>{money(currency, remaining)} remaining</strong>}</td>
        </tr>;
      })}</tbody>
    </table>
  </section>;
}

function BudgetSpendingDetails({ data, selection }: { data: BudgetLine[]; selection: BudgetSelection }) {
  const { currency, date, period } = selection;
  const expenses = data.filter(line => line.entry_type === 'expense');
  const actualSpending = sumBudgetLines(expenses, 'actual');
  const plannedSpending = sumBudgetLines(expenses, 'planned');
  const hasSpendingPlan = hasPlan(expenses);
  const remaining = plannedSpending - actualSpending;
  const scale = plannedSpending > actualSpending ? plannedSpending : actualSpending;
  const share = (value: bigint) => scale > 0n && value > 0n ? Number(value * 10000n / scale) / 100 : 0;
  return <details className="budget-planner-reconcile">
      <summary>Spending breakdown and calculations</summary>
      <section className="budget-spending" aria-label="Spent versus planned">
      {data.some(line => usesManualActual(line) || line.months?.some(usesManualActual)) &&
        <p>Totals include labeled manual actuals where transactions are missing.</p>}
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
          {' The plan uses only targets saved for this period.'}</p>
        <p>Unallocated is planned income minus planned allocations. Savings and investment transfers and transfers to linked debt accounts are not spending.
          Do not also record the principal of a linked loan transfer as an expense; record interest or fees separately.</p>
        <p>Manual actuals fill missing activity only. Remaining is planned expenses minus actual expenses. Net cash flow is income minus expenses, not the account balance.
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
    </details>;
}

const budgetDiscardMessage = 'Discard unsaved budget amounts?';
const planLineKey = (line: BudgetLine) => `${line.entry_type}:${line.category_key}`;
type ComparisonEdit = { month: ComparisonMonth; finish: (notice?: string) => void };

function EditablePlan({ selection, data, onDirty, onBusy, displayOptions, comparisonEdit, columns }: {
  selection: BudgetSelection; data: BudgetLine[]; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
  displayOptions: ReactNode;
  columns: WorkspaceColumn[];
  comparisonEdit?: ComparisonEdit;
}) {
  const { currency, date, period } = selection;
  const client = useQueryClient();
  const { presets, original, catalogLabels } = useBudgetCategoryNames();
  const [category, setCategory] = useState('');
  const [entryType, setEntryType] = useState<EntryType>('expense');
  const [editor, setEditor] = useState<BudgetLine | 'new' | null>(() => {
    if (!comparisonEdit) return null;
    const { type, category, rowKey } = comparisonEdit.month;
    return data.find(line => planLineKey(line) === rowKey) ?? {
      period_start: date, entry_type: type, category, category_key: rowKey.slice(type.length + 1), planned: null, actual: null,
    };
  });
  const [newAmount, setNewAmount] = useState(() => editor && editor !== 'new' ? editor.planned ?? '' : '');
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchExpanded = searchOpen || search.length > 0;
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);
  const userId = useAuthStore(auth => auth.user?.id);
  const layoutKey = userId ? `lifeos:budget-layout:${userId}` : null;
  const [layoutChoice, setLayoutChoice] = useState<{ key: string | null; rows: boolean }>();
  const storedLayout = readLocalWorkspace<boolean | null>(layoutKey, null);
  const compactRows = layoutChoice?.key === layoutKey ? layoutChoice.rows
    : storedLayout ?? data.length > 0;
  const planMenu = useRef<HTMLButtonElement>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
  const [editingLayout, setEditingLayout] = useState<PlanLayout>(() =>
    comparisonEdit && window.matchMedia('(max-width: 768px)').matches ? 'compact' : 'wide');
  const [inputError, setInputError] = useState('');
  const [bulkDirty, setBulkDirty] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const layouts = useRef<Record<PlanLayout, HTMLDivElement | null>>({ wide: null, compact: null });
  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)');
    const update = () => setEditingLayout(media.matches ? 'compact' : 'wide');
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const focusAfterSave = useRef<(() => void) | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const close = () => { setEditor(null); setCategory(''); setNewAmount(''); };
  const open = (type: EntryType, line: BudgetLine | 'new', button: HTMLButtonElement, layout?: PlanLayout) => {
    trigger.current = button;
    if (layout) setEditingLayout(layout);
    setInputError('');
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
      if (comparisonEdit) {
        comparisonEdit.finish(`${change.category}: plan saved.`);
        return;
      }
      close();
      setSaved(`${change.category}: ${change.planned === null ? 'plan cleared' : 'plan saved'}.`);
      requestAnimationFrame(() => {
        const focus = focusAfterSave.current;
        focusAfterSave.current = null;
        if (focus) focus();
        else if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus();
        else notice.current?.focus();
      });
    },
  });
  const rows = (type: EntryType) => {
    if (comparisonEdit) {
      if (!editor || editor === 'new' || editor.entry_type !== type) return [];
      return [data.find(line => planLineKey(line) === planLineKey(editor)) ?? editor];
    }
    const matching = new Map(data.filter(line => line.entry_type === type).map(line => [line.category_key, line]));
    if (showAll) for (const name of presets(type)) {
      const key = name.toLowerCase();
      if (!matching.has(key)) matching.set(key, { period_start: date, entry_type: type, category_key: key, category: name,
        planned: null, actual: null, ...(isLongPeriod(period) && { months: [] }) });
    }
    return [...matching.values()].sort((a, b) => a.category.localeCompare(b.category));
  };
  const income = rows('income');
  const expenses = rows('expense');
  const dirty = editor === 'new' ? Boolean(category.trim() || newAmount) : !!editor && newAmount !== (editor.planned ?? '');
  const discard = () => { focusAfterSave.current = null; close(); save.reset(); };
  useDraftNavigationWarning(comparisonEdit && save.isPending
    ? 'A budget save is still in progress. Leave anyway?' : dirty ? budgetDiscardMessage : null,
  comparisonEdit ? () => comparisonEdit.finish() : discard);
  const hasDraft = dirty || bulkDirty;
  const busy = save.isPending || bulkBusy;
  useLayoutEffect(() => { onDirty(hasDraft); return () => onDirty(false); }, [hasDraft, onDirty]);
  useEffect(() => { onBusy(busy); return () => onBusy(false); }, [busy, onBusy]);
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
  const groupedExpenses = new Map<string, BudgetLine[]>();
  for (const line of expenses) {
    const key = budgetHouseholdGroup(original(line.entry_type, line.category_key), line.spending_group);
    const group = groupedExpenses.get(key) ?? [];
    group.push(line);
    groupedExpenses.set(key, group);
  }
  const sections = ([['Income', income, 1n], ...[...groupedExpenses].map(([label, lines]) =>
    [label, lines, -1n] as const)] as const).map(([label, lines, direction]) => ({
    label, lines, direction, planned: sumBudgetLines(lines, 'planned'), actual: sumBudgetLines(lines, 'actual'),
  }));
  const isExpanded = (label: string) => !!search.trim() || Boolean(comparisonEdit) || !collapsedGroups.includes(label);
  const groupToggle = (label: string) => <button type="button" className="budget-group-toggle" aria-expanded={isExpanded(label)}
    disabled={!!editor || busy || !!search.trim()} onClick={() => setCollapsedGroups(previous =>
      previous.includes(label) ? previous.filter(key => key !== label) : [...previous, label])}>
    {label}<span aria-hidden="true">{isExpanded(label) ? ' −' : ' +'}</span>
  </button>;
  const comparison = (lines: BudgetLine[], actual: bigint, planned: bigint) => <>
    {hasActivity(lines) ? format(actual) : 'No activity'}
    {hasPlan(lines) ? <span> of {format(planned)}</span> : <span> · Not planned</span>}
  </>;
  const removePlan = (line: BudgetLine, button: HTMLButtonElement, close: () => void) => {
    save.reset();
    focusAfterSave.current = null;
    setSaved('');
    trigger.current = button;
    close();
    save.mutate({ category: line.category, entry_type: line.entry_type, planned: null });
  };
  const name = category.trim();
  const existing = data.find(line => line.entry_type === entryType && line.category_key === name.toLowerCase());
  const duplicate = editor === 'new' && existing && existing.planned !== null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name || duplicate || save.isPending) return;
    if (!amountPattern.test(newAmount)) { setInputError('Enter an amount with up to two decimal places.'); return; }
    save.mutate({ entry_type: entryType, category: existing?.category ?? name, planned: newAmount });
  };
  const amountCells = (layout: PlanLayout) => Array.from(
    layouts.current[layout]?.querySelectorAll<HTMLElement>('[data-plan-cell]') ?? [],
  );
  const focusCell = (layout: PlanLayout, key: string, edit = false) => {
    const visibleLayout = layouts.current[layout]?.getClientRects().length ? layout : layout === 'wide' ? 'compact' : 'wide';
    const button = amountCells(visibleLayout).find(cell => cell.dataset.planCell === key)?.querySelector('button');
    if (!button?.getClientRects().length || button.disabled) notice.current?.focus();
    else { button.focus(); if (edit) button.click(); }
  };
  const leaveCell = (key: string) => {
    if (comparisonEdit) { comparisonEdit.finish(); return; }
    discard();
    requestAnimationFrame(() => focusCell(editingLayout, key));
  };
  const planAmount = (line: BudgetLine, layout: PlanLayout) => {
    const key = planLineKey(line);
    const label = `${line.category} planned ${line.entry_type}`;
    const value = line.planned === null ? 'Set amount' : format(cents(line.planned));
    const active = editor && editor !== 'new' && planLineKey(editor) === key && editingLayout === layout;
    const error = inputError || (save.error ? financeErrorMessage(save.error) : '');
    const errorId = `${layout}-plan-amount-error`;
    const commit = (step = 0) => {
      if (save.isPending) return;
      const cells = amountCells(layout);
      const next = step ? cells[cells.findIndex(cell => cell.dataset.planCell === key) + step]?.dataset.planCell : undefined;
      const focus = () => focusCell(layout, next ?? key, !!next);
      if (!dirty) {
        if (comparisonEdit) comparisonEdit.finish();
        else { discard(); requestAnimationFrame(focus); }
        return;
      }
      if (!amountPattern.test(newAmount)) {
        setInputError(comparisonEdit ? 'Enter an amount with up to two decimal places.'
          : 'Enter an amount with up to two decimal places. Use Remove plan to clear it.');
        return;
      }
      focusAfterSave.current = focus;
      save.mutate({ entry_type: line.entry_type, category: line.category, planned: newAmount });
    };
    return <div className="budget-amount-cell" data-plan-cell={key}>
      {active ? <form noValidate onSubmit={event => { event.preventDefault(); commit(); }}>
        <input autoFocus aria-label={label} aria-invalid={!!error}
          aria-describedby={error ? `budget-edit-keys ${errorId}` : 'budget-edit-keys'}
          inputMode="decimal" value={newAmount} readOnly={save.isPending}
          onFocus={event => event.currentTarget.select()}
          onChange={event => { setInputError(''); if (save.isError) save.reset(); setNewAmount(event.target.value); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && !save.isPending) { event.stopPropagation(); leaveCell(key); }
            if ((event.key === 'Enter' && !event.nativeEvent.isComposing)
              || (!comparisonEdit && event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey)) {
              event.preventDefault();
              commit(event.key === 'Tab' && event.shiftKey ? -1 : 1);
            }
          }} />
        <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : error ? 'Retry save' : 'Save'}</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => leaveCell(key)}>Cancel</button>
        {error && <small id={errorId} role="alert">{error}</small>}
      </form> : <button type="button" className="btn-secondary budget-amount"
        disabled={!!editor || busy} aria-label={`${label}: ${value}`}
        onClick={event => open(line.entry_type, line, event.currentTarget, layout)}>{value}</button>}
    </div>;
  };
  const visible = (lines: BudgetLine[]) => lines.filter(line => line.category.toLowerCase().includes(search.trim().toLowerCase()));
  const rowActions = (line: BudgetLine) => !comparisonEdit && line.planned !== null && <PlanRowActions line={line} disabled={!!editor || busy}
    unit={{ weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' }[period]}
    onRemove={(button, close) => removePlan(line, button, close)} />;

  return <>
    {!comparisonEdit && <div className="budget-plan-toolbar">
    <div className="budget-category-row">
      <div hidden={!!editor}><DetailPanel title="Add a budget plan" trigger="+ Plan" triggerRef={planMenu} triggerClassName="btn-primary">
        {close => <div className="plan-actions">{(['income', 'expense'] as const).map(type =>
          <button key={type} type="button" className="btn-secondary" disabled={busy} onClick={() => {
            close();
            if (planMenu.current) open(type, 'new', planMenu.current);
          }}>Plan {type}</button>)}</div>}
      </DetailPanel></div>
      <button type="button" className="btn-secondary budget-search-toggle" ref={searchButton}
        aria-label="Search budget categories" aria-expanded={searchExpanded} disabled={!!editor || save.isPending}
        onClick={() => {
          if (searchExpanded) setSearch('');
          setSearchOpen(!searchExpanded);
        }}>Search</button>
      <input type="search" className="budget-category-search" data-expanded={searchExpanded} ref={searchInput}
        aria-label="Search budget categories" placeholder="Find a category" value={search}
        disabled={!!editor || save.isPending} onChange={event => setSearch(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Escape' || !searchExpanded || !searchButton.current?.getClientRects().length) return;
          event.preventDefault();
          setSearch('');
          setSearchOpen(false);
          searchButton.current.focus();
        }} />
      <button type="button" className="btn-secondary budget-row-toggle" aria-pressed={compactRows}
        disabled={!!editor || save.isPending} onClick={() => {
          const rows = !compactRows;
          setLayoutChoice({ key: layoutKey, rows });
          writeLocalWorkspace(layoutKey, rows);
        }}><span className={compactRows ? 'budget-layout-active' : undefined}>Rows</span>
        {' / '}<span className={!compactRows ? 'budget-layout-active' : undefined}>Cards</span></button>
      <BudgetBulkTools selection={selection} current={data} editing={Boolean(editor) || save.isPending}
        onDirty={setBulkDirty} onBusy={setBulkBusy} displayOptions={<>
          <button type="button" className="btn-secondary" aria-pressed={showAll} disabled={!!editor || save.isPending}
            onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide unused' : 'All categories'}</button>
          {displayOptions}
        </>} />
    </div>
    </div>}
    {editor === 'new' && <form className="plan-card" onSubmit={submit}>
      <strong>Plan {entryType} · {periods[period]} · {date} · {currency}</strong>
      <label>Category
        <select autoFocus required disabled={save.isPending} value={category} onChange={event => setCategory(event.target.value)}>
          <FinanceCategoryOptions labels={catalogLabels(entryType)} value={category} />
        </select>
      </label>
      <AddFinanceCategory kind={entryType} onAdded={setCategory} />
      {duplicate && existing ? <button type="button" className="btn-secondary" onClick={() => {
        setSearch('');
        discard();
        setCollapsedGroups(previous => previous.filter(key => key !== (existing.entry_type === 'income'
          ? 'Income' : budgetHouseholdGroup(original(existing.entry_type, existing.category_key), existing.spending_group))));
        requestAnimationFrame(() => focusCell('compact', planLineKey(existing), true));
      }}>
        Edit {existing.category} · {format(cents(existing.planned!))}
      </button> : <label>Planned amount ({currency})
        <input required inputMode="decimal" pattern={amountPattern.source.slice(1, -1)}
          aria-label={`${category} planned ${entryType}`} disabled={save.isPending} value={newAmount}
          onChange={event => setNewAmount(event.target.value)} />
      </label>}
      {name.toLowerCase() === 'rsu sale proceeds' && <small>Use spendable sale proceeds, not vesting.</small>}
      {(inputError || save.error) && <p role="alert">{inputError || financeErrorMessage(save.error)}</p>}
      <div className="plan-actions">
        {!duplicate && <button className="btn-primary" type="submit" disabled={save.isPending || !dirty || !name}>
          {save.isPending ? 'Saving…' : 'Save plan'}</button>}
        <button className="btn-secondary" type="button" disabled={save.isPending} onClick={() => {
          discard(); requestAnimationFrame(() => trigger.current?.focus());
        }}>Cancel</button>
      </div>
    </form>}
    <p className="budget-plan-notice" role="status" tabIndex={-1} ref={notice}>{saved}</p>
    {!editor && save.error && <p role="alert">{financeErrorMessage(save.error)}</p>}
    <span id="budget-edit-keys" className="budget-actual-context">{comparisonEdit
      ? 'Enter saves and returns to the comparison. Escape cancels.'
      : 'Enter or Tab saves and moves to the next amount. Escape cancels.'}</span>
    {search.trim() && !visible(income).length && !visible(expenses).length && <p role="status">No matching categories.</p>}
    <BudgetSummary data={data} selection={selection} />
    <div className={`budget-plan-compact${compactRows ? ' budget-plan-rows' : ' budget-plan-cards'}`} ref={node => { layouts.current.compact = node; }}>
      {sections.filter(({ lines }) => lines.length).map(({ label, lines, direction, planned, actual }) => <section key={label} aria-label={`${label} plan`}>
        <header className="budget-plan-totals">
          <h4>{comparisonEdit ? label : groupToggle(label)}</h4>
          <span>{comparison(lines, actual, planned)}</span>
          {hasActivity(lines) && hasPlan(lines) && (lines.length !== 1 || !isExpanded(label) || !visible(lines).length)
            && <small>{difference(lines, (actual - planned) * direction, direction < 0n)}</small>}
        </header>
        {isExpanded(label) && visible(lines).length > 0 && <>
          {compactRows && <div className="budget-row-headings" aria-hidden="true"><span>Planned</span><span>Actual</span></div>}
          <ul role="list">{visible(lines).map(line => {
          const actual = cents(line.actual ?? '0');
          const planned = cents(line.planned ?? '0');
          const progress = line.actual !== null && planned > 0n && actual >= 0n
            ? Number((actual > planned ? planned : actual) * 10000n / planned) / 100 : null;
          const variance = difference([line], (actual - planned) * direction, direction < 0n);
          return <li className="budget-plan-row" key={line.category_key}>
            <div className="budget-plan-row-info">
              <strong>{line.category}</strong>
              <div className="budget-row-values">
                <div><span className="budget-row-label">Planned</span>{planAmount(line, 'compact')}</div>
                <div><span className="budget-row-label">Actual</span><Actual line={line} selection={selection} /></div>
              </div>
              {line.actual !== null && line.planned !== null && <small>{variance}</small>}
              {line.category_key === 'rsu sale proceeds' && <small>Budget spendable sale proceeds, not vesting.</small>}
              {columnFields(columns, `${line.entry_type}:${line.category_key}`, `${line.category} (${line.entry_type})`)}
              {!compactRows && progress !== null && <span className="budget-spending-track" aria-hidden="true">
                <span style={{ width: `${progress}%` }} />
              </span>}
            </div>
            {rowActions(line)}
          </li>;
        })}</ul></>}
      </section>)}
      {!comparisonEdit && <footer className="budget-plan-totals">
        <h4>Unallocated plan</h4>
        <span>{hasPlan(data) ? format(plannedNet) : 'Not planned'}</span>
        <small>Planned income minus planned allocations</small>
      </footer>}
    </div>
    <div className="budget-planner-scroll budget-plan-wide" tabIndex={0} role="region" aria-label={`${periods[period]} budget table`}
      ref={node => { layouts.current.wide = node; }}>
      <table className="budget-planner-editable" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Category</th><th scope="col" role="columnheader">Planned</th><th scope="col" role="columnheader">Actual</th><th scope="col" role="columnheader">Difference</th>{columnHeads(columns)}</tr></thead>
        {sections.filter(({ lines }) => lines.length).map(({ label, lines, direction, planned, actual }) => {
          return <tbody key={label} role="rowgroup">
            <tr className="budget-planner-subtotal" role="row"><th colSpan={4 + columns.length} scope="rowgroup" role="rowheader">{comparisonEdit ? label : groupToggle(label)}</th></tr>
            {isExpanded(label) && visible(lines).map(line => <tr key={line.category_key} role="row">
              <th scope="row" role="rowheader">{line.category}{line.category_key === 'rsu sale proceeds' &&
                <small className="budget-planner-entry-note">Budget spendable sale proceeds, not vesting.</small>}</th>
              <td role="cell"><div className="budget-wide-amount">{planAmount(line, 'wide')}{rowActions(line)}</div></td>
              <td role="cell"><Actual line={line} selection={selection} /></td>
              <td role="cell">{difference([line], (cents(line.actual ?? '0') - cents(line.planned ?? '0')) * direction, direction < 0n)}</td>
              {columnCells(columns, `${line.entry_type}:${line.category_key}`, `${line.category} (${line.entry_type})`)}
            </tr>)}
            <tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Total {label.toLowerCase()}</th>
              <td role="cell">{hasPlan(lines) ? format(planned) : 'Not planned'}</td>
              <td role="cell">{hasActivity(lines) ? format(actual) : 'No activity'}</td>
              <td role="cell">{difference(lines, (actual - planned) * direction, direction < 0n)}</td>
              {columns.map(column => <td key={column.id} />)}</tr>
          </tbody>;
        })}
        {!comparisonEdit && <tfoot role="rowgroup">
          <tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Total allocated</th>
            <td role="cell">{hasPlan(expenses) ? format(sumBudgetLines(expenses, 'planned')) : 'Not planned'}</td><td colSpan={2 + columns.length} role="cell">Planned expenses</td></tr>
          <tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Net cash flow</th>
            <td role="cell">{hasPlan(data) ? format(plannedNet) : 'Not planned'}</td>
            <td role="cell">{hasActivity(data) ? format(actualNet) : 'No activity'}</td>
            <td colSpan={columns.length ? 1 + columns.length : undefined} role="cell">{difference(data, actualNet - plannedNet)}</td></tr>
          <tr className="budget-planner-subtotal" role="row"><th scope="row" role="rowheader">Unallocated plan</th>
            <td role="cell">{hasPlan(data) ? format(plannedNet) : 'Not planned'}</td><td colSpan={2 + columns.length} role="cell">Planned income minus planned allocations</td></tr>
        </tfoot>}
      </table>
    </div>
    {!comparisonEdit && <>
      <ExpenseGroupSummary data={data} currency={currency} />
      <BudgetSpendingDetails data={data} selection={selection} />
    </>}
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

function BudgetPlan({ selection, today, onDirty, onBusy, displayOptions, comparisonEdit, columns }: {
  selection: BudgetSelection; today: string; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
  displayOptions: ReactNode;
  columns: WorkspaceColumn[];
  comparisonEdit?: ComparisonEdit;
}) {
  const { data, isLoading, error, refetch } = useBudgetPlan(selection);
  const { period, date, currency } = selection;
  const longPeriod = isLongPeriod(period);
  const targets = useQuery({
    queryKey: ['budget-planner', 'targets', selection],
    queryFn: async ({ signal }) => (await api.get<PlanTarget[]>('/budgets/planner/targets', { params: selection, signal })).data,
    enabled: longPeriod,
  });
  const plan = data && (longPeriod ? targets.data && periodPlan(selection, targets.data, data) : data);
  const [params, setParams] = useSearchParams();
  const actual = params.get('budget_actual');
  const returning = actual && params.get('view') === 'budgets' && (params.get('budget') ?? 'planner') === 'planner' &&
    params.get('actual_period') === period && params.get('actual_date') === date && params.get('actual_currency') === currency;
  const returnedLine = returning && (plan?.find(line => actualKey(line) === actual)
    ?? data?.find(line => actualKey(line) === actual && line.period_start === date));
  const closeActual = () => {
    const next = new URLSearchParams(params);
    next.delete('budget_actual');
    next.delete('actual_month');
    setParams(next, { replace: true });
  };
  return <>
    {returning && plan && <section className="dashboard-card" aria-label="Returned budget actual">
      <button type="button" className="btn-secondary" onClick={closeActual}>Close returned actual</button>
      {returnedLine ? <>
        <h4>{returnedLine.category} · {returnedLine.entry_type} actual · {returnedLine.period_start} · {currency}</h4>
        <ActualDetails line={returnedLine} selection={selection} close={closeActual} returned />
      </> : <p>This budget actual is no longer available.</p>}
    </section>}
    {error && data && <ErrorMessage message="Could not refresh the budget. Last loaded amounts are still shown."
      onRetry={() => void refetch()} />}
    {longPeriod && targets.error && <ErrorMessage
      message={targets.data ? 'Could not refresh the budget targets. Last loaded amounts are still shown.' : financeErrorMessage(targets.error)}
      onRetry={() => void targets.refetch()} />}
    {isLoading || (longPeriod && targets.isLoading) ? <LoadingSpinner message="Loading budget plan..." />
      : error && !data ? <ErrorMessage message={financeErrorMessage(error)} onRetry={() => void refetch()} />
      : plan && <EditablePlan key={`${period}:${date}:${currency}`} selection={selection} data={plan}
        onDirty={onDirty} onBusy={onBusy} displayOptions={displayOptions} comparisonEdit={comparisonEdit} columns={columns} />}
    {longPeriod && data && <details className="budget-planner-reconcile">
      <summary>Monthly breakdown</summary>
      <RollupPlan selection={selection} data={data} />
    </details>}
    {!comparisonEdit && <details className="budget-planner-reconcile">
      <summary>Reconcile statement balances</summary>
      <BudgetBalances key={currency} selection={selection} today={today} />
    </details>}
  </>;
}

export default function BudgetPlanner({ initialDate, displayOptions, openReport, columns = [], mobileTabs }: {
  initialDate: string; displayOptions?: ReactNode; openReport?: (tab: string, range: ReportFilters) => void;
  columns?: WorkspaceColumn[]; mobileTabs?: ReactNode;
}) {
  const [params] = useSearchParams();
  const restoredPeriod = (Object.keys(periods) as BudgetPeriod[]).find(key => key !== 'weekly' && key === params.get('actual_period'));
  const rawDate = params.get('actual_date') ?? '';
  const restoredDate = /^[1-9]\d{3}-\d{2}-\d{2}$/.test(rawDate) && Number.isFinite(Date.parse(rawDate)) ? rawDate : initialDate;
  const restoredCurrency = financialCurrencies.find(code => code === params.get('actual_currency')) ?? 'USD';
  const [period, setPeriod] = useState<BudgetPeriod>(restoredPeriod ?? 'monthly');
  const [month, setMonth] = useState(restoredDate.slice(0, 7));
  const [week, setWeek] = useState(restoredDate);
  const [year, setYear] = useState(restoredDate.slice(0, 4));
  const [quarter, setQuarter] = useState(String(Math.ceil(Number(restoredDate.slice(5, 7)) / 3)));
  const [currency, setCurrency] = useState<string>(restoredCurrency);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetYear, setSheetYear] = useState<string>();
  const [comparisonMonth, setComparisonMonth] = useState<ComparisonMonth | null>(null);
  const [comparisonNotice, setComparisonNotice] = useState('');
  const comparisonReturn = useRef<{ trigger: HTMLButtonElement; scrollTop: number } | null>(null);
  const sheetToggle = useRef<HTMLButtonElement>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const latestYear = Number(initialDate.slice(0, 4)) + 5;
  const yearOptions = Array.from({ length: latestYear - 1899 }, (_, index) => latestYear - index);
  const validWeek = /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(week) && Number.isFinite(Date.parse(week));
  const date = period === 'weekly' ? validWeek ? monday(week) : ''
    : period === 'monthly' ? `${month}-01`
    : `${year}-${String(period === 'yearly' ? 1 : (Number(quarter) - 1) * 3 + 1).padStart(2, '0')}-01`;
  const selection = { date, currency, period };
  const validDate = /^(?!0000)\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date);
  const confirmDraftDiscard = useConfirmDraftDiscard();
  const changePlan = <T,>(current: T, next: T, apply: (value: T) => void) => {
    if (!busy && current !== next) confirmDraftDiscard(dirty ? budgetDiscardMessage : null, () => apply(next));
  };
  const finishComparisonEdit = (notice = '') => {
    setComparisonNotice(notice);
    setComparisonMonth(null);
  };
  useLayoutEffect(() => {
    if (comparisonMonth || !comparisonReturn.current) return;
    const { trigger, scrollTop } = comparisonReturn.current;
    comparisonReturn.current = null;
    if (trigger.getClientRects().length) {
      trigger.focus({ preventScroll: true });
      window.scrollTo({ top: scrollTop, behavior: 'instant' });
    } else sheetToggle.current?.focus();
  }, [comparisonMonth]);
  return <section className="budget-planner" aria-labelledby="budget-planner-title">
    <p className="budget-actual-context" role="status">{comparisonNotice}</p>
    <header className="budget-planner-heading">
      <h3 id="budget-planner-title" className={mobileTabs ? 'budget-overview-heading' : undefined}>Budget planner</h3>
      {mobileTabs}
      {comparisonMonth ? <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => changePlan(comparisonMonth, null, () => finishComparisonEdit())}>
        Back to comparison
      </button> : <div className="budget-planner-controls budget-view-controls" role="group" aria-label="Budget editor view">
        <button type="button" className="btn-secondary budget-view-planner" aria-pressed={!sheetOpen} disabled={busy}
          onClick={() => changePlan(sheetOpen, false, setSheetOpen)}>Planner</button>
        <button ref={sheetToggle} type="button" className="btn-secondary" aria-pressed={sheetOpen} disabled={busy}
          onClick={() => changePlan(sheetOpen, true, next => {
            if (sheetYear === undefined) setSheetYear(/^[1-9]\d{3}-/.test(date) ? date.slice(0, 4) : initialDate.slice(0, 4));
            setSheetOpen(next);
          })}>
          <span className="budget-sheet-desktop-label">12-month sheet</span>
          <span className="budget-sheet-phone-label">Compare year</span>
        </button>
      </div>}
      {sheetOpen && !comparisonMonth && displayOptions && <details className="budget-bulk-tools">
        <summary className="btn-secondary">Tools</summary>
        <div className="budget-tool-options">{displayOptions}</div>
      </details>}
    {!comparisonMonth && <div className="budget-scope-toolbar">
    <div className="budget-planner-controls budget-period-controls" data-monthly={!sheetOpen && period === 'monthly' || undefined}>
      {sheetOpen && sheetYear !== undefined && <label>Sheet year <select aria-label="Sheet year" value={sheetYear} disabled={busy}
        onChange={event => changePlan(sheetYear, event.target.value, setSheetYear)}>
        {!yearOptions.some(option => String(option) === sheetYear) && <option value={sheetYear}>{sheetYear}</option>}
        {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
      </select></label>}
      {!sheetOpen && period === 'weekly' && <label>Pick a day in the week <input type="date" value={week} disabled={busy}
        onChange={event => validWeek && /^\d{4}-\d{2}-\d{2}$/.test(event.target.value) && monday(event.target.value) === date
          ? setWeek(event.target.value) : changePlan(week, event.target.value, setWeek)} /></label>}
      {!sheetOpen && isLongPeriod(period) && <label>
        <span id="budget-year-label">Budget year</span>
        <select aria-labelledby="budget-year-label" value={year} disabled={busy}
          onChange={event => changePlan(year, event.target.value, setYear)}>
          {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>}
      {!sheetOpen && period === 'quarterly' && <label>Quarter <select value={quarter} disabled={busy}
        onChange={event => changePlan(quarter, event.target.value, setQuarter)}>
        {['1', '2', '3', '4'].map(q => <option key={q} value={q}>Q{q}</option>)}
      </select></label>}
      <details className="budget-scope-picker">
        <summary className="btn-secondary"><span className="visually-hidden">Budget scope: </span>
          {sheetOpen ? 'Year sheet' : period === 'monthly' && /^\d{4}-\d{2}$/.test(month)
            ? new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
              .format(new Date(`${month}-01T00:00:00Z`)) : periods[period]} · {currency}</summary>
        <div className="budget-scope-options">
          {!sheetOpen && period === 'monthly' && <label>Budget month <input type="month" value={month} disabled={busy}
            onChange={event => changePlan(month, event.target.value, setMonth)} /></label>}
          {!sheetOpen && <label>Period <select value={period} disabled={busy} onChange={event => {
            const next = (Object.keys(periods) as BudgetPeriod[]).find(option => option !== 'weekly' && option === event.target.value);
            if (next) changePlan(period, next, setPeriod);
          }}>
            {Object.entries(periods).filter(([key]) => key !== 'weekly').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>}
          <label>Currency <select aria-label="Budget currency" value={currency} disabled={busy} onChange={event => changePlan(currency, event.target.value, setCurrency)}>
            {financialCurrencies.map(code => <option key={code} value={code}>{code}</option>)}
          </select></label>
        </div>
      </details>
    </div>
    </div>}
    </header>
    {sheetOpen && sheetYear !== undefined
      ? <div hidden={!!comparisonMonth}>
        <MonthlyBudgetSheet key={`${sheetYear}:${currency}`} year={sheetYear} currency={currency} onDirty={setDirty} onBusy={setBusy} columns={columns}
          onOpenMonth={(month, trigger) => {
            comparisonReturn.current = { trigger, scrollTop: window.scrollY };
            setComparisonNotice('');
            setComparisonMonth(month);
          }} />
      </div>
      : <>
    {period === 'weekly' && date && <p>Week of {date} · Separate from monthly plans</p>}
    {isLongPeriod(period) && <>
      <p>{periods[period]} targets are separate from weekly and monthly plans.</p>
      <label>Open a month <select value="" disabled={busy} onChange={event => {
        changePlan('', event.target.value, value => { setMonth(value); setPeriod('monthly'); });
      }}>
        <option value="">Choose month</option>
        {Array.from({ length: period === 'yearly' ? 12 : 3 }, (_, offset) => {
          const value = `${year}-${String(Number(date.slice(5, 7)) + offset).padStart(2, '0')}`;
          return <option key={value} value={value}>{value}</option>;
        })}
      </select></label>
    </>}
    {validDate
      ? <BudgetPlan selection={selection} today={initialDate} onDirty={setDirty} onBusy={setBusy} displayOptions={displayOptions} columns={columns} />
      : <p role="status">Choose a valid budget date to view your plan.</p>}
    </>}
    {comparisonMonth && <>
      <p>Monthly plan · {comparisonMonth.date.slice(0, 7)} · {currency}</p>
      <BudgetPlan selection={{ period: 'monthly', date: comparisonMonth.date, currency }} today={initialDate}
        onDirty={setDirty} onBusy={setBusy} displayOptions={displayOptions} columns={columns}
        comparisonEdit={{ month: comparisonMonth, finish: finishComparisonEdit }} />
    </>}
    {!comparisonMonth && !sheetOpen && validDate && openReport && <button className="btn-secondary" type="button" disabled={busy}
      onClick={() => confirmDraftDiscard(dirty ? budgetDiscardMessage : null, () => openReport('cashflow', reportScope(selection)))}>
      Open period report
    </button>}
    {!comparisonMonth && !sheetOpen && validDate && <details className="budget-planner-reconcile">
      <summary>Track categories without a planner row</summary>
      <div className="finance-actions">
        {([['rent', 'Rent & utilities'], ['car', 'Car maintenance'], ['debt', 'Debt payments'], ['tax', 'Tax Payments'],
          ['giving', 'Tithe & offering'], ['family', 'Family support'], ['loans', 'Money lent'], ['savings', 'Savings'],
          ['investments', 'Investment contributions']] as const).map(([tracker, label]) =>
          <Link key={tracker} to={trackerLocation(tracker, selection)}>{label}</Link>)}
      </div>
    </details>}
  </section>;
}
