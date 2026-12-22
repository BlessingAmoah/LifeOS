import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { budgetCategories } from '../data/budgetCategories';
import { categoryGroup, spendingGroups, type SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

export type ManualEntry = { type: 'income' | 'expense'; category: string; group: SpendingGroup | null; amount: string };
type Report = { entries: ManualEntry[]; notes: string };
type SavedReport = Report & { updated_at: string };
type Draft = { entries: (ManualEntry & { id: string })[]; notes: string };
type Rollup = { source_dates: string[]; entries: (ManualEntry & { group_conflict: boolean })[] };
const amountPattern = '-?(?:0|[1-9]\\d{0,15})(?:\\.\\d{1,2})?';
const validAmount = new RegExp(`^${amountPattern}$`);
const reportLimit = 200;
const categoryKey = (entry: ManualEntry) => `${entry.type}:${entry.category.trim().toLowerCase()}`;
const makeDraft = (report: Report): Draft => ({
  ...report, entries: report.entries.map(entry => ({ ...entry, id: crypto.randomUUID() })),
});

export default function ManualFinancialReview({ active, selection, copyFigures }: {
  active: boolean;
  selection: { period: string; date: string; currency: string };
  copyFigures: () => Promise<ManualEntry[]>;
}) {
  const client = useQueryClient();
  const queryKey = ['manual-financial-review', selection];
  const saved = useQuery({
    queryKey,
    enabled: active,
    queryFn: async ({ signal }) => (await api.get<SavedReport | null>('/budgets/review/manual', { params: selection, signal })).data,
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const categoryId = useId();
  const save = useMutation({
    mutationFn: async (report: Report) => (await api.put<SavedReport>('/budgets/review/manual', report, { params: selection })).data,
    onSuccess: report => { client.setQueryData(queryKey, report); setDraft(null); },
  });
  const copy = useMutation({
    mutationFn: async () => {
      const entries = await copyFigures();
      if (!entries.length) throw new Error('No recorded income or expenses to copy for this period and currency.');
      if (entries.length > reportLimit) throw new Error('More than 200 categories were found. Start blank or select a shorter period to copy.');
      if (entries.some(entry => !validAmount.test(entry.amount)))
        throw new Error('A total exceeds the editable amount limit. Start blank or select a shorter period to copy.');
      return entries;
    },
    onSuccess: entries => setDraft(makeDraft({ entries, notes: '' })),
  });
  const { period } = selection;
  const source = period === 'monthly' ? 'weekly' : period === 'quarterly' ? 'monthly' : period === 'yearly' ? 'quarterly' : null;
  const rollup = useMutation({
    mutationFn: async (target: Draft | null) => {
      const { data } = await api.get<Rollup>('/budgets/review/manual/rollup', { params: selection });
      if (!data.entries.length) throw new Error(`No category amounts in saved ${source} reviews for this period and currency.`);
      const existing = new Set(target?.entries.map(categoryKey));
      const additions = data.entries.filter(entry => !existing.has(categoryKey(entry)));
      if (!additions.length) throw new Error('All rolled-up categories are already in this draft. Edit their amounts directly if needed.');
      if ((target?.entries.length ?? 0) + additions.length > reportLimit)
        throw new Error('The rollup would exceed 200 entries. Add the categories you need manually.');
      if (additions.some(entry => !validAmount.test(entry.amount)))
        throw new Error('A rolled-up total exceeds the editable amount limit. Add or adjust the category manually.');
      const added = makeDraft({ entries: additions.map(({ group_conflict: _conflict, ...entry }) => entry), notes: '' });
      return {
        draft: { entries: [...(target?.entries ?? []), ...added.entries], notes: target?.notes ?? '' },
        dates: data.source_dates,
        conflict: additions.some(entry => entry.group_conflict),
      };
    },
    onSuccess: result => setDraft(result.draft),
  });
  const busy = save.isPending || copy.isPending || rollup.isPending;
  const dirty = draft !== null;
  useDraftNavigationWarning(dirty ? 'Discard this unsaved financial review?' : null, () => setDraft(null), 'review_mode');
  if (saved.isLoading) return <LoadingSpinner message="Loading manual financial review..." />;
  if (saved.error && !saved.data) return <ErrorMessage message={financeErrorMessage(saved.error)} onRetry={() => void saved.refetch()} />;
  const report = draft ?? saved.data;
  const categoryKeys = draft?.entries.filter(entry => entry.category.trim()).map(categoryKey) ?? [];
  const duplicate = new Set(categoryKeys).size !== categoryKeys.length;
  const { currency } = selection;
  const totals = (type: ManualEntry['type'], group?: SpendingGroup | null) => (report?.entries ?? [])
    .filter(row => row.type === type && (group === undefined || row.group === group) && validAmount.test(row.amount))
    .reduce((total, row) => total + financeCents(row.amount), 0n);
  const income = totals('income');
  const expenses = totals('expense');
  const money = (value: bigint) => financeMoneyFromCents(currency, value);
  const groups = [...spendingGroups, { key: null, label: 'Unclassified' }] as const;
  const change = (id: string, patch: Partial<ManualEntry>) => setDraft(previous => previous && ({
    ...previous, entries: previous.entries.map(row => row.id === id ? { ...row, ...patch } : row),
  }));
  return <section aria-label="Manual financial review">
    <p>Write your own report. Saving here does not change transactions, budgets, or spending groups elsewhere in Finance.</p>
    {source && <p>Use saved {source} reviews in this currency to build a draft. Review and save it when ready.
      {period === 'monthly' && ' A week belongs to the month containing its Monday.'}</p>}
    {!report ? <div className="daily-actions">
      <button type="button" className="btn-primary" disabled={busy} onClick={() => { copy.reset(); rollup.reset(); setDraft({ entries: [], notes: '' }); }}>Start blank report</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => { rollup.reset(); copy.mutate(); }}>{copy.isPending ? 'Copying…' : 'Copy current Finance figures'}</button>
      {source && <button type="button" className="btn-secondary" disabled={busy} onClick={() => { copy.reset(); rollup.mutate(null); }}>
        {rollup.isPending ? 'Loading saved reviews…' : `Build from saved ${source} reviews`}</button>}
    </div> : <>
      {!duplicate && <dl className="finance-metrics" aria-label="Manual report totals">
        <div><dt>Income</dt><dd>{money(income)}</dd></div>
        <div><dt>Spending</dt><dd>{money(expenses)}</dd></div>
        <div><dt>Net cash flow</dt><dd>{money(income - expenses)}</dd></div>
        {groups.map(group => <div key={group.label}><dt>{group.label}</dt><dd>{money(totals('expense', group.key))}</dd></div>)}
      </dl>}
      {draft ? <form onSubmit={event => {
        event.preventDefault();
        if (!busy && !duplicate) save.mutate({ notes: draft.notes, entries: draft.entries.map(({ id: _id, ...entry }) => entry) });
      }}>
        {rollup.data && <div role="status">
          <p>Included {rollup.data.dates.length} saved {source} {rollup.data.dates.length === 1 ? 'review' : 'reviews'}.
            Periods without a saved review were not counted.</p>
          <details><summary>Included period start dates</summary><p>{rollup.data.dates.join(', ')}</p></details>
          {rollup.data.conflict && <p>Categories with different groups across reviews were added as Unclassified. Choose the correct group before saving if needed.</p>}
        </div>}
        <datalist id={categoryId}>{[...new Set([...budgetCategories.income, ...budgetCategories.expense,
          'Debt payment', 'Rent', 'Car maintenance', 'Money lent', 'Savings contribution', 'Investment contribution'])].map(category =>
          <option key={category} value={category} />)}</datalist>
        {draft.entries.map((row, i) => <fieldset className="budget-planner-controls" key={row.id} disabled={busy}>
          <legend>Entry {i + 1}</legend>
          <label>Type <select value={row.type} onChange={event => change(row.id, { type: event.target.value === 'income' ? 'income' : 'expense', group: null })}>
            <option value="expense">Expense</option><option value="income">Income</option>
          </select></label>
          <label>Category <input required maxLength={100} pattern={'.*\\S.*'} list={categoryId} value={row.category}
            onChange={event => change(row.id, { category: event.target.value })} /></label>
          {row.type === 'expense' && <label>Group <select value={row.group ?? ''} onChange={event => change(row.id, { group: categoryGroup(event.target.value) })}>
            {groups.map(group => <option key={group.label} value={group.key ?? ''}>{group.label}</option>)}
          </select></label>}
          <label>Amount ({currency}) <input required inputMode="decimal" pattern={amountPattern} value={row.amount}
            onChange={event => change(row.id, { amount: event.target.value })} /></label>
          <button type="button" className="btn-secondary" onClick={() => setDraft(previous => previous && ({
            ...previous, entries: previous.entries.filter(item => item.id !== row.id),
          }))}>Remove entry {i + 1}</button>
        </fieldset>)}
        <div className="form-group">
          <label htmlFor={`${categoryId}-notes`}>Review notes</label>
          <textarea id={`${categoryId}-notes`} maxLength={5000} rows={5} disabled={busy}
            value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} />
        </div>
        {draft.entries.length === reportLimit && <p>This review has reached its 200-entry limit.</p>}
        {duplicate && <p role="alert">Use each category only once per income or expense section. Combine duplicate amounts before saving.</p>}
        <div className="daily-actions">
          <button type="button" className="btn-secondary" disabled={busy || draft.entries.length >= reportLimit}
            onClick={() => setDraft(previous => previous && ({ ...previous, entries: [...previous.entries,
              { id: crypto.randomUUID(), type: 'expense', group: null, category: '', amount: '' }] }))}>Add entry</button>
          {source && <button type="button" className="btn-secondary" disabled={busy || draft.entries.length >= reportLimit}
            onClick={() => rollup.mutate(draft)}>{rollup.isPending ? 'Loading saved reviews…' : 'Add missing categories from saved reviews'}</button>}
          <button type="submit" className="btn-primary" disabled={busy || duplicate}>{save.isPending ? 'Saving…' : 'Save review'}</button>
        </div>
        {source && <p>Adding missing categories keeps your existing amounts, groups, and notes unchanged.</p>}
      </form> : <>
        {!!report.entries.length && <ul className="dashboard-card-list" role="list">
          {report.entries.map((entry, index) => <li key={index}><strong>{entry.category}</strong>
            {' · '}{entry.type === 'income' ? 'Income' : groups.find(group => group.key === entry.group)?.label}
            <span className="dashboard-card-value">{money(financeCents(entry.amount))}</span></li>)}
        </ul>}
        {!!report.notes && <p className="financial-review-notes">{report.notes}</p>}
        <button type="button" className="btn-primary" onClick={() => { save.reset(); rollup.reset(); setDraft(makeDraft(report)); }}>Edit saved review</button>
      </>}
    </>}
    {copy.error && <ErrorMessage message={financeErrorMessage(copy.error)} />}
    {rollup.error && <ErrorMessage message={financeErrorMessage(rollup.error)} />}
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {save.isSuccess && !draft && <p role="status">Financial review saved.</p>}
  </section>;
}
