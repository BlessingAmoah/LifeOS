import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { budgetCategories } from '../data/budgetCategories';
import type { SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

type ManualEntry = { type: 'income' | 'expense'; category: string; group: SpendingGroup | 'savings' | null; amount: string };
type Report = { entries: ManualEntry[]; notes: string };
type SavedReport = Report & { updated_at: string };
type Draft = { entries: (ManualEntry & { id: string })[]; notes: string };
type Rollup = { source_dates: string[]; entries: (ManualEntry & { group_conflict: boolean })[] };
const amountPattern = '-?(?:0|[1-9]\\d{0,15})(?:\\.\\d{1,2})?';
const validAmount = new RegExp(`^${amountPattern}$`);
const reportLimit = 200;
const sections = [
  { key: 'income', label: 'Income', categories: [...budgetCategories.income, 'Extra income'] },
  { key: 'needs', label: 'Needs', categories: ['Housing & Utilities', 'Groceries & Food Essentials', 'Rent', 'Utilities & Internet',
    'Groceries', 'Transportation', 'Insurance', 'Medical', 'Car maintenance'] },
  { key: 'wants', label: 'Wants', categories: ['Dining & Entertainment', 'Dining Out', 'Entertainment', 'Shopping', 'Travel', 'Clothing'] },
  { key: 'debt', label: 'Debt', categories: ['Personal loan', 'Credit card payment', 'Loan payment', 'Interest'] },
  { key: 'savings', label: 'Savings & Investments', categories: ['Savings', 'Weekly Savings', 'Emergency Savings',
    'Health Savings Account (HSA)', 'Investment', 'Ghana Investment'] },
  { key: 'other', label: 'Other', categories: ['Tithe', 'Offering', 'Family support', 'Tax Payments', 'Money Lent'] },
] as const;
type ReviewSection = typeof sections[number]['key'];
const entrySection = (entry: ManualEntry): ReviewSection => entry.type === 'income' ? 'income' : entry.group ?? 'other';
const sectionFields = (key: ReviewSection): Pick<ManualEntry, 'type' | 'group'> => ({
  type: key === 'income' ? 'income' : 'expense',
  group: key === 'income' || key === 'other' ? null : key,
});
const categoryKey = (entry: ManualEntry) => `${entry.type}:${entry.category.trim().toLowerCase()}`;
const makeDraft = (report: Report): Draft => ({
  ...report, entries: report.entries.map(entry => ({ ...entry, id: crypto.randomUUID() })),
});

export default function ManualFinancialReview({ selection }: {
  selection: { period: string; date: string; currency: string };
}) {
  const client = useQueryClient();
  const queryKey = ['manual-financial-review', selection];
  const saved = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<SavedReport | null>('/budgets/review/manual', { params: selection, signal })).data,
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sectionKey, setSectionKey] = useState<ReviewSection>('income');
  const [validation, setValidation] = useState('');
  const section = sections.find(item => item.key === sectionKey) ?? sections[0];
  const categoryId = useId();
  const save = useMutation({
    mutationFn: async (report: Report) => (await api.put<SavedReport>('/budgets/review/manual', report, { params: selection })).data,
    onSuccess: report => { client.setQueryData(queryKey, report); setDraft(null); },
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
    onSuccess: (result, target) => {
      setDraft(result.draft);
      if (!target && result.draft.entries.length) setSectionKey(entrySection(result.draft.entries[0]));
    },
  });
  const busy = save.isPending || rollup.isPending;
  const dirty = draft !== null;
  useDraftNavigationWarning(dirty ? 'Discard this unsaved financial review?' : null, () => { setDraft(null); setValidation(''); });
  if (saved.isLoading) return <LoadingSpinner message="Loading manual financial review..." />;
  if (saved.error && !saved.data) return <ErrorMessage message={financeErrorMessage(saved.error)} onRetry={() => void saved.refetch()} />;
  const report = draft ?? saved.data;
  const categoryKeys = draft?.entries.filter(entry => entry.category.trim()).map(categoryKey) ?? [];
  const duplicate = new Set(categoryKeys).size !== categoryKeys.length;
  const { currency } = selection;
  const totals = (matches: (row: ManualEntry) => boolean) => (report?.entries ?? [])
    .filter(row => matches(row) && validAmount.test(row.amount))
    .reduce((total, row) => total + financeCents(row.amount), 0n);
  const income = totals(row => row.type === 'income');
  const savings = totals(row => row.group === 'savings');
  const spending = totals(row => row.type === 'expense' && row.group !== 'savings');
  const money = (value: bigint) => financeMoneyFromCents(currency, value);
  const change = (id: string, patch: Partial<ManualEntry>) => {
    setValidation('');
    setDraft(previous => previous && ({
      ...previous, entries: previous.entries.map(row => row.id === id ? { ...row, ...patch } : row),
    }));
  };
  const saveDraft = (value: Draft) => {
    const invalid = value.entries.find(row => !row.category.trim() || row.category.trim().length > 100
      || row.category.trim().toLowerCase() === 'uncategorized' || !validAmount.test(row.amount));
    if (invalid) {
      setSectionKey(entrySection(invalid));
      setValidation('Enter a specific category and a valid amount (up to two decimal places) for every entry.');
      return;
    }
    setValidation('');
    save.mutate({ notes: value.notes, entries: value.entries.map(({ id: _id, ...entry }) => entry) });
  };
  return <section aria-label="Manual financial review">
    <p>Enter your own categories and amounts. This review does not pull from or change transactions or budgets.</p>
    {source && <p>Use saved {source} reviews in this currency to build a draft. Review and save it when ready.
      {period === 'monthly' && ' A week belongs to the month containing its Monday.'}</p>}
    <nav className="daily-actions" aria-label="Review sections">
      {sections.map(item => <button key={item.key} type="button" className="btn-secondary"
        aria-pressed={section.key === item.key} onClick={() => setSectionKey(item.key)}>{item.label}</button>)}
    </nav>
    <h3>{section.label}</h3>
    {!report ? <div className="daily-actions">
      <button type="button" className="btn-primary" disabled={busy} onClick={() => { rollup.reset(); setDraft({ entries: [], notes: '' }); }}>Start blank report</button>
      {source && <button type="button" className="btn-secondary" disabled={busy} onClick={() => rollup.mutate(null)}>
        {rollup.isPending ? 'Loading saved reviews…' : `Build from saved ${source} reviews`}</button>}
    </div> : <>
      {!duplicate && <dl className="finance-metrics" aria-label="Manual report totals">
        <div><dt>Income</dt><dd>{money(income)}</dd></div>
        <div><dt>Spending</dt><dd>{money(spending)}</dd></div>
        <div><dt>Savings &amp; investments</dt><dd>{money(savings)}</dd></div>
        <div><dt>Cash left after allocations</dt><dd>{money(income - spending - savings)}</dd></div>
        {!['income', 'savings'].includes(section.key) && <div><dt>{section.label}</dt>
          <dd>{money(totals(row => entrySection(row) === section.key))}</dd></div>}
      </dl>}
      {draft ? <form noValidate onSubmit={event => {
        event.preventDefault();
        if (!busy && !duplicate) saveDraft(draft);
      }}>
        {rollup.data && <div role="status">
          <p>Included {rollup.data.dates.length} saved {source} {rollup.data.dates.length === 1 ? 'review' : 'reviews'}.
            Periods without a saved review were not counted.</p>
          <details><summary>Included period start dates</summary><p>{rollup.data.dates.join(', ')}</p></details>
          {rollup.data.conflict && <p>Categories with different groups across reviews were added under Other. Move them to the correct section if needed.</p>}
        </div>}
        <datalist id={categoryId}>{section.categories.map(category =>
          <option key={category} value={category} />)}</datalist>
        {draft.entries.map((row, i) => entrySection(row) === section.key && <fieldset className="budget-planner-controls" key={row.id} disabled={busy}>
          <legend>Entry {i + 1}</legend>
          <label>Review section <select value={section.key} onChange={event => {
            const next = sections.find(item => item.key === event.target.value);
            if (next) { change(row.id, sectionFields(next.key)); setSectionKey(next.key); }
          }}>
            {sections.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select></label>
          <label>Category <input required maxLength={100} pattern={'.*\\S.*'} list={categoryId} value={row.category}
            onChange={event => change(row.id, { category: event.target.value })} /></label>
          <label>Amount ({currency}) <input required inputMode="decimal" pattern={amountPattern} value={row.amount}
            onChange={event => change(row.id, { amount: event.target.value })} /></label>
          <button type="button" className="btn-secondary" onClick={() => { setValidation(''); setDraft(previous => previous && ({
            ...previous, entries: previous.entries.filter(item => item.id !== row.id),
          })); }}>Remove entry {i + 1}</button>
        </fieldset>)}
        <div className="form-group">
          <label htmlFor={`${categoryId}-notes`}>Review notes</label>
          <textarea id={`${categoryId}-notes`} maxLength={5000} rows={5} disabled={busy}
            value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} />
        </div>
        {draft.entries.length === reportLimit && <p>This review has reached its 200-entry limit.</p>}
        {duplicate && <p role="alert">Use each category only once per income or expense section. Combine duplicate amounts before saving.</p>}
        {validation && <p role="alert">{validation}</p>}
        <div className="daily-actions">
          <button type="button" className="btn-secondary" disabled={busy || draft.entries.length >= reportLimit}
            onClick={() => setDraft(previous => previous && ({ ...previous, entries: [...previous.entries,
              { id: crypto.randomUUID(), ...sectionFields(section.key), category: '', amount: '' }] }))}>Add entry</button>
          {source && <button type="button" className="btn-secondary" disabled={busy || draft.entries.length >= reportLimit}
            onClick={() => rollup.mutate(draft)}>{rollup.isPending ? 'Loading saved reviews…' : 'Add missing categories from saved reviews'}</button>}
          <button type="submit" className="btn-primary" disabled={busy || duplicate}>{save.isPending ? 'Saving…' : 'Save review'}</button>
        </div>
        {source && <p>Adding missing categories keeps your existing amounts, groups, and notes unchanged.</p>}
      </form> : <>
        {report.entries.some(entry => entrySection(entry) === section.key) ? <ul className="dashboard-card-list" role="list">
          {report.entries.map((entry, index) => entrySection(entry) === section.key && <li key={index}><strong>{entry.category}</strong>
            <span className="dashboard-card-value">{money(financeCents(entry.amount))}</span></li>)}
        </ul> : <p>No entries in this section.</p>}
        {!!report.notes && <p className="financial-review-notes">{report.notes}</p>}
        <button type="button" className="btn-primary" onClick={() => { save.reset(); rollup.reset(); setDraft(makeDraft(report)); }}>Edit saved review</button>
      </>}
    </>}
    {rollup.error && <ErrorMessage message={financeErrorMessage(rollup.error)} />}
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {save.isSuccess && !draft && <p role="status">Financial review saved.</p>}
  </section>;
}
