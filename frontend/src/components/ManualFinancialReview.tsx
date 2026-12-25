import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { budgetCategories } from '../data/budgetCategories';
import type { SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';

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
function sourceDates(date: string, period: string) {
  const cursor = new Date(date);
  const month = cursor.getUTCMonth();
  const dates: string[] = [];
  if (period === 'monthly') cursor.setUTCDate(1 + (8 - cursor.getUTCDay()) % 7);
  const year = cursor.getUTCFullYear();
  while (cursor.getUTCFullYear() === year && cursor.getUTCMonth() < month + (period === 'monthly' ? 1 : period === 'quarterly' ? 3 : 12)) {
    dates.push(cursor.toISOString().slice(0, 10));
    if (period === 'monthly') cursor.setUTCDate(cursor.getUTCDate() + 7);
    else cursor.setUTCMonth(cursor.getUTCMonth() + (period === 'quarterly' ? 1 : 3));
  }
  return dates;
}

type Field = 'category' | 'amount';
function validate(entries: Draft['entries']) {
  const issues: { row: Draft['entries'][number]; field: Field; message: string; index: number }[] = [];
  const counts = new Map<string, number>();
  for (const row of entries) counts.set(categoryKey(row), (counts.get(categoryKey(row)) ?? 0) + 1);
  entries.forEach((row, index) => {
    const category = row.category.trim();
    if (!category || category.length > 100 || category.toLowerCase() === 'uncategorized')
      issues.push({ row, index, field: 'category', message: 'Enter a specific category (1–100 characters).' });
    else if (counts.get(categoryKey(row))! > 1)
      issues.push({ row, index, field: 'category', message: `Duplicate “${category}”. Combine or rename this ${row.type} category.` });
    if (!validAmount.test(row.amount))
      issues.push({ row, index, field: 'amount', message: 'Use up to 16 digits and two decimal places, e.g. 12.50.' });
  });
  return issues;
}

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
  const dirty = draft !== null;
  const [sectionKey, setSectionKey] = useState<ReviewSection>('income');
  const [submitted, setSubmitted] = useState(false);
  const [coverage, setCoverage] = useState<{ dates: string[]; conflicts: string[] } | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const reviewStart = useRef<HTMLButtonElement>(null);
  const addEntry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const adjust = () => toolbar.current?.style.setProperty('--review-offset', `${viewport.offsetTop}px`);
    adjust();
    viewport.addEventListener('scroll', adjust);
    viewport.addEventListener('resize', adjust);
    return () => {
      viewport.removeEventListener('scroll', adjust);
      viewport.removeEventListener('resize', adjust);
    };
  }, [dirty]);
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
        conflicts: added.entries.filter((_, index) => additions[index].group_conflict).map(row => row.id),
      };
    },
    onSuccess: (result, target) => {
      setDraft(result.draft);
      setCoverage(previous => ({ dates: result.dates, conflicts: [...(previous?.conflicts ?? []), ...result.conflicts] }));
      if (!target && result.draft.entries.length) setSectionKey(entrySection(result.draft.entries[0]));
    },
  });
  const busy = save.isPending || rollup.isPending;
  const resetDraft = () => {
    setDraft(null);
    setSubmitted(false);
    setCoverage(null);
    rollup.reset();
    save.reset();
  };
  useDraftNavigationWarning(dirty ? 'Discard this unsaved financial review?' : null, resetDraft);
  if (saved.isLoading) return <LoadingSpinner message="Loading manual financial review..." />;
  if (saved.error && !saved.data && !draft) return <ErrorMessage message={financeErrorMessage(saved.error)} onRetry={() => void saved.refetch()} />;
  const report = draft ?? saved.data;
  const issues = validate(draft?.entries ?? []);
  const visible = issues.filter(issue => submitted || issue.row[issue.field] !== '');
  const missing = coverage ? sourceDates(selection.date, period).filter(date => !coverage.dates.includes(date)) : [];
  const conflicts = draft?.entries.filter(row => coverage?.conflicts.includes(row.id) && entrySection(row) === 'other') ?? [];
  const { currency } = selection;
  const totals = (matches: (row: ManualEntry) => boolean) => (report?.entries ?? [])
    .filter(row => matches(row) && validAmount.test(row.amount))
    .reduce((total, row) => total + financeCents(row.amount), 0n);
  const income = totals(row => row.type === 'income');
  const savings = totals(row => entrySection(row) === 'savings');
  const spending = totals(row => row.type === 'expense' && row.group !== 'savings');
  const money = (value: bigint) => financeMoneyFromCents(currency, value);
  const change = (id: string, patch: Partial<ManualEntry>) => {
    setDraft(previous => previous && ({
      ...previous, entries: previous.entries.map(row => row.id === id ? { ...row, ...patch } : row),
    }));
  };
  const focusRow = (row: Draft['entries'][number], field: Field) => {
    setSectionKey(entrySection(row));
    requestAnimationFrame(() => {
      const input = document.getElementById(`${row.id}-${field}`);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: 'center' });
    });
  };
  const saveDraft = () => {
    if (!draft || busy) return;
    setSubmitted(true);
    if (issues.length) {
      focusRow(issues[0].row, issues[0].field);
      return;
    }
    save.mutate({ notes: draft.notes, entries: draft.entries.map(({ id: _id, ...entry }) => ({ ...entry, category: entry.category.trim() })) });
  };
  const cash = income - spending - savings;
  const full = draft?.entries.length === reportLimit;
  const fieldProps = (id: string, field: Field) => {
    const invalid = visible.some(issue => issue.row.id === id && issue.field === field);
    return { id: `${id}-${field}`, 'aria-invalid': invalid, 'aria-describedby': invalid ? `${id}-${field}-error` : undefined };
  };
  return <section aria-label="Manual financial review" onKeyDown={event => {
    if (draft && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!event.repeat) saveDraft();
    }
  }}>
    {saved.error && <ErrorMessage message="Could not refresh this review. The displayed data may be out of date." onRetry={() => void saved.refetch()} />}
    {!report ? <div className="review-actions">
      <button ref={reviewStart} type="button" className="btn-primary" disabled={busy} onClick={() => { resetDraft(); setSectionKey('income'); setDraft({ entries: [], notes: '' }); }}>Start blank report</button>
      {source && <button type="button" className="btn-secondary" disabled={busy} onClick={() => rollup.mutate(null)}>
        {rollup.isPending ? 'Loading saved reviews…' : 'Build from saved reviews'}</button>}
    </div> : <>
      {draft ? <div className="review-actions review-toolbar" ref={toolbar}>
        <span role="status">{save.isPending ? 'Saving…' : save.error ? 'Save failed · Draft kept' : 'Unsaved draft'}</span>
        <button type="button" className="btn-primary" disabled={busy} aria-keyshortcuts="Control+s Meta+s" onClick={saveDraft}>Save review</button>
        <ConfirmButton className="btn-secondary" disabled={busy} confirmationTitle="Discard draft?"
          consequence="Unsaved changes will be lost. Any saved review will stay unchanged." confirmLabel="Discard draft" onConfirm={() => {
            resetDraft();
            requestAnimationFrame(() => reviewStart.current?.focus());
          }}>Discard draft</ConfirmButton>
      </div> : <button ref={reviewStart} type="button" className="btn-primary" onClick={() => { resetDraft(); setDraft(makeDraft(report)); }}>Edit saved review</button>}
      {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
      {save.isSuccess && !draft && <p role="status">Financial review saved.</p>}
      {coverage && draft && <div role="status">
        <p>Included {coverage.dates.length} saved {source} {coverage.dates.length === 1 ? 'review' : 'reviews'}.
          {!!missing.length && ` Missing ${source} periods starting: ${missing.join(', ')}.`}</p>
        {!!conflicts.length && <p>Group conflicts in Other: {conflicts.map(row => row.category).join(', ')}. Use Move entry to reassign.</p>}
      </div>}
      {!!visible.length && <div role="alert">
        {visible.map(({ row, field, index, message }) => <button type="button" key={`${row.id}-${field}`}
          className="review-error" onClick={() => focusRow(row, field)}>
          {sections.find(item => item.key === entrySection(row))?.label} · Entry {index + 1} · {field}:
          <span id={`${row.id}-${field}-error`}> {message}</span>
        </button>)}
      </div>}
      {issues.length ? <p>Complete or correct entries to see totals.</p> : <dl className="review-equation" aria-label="Manual report totals">
        <div><dt>Income</dt><dd>{money(income)}</dd></div>
        <div><dt>− Spending</dt><dd>{money(spending)}</dd></div>
        <div><dt>− Savings &amp; Investments</dt><dd>{money(savings)}</dd></div>
        <div data-negative={cash < 0n}><dt>= Cash left</dt><dd>{money(cash)}{cash < 0n && ' (shortfall)'}</dd></div>
      </dl>}
      <div className="review-workspace">
      <nav className="review-cards" aria-label="Review sections">
        {sections.map(item => {
          const matches = (row: ManualEntry) => entrySection(row) === item.key;
          const count = report.entries.filter(matches).length;
          const invalid = issues.some(issue => matches(issue.row));
          return <button key={item.key} type="button" aria-pressed={section.key === item.key}
            onClick={() => setSectionKey(item.key)}>
            <span>{item.label}</span>
            <strong>{!count ? '—' : invalid ? 'Check entries' : money(totals(matches))}</strong>
            <small>{count} {count === 1 ? 'entry' : 'entries'}</small>
          </button>;
        })}
      </nav>
      <section className="review-sheet" aria-labelledby={`${categoryId}-section`}>
      <div className="review-actions">
        <h3 id={`${categoryId}-section`}>{section.label}</h3>
        {draft && <button ref={addEntry} type="button" className="btn-primary" disabled={busy || full} onClick={() => {
          const row = { id: crypto.randomUUID(), ...sectionFields(section.key), category: '', amount: '' };
          setDraft({ ...draft, entries: [...draft.entries, row] });
          focusRow(row, 'category');
        }}>Add entry</button>}
      </div>
      {!report.entries.some(row => entrySection(row) === section.key) && <p>No entries in this section.</p>}
      {draft ? <>
        <datalist id={categoryId}>{section.categories.map(category =>
          <option key={category} value={category} />)}</datalist>
        {report.entries.some(row => entrySection(row) === section.key) && <div className="review-entry-header" aria-hidden="true">
          <span>Category</span><span>Amount ({currency})</span><span />
        </div>}
        {draft.entries.map((row, i) => entrySection(row) === section.key && <fieldset key={row.id} disabled={busy}>
          <legend>Entry {i + 1}</legend>
          <label><span>Category</span><input {...fieldProps(row.id, 'category')} required maxLength={100} list={categoryId} value={row.category}
            onChange={event => change(row.id, { category: event.target.value })} /></label>
          <label><span>Amount ({currency})</span><input {...fieldProps(row.id, 'amount')} required inputMode="decimal" pattern={amountPattern} value={row.amount}
            onChange={event => change(row.id, { amount: event.target.value })} /></label>
          <CardActions name={`entry ${i + 1}`}>{close => <>
            <label>Move entry to <select value={section.key} disabled={busy} onChange={event => {
              const next = sections.find(item => item.key === event.target.value);
              if (next && next.key !== section.key) {
                const fields = sectionFields(next.key);
                close();
                change(row.id, fields);
                focusRow({ ...row, ...fields }, 'category');
              }
            }}>
              {sections.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select></label>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
              close();
              setDraft({ ...draft, entries: draft.entries.filter(item => item.id !== row.id) });
              requestAnimationFrame(() => addEntry.current?.focus());
            }}>Remove entry {i + 1}</button>
          </>}</CardActions>
        </fieldset>)}
        <label className="review-notes-field">Review notes
          <textarea maxLength={5000} rows={3} disabled={busy}
            value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} />
        </label>
        {full && <p>This review has reached its 200-entry limit.</p>}
        {source && <button type="button" className="btn-secondary" disabled={busy || full}
            onClick={() => rollup.mutate(draft)}>{rollup.isPending ? 'Loading saved reviews…' : 'Add missing categories from saved reviews'}</button>}
      </> : <>
        {report.entries.some(entry => entrySection(entry) === section.key) && <ul className="review-saved-entries" role="list">
          {report.entries.map((entry, index) => entrySection(entry) === section.key && <li key={index}><strong>{entry.category}</strong>
            <span className="dashboard-card-value">{money(financeCents(entry.amount))}</span></li>)}
        </ul>}
        {!!report.notes && <details key="saved-notes"><summary>Notes added</summary><p className="financial-review-notes">{report.notes}</p></details>}
      </>}
      </section>
      </div>
    </>}
    {rollup.error && <ErrorMessage message={financeErrorMessage(rollup.error)} />}
    <details className="review-method"><summary>How periods combine</summary>
      <p>Only saved reviews in {currency} count. Weeks combine into months, months into quarters and quarters into years.
        A week belongs to the month containing its Monday. For example, the week starting Monday, Nov 30, 2026 counts toward November, not December.</p>
      {source && <p>Expected {source} starts: {sourceDates(selection.date, period).join(', ')}.
        Adding missing categories keeps your amounts, sections and notes.</p>}
      {draft && coverage && <p>Included starts: {coverage.dates.join(', ')}.</p>}
    </details>
  </section>;
}
