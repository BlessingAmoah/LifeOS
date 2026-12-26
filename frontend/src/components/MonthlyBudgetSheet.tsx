import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBudgetCategoryNames } from '../hooks/useBudgetCategoryNames';
import { AddFinanceCategory, FinanceCategoryOptions } from './FinanceCategoryCatalog';
import api from '../services/api';
import { budgetAmountPattern } from '../utils/budgetPlan';
import { financeAverageCents, financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { columnCells, columnHeads, type WorkspaceColumn } from './BudgetWorkspaceColumns';
import ConfirmButton from './ConfirmButton';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

type EntryType = 'income' | 'expense';
type SheetAmount = { planned: string | null; actual: string | null };
export type BudgetSheetField = keyof SheetAmount;
type SheetLine = SheetAmount & { period_start: string; entry_type: EntryType; category_key: string; category: string };
type SheetRow = { type: EntryType; category: string; key: string; months: Map<string, SheetAmount> };
type SheetPosition = { rowKey: string; date: string };
type Cell = SheetPosition & { type: EntryType; category: string; key: string; context: string; previous: string | null };
export type ComparisonMonth = { date: string; type: EntryType; category: string; rowKey: string };
const monthFormat = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });

function focusSheetControl(control: HTMLElement) {
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export default function MonthlyBudgetSheet(props: { year: string; currency: string } & (
  { reviewField: BudgetSheetField; onDirty?: never; onBusy?: never; onOpenMonth?: never; columns?: never }
  | { reviewField?: never; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void; columns: WorkspaceColumn[];
    onOpenMonth: (month: ComparisonMonth, trigger: HTMLButtonElement) => void }
)) {
  const { year, currency, onDirty, onBusy, onOpenMonth, reviewField, columns = [] } = props;
  const { presets, catalogLabels } = useBudgetCategoryNames(!reviewField);
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [showGrid, setShowGrid] = useState(false);
  const [comparisonKey, setComparisonKey] = useState('');
  const [editor, setEditor] = useState<Cell | null>(null);
  const [lastFocused, setLastFocused] = useState<SheetPosition | null>(null);
  const [adding, setAdding] = useState(false);
  const [entryType, setEntryType] = useState<EntryType>('expense');
  const [category, setCategory] = useState('');
  const [categoryMonth, setCategoryMonth] = useState('01');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const editorInput = useRef<HTMLInputElement>(null);
  const typedToEdit = useRef(false);
  const filter = useRef<HTMLInputElement>(null);
  const comparisonFilter = useRef<HTMLSelectElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const params = { date: `${year}-01-01`, currency, period: 'yearly', view: 'sheet' };
  const sheet = useQuery({
    queryKey: ['budget-planner', 'sheet', year, currency],
    queryFn: async ({ signal }) => (await api.get<SheetLine[]>('/budgets/planner', { params, signal })).data,
  });
  const months = Array.from({ length: 12 }, (_, index) => {
    const date = `${year}-${String(index + 1).padStart(2, '0')}-01`;
    return { date, label: monthFormat.format(new Date(`${date}T00:00:00Z`)) };
  });
  const rows = new Map<string, SheetRow>();
  const rowFor = (type: EntryType, categoryKey: string, category: string) => {
    const key = `${type}:${categoryKey}`;
    const row = rows.get(key) ?? { key, category, type, months: new Map<string, SheetAmount>() };
    rows.set(key, row);
    return row;
  };
  for (const line of sheet.data ?? []) {
    rowFor(line.entry_type, line.category_key, line.category).months.set(line.period_start, line);
  }
  for (const type of ['income', 'expense'] as const) {
    if (!reviewField) for (const name of presets(type)) rowFor(type, name.toLowerCase(), name);
  }
  const visible = [...rows.values()].filter(row => reviewField
    ? [...row.months.values()].some(line => line[reviewField] !== null)
    : row.category.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.category.localeCompare(b.category));
  const gridRows = [...visible.filter(row => row.type === 'income'), ...visible.filter(row => row.type === 'expense')];
  const selection = gridRows.some(row => row.key === lastFocused?.rowKey) ? lastFocused
    : { rowKey: gridRows[0]?.key, date: months[0].date };
  const comparable = (reviewField ? visible : [...rows.values()].filter(row => [...row.months.values()]
    .some(line => line.planned !== null || line.actual !== null)))
    .sort((a, b) => a.category.localeCompare(b.category));
  const comparison = comparable.find(row => row.key === comparisonKey) ?? comparable[0];
  const amount = (target: string) => financeMoneyFromCents(currency, financeCents(target));
  const comparisonAmount = (value: string | null | undefined, field: keyof SheetAmount) =>
    value == null ? (field === 'planned' ? 'Not planned' : 'No activity') : amount(value);
  const format = (value: bigint | undefined) => value === undefined ? '—' : financeMoneyFromCents(currency, value);
  const summarize = (values: (bigint | undefined)[]) => {
    const recorded = values.filter((value): value is bigint => value !== undefined);
    const total = recorded.reduce((sum, value) => sum + value, 0n);
    return { total: recorded.length ? total : undefined, average: financeAverageCents(total, recorded.length) };
  };
  const cellAmount = (row: SheetRow, date: string, field: keyof SheetAmount) => {
    const value = row.months.get(date)?.[field];
    return value == null ? undefined : financeCents(value);
  };
  const yearSummary = (row: SheetRow, field: keyof SheetAmount) => summarize(months.map(({ date }) => cellAmount(row, date, field)));
  const groupMonths = (type: EntryType, field: keyof SheetAmount) => months.map(({ date }) =>
    summarize([...rows.values()].filter(row => row.type === type).map(row => cellAmount(row, date, field))).total);
  const totals = {
    income: { actual: groupMonths('income', 'actual'), planned: groupMonths('income', 'planned') },
    expense: { actual: groupMonths('expense', 'actual'), planned: groupMonths('expense', 'planned') },
  };
  const summaryField = reviewField ?? 'actual';
  const income = summarize(totals.income[summaryField]).total;
  const expenses = summarize(totals.expense[summaryField]).total;
  const percentage = income !== undefined && income > 0n ? `${Number((expenses ?? 0n) * 10000n / income) / 100}%` : '—';
  const amountPair = (planned: bigint | undefined, actual: bigint | undefined) => <>
    {format(planned)}<small className="budget-sheet-actual">{actual === undefined ? 'No activity' : `Actual: ${format(actual)}`}</small>
  </>;
  const discard = () => { setEditor(null); setAdding(false); setError(''); };
  const focusCell = (key: string) => requestAnimationFrame(() => {
    const button = triggers.current.get(key);
    if (button && !button.getClientRects().length && comparisonFilter.current) {
      comparisonFilter.current.focus();
      return;
    }
    if (!button) { filter.current?.focus(); return; }
    focusSheetControl(button);
  });
  useLayoutEffect(() => {
    if (editor && editorInput.current) focusSheetControl(editorInput.current);
  }, [editor]);
  const save = useMutation({
    mutationFn: ({ cell, planned }: { cell: Cell; planned: string | null; next?: string; returnTo?: string }) =>
      api.put('/budgets/planner', { entry_type: cell.type, category: cell.category, planned },
        { params: { period: 'monthly', date: cell.date, currency } }),
    onSuccess: async (_, { cell, planned, next, returnTo }) => {
      await client.invalidateQueries({ queryKey: ['budget-planner'] });
      discard();
      if (returnTo && lastFocused && !visible.some(row => row.key === lastFocused.rowKey)) setSearch('');
      setNotice(`${cell.category} · ${cell.date.slice(0, 7)}: ${planned === null ? 'plan cleared' : 'plan saved'}.`);
      focusCell(returnTo ?? next ?? cell.key);
    },
    onError: error => setError(financeErrorMessage(error)),
  });
  const dirty = Boolean(editor && value !== (editor.previous ?? '') || adding && (category.trim() || value));
  useDraftNavigationWarning(save.isPending ? 'A monthly target is still saving. Leave anyway?'
    : dirty ? 'Discard the unsaved monthly target?' : null, discard);
  useLayoutEffect(() => { onDirty?.(dirty); return () => onDirty?.(false); }, [dirty, onDirty]);
  useEffect(() => { onBusy?.(save.isPending); return () => onBusy?.(false); }, [save.isPending, onBusy]);
  const focused = editor ?? lastFocused;

  const renderCell = (row: SheetRow, index: number) => {
    const { date, label } = months[index];
    const key = `${row.key}:${date}`;
    const line = row.months.get(date);
    const planned = line?.planned ?? null;
    const actual = line?.actual ?? null;
    const context = `${row.category} ${row.type}, ${label} ${year}`;
    const selectAdjacent = (horizontal: number, vertical: number) => {
      const neighbor = months[index + horizontal];
      const targetRow = gridRows[gridRows.indexOf(row) + vertical];
      return neighbor && targetRow ? `${targetRow.key}:${neighbor.date}` : undefined;
    };
    const editing = editor?.key === key;
    const startEdit = (text = planned ?? '') => {
      setNotice(''); setError(''); setValue(text);
      setLastFocused({ rowKey: row.key, date });
      setEditor({ type: row.type, category: row.category, rowKey: row.key, key, date, context, previous: planned });
    };
    const commit = (horizontal = 0, vertical = 0) => {
      if (!editor || save.isPending) return;
      const next = horizontal || vertical ? selectAdjacent(horizontal, vertical) : undefined;
      if (!dirty) { discard(); focusCell(next ?? key); return; }
      if (!budgetAmountPattern.test(value)) { setError('Enter an amount with up to two decimals, or use Remove plan.'); return; }
      setError('');
      save.mutate({ cell: editor, planned: value, next });
    };
    const target = planned === null ? 'Not planned' : amount(planned);
    return <td key={date} data-active={focused?.rowKey === row.key && focused.date === date || undefined}>
      {editing ? <form className="budget-sheet-cell" noValidate onSubmit={event => { event.preventDefault(); commit(); }}>
        <input ref={editorInput} aria-label={`${context}, planned amount`} value={value} inputMode="decimal" readOnly={save.isPending}
          aria-invalid={Boolean(error)} aria-describedby={error ? 'budget-sheet-error' : 'budget-sheet-keys'}
          onFocus={event => {
            if (!typedToEdit.current) event.currentTarget.select();
            typedToEdit.current = false;
          }} onChange={event => { setError(''); setValue(event.target.value); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && !save.isPending) { event.stopPropagation(); discard(); focusCell(key); }
            if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
            if (event.key === 'Tab' || event.key === 'Enter') {
              const direction = event.shiftKey ? -1 : 1;
              if (event.key === 'Tab' && !selectAdjacent(direction, 0)) return;
              event.preventDefault();
              if (event.key === 'Tab') commit(direction, 0);
              else commit(0, direction);
            }
          }} />
        <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save'}</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => { discard(); focusCell(key); }}>Cancel</button>
        {planned !== null && <ConfirmButton className="btn-secondary" disabled={save.isPending}
          confirmationTitle={`Remove the plan for ${context}?`} consequence="Recorded activity will not change."
          confirmLabel="Remove plan" onConfirm={() => { setError(''); save.mutate({ cell: editor, planned: null }); }}>
          Remove plan
        </ConfirmButton>}
      </form> : <button type="button" className="btn-secondary budget-sheet-amount"
        ref={element => { if (element) triggers.current.set(key, element); else triggers.current.delete(key); }}
        disabled={Boolean(editor) || adding || sheet.isError}
        tabIndex={selection?.rowKey === row.key && selection.date === date ? 0 : -1}
        aria-label={`${context}, planned: ${target}, actual: ${comparisonAmount(actual, 'actual')}`}
        onFocus={() => setLastFocused({ rowKey: row.key, date })}
        onClick={() => startEdit()}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
          const direction = event.shiftKey ? -1 : 1;
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
            Tab: [direction, 0],
          };
          const move = moves[event.key];
          if (move) {
            const next = selectAdjacent(...move);
            if (next || event.key !== 'Tab') event.preventDefault();
            if (next) focusCell(next);
          } else if (event.key === 'F2' || /^[\d.]$/.test(event.key)) {
            event.preventDefault();
            typedToEdit.current = event.key !== 'F2';
            startEdit(event.key === 'F2' ? undefined : event.key);
          }
        }}>{planned === null ? '—' : target}</button>}
      {actual !== null && <small className="budget-sheet-actual">Actual: {amount(actual)}</small>}
    </td>;
  };
  const columnAmount = (planned: bigint | undefined, actual: bigint | undefined) =>
    reviewField ? format(reviewField === 'planned' ? planned : actual) : amountPair(planned, actual);

  return <section aria-label={`Monthly Sheet · ${year} · ${currency}`} className={editor ? 'budget-sheet-editing' : undefined}>
    {!reviewField && <p className="budget-sheet-notice" role="status">{notice}</p>}
    {sheet.isLoading && <LoadingSpinner message="Loading monthly sheet..." />}
    {sheet.error && <ErrorMessage message={financeErrorMessage(sheet.error)} onRetry={() => void sheet.refetch()} />}
    {sheet.data && <section className="budget-annual-summary" aria-label="Annual budget summary">
      {!reviewField && <h3 className="visually-hidden">Annual budget · {year}</h3>}
      <dl className="budget-tracker-totals">
        <div><dt>Total income</dt><dd>{format(income)}</dd></div>
        <div><dt>Total expenses</dt><dd>{format(expenses)}</dd></div>
        <div><dt>Balance</dt><dd>{format(income === undefined && expenses === undefined ? undefined : (income ?? 0n) - (expenses ?? 0n))}</dd></div>
        <div><dt>Percentage of income spent</dt><dd>{percentage}</dd></div>
      </dl>
      <button type="button" className="btn-secondary budget-sheet-grid-toggle" aria-expanded={showGrid}
        onClick={() => setShowGrid(!showGrid)}>{showGrid ? 'Hide full 12-month grid' : 'Show full 12-month grid'}</button>
    </section>}
    {sheet.data && <div className="budget-sheet-comparison">
      {comparison ? <>
        <label>Category to compare <select ref={comparisonFilter} value={comparison.key} onChange={event => setComparisonKey(event.target.value)}>
          {comparable.map(row => <option key={row.key} value={row.key}>
            {row.category} ({row.type === 'income' ? 'Income' : 'Expense'})
          </option>)}
        </select></label>
        <table aria-label={`${comparison.category} (${comparison.type}) monthly comparison for ${year} in ${currency}`}>
          <thead><tr><th scope="col">Month</th>{reviewField !== 'actual' && <th scope="col">Planned</th>}
            {reviewField !== 'planned' && <th scope="col">Actual</th>}</tr></thead>
          <tbody>{months.map(({ date, label }) => <tr key={date}>
            <th scope="row">{onOpenMonth ? <button type="button" className="btn-secondary budget-comparison-month"
              disabled={sheet.isError} aria-label={`Open ${label} ${year} for ${comparison.category} (${comparison.type}) in Planner`}
              onClick={event => onOpenMonth({
                date, type: comparison.type, category: comparison.category, rowKey: comparison.key,
              }, event.currentTarget)}>{label}</button> : label}</th>
            {reviewField !== 'actual' && <td>{comparisonAmount(comparison.months.get(date)?.planned, 'planned')}</td>}
            {reviewField !== 'planned' && <td>{comparisonAmount(comparison.months.get(date)?.actual, 'actual')}</td>}
          </tr>)}</tbody>
          <tfoot><tr className="budget-planner-subtotal">
            <th scope="row">Year total</th>{reviewField !== 'actual' && <td>{format(yearSummary(comparison, 'planned').total)}</td>}
            {reviewField !== 'planned' && <td>{format(yearSummary(comparison, 'actual').total)}</td>}
          </tr><tr><th scope="row">Monthly average</th>
            {reviewField !== 'actual' && <td>{format(yearSummary(comparison, 'planned').average)}</td>}
            {reviewField !== 'planned' && <td>{format(yearSummary(comparison, 'actual').average)}</td>}</tr></tfoot>
        </table>
      </> : !reviewField && <p>No monthly targets or activity to compare for {year} in {currency}.</p>}
    </div>}
    <div className={`budget-sheet-desktop${showGrid ? ' budget-sheet-show-grid' : ''}`}>
      {sheet.data && <>
        {!reviewField && <div className="budget-planner-controls budget-sheet-tools">
          <input ref={filter} type="search" aria-label="Search monthly sheet categories"
            placeholder="Find a category" value={search} disabled={Boolean(editor) || adding} onChange={event => setSearch(event.target.value)} />
          <button ref={addButton} type="button" className="btn-secondary" disabled={Boolean(editor) || adding || sheet.isError}
            onClick={() => {
              setCategory(''); setValue(''); setError(''); setNotice('');
              setCategoryMonth(lastFocused?.date.slice(5, 7) ?? '01'); setAdding(true);
            }}>Add category</button>
          <details className="budget-sheet-help">
            <summary>Targets only · Actuals read-only <span aria-hidden="true">ⓘ</span></summary>
            <p id="budget-sheet-keys">Arrow keys select cells. Type or press F2 to edit. Enter saves and moves down;
              Tab moves right, and Shift reverses direction. At the first or last month, Tab can leave the sheet.
              Escape cancels an edit. A dash means no plan; a saved zero is a target.</p>
          </details>
        </div>}
        {adding && <form className="budget-planner-controls" onSubmit={event => {
          event.preventDefault();
          if (save.isPending) return;
          const name = category.trim();
          const rowKey = `${entryType}:${name.toLowerCase()}`;
          const date = `${year}-${categoryMonth}-01`;
          if (!name || rows.get(rowKey)?.months.get(date)?.planned != null) { setError('Choose a category without a target for this month.'); return; }
          if (!budgetAmountPattern.test(value)) { setError('Enter an amount with up to two decimals.'); return; }
          const returnTo = lastFocused ? `${lastFocused.rowKey}:${lastFocused.date}` : undefined;
          setError('');
          save.mutate({ planned: value, returnTo, cell: { key: `${rowKey}:${date}`, rowKey, date, type: entryType,
            category: name, context: name, previous: null } });
        }}>
          <label>Category <select autoFocus required value={category} onChange={event => setCategory(event.target.value)}>
            <FinanceCategoryOptions labels={catalogLabels(entryType)} />
          </select></label>
          <AddFinanceCategory kind={entryType} onAdded={setCategory} trigger="Create shared category" />
          <label>Type <select value={entryType} onChange={event => {
            setEntryType(event.target.value === 'income' ? 'income' : 'expense');
            setCategory('');
          }}>
            <option value="expense">Expense</option><option value="income">Income</option>
          </select></label>
          <label>Month <select value={categoryMonth} onChange={event => setCategoryMonth(event.target.value)}>
            {months.map(({ date, label }) => <option key={date} value={date.slice(5, 7)}>{label}</option>)}
          </select></label>
          <label>Target <input required inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} /></label>
          <button className="btn-primary" disabled={save.isPending}>Save category</button>
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => {
            discard();
            if (lastFocused) focusCell(`${lastFocused.rowKey}:${lastFocused.date}`);
            else requestAnimationFrame(() => addButton.current?.focus());
          }}>Cancel</button>
          {error && <p role="alert">{error}</p>}
        </form>}
        {!reviewField && visible.length === 0 && <p role="status">No matching categories.</p>}
        {editor && <div className="budget-sheet-edit-context">
          <strong>Editing {editor.context}</strong>
          <button type="button" className="btn-secondary"
            onClick={() => { if (editorInput.current) focusSheetControl(editorInput.current); }}>Return to edit</button>
          {error && <p id="budget-sheet-error" role="alert">{error}</p>}
        </div>}
        <div className="budget-planner-scroll budget-sheet-scroll" tabIndex={0} role="region" aria-label="Scroll monthly budget columns">
          <table className="budget-sheet" aria-label={`${year} monthly budget amounts in ${currency}`}>
            <thead><tr><th scope="col">Category</th>{months.map(month =>
              <th key={month.date} scope="col" data-active={focused?.date === month.date || undefined}>{month.label}</th>)}
              <th scope="col">Total</th><th scope="col">Average</th>{columnHeads(columns)}</tr></thead>
            {(['income', 'expense'] as const).map(type => {
              const group = visible.filter(row => row.type === type);
              const planned = summarize(totals[type].planned);
              const actual = summarize(totals[type].actual);
              return <tbody key={type}>
                <tr className="budget-planner-subtotal"><th scope="rowgroup" colSpan={15 + columns.length}>{type === 'income' ? 'Income' : 'Expenses'}</th></tr>
                {group.map(row => <tr key={row.key} data-active={focused?.rowKey === row.key || undefined}>
                  <th scope="row">{row.category}</th>
                  {months.map(({ date }, index) => reviewField ? <td key={date}>{format(cellAmount(row, date, reviewField))}</td>
                    : renderCell(row, index))}
                  <td>{columnAmount(yearSummary(row, 'planned').total, yearSummary(row, 'actual').total)}</td>
                  <td>{columnAmount(yearSummary(row, 'planned').average, yearSummary(row, 'actual').average)}</td>
                  {columnCells(columns, row.key, `${row.category} (${row.type})`)}
                </tr>)}
                <tr className="budget-planner-subtotal">
                  <th scope="row">{reviewField ? (type === 'income' ? 'Total income' : 'Total expenses')
                    : type === 'income' ? 'Monthly income targets' : 'Monthly expense targets'}</th>
                  {months.map(({ date }, index) => <td key={date}>{columnAmount(totals[type].planned[index], totals[type].actual[index])}</td>)}
                  <td>{columnAmount(planned.total, actual.total)}</td><td>{columnAmount(planned.average, actual.average)}</td>
                  {columns.map(column => <td key={column.id} />)}
                </tr>
              </tbody>;
            })}
          </table>
        </div>
      </>}
    </div>
    {sheet.data && reviewField && !visible.length && <p role="status">
      {reviewField === 'planned' ? 'No monthly targets' : 'No recorded actuals'} for {year} in {currency}.
    </p>}
    {sheet.data && <p className="budget-tracker-note">{reviewField === 'planned' ? 'Only monthly targets appear in this sheet.'
      : reviewField ? 'Actuals include recorded transactions and any applicable legacy manual amounts.' : 'Annual summary uses budget actuals.'}
      {' '}Averages use months with values, including a recorded zero.</p>}
  </section>;
}
