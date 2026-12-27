import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useFinanceCategories } from '../hooks/useFinanceCategories';
import { AddFinanceCategory, FinanceCategoryOptions } from './FinanceCategoryCatalog';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import ShortHelp from './ShortHelp';

const activities = { contribution: 'Contribution from income', income: 'Income', withdrawal: 'Withdrawal', fee: 'Fee or expense' } as const;
type Activity = keyof typeof activities;
type CustomTabKey = `custom:${string}`;
type CustomTab = { id: string; label: string };
type ReviewBankAccount = {
  id: string; name: string; institution_name: string | null; account_suffix: string | null;
  currency: string; account_type: string; is_archived: boolean;
};
type ManualEntry = { type: 'income' | 'expense'; category: string; group: 'needs' | 'wants' | 'debt' | 'savings' | 'investments' | 'family' | CustomTabKey | null;
  amount: string; activity?: Activity | null; savings_account_id?: string };
type Report = { entries: ManualEntry[]; notes: string };
type SavedReport = Report & { updated_at: string };
type Draft = { entries: (ManualEntry & { id: string })[]; notes: string };
type Rollup = { source_dates: string[]; entries: (ManualEntry & { group_conflict: boolean })[] };
const unsignedAmountPattern = '(?:0|[1-9]\\d{0,15})(?:\\.\\d{1,2})?';
const amountPattern = `-?${unsignedAmountPattern}`;
const validAmount = new RegExp(`^${amountPattern}$`);
const reportLimit = 200;
const builtInSections = [
  { key: 'income', label: 'Income' },
  { key: 'needs', label: 'Needs' },
  { key: 'wants', label: 'Wants' },
  { key: 'debt', label: 'Debt' },
  { key: 'savings', label: 'Savings' },
  { key: 'investments', label: 'Investments' },
  { key: 'family', label: 'Family' },
  { key: 'other', label: 'Other' },
] as const;
type ReviewSection = typeof builtInSections[number]['key'] | CustomTabKey;
const entrySection = (entry: ManualEntry): ReviewSection => entry.type === 'income' ? 'income' : entry.group ?? 'other';
const allocation = (key: ReviewSection) => key === 'savings' || key === 'investments';
const sectionFields = (key: ReviewSection, row?: ManualEntry): Pick<ManualEntry, 'type' | 'group' | 'activity' | 'savings_account_id'> => ({
  type: key === 'income' ? 'income' : 'expense',
  group: key === 'income' || key === 'other' ? null : key,
  activity: allocation(key) ? row?.activity ?? (row?.amount.startsWith('-') ? 'withdrawal' : 'contribution') : null,
  savings_account_id: key === 'savings' ? row?.savings_account_id : undefined,
});
const categoryKey = (entry: ManualEntry) => {
  const section = entrySection(entry);
  return JSON.stringify([allocation(section) ? `${section}:${entry.activity ?? 'legacy'}` : entry.type,
    entry.category.trim().toLowerCase(), section === 'savings' ? entry.savings_account_id ?? null : null]);
};
const bankLabel = (account: ReviewBankAccount) => [
  account.institution_name, `${account.name}${account.account_suffix ? ` •${account.account_suffix}` : ''}`,
  account.is_archived ? 'Archived' : null,
].filter(Boolean).join(' · ');
const signedActivity = (row: ManualEntry, amount: bigint) => row.activity === 'withdrawal' || row.activity === 'fee' ? -amount : amount;
const activityLabel = (row: ManualEntry) => row.activity ? activities[row.activity] : 'Needs classification';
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
      issues.push({ row, index, field: 'category', message: `Duplicate “${category}”. Combine or rename this category for the same activity${row.group === 'savings' ? ' and bank account' : ''}.` });
    if (!validAmount.test(row.amount))
      issues.push({ row, index, field: 'amount', message: 'Use up to 16 digits and two decimal places, e.g. 12.50.' });
    else if (row.activity && row.amount.startsWith('-'))
      issues.push({ row, index, field: 'amount', message: 'Enter a nonnegative amount; the activity type sets the direction.' });
  });
  return issues;
}

export default function ManualFinancialReview({ selection }: {
  selection: { period: string; date: string; currency: string };
}) {
  const client = useQueryClient();
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-manual-review-layout:${ownerId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const queryKey = ['manual-financial-review', selection];
  const saved = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<SavedReport | null>('/budgets/review/manual', { params: selection, signal })).data,
  });
  const tabsPath = '/budgets/review/manual/tabs';
  const tabsKey = ['manual-financial-review-tabs', ownerId];
  const tabs = useQuery({
    queryKey: tabsKey,
    queryFn: async ({ signal }) => (await api.get<CustomTab[]>(tabsPath, { signal })).data,
  });
  const [tabLabel, setTabLabel] = useState('');
  const addTab = useMutation({
    mutationFn: async (label: string) => (await api.post<CustomTab>(tabsPath, { label })).data,
    onSuccess: tab => {
      client.setQueryData<CustomTab[]>(tabsKey, previous =>
        [...(previous ?? []).filter(item => item.id !== tab.id), tab].sort((a, b) => a.label.localeCompare(b.label)));
      setSectionKey(`custom:${tab.id}`);
      void client.invalidateQueries({ queryKey: tabsKey });
    },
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
  const report = draft ?? saved.data;
  const customSections = new Map<ReviewSection, string>((tabs.data ?? []).map(({ id, label }) => [`custom:${id}`, label]));
  for (const entry of report?.entries ?? []) {
    if (entry.group?.startsWith('custom:') && !customSections.has(entry.group)) customSections.set(entry.group, 'Custom tab');
  }
  const sections: { key: ReviewSection; label: string }[] = [
    ...builtInSections, ...Array.from(customSections, ([key, label]) => ({ key, label })),
  ];
  const section = sections.find(item => item.key === sectionKey) ?? builtInSections[0];
  const bankAccounts = useQuery({
    queryKey: ['financial-accounts', 'manual-review', ownerId],
    enabled: Boolean(ownerId) && section.key === 'savings',
    queryFn: async ({ signal }) => (await api.get<ReviewBankAccount[]>('/financial-accounts', {
      params: { include_archived: true }, signal,
    })).data,
  });
  const accountById = new Map((bankAccounts.data ?? []).map(account => [account.id, account]));
  const linkedBankLabel = (id: string) => {
    const account = accountById.get(id);
    return account ? bankLabel(account) : bankAccounts.isPending ? 'Loading bank account…' : 'Linked account unavailable';
  };
  const includeBank = (account: ReviewBankAccount) => account.currency === selection.currency && ['checking', 'savings'].includes(account.account_type);
  const activeBanks = (bankAccounts.data ?? []).filter(account => includeBank(account) && !account.is_archived);
  const kind = section.key === 'income' || section.key === 'savings' ? section.key
    : section.key === 'investments' ? 'investment' : 'expense';
  const { labels: categoryLabels } = useFinanceCategories();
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
  const issues = validate(draft?.entries ?? []);
  const visible = issues.filter(issue => submitted || issue.row[issue.field] !== '');
  const missing = coverage ? sourceDates(selection.date, period).filter(date => !coverage.dates.includes(date)) : [];
  const conflicts = draft?.entries.filter(row => coverage?.conflicts.includes(row.id) && entrySection(row) === 'other') ?? [];
  const { currency } = selection;
  const totals = (matches: (row: ManualEntry) => boolean, sign = false) => (report?.entries ?? [])
    .filter(row => matches(row) && validAmount.test(row.amount))
    .reduce((total, row) => total + (sign ? signedActivity(row, financeCents(row.amount)) : financeCents(row.amount)), 0n);
  const income = totals(row => row.type === 'income');
  const spending = totals(row => row.type === 'expense' && !allocation(entrySection(row)));
  const operating = income - spending;
  const contributions = (key: 'savings' | 'investments') => totals(row => row.group === key && row.activity === 'contribution');
  const remaining = operating < 0n ? 0n : operating - contributions('savings') - contributions('investments');
  const unclassified = report?.entries.filter(row => row.group === 'savings' && !row.activity).length ?? 0;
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
    save.mutate({ notes: draft.notes, entries: draft.entries.map(({ id: _id, ...entry }) => ({
      ...entry, category: entry.category.trim(), activity: entry.activity ?? null,
    })) });
  };
  const full = draft?.entries.length === reportLimit;
  const isAllocation = allocation(section.key);
  const sectionEntries = (report?.entries ?? []).filter(row => entrySection(row) === section.key);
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
      <div className="review-actions">
        <h3>Review totals</h3>
        <DetailPanel centered title="How totals are calculated" trigger={<span aria-hidden="true">ⓘ</span>}
          triggerLabel="How totals are calculated" triggerClassName="btn-secondary review-help">
          {() => <>
            <p>The operating result is income minus Needs, Wants, Debt, Family, Other, and custom-tab spending. Savings and Investment contributions come from income but are not operating expenses.</p>
            <p>Each allocation tab shows contributions plus retained income, minus withdrawals and fees. Only contributions reduce income left to allocate. Amounts allocated above the operating surplus are shown separately, not as a deficit.</p>
            <p>Use Move entry to correct a category or section. This updates the original entry without recording a transfer.</p>
            <p>Older Savings &amp; Investments entries marked Needs classification remain outside operating spending. Choose their section and activity type to include them in allocation totals.</p>
          </>}
        </DetailPanel>
      </div>
      {issues.length ? <p>Complete or correct entries to see totals.</p> : <dl className="review-equation" aria-label="Manual report totals">
        <div data-negative={operating === 0n ? undefined : operating < 0n}><dt>Operating result</dt>
          <dd>{money(operating)} {operating < 0n ? 'deficit' : operating > 0n ? 'surplus' : 'balanced'}</dd>
          <small>Income {money(income)} · Spending {money(spending)}</small>
        </div>
        {(['savings', 'investments'] as const).map(key => <div key={key}>
          <dt>{key === 'savings' ? 'Savings' : 'Investments'}</dt>
          <dd>{money(totals(row => row.group === key && !!row.activity, true))}</dd>
          <small>Set aside from income: {money(contributions(key))}</small>
        </div>)}
        <div className="review-remaining">
          <dt>{unclassified ? 'Income left after allocations' : operating < 0n ? 'Income left to allocate' :
            remaining < 0n ? 'Allocated above surplus' : 'Income left after allocations'}</dt>
          <dd>{unclassified ? 'Needs classification' : money(remaining < 0n ? -remaining : remaining)}</dd>
        </div>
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
            <strong>{!count ? '—' : invalid ? 'Check entries' : money(totals(row => matches(row) &&
              (!allocation(item.key) || !!row.activity), allocation(item.key)))}</strong>
            <small>{count} {count === 1 ? 'entry' : 'entries'}</small>
          </button>;
        })}
        <DetailPanel centered title="Add custom review tab" trigger="+ Add tab" triggerClassName="btn-secondary review-add-tab"
          onOpen={() => { setTabLabel(''); addTab.reset(); }}>
          {close => <form className="review-tab-form" onSubmit={event => {
            event.preventDefault();
            if (tabLabel.trim() && !addTab.isPending) addTab.mutate(tabLabel, { onSuccess: close });
          }}>
            <p>Use this spending tab in any Manual Review period and currency.</p>
            <label className="form-group">Tab name
              <input value={tabLabel} required maxLength={40} onChange={event => setTabLabel(event.target.value)} />
            </label>
            {addTab.isError && <p role="alert">{financeErrorMessage(addTab.error)}</p>}
            <button type="submit" className="btn-primary" disabled={!tabLabel.trim() || addTab.isPending}>
              {addTab.isPending ? 'Adding…' : 'Add tab'}
            </button>
          </form>}
        </DetailPanel>
        {tabs.isError && <p role="status">Could not load custom tabs. <button type="button" onClick={() => void tabs.refetch()}>Retry</button></p>}
      </nav>
      <section className="review-sheet" aria-labelledby={`${categoryId}-section`}>
      <div className="review-actions">
        <h3 id={`${categoryId}-section`}>{section.label}</h3>
        <div className="review-actions">
        <div className="review-actions review-layout" role="group" aria-label="Entry layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
            aria-pressed={layout === mode} onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>
            {mode === 'list' ? 'List' : 'Grid'}
          </button>)}
        </div>
        {draft && <button ref={addEntry} type="button" className="btn-primary" disabled={busy || full} onClick={() => {
          const row = { id: crypto.randomUUID(), ...sectionFields(section.key), category: '', amount: '' };
          setDraft({ ...draft, entries: [...draft.entries, row] });
          focusRow(row, 'category');
        }}>Add entry</button>}
        </div>
      </div>
      {!sectionEntries.length && <p>No entries in this section.</p>}
      {section.key === 'savings' && <>
        <p className="review-bank-note">Linking a bank account shows where the savings are held. It does not create a transaction or change a balance.</p>
        {draft && bankAccounts.isSuccess && activeBanks.length === 0 &&
          <p>No active {currency} checking or savings accounts. You can add one under Finance → Accounts, or leave the link blank.</p>}
        {bankAccounts.isError && <p role="status">Could not load bank accounts. <button type="button" onClick={() => void bankAccounts.refetch()}>Retry</button></p>}
      </>}
      {isAllocation && sectionEntries.length > 0 && !issues.some(issue => entrySection(issue.row) === section.key) &&
        <dl className="review-activity-totals" aria-label={`${section.label} activity totals`}>
          {(Object.keys(activities) as Activity[]).map(activity => <div key={activity}>
            <dt>{activities[activity]}</dt><dd>{money(totals(row => row.group === section.key && row.activity === activity))}</dd>
          </div>)}
        </dl>}
      {draft ? <>
        <AddFinanceCategory kind={kind} />
        {sectionEntries.length > 0 && !isAllocation && layout === 'list' && <div className="review-entry-header" aria-hidden="true">
          <span>Category</span><span>Amount ({currency})</span><span />
        </div>}
        <div className="review-draft-entries" data-layout={layout} data-allocation={isAllocation}>
        {draft.entries.map((row, i) => entrySection(row) === section.key && <fieldset key={row.id} disabled={busy}>
          <legend>Entry {i + 1}</legend>
          <label><span>Category</span><select {...fieldProps(row.id, 'category')} aria-label="Category" required value={row.category}
            onChange={event => change(row.id, { category: event.target.value })}>
            <FinanceCategoryOptions labels={categoryLabels(kind)} value={row.category} />
          </select></label>
          <label><span>Amount ({currency})</span><input {...fieldProps(row.id, 'amount')} required inputMode="decimal" pattern={row.activity ? unsignedAmountPattern : amountPattern} value={row.amount}
            onChange={event => change(row.id, { amount: event.target.value })} /></label>
          {isAllocation && <div className="review-entry-activity">
            <label><span id={`${row.id}-activity-label`}>Activity type</span>
              <select aria-labelledby={`${row.id}-activity-label`} value={row.activity ?? ''} onChange={event => change(row.id, { activity: event.target.value as Activity })}>
              {!row.activity && <option value="" disabled>Needs classification</option>}
              {(Object.keys(activities) as Activity[]).map(activity => <option key={activity} value={activity}>{activity === 'contribution'
                ? section.key === 'savings' ? 'Set money aside (contribution)' : 'Buy or fund an investment (contribution)'
                : activities[activity]}</option>)}
            </select></label>
            <ShortHelp term="allocation activity">Money saved or invested is a contribution. Use Fee or expense only for a cost such as an account fee.</ShortHelp>
          </div>}
          {section.key === 'savings' && <label className="review-entry-bank"><span>Bank account (optional)</span>
            <select aria-label="Bank account (optional)" value={row.savings_account_id ?? ''} disabled={!row.activity || bankAccounts.isPending}
              onChange={event => change(row.id, { savings_account_id: event.target.value || undefined })}>
              <option value="">{row.activity ? 'No bank account linked' : 'Choose an activity type first'}</option>
              {activeBanks.map(account => <option key={account.id} value={account.id}>{bankLabel(account)}</option>)}
              {row.savings_account_id && !activeBanks.some(account => account.id === row.savings_account_id) &&
                <option value={row.savings_account_id}>{linkedBankLabel(row.savings_account_id)}</option>}
            </select></label>}
          <CardActions name={`entry ${i + 1}`}>{close => <>
            <label>Move entry to <select value={section.key} disabled={busy} onChange={event => {
              const next = sections.find(item => item.key === event.target.value);
              if (next && next.key !== section.key) {
                const fields = sectionFields(next.key, row);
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
        </div>
        <label className="review-notes-field">Review notes
          <textarea maxLength={5000} rows={3} disabled={busy}
            value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} />
        </label>
        {full && <p>This review has reached its 200-entry limit.</p>}
        {source && <button type="button" className="btn-secondary" disabled={busy || full}
            onClick={() => rollup.mutate(draft)}>{rollup.isPending ? 'Loading saved reviews…' : 'Add missing categories from saved reviews'}</button>}
      </> : <>
        {sectionEntries.length > 0 && <ul className="review-saved-entries" data-layout={layout} role="list">
          {sectionEntries.map(entry => <li key={categoryKey(entry)}><div><strong>{entry.category}</strong>
            {isAllocation && <small>{activityLabel(entry)}</small>}
            {section.key === 'savings' && <small className="review-entry-bank-label">
              {entry.savings_account_id ? linkedBankLabel(entry.savings_account_id) : 'No bank account linked'}</small>}</div>
            <span className="dashboard-card-value">{money(financeCents(entry.amount))}</span></li>)}
        </ul>}
        {!!report.notes && <details key="saved-notes"><summary>Notes added</summary><p className="financial-review-notes">{report.notes}</p></details>}
      </>}
      </section>
      </div>
    </>}
    {rollup.error && <ErrorMessage message={financeErrorMessage(rollup.error)} />}
    <DetailPanel centered title="How periods combine" trigger={<span aria-hidden="true">ⓘ</span>}
      triggerLabel="How periods combine" triggerClassName="btn-secondary review-help review-method">{() => <>
      <p>Only saved reviews in {currency} count. Weeks combine into months, months into quarters and quarters into years.
        A week belongs to the month containing its Monday. For example, the week starting Monday, Nov 30, 2026 counts toward November, not December.</p>
      {source && <p>Expected {source} starts: {sourceDates(selection.date, period).join(', ')}.
        Adding missing categories keeps your amounts, sections and notes.</p>}
      {draft && coverage && <p>Included starts: {coverage.dates.join(', ')}.</p>}
    </>}</DetailPanel>
  </section>;
}
