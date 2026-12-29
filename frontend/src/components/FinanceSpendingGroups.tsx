import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { unclassifiedGroup, useBudgetCategoryGroup, useCreateSpendingGroup, useSpendingGroups, type SpendingGroup } from '../hooks/useBudgetCategoryGroup';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import type { ReportFilters } from './BudgetWorkspace';
import type { CategoryChoice } from './FinanceCategories';
import { formatDateRange } from '../utils/dateRange';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import RecordDialog from './RecordDialog';

type Entry = CategoryChoice & { total: bigint; spending_group: SpendingGroup | null; spending_group_conflict?: boolean };
const defaults: SpendingGroup[] = ['needs', 'wants', 'debt'];
const newGroup = 'add-new';

export default function FinanceSpendingGroups({ entries, filters, renderTransactions }: {
  entries: Entry[]; filters: ReportFilters; renderTransactions: (entry: CategoryChoice) => ReactNode;
}) {
  const { start_date, end_date, currency } = filters;
  const ownerId = useAuthStore(state => state.user?.id);
  const layoutKey = ownerId ? `lifeos-finance-spending-groups-layout:${ownerId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [filter, setFilter] = useState<SpendingGroup | null>();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Entry | null>(null);
  const [selection, setSelection] = useState('');
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const focusReturn = useRef<HTMLButtonElement | null>(null);
  const activeFilter = useRef<HTMLButtonElement>(null);
  const showAll = useRef<HTMLButtonElement>(null);
  const groupSelect = useRef<HTMLSelectElement>(null);
  const groupName = useRef<HTMLInputElement>(null);
  const { groups, catalog } = useSpendingGroups(true);
  const classify = useBudgetCategoryGroup();
  const create = useCreateSpendingGroup();
  const pending = classify.isPending || create.isPending;
  const error = classify.error || create.error;
  const creating = selection === newGroup;
  const selectedGroup = groups.find(group => group.key === selection);
  const invalidSelection = selection !== '' && !creating && !selectedGroup;

  useLayoutEffect(() => {
    if (editing) {
      (creating ? groupName.current : groupSelect.current)?.focus();
    } else if (focusReturn.current) {
      (focusReturn.current.isConnected ? focusReturn.current : activeFilter.current ?? showAll.current)?.focus();
      focusReturn.current = null;
    }
  }, [editing, creating]);

  const close = () => { if (!pending) setEditing(null); };
  const money = (amount: bigint) => financeMoneyFromCents(currency, amount);
  const sum = (rows: Entry[]) => rows.reduce((total, row) => total + row.total, 0n);
  const groupTotals = new Map<SpendingGroup | null, Entry[]>();
  for (const entry of entries) {
    const rows = groupTotals.get(entry.spending_group) ?? [];
    rows.push(entry);
    groupTotals.set(entry.spending_group, rows);
  }
  const unresolved = [...groupTotals.keys()].filter(key => key !== null && !groups.some(group => group.key === key));
  const groupLabel = (key: Entry['spending_group']) => key === null ? unclassifiedGroup.label :
    groups.find(group => group.key === key)?.label ?? 'Custom group';
  const visibleGroups = [
    ...groups.filter(group => defaults.includes(group.key) || filter === group.key || groupTotals.has(group.key)),
    ...unresolved.map(key => ({ key, label: groupLabel(key) })),
    unclassifiedGroup,
  ];
  const query = search.trim().toLocaleLowerCase();
  const visible = entries.filter(row => (filter === undefined || row.spending_group === filter)
    && (row.category || 'Uncategorized').toLocaleLowerCase().includes(query));
  const save = async () => {
    if (!editing || pending || (creating && !name.trim())) return;
    if (invalidSelection) return;
    try {
      if (creating) await create.mutateAsync({ category: editing.category, label: name.trim() });
      else await classify.mutateAsync({ category: editing.category, spending_group: selectedGroup?.key ?? null });
      setNotice(creating ? 'Spending group created and assigned.' : 'Category group saved.');
      setEditing(null);
    } catch {
      // Mutation errors are shown in the dialog so the draft can be retried.
    }
  };

  return <section className="finance-categories finance-spending-groups" aria-label="Needs, wants and debt">
    <h3>Spending by group</h3>
    <p className="finance-muted">Net spending subtracts refunds. Unclassified activity still counts in total spending.</p>
    <dl className="finance-report-totals">
      <div><dt>Total net spending</dt><dd>{entries.length ? money(sum(entries)) : 'No activity'}</dd></div>
      <div><dt>Categories without a group</dt><dd>{groupTotals.get(null)?.length ?? 0}</dd></div>
    </dl>
    <div className="finance-spending-group-filters" role="group" aria-label="Filter categories by spending group">
      {visibleGroups.map(({ key, label }) => {
        const rows = groupTotals.get(key);
        return <button key={key ?? 'unclassified'} ref={filter === key ? activeFilter : undefined}
          type="button" className="btn-secondary" aria-pressed={filter === key} onClick={() => setFilter(filter === key ? undefined : key)}>
          <span>{label}</span><strong>{rows ? money(sum(rows)) : 'No activity'}</strong>
        </button>;
      })}
    </div>
    {catalog.isError && <ErrorMessage message="Could not load custom spending groups." onRetry={() => void catalog.refetch()} />}
    <div className="finance-cash-heading">
      <h4>Expense categories</h4>
      <button ref={showAll} type="button" className="btn-secondary" onClick={() => { setFilter(undefined); setSearch(''); }}>
        Show all categories
      </button>
    </div>
    <p className="finance-muted">Changing a category’s group applies across all dates and currencies. It does not change transactions or overall spending.</p>
    <div className="finance-cash-actions finance-categories-controls">
      <label>Find a category <input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="finance-cash-actions" role="group" aria-label="Expense category layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>
    </div>
    <p className="finance-muted" role="status">{filter === undefined ? 'All groups' : groupLabel(filter)} · {visible.length} of {entries.length} {entries.length === 1 ? 'category' : 'categories'}</p>
    {visible.length ? <div className="finance-category-cards" data-layout={layout}>
      {visible.map(row => {
        const label = row.category || 'Uncategorized';
        return <article key={row.category_key} className="finance-category-card" aria-label={label}>
          <div><h5>{label}</h5><strong>{money(row.total)}</strong><p className="finance-muted">
            {row.spending_group_conflict ? 'Conflicting saved groups — choose a group' : groupLabel(row.spending_group)}</p></div>
          <div className="finance-cash-actions">
            {row.category_key && <button type="button" className="btn-secondary" aria-label={`Change group for ${label}`} aria-haspopup="dialog"
              onClick={event => {
                focusReturn.current = event.currentTarget;
                classify.reset();
                create.reset();
                setSelection(row.spending_group ?? '');
                setName('');
                setNotice('');
                setEditing(row);
              }}>Change group</button>}
            <DetailPanel centered title={`${label} transactions`} trigger="View transactions" triggerLabel={`View transactions for ${label}`}>
              {() => <>
                <p className="finance-muted">{formatDateRange(start_date, end_date)} · {currency}</p>
                <p><strong>Net spending: {money(row.total)}</strong></p>
                {renderTransactions({ ...row, category: label })}
              </>}
            </DetailPanel>
          </div>
        </article>;
      })}
    </div> : <p>{!entries.length ? 'No spending recorded for this period and currency.' :
      filter === null && !groupTotals.has(null) ? 'All categories in this report have a group.' : 'No categories match these filters.'}</p>}
    <p role="status">{notice}</p>
    {editing && <RecordDialog title={`Change group for ${editing.category}`} close={close}>
      <form className="finance-report-new-group" aria-label="Change spending group" onSubmit={event => { event.preventDefault(); void save(); }}>
        <p>Changes apply to this category in every period and currency.</p>
        <label>Spending group <select ref={groupSelect} value={selection} disabled={pending} onChange={event => {
          classify.reset();
          create.reset();
          setSelection(event.target.value);
        }}>
          {[...groups, unclassifiedGroup].map(group => <option key={group.key ?? ''} value={group.key ?? ''}>{group.label}</option>)}
          {editing.spending_group && !groups.some(group => group.key === editing.spending_group) &&
            <option value={editing.spending_group}>Custom group</option>}
          <option value={newGroup}>+ Add new group</option>
        </select></label>
        {creating && <label>New group name <input ref={groupName} required maxLength={60} value={name} disabled={pending}
          onChange={event => setName(event.target.value)} /></label>}
        {error && <p role="alert">{financeErrorMessage(error)}</p>}
        <div className="finance-actions">
          <button type="submit" className="btn-primary" disabled={pending || (creating && !name.trim()) || invalidSelection}>
            {pending ? 'Saving…' : 'Save group'}</button>
          <button type="button" className="btn-secondary" disabled={pending} onClick={close}>Cancel</button>
        </div>
      </form>
    </RecordDialog>}
  </section>;
}
