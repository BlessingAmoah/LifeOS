import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { budgetCategories } from '../data/budgetCategories';
import api from '../services/api';
import { budgetAmountPattern } from '../utils/budgetPlan';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import ConfirmButton from './ConfirmButton';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

type EntryType = keyof typeof budgetCategories;
type SheetAmount = { planned: string | null; actual: string | null };
type SheetLine = SheetAmount & { period_start: string; entry_type: EntryType; category_key: string; category: string };
type SheetRow = { type: EntryType; category: string; key: string; months: Map<string, SheetAmount> };
type Cell = { type: EntryType; category: string; key: string; date: string; previous: string | null };
const monthFormat = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });

export default function MonthlyBudgetSheet({ year, currency, onDirty, onBusy }: {
  year: string; currency: string; onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
}) {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<Cell | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const filter = useRef<HTMLInputElement>(null);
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
    for (const name of budgetCategories[type]) rowFor(type, name.toLowerCase(), name);
  }
  const visible = [...rows.values()].filter(row => row.category.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.category.localeCompare(b.category));
  const amount = (target: string) => financeMoneyFromCents(currency, financeCents(target));
  const discard = () => { setEditor(null); setError(''); };
  const focusCell = (key: string, advance = false) => requestAnimationFrame(() => {
    const button = triggers.current.get(key);
    if (!button) { filter.current?.focus(); return; }
    button.focus();
    if (advance) button.click();
  });
  const save = useMutation({
    mutationFn: ({ cell, planned }: { cell: Cell; planned: string | null; next?: string }) =>
      api.put('/budgets/planner', { entry_type: cell.type, category: cell.category, planned },
        { params: { period: 'monthly', date: cell.date, currency } }),
    onSuccess: async (_, { cell, planned, next }) => {
      await client.invalidateQueries({ queryKey: ['budget-planner'] });
      discard();
      setNotice(`${cell.category} · ${cell.date.slice(0, 7)}: ${planned === null ? 'plan cleared' : 'plan saved'}.`);
      focusCell(next ?? cell.key, Boolean(next));
    },
    onError: error => setError(financeErrorMessage(error)),
  });
  const dirty = Boolean(editor && value !== (editor.previous ?? ''));
  useDraftNavigationWarning(save.isPending ? 'A monthly target is still saving. Leave anyway?'
    : dirty ? 'Discard the unsaved monthly target?' : null, discard);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { onBusy(save.isPending); return () => onBusy(false); }, [save.isPending, onBusy]);

  const renderCell = (row: SheetRow, index: number) => {
    const { date, label } = months[index];
    const key = `${row.key}:${date}`;
    const line = row.months.get(date);
    const planned = line?.planned ?? null;
    const actual = line?.actual ?? null;
    const context = `${row.category} ${row.type}, ${label} ${year}`;
    const selectAdjacent = (direction: number) => {
      const neighbor = months[index + direction];
      return neighbor ? `${row.key}:${neighbor.date}` : undefined;
    };
    const editing = editor?.key === key;
    const commit = (direction = 0) => {
      if (!editor || save.isPending) return;
      const next = direction ? selectAdjacent(direction) : undefined;
      if (!dirty) { discard(); focusCell(next ?? key, Boolean(next)); return; }
      if (!budgetAmountPattern.test(value)) { setError('Enter an amount with up to two decimals, or use Remove plan.'); return; }
      setError('');
      save.mutate({ cell: editor, planned: value, next });
    };
    const target = planned === null ? 'Not planned' : amount(planned);
    return <td key={date}>
      {editing ? <form className="budget-sheet-cell" noValidate onSubmit={event => { event.preventDefault(); commit(1); }}>
        <input autoFocus aria-label={`${context}, planned amount`} value={value} inputMode="decimal" readOnly={save.isPending}
          aria-invalid={Boolean(error)} aria-describedby={error ? 'budget-sheet-error' : 'budget-sheet-keys'}
          onFocus={event => event.currentTarget.select()} onChange={event => { setError(''); setValue(event.target.value); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && !save.isPending) { event.stopPropagation(); discard(); focusCell(key); }
            if (dirty && event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
              const direction = event.shiftKey ? -1 : 1;
              if (!selectAdjacent(direction)) return;
              event.preventDefault();
              commit(direction);
            }
          }} />
        <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save'}</button>
        <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => { discard(); focusCell(key); }}>Cancel</button>
        {planned !== null && <ConfirmButton className="btn-secondary" disabled={save.isPending}
          confirmationTitle={`Remove the plan for ${context}?`} consequence="Recorded activity will not change."
          confirmLabel="Remove plan" onConfirm={() => { setError(''); save.mutate({ cell: editor, planned: null }); }}>
          Remove plan
        </ConfirmButton>}
        {error && <small id="budget-sheet-error" role="alert">{error}</small>}
      </form> : <button type="button" className="btn-secondary budget-sheet-amount"
        ref={element => { if (element) triggers.current.set(key, element); else triggers.current.delete(key); }}
        disabled={Boolean(editor) || sheet.isError} aria-label={`${context}, planned: ${target}`}
        onClick={() => {
          setNotice(''); setError(''); setValue(planned ?? '');
          setEditor({ type: row.type, category: row.category, key, date, previous: planned });
        }}>{target}</button>}
      <small className="budget-sheet-actual">{actual === null ? 'No activity' : `Actual: ${amount(actual)}`}</small>
    </td>;
  };

  return <section aria-label={`Monthly Sheet · ${year} · ${currency}`}>
    <p id="budget-sheet-keys">Edit monthly targets only. Enter or Tab after editing saves and moves across months; Escape cancels.
      Actuals are read-only. Add new custom categories in the single-period planner.</p>
    <p role="status">{notice}</p>
    {sheet.isLoading && <LoadingSpinner message="Loading monthly sheet..." />}
    {sheet.error && <ErrorMessage message={financeErrorMessage(sheet.error)} onRetry={() => void sheet.refetch()} />}
    {sheet.data && <>
      <input ref={filter} type="search" aria-label="Search monthly sheet categories"
        placeholder="Find a category" value={search} disabled={Boolean(editor)} onChange={event => setSearch(event.target.value)} />
      {visible.length === 0 && <p role="status">No matching categories.</p>}
      <div className="budget-planner-scroll budget-sheet-scroll" tabIndex={0} role="region" aria-label="Scroll monthly budget columns">
        <table className="budget-sheet" aria-label={`${year} monthly budget amounts in ${currency}`}>
          <thead><tr><th scope="col">Category</th>{months.map(month => <th key={month.date} scope="col">{month.label}</th>)}</tr></thead>
          {(['income', 'expense'] as const).map(type => {
            const group = visible.filter(row => row.type === type);
            return group.length > 0 && <tbody key={type}>
              <tr className="budget-planner-subtotal"><th scope="rowgroup" colSpan={13}>{type === 'income' ? 'Income' : 'Expenses'}</th></tr>
              {group.map(row => <tr key={row.key}>
                <th scope="row">{row.category}</th>
                {months.map((_, index) => renderCell(row, index))}
              </tr>)}
            </tbody>;
          })}
        </table>
      </div>
    </>}
  </section>;
}
