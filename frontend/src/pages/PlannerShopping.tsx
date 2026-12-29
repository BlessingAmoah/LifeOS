import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { addDays, format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import RecordDialog from '../components/RecordDialog';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import './PlannerShopping.css';

const endpoint = '/planner-shopping';
const groups = {
  groceries: 'Groceries', health: 'Medications & Health', household: 'Household',
  personal: 'Personal Care', clothing: 'Clothing', technology: 'Technology',
} as const;
const stockGroups = ['groceries', 'health', 'household', 'personal'] as const;
const sections = ['Household products', 'Cleaning supplies', 'Other purchases'];
const grocerySubgroups = [
  'Cereals & Breakfast', 'Grains, Bread & Staples', 'Vegetables, Roots & Plantains', 'Fruit', 'Snacks & Sweets',
  'Dairy & Eggs', 'Meat & Poultry', 'Fish & Seafood', 'Canned Goods & Spreads', 'Oils, Spices & Cooking Ingredients',
  'Drinks & Drink Ingredients', 'Freezer Items', 'Kitchen Supplies', 'Other Groceries',
];
const uncategorized = 'Uncategorized';
const availability = { yes: 'Yes / In stock', no: 'No / Out of stock', unknown: 'Not checked' } as const;
type Group = keyof typeof groups;
type Availability = keyof typeof availability;
type Stock = { kind: 'stock'; availability: Availability; replacement_on: string | null };
type Purchase = { kind: 'purchase'; wait_days: 30 | 60 | 90 | null; review_on: string | null; ready: boolean | null };
type Draft = (Stock | Purchase) & { category: Group; section: string | null; name: string; notes: string };
type Item = Draft & { id: string; purchased_on: string | null };
type Mode = Draft['kind'];
type View = 'all' | 'out' | 'restock' | 'waiting' | 'review' | 'purchased';
type Action = { type: 'save'; draft: Draft; id?: string }
  | { type: 'stock'; id: string; availability: Availability }
  | { type: 'restock'; id: string; availability: 'yes' | 'no' }
  | { type: 'purchase'; id: string; date: string | null }
  | { type: 'delete'; id: string }
  | { type: 'import'; items: unknown[] };
type ImportResult = { added: number; skipped: number };
type Dialog = { type: 'edit'; draft: Draft; original?: Item } | { type: 'remove'; item: Item }
  | { type: 'import'; items?: unknown[] } | { type: 'finish-restock' };
const groupKeys = Object.keys(groups) as Group[];
const availabilityKeys = Object.keys(availability) as Availability[];
const views = {
  stock: { all: 'All stock items', out: 'Out of stock', restock: 'Restock mode' },
  purchase: { all: 'All purchase plans', waiting: 'Waiting', review: 'Review due', purchased: 'Purchased' },
} as const;
const dayLabel = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const actionId = (id: string) => `shopping-actions-${id}`;
const restockId = (id: string) => `shopping-restock-${id}`;
const requestError = (error: unknown) =>
  isAxiosError<{ error?: string }>(error) && error.response?.status && error.response.status < 500 && error.response.data?.error
    ? error.response.data.error : 'Could not save your shopping list. Try again.';

function blank(kind: Mode, group?: Group): Draft {
  const category = group ?? (kind === 'stock' ? 'groceries' : 'household');
  const fields = { category, section: category === 'household' ? kind === 'stock' ? sections[0] : sections[2] : null, name: '', notes: '' };
  return kind === 'stock' ? { ...fields, kind, availability: 'unknown', replacement_on: null }
    : { ...fields, kind, wait_days: null, review_on: null, ready: null };
}

function draftOf(item: Item): Draft {
  const { id: _id, purchased_on: _purchased, ...draft } = item;
  if (draft.kind === 'stock') {
    const stock: Draft = { ...blank('stock', draft.category), kind: 'stock', name: draft.name, notes: draft.notes,
      section: draft.section, availability: draft.availability, replacement_on: draft.replacement_on };
    return stock;
  }
  return { kind: 'purchase', category: draft.category, section: draft.section, name: draft.name, notes: draft.notes,
    wait_days: draft.wait_days, review_on: draft.review_on, ready: draft.ready };
}

function purchaseView(item: Item, today: string): View {
  if (item.purchased_on) return 'purchased';
  return item.kind === 'purchase' && item.review_on ? item.review_on > today ? 'waiting' : 'review' : 'all';
}

async function saveAction(action: Action): Promise<ImportResult | void> {
  if (action.type === 'import') return (await api.post<ImportResult>(`${endpoint}/import`, { items: action.items })).data;
  if (action.type === 'save') {
    if (action.id) await api.put(`${endpoint}/${action.id}`, action.draft);
    else await api.post(endpoint, action.draft);
  } else if (action.type === 'delete') await api.delete(`${endpoint}/${action.id}`);
  else if (action.type === 'stock' || action.type === 'restock')
    await api.patch(`${endpoint}/${action.id}/availability`, { availability: action.availability });
  else await api.patch(`${endpoint}/${action.id}/purchase`, { purchased_on: action.date });
}

export default function PlannerShopping() {
  const user = useAuthStore(state => state.user?.id);
  const queryClient = useQueryClient();
  const key = [endpoint, user];
  const today = useLocalCalendarDate();
  const layoutKey = `lifeos-shopping-layout:${user ?? ''}`;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [mode, setMode] = useState<Mode>('stock');
  const [view, setView] = useState<View>('all');
  const [group, setGroup] = useState<Group | ''>('');
  const [grocerySubgroup, setGrocerySubgroup] = useState('');
  const [search, setSearch] = useState('');
  const [stock, setStock] = useState<Availability | ''>('');
  const [restockedIds, setRestockedIds] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [readingImport, setReadingImport] = useState(false);
  const [restockFocus, setRestockFocus] = useState<string | null>(null);
  const focusReturn = useRef<HTMLElement | null>(null);
  const resultCount = useRef<HTMLParagraphElement>(null);
  const importAttempt = useRef(0);
  const items = useQuery({ queryKey: key, enabled: Boolean(user),
    queryFn: async () => (await api.get<Item[]>(endpoint)).data });
  const mutation = useMutation({ mutationFn: saveAction, onSuccess: () => queryClient.invalidateQueries({ queryKey: key }) });

  const changeMode = (kind: Mode) => {
    setMode(kind); setView('all'); setSearch(''); setGroup(''); setGrocerySubgroup(''); setStock(''); setError(''); setNotice('');
  };
  const open = (next: Dialog, origin: HTMLElement | null) => {
    focusReturn.current = origin;
    setError(''); setNotice(''); setDialog(next);
  };
  const close = () => {
    if (mutation.isPending) return;
    importAttempt.current++;
    setReadingImport(false);
    setError(''); setDialog(null);
    requestAnimationFrame(() => (focusReturn.current?.isConnected ? focusReturn.current : resultCount.current)?.focus());
  };
  const perform = async (action: Action, message: string, fromDialog = false) => {
    setError(''); setNotice('');
    try {
      const imported = await mutation.mutateAsync(action);
      if (action.type === 'restock' && action.availability === 'yes') {
        setRestockedIds(ids => ids.includes(action.id) ? ids : [...ids, action.id]);
      } else if (action.type === 'restock' || action.type === 'delete'
        || (action.type === 'stock' && action.availability !== 'yes')
        || (action.type === 'save' && action.id && action.draft.kind === 'stock' && action.draft.availability !== 'yes')) {
        setRestockedIds(ids => ids.filter(id => id !== action.id));
      }
      if (fromDialog) setDialog(null);
      setNotice(imported ? `${imported.added} added; ${imported.skipped} already on your list.` : message);
      if (fromDialog || action.type === 'purchase') requestAnimationFrame(() => {
        const origin = fromDialog ? focusReturn.current : null;
        const moved = action.type === 'save' && action.id ? document.getElementById(actionId(action.id)) : null;
        (origin?.isConnected ? origin : moved ?? resultCount.current)?.focus();
      });
    } catch (failure) { setError(requestError(failure)); }
    finally {
      if (action.type === 'restock') setRestockFocus(action.id);
    }
  };
  // Focus after React commits the settled mutation; the button is disabled and may move lists until then.
  useEffect(() => {
    if (!restockFocus || mutation.isPending) return;
    (document.getElementById(restockId(restockFocus)) ?? document.getElementById('shopping-restock-count'))?.focus();
    setRestockFocus(null);
  }, [restockFocus, mutation.isPending]);
  const changeDraft = (draft: Draft) => setDialog(current => current?.type === 'edit' ? { ...current, draft } : current);
  const openEdit = (item: Item, dismiss: () => void) => {
    dismiss();
    open({ type: 'edit', draft: draftOf(item), original: item }, document.getElementById(actionId(item.id)));
  };
  const chooseImport = async (file?: File) => {
    const attempt = ++importAttempt.current;
    setError(''); setDialog({ type: 'import' });
    if (!file) {
      setReadingImport(false);
      return;
    }
    setReadingImport(true);
    try {
      if (file.size > 90_000) throw new Error('Choose a Shopping & Supplies JSON file under 90 KB.');
      const parsed = JSON.parse(await file.text()) as { items?: unknown; format?: unknown } | null;
      if (parsed?.format !== 'lifeos-shopping-v1' || !Array.isArray(parsed.items) || parsed.items.length < 1 || parsed.items.length > 200) {
        throw new Error('Choose a LifeOS Shopping & Supplies file with 1 to 200 items.');
      }
      if (attempt === importAttempt.current) setDialog({ type: 'import', items: parsed.items });
    } catch (failure) {
      if (attempt === importAttempt.current) setError(failure instanceof SyntaxError
        ? 'This file is not valid JSON.' : failure instanceof Error ? failure.message : 'Could not read the file.');
    } finally { if (attempt === importAttempt.current) setReadingImport(false); }
  };

  const rows = (items.data ?? []).filter(item => item.kind === mode);
  const groceryOptions = [...new Set([...grocerySubgroups, ...rows.flatMap(item =>
    item.kind === 'stock' && item.category === 'groceries' && item.section ? [item.section] : []),
    grocerySubgroup].filter(option => option && option !== uncategorized)), uncategorized];
  const groceryFilterVisible = mode === 'stock' && group === 'groceries';
  const restockMode = mode === 'stock' && view === 'restock';
  const restocked = rows.filter(item => item.kind === 'stock' && item.availability === 'yes' && restockedIds.includes(item.id));
  const counts: Record<View, number> = { all: 0, out: 0, restock: 0, waiting: 0, review: 0, purchased: 0 };
  for (const item of rows) {
    if (!item.purchased_on) counts.all++;
    if (item.kind === 'stock' && item.availability === 'no') counts.out++;
    if (item.kind === 'purchase') {
      const period = purchaseView(item, today);
      if (period !== 'all') counts[period]++;
    }
  }
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const buckets = new Map<string, Item[]>();
  const matchesFilters = (item: Item) => (!group || item.category === group)
    && (!groceryFilterVisible || !grocerySubgroup || (item.section ?? uncategorized) === grocerySubgroup)
    && terms.every(term => `${item.name} ${item.notes} ${item.section ?? ''}`.toLowerCase().includes(term));
  const visible = rows.filter(item => {
    const shown = item.kind === 'stock' ? (view === 'all' || item.availability === 'no')
      && (restockMode || !stock || item.availability === stock)
      : view === 'all' ? !item.purchased_on : purchaseView(item, today) === view;
    return shown && matchesFilters(item);
  });
  const visibleRestocked = restockMode ? restocked.filter(matchesFilters) : [];
  if (view === 'purchased') visible.sort((a, b) => (b.purchased_on ?? '').localeCompare(a.purchased_on ?? ''));
  if (mode === 'stock') visible.sort((a, b) => a.category.localeCompare(b.category)
    || (a.category === 'groceries'
      ? groceryOptions.indexOf(a.section ?? uncategorized) - groceryOptions.indexOf(b.section ?? uncategorized) : 0));
  for (const item of visible) {
    const section = item.section ?? (item.kind === 'stock' && item.category === 'groceries' ? uncategorized : null);
    const title = groceryFilterVisible ? section ?? uncategorized : `${groups[item.category]}${section ? ` / ${section}` : ''}`;
    if (!buckets.has(title)) buckets.set(title, []);
    buckets.get(title)?.push(item);
  }
  const activeGroups = mode === 'stock' ? stockGroups : groupKeys;
  const restockItems = (records: Item[], checked = false) => (
    <ul className={`shopping-items shopping-${layout}`} role="list">
      {records.map(item => <li className="shopping-card" key={item.id}>
        <div className="shopping-item-info">
          <h5>{checked ? <s>{item.name}</s> : item.name}</h5>
          {item.notes && <p className="shopping-muted">{item.notes}</p>}
        </div>
        <div className="shopping-actions">
          <button type="button" className="btn-secondary" id={restockId(item.id)} disabled={mutation.isPending}
            aria-label={checked ? `Undo restock for ${item.name}` : `Mark ${item.name} restocked`}
            onClick={() => void perform({ type: 'restock', id: item.id, availability: checked ? 'no' : 'yes' },
              checked ? `${item.name} is back on the restock list.` : `${item.name} is now in stock.`)}>
            {checked ? 'Undo' : 'Mark restocked'}
          </button>
        </div>
      </li>)}
    </ul>
  );

  return <section className="planner-shopping" aria-labelledby="shopping-title">
    <header className="shopping-heading">
      <div><h2 id="shopping-title">Shopping &amp; Supplies</h2><p>Restock everyday supplies. Plan one-time purchases separately.</p></div>
      <button type="button" className="btn-secondary" disabled={mutation.isPending}
        onClick={event => open({ type: 'import' }, event.currentTarget)}>Import list</button>
    </header>
    <div className="shopping-actions" role="group" aria-label="Shopping sections">
      <button type="button" className="btn-secondary" aria-pressed={mode === 'stock'} onClick={() => changeMode('stock')}>Stock list</button>
      <button type="button" className="btn-secondary" aria-pressed={mode === 'purchase'} onClick={() => changeMode('purchase')}>Purchase plans</button>
    </div>
    <div className={`shopping-panel${restockMode ? ' shopping-restock' : ''}`}>
      <div className="shopping-heading">
        <h3>{restockMode ? 'To restock' : mode === 'stock' ? 'My supplies' : 'One-time purchases'}</h3>
        <div className="shopping-actions">
          <div className="shopping-actions" role="group" aria-label="Shopping layout">
            {(['list', 'grid'] as const).map(option => <button key={option} type="button" className="btn-secondary"
              aria-pressed={option === layout} onClick={() => { setLayout(option); writeLocalWorkspace(layoutKey, option); }}>
              {option === 'list' ? 'List' : 'Grid'}</button>)}
          </div>
          {!restockMode && <button type="button" className="btn-primary" disabled={mutation.isPending}
            onClick={event => {
              const draft = blank(mode, group || undefined);
              if (groceryFilterVisible && grocerySubgroup !== uncategorized) draft.section = grocerySubgroup || null;
              open({ type: 'edit', draft }, event.currentTarget);
            }}>
            {mode === 'stock' ? 'Add stock item' : 'Add planned purchase'}</button>}
        </div>
      </div>
      <div className="shopping-views" role="group" aria-label="Shopping views">
        {(Object.entries(views[mode]) as [View, string][]).map(([key, title]) =>
          <button key={key} type="button" className="btn-secondary" aria-pressed={view === key}
            onClick={() => { setView(key); setError(''); setNotice(''); }}>
            {items.data && key !== 'restock' && <><strong>{counts[key]}</strong>{' '}</>}{title}
          </button>)}
      </div>
      <div className="shopping-filters">
        <label>Search items<input value={search} type="search" placeholder="Item or brand" onChange={event => setSearch(event.target.value)} /></label>
        <label><span id="shopping-group-label">Group</span><select aria-labelledby="shopping-group-label" value={group}
          onChange={event => { setGroup(event.target.value as Group | ''); setGrocerySubgroup(''); }}>
          <option value="">All groups</option>{activeGroups.map(id => <option key={id} value={id}>{groups[id]}</option>)}
        </select></label>
        {groceryFilterVisible && <label><span id="shopping-grocery-subgroup">Grocery subgroup</span><select
          aria-labelledby="shopping-grocery-subgroup" value={grocerySubgroup} onChange={event => setGrocerySubgroup(event.target.value)}>
          <option value="">All grocery subgroups</option>{groceryOptions.map(option => <option key={option}>{option}</option>)}
        </select></label>}
        {mode === 'stock' && !restockMode && <label><span id="shopping-stock-label">Availability</span><select aria-labelledby="shopping-stock-label" value={stock}
          onChange={event => setStock(event.target.value as Availability | '')}>
          <option value="">All statuses</option>{availabilityKeys.map(id => <option key={id} value={id}>{availability[id]}</option>)}
        </select></label>}
      </div>
      {items.isPending && <LoadingSpinner message="Loading shopping list…" />}
      {items.isError && <ErrorMessage message={items.data ? 'Could not refresh the list.' : 'Could not load your shopping list.'}
        onRetry={() => void items.refetch()} />}
      {error && !dialog && <ErrorMessage message={error} />}
      <p className="shopping-muted" ref={resultCount} tabIndex={-1} id={restockMode ? 'shopping-restock-count' : undefined}>
        {items.data && (restockMode ? `${visible.length} to restock · ${visibleRestocked.length} restocked this trip`
          : `${visible.length} ${visible.length === 1 ? 'item' : 'items'} shown`)}
      </p>
      <p className="shopping-muted" role="status">{notice}</p>
      {items.isSuccess && restockMode && visible.length === 0 && <p>Nothing to restock in this view.</p>}
      {items.isSuccess && !restockMode && visible.length === 0 && <EmptyState title={rows.length ? 'No matching items' : mode === 'stock' ? 'No stock items yet' : 'No purchase plans yet'}
        message={rows.length ? 'Try another view or clear a filter.' : 'Add an item or import your shopping list.'} />}
      {Array.from(buckets, ([title, records]) => <section key={title} className="shopping-group">
        <h4>{title} ({records.length})</h4>
        {restockMode ? restockItems(records) : <ul className={`shopping-items shopping-${layout}`} role="list">
          {records.map(item => <li className="shopping-card" key={item.id}>
            <div className="shopping-item-info">
              <h5>{item.name}</h5>{item.notes && <p className="shopping-muted">{item.notes}</p>}
              <div className="shopping-badges">
                {item.kind === 'stock' ? <>
                  <span className={`shopping-badge shopping-${item.availability}`}>{availability[item.availability]}</span>
                  {item.replacement_on && <span className="shopping-badge shopping-date">Replace on {dayLabel(item.replacement_on)}</span>}
                </> : item.purchased_on ? <span className="shopping-badge shopping-yes">Purchased {dayLabel(item.purchased_on)}</span> : <>
                  {item.review_on && <span className="shopping-badge shopping-date">{purchaseView(item, today) === 'review'
                    ? 'Review due since' : `Wait ${item.wait_days} days · until`} {dayLabel(item.review_on)}</span>}
                  <span className="shopping-muted">Ready to buy: {item.ready === null ? 'Not decided' : item.ready ? 'Yes' : 'No'}</span>
                </>}
              </div>
            </div>
            <div className="shopping-actions">
              {item.kind === 'stock' ? <label className="shopping-availability">Availability
                <select aria-label={`Availability for ${item.name}`} value={item.availability} disabled={mutation.isPending}
                  onChange={event => void perform({ type: 'stock', id: item.id, availability: event.target.value as Availability }, `${item.name} updated.`)}>
                  {availabilityKeys.map(id => <option key={id} value={id}>{availability[id]}</option>)}
                </select>
              </label> : <button type="button" className="btn-secondary" disabled={mutation.isPending}
                aria-label={item.purchased_on ? `Move ${item.name} back to plans` : `Mark ${item.name} purchased`}
                onClick={() => void perform({ type: 'purchase', id: item.id, date: item.purchased_on ? null : today },
                  item.purchased_on ? `${item.name} moved back to plans.` : `${item.name} moved to Purchased.`)}>
                {item.purchased_on ? 'Move back to plans' : 'Mark purchased'}</button>}
              <CardActions name={item.name} triggerId={actionId(item.id)}>{dismiss => <>
                <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={() => openEdit(item, dismiss)}>Edit</button>
                <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={() => {
                  dismiss(); open({ type: 'remove', item }, document.getElementById(actionId(item.id)));
                }}>Remove</button>
              </>}</CardActions>
            </div>
          </li>)}
        </ul>}
      </section>)}
      {visibleRestocked.length > 0 && <section className="shopping-group shopping-restocked">
        <h4>Restocked this trip</h4>
        {restockItems(visibleRestocked, true)}
      </section>}
      {restockMode && restocked.length > 0 && <div className="shopping-actions">
        <button type="button" className="btn-primary" disabled={mutation.isPending}
          onClick={event => open({ type: 'finish-restock' }, event.currentTarget)}>Finish trip</button>
      </div>}
    </div>
    {dialog?.type === 'edit' && <RecordDialog className="shopping-dialog" title={`${dialog.original ? 'Edit' : 'Add'} ${dialog.draft.kind === 'stock' ? 'stock item' : 'planned purchase'}`} close={close}>
      <form className="shopping-form" onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (!dialog.draft.name.trim()) return setError('Enter an item name.');
        void perform({ type: 'save', draft: dialog.draft, id: dialog.original?.id }, dialog.original ? 'Item updated.' : 'Item added.', true);
      }}>
        <fieldset disabled={mutation.isPending}>
          <label>Item name<input required autoFocus maxLength={120} value={dialog.draft.name}
            onChange={event => changeDraft({ ...dialog.draft, name: event.target.value })} /></label>
          <label><span id="shopping-editor-group">Group</span><select aria-labelledby="shopping-editor-group" value={dialog.draft.category}
            onChange={event => {
              const category = event.target.value as Group;
              changeDraft({ ...dialog.draft, category, section: blank(dialog.draft.kind, category).section });
            }}>
            {(dialog.draft.kind === 'stock' ? stockGroups : groupKeys).map(id => <option key={id} value={id}>{groups[id]}</option>)}
          </select></label>
          {dialog.draft.category === 'household' && <label><span id="shopping-section">Household group</span><select
            aria-labelledby="shopping-section" value={dialog.draft.section ?? ''} onChange={event => changeDraft({ ...dialog.draft, section: event.target.value || null })}>
            <option value="">General</option>{sections.filter(section => dialog.draft.kind === 'stock' ? section !== sections[2] : section === sections[2])
              .map(section => <option key={section}>{section}</option>)}
          </select></label>}
          {dialog.draft.kind === 'stock' && dialog.draft.category === 'groceries' &&
            <label><span id="shopping-editor-grocery-subgroup">Grocery subgroup</span><select
              aria-labelledby="shopping-editor-grocery-subgroup" value={dialog.draft.section ?? ''}
              onChange={event => changeDraft({ ...dialog.draft, section: event.target.value || null })}>
              <option value="">{uncategorized}</option>
              {groceryOptions.filter(option => option !== uncategorized).map(option => <option key={option}>{option}</option>)}
            </select></label>}
          <label>Brand or notes<input maxLength={300} value={dialog.draft.notes}
            onChange={event => changeDraft({ ...dialog.draft, notes: event.target.value })} /></label>
          {dialog.draft.kind === 'stock' ? <>
            <label><span id="shopping-editor-availability">Availability</span><select aria-labelledby="shopping-editor-availability" value={dialog.draft.availability}
              onChange={event => { if (dialog.draft.kind === 'stock') changeDraft({ ...dialog.draft, availability: event.target.value as Availability }); }}>
              {availabilityKeys.map(id => <option key={id} value={id}>{availability[id]}</option>)}
            </select></label>
            <label>Replacement date (optional)<input type="date" value={dialog.draft.replacement_on ?? ''}
              onChange={event => { if (dialog.draft.kind === 'stock') changeDraft({ ...dialog.draft, replacement_on: event.target.value || null }); }} /></label>
          </> : <>
            <label><span id="shopping-wait">Wait period</span><select aria-labelledby="shopping-wait" value={dialog.draft.wait_days ?? ''}
              onChange={event => {
                if (dialog.draft.kind !== 'purchase') return;
                const wait_days = (Number(event.target.value) || null) as Purchase['wait_days'];
                const original = dialog.original;
                const review_on = wait_days ? original?.kind === 'purchase' && wait_days === original.wait_days ? original.review_on
                  : format(addDays(parseISO(today), wait_days), 'yyyy-MM-dd') : null;
                changeDraft({ ...dialog.draft, wait_days, review_on });
              }}>
              <option value="">No wait</option>{[30, 60, 90].map(days => <option key={days} value={days}>{days} days</option>)}
            </select></label>
            {dialog.draft.review_on && <p className="shopping-muted" role="status">Review on {dayLabel(dialog.draft.review_on)}</p>}
            <label><span id="shopping-ready">Ready to buy?</span><select aria-labelledby="shopping-ready" value={dialog.draft.ready === null ? '' : String(dialog.draft.ready)}
              onChange={event => {
                if (dialog.draft.kind === 'purchase') changeDraft({ ...dialog.draft, ready: event.target.value ? event.target.value === 'true' : null });
              }}>
              <option value="">Not decided</option><option value="false">No</option><option value="true">Yes</option>
            </select></label>
          </>}
        </fieldset>
        {error && <ErrorMessage message={error} />}
        <div className="shopping-actions"><button type="submit" className="btn-primary" disabled={mutation.isPending}>
          {mutation.isPending ? 'Saving…' : dialog.original ? 'Save changes' : 'Add item'}</button>
          <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={close}>Cancel</button></div>
      </form>
    </RecordDialog>}
    {dialog?.type === 'remove' && <RecordDialog className="shopping-dialog" title="Remove item?" close={close}>
      <p>Remove {dialog.item.name} from your shopping list?</p>
      {error && <ErrorMessage message={error} />}
      <div className="shopping-actions"><button type="button" className="btn-secondary" autoFocus disabled={mutation.isPending} onClick={close}>Keep item</button>
        <button type="button" className="btn-secondary" disabled={mutation.isPending}
          onClick={() => void perform({ type: 'delete', id: dialog.item.id }, `${dialog.item.name} removed.`, true)}>Remove item</button></div>
    </RecordDialog>}
    {dialog?.type === 'finish-restock' && <RecordDialog className="shopping-dialog" title="Finish this restock trip?" close={close}>
      <p>{restocked.length} marked in stock. {counts.out} still out of stock. Finishing clears only this trip’s completed list.</p>
      <div className="shopping-actions">
        <button type="button" className="btn-secondary" autoFocus onClick={close}>Keep shopping</button>
        <button type="button" className="btn-primary" onClick={() => {
          setRestockedIds([]); setDialog(null); setNotice('Trip finished. Remaining items are still on your list.');
          requestAnimationFrame(() => resultCount.current?.focus());
        }}>Finish trip</button>
      </div>
    </RecordDialog>}
    {dialog?.type === 'import' && <RecordDialog className="shopping-dialog" title="Import Shopping & Supplies" close={close}>
      <form className="shopping-form" onSubmit={event => {
        event.preventDefault();
        if (dialog.items) void perform({ type: 'import', items: dialog.items }, '', true);
      }}>
        <p>Choose your LifeOS shopping-list JSON file. Matching names in the same list and group are skipped, not overwritten.</p>
        <label>Shopping-list file<input type="file" accept=".json,application/json" disabled={mutation.isPending}
          onChange={event => void chooseImport(event.target.files?.[0])} /></label>
        {dialog.items && <p role="status">{dialog.items.length} items ready to import.</p>}
        {error && <ErrorMessage message={error} />}
        <div className="shopping-actions"><button type="submit" className="btn-primary" disabled={!dialog.items || readingImport || mutation.isPending}>
          {mutation.isPending ? 'Importing…' : 'Import items'}</button>
          <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={close}>Cancel</button></div>
      </form>
    </RecordDialog>}
  </section>;
}
