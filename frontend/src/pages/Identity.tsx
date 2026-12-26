import { useId, useRef, useState, type FormEvent } from 'react';
import { format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import LoadingSpinner from '../components/LoadingSpinner';
import RecordDialog from '../components/RecordDialog';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useAuthStore } from '../context/AuthContext';
import './Identity.css';

const statementSection = { field: 'statement', label: 'Identity Statement', singular: 'statement' } as const;
const detailSections = [
  { field: 'core_values', alias: 'coreValues', label: 'Core Values', singular: 'value' },
  { field: 'life_pillars', alias: 'lifePillars', label: 'Life Pillars', singular: 'pillar' },
  { field: 'personal_rules', alias: 'personalRules', label: 'Rules & Principles', singular: 'rule' },
  { field: 'strengths', alias: 'strengths', label: 'Strengths', singular: 'strength' },
  { field: 'growth_areas', alias: 'growthAreas', label: 'Growth Areas', singular: 'growth area' },
] as const;
const sections = [statementSection, ...detailSections];
type DetailSection = typeof detailSections[number];
type SectionKey = typeof sections[number]['field'];
type Item = { value: string; title?: string; description?: string };
type Profile = Partial<Record<DetailSection['field'] | DetailSection['alias'], (Item | string)[] | null>> & {
  identityStatement?: string | null;
  identity_statement?: string | null;
  identityStatementNotes?: string | null;
  identity_statement_notes?: string | null;
};
type Patch = Partial<Record<DetailSection['field'], Item[]>> & { identity_statement?: string; identity_statement_notes?: string };
const periods = { current: 'Current', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' } as const;
type View = keyof typeof periods;
type Period = Exclude<View, 'current'>;
const periodOptions = ['weekly', 'monthly', 'quarterly', 'yearly'] as const;
type IdentityRecord = { id: string; period: Period; starts_on: string; snapshot: Profile };
type Target = { period: Period; date: string; record?: IdentityRecord };
type Draft = ({ kind: 'statement'; value?: string; original: string; notes?: string; originalNotes?: string }
  | { kind: 'item'; index: number; item: Item; original?: Item }) & { target?: Target };
type Selection = { target?: Target; index?: number };
type Layout = 'list' | 'grid';

const recordsPath = '/profiles/identity-records';
const emptySnapshot = { identity_statement: '', core_values: [], life_pillars: [], personal_rules: [], strengths: [], growth_areas: [] };
const statementOf = (source?: Profile) => source?.identityStatement ?? source?.identity_statement ?? '';
const notesOf = (source?: Profile) => source?.identityStatementNotes ?? source?.identity_statement_notes ?? '';
const itemsOf = (section: DetailSection, source?: Profile) =>
  (source?.[section.alias] ?? source?.[section.field] ?? []).map(item => typeof item === 'string' ? { value: item } : item);

function periodStart(period: Period, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1900-01-01' || date > '9998-12-31') return '';
  const day = parseISO(date);
  if (!Number.isFinite(day.getTime())) return '';
  const start = period === 'weekly' ? startOfWeek(day, { weekStartsOn: 1 })
    : period === 'monthly' ? startOfMonth(day)
      : period === 'quarterly' ? startOfQuarter(day) : startOfYear(day);
  return format(start, 'yyyy-MM-dd');
}

function periodLabel(period: Period, start: string) {
  return format(parseISO(start), {
    weekly: "'Week of' MMM d, yyyy", monthly: 'MMMM yyyy', quarterly: "'Q'Q yyyy", yearly: 'yyyy',
  }[period]);
}

const months = Array.from({ length: 12 }, (_, index) => format(new Date(2000, index, 1), 'MMMM'));

function PeriodPicker({ period, date, onChange }: { period: Period; date: string; onChange: (date: string) => void }) {
  const labelId = useId();
  const [year, month = '01'] = date.split('-');
  if (period === 'weekly') {
    const start = periodStart(period, date);
    return <label><span id={labelId}>Choose a day in the week</span> <input aria-labelledby={labelId}
      aria-describedby={start ? `${labelId}-start` : undefined} type="date" min="1900-01-01" max="9998-12-31" required
      value={date} onChange={event => onChange(event.target.value)} />
      {start && <small id={`${labelId}-start`}>Week starts Monday, {format(parseISO(start), 'MMM d, yyyy')}</small>}
    </label>;
  }
  const changeMonth = (next: number) => onChange(`${year}-${String(next).padStart(2, '0')}-01`);
  return <>
    {period === 'monthly' && <label><span id={labelId}>Month</span> <select aria-labelledby={labelId}
      value={Number(month)} onChange={event => changeMonth(Number(event.target.value))}>
      {months.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
    </select></label>}
    {period === 'quarterly' && <label><span id={labelId}>Quarter</span> <select aria-labelledby={labelId}
      value={Math.ceil(Number(month) / 3)} onChange={event => changeMonth((Number(event.target.value) - 1) * 3 + 1)}>
      <option value="1">Q1 · Jan–Mar</option><option value="2">Q2 · Apr–Jun</option>
      <option value="3">Q3 · Jul–Sep</option><option value="4">Q4 · Oct–Dec</option>
    </select></label>}
    <label>Year <input type="number" min={1900} max={9998} step={1} required value={year}
      onChange={event => onChange(`${event.target.value}-${month}-01`)} /></label>
  </>;
}

function IdentityTabs<Key extends string>({ id, label, options, value, disabled, onSelect }: {
  id: string; label: string; options: { field: Key; label: string }[]; value: Key;
  disabled: boolean; onSelect: (key: Key) => void;
}) {
  const tabs = useRef<HTMLDivElement>(null);
  return <div ref={tabs} className={`identity-tabs ${id}`} role="tablist" aria-label={label}>
    {options.map(({ field, label }, index) =>
      <button key={field} type="button" className="btn-secondary identity-view-card" role="tab"
        id={`${id}-${field}`} aria-controls={`${id}-panel`} aria-selected={value === field}
        tabIndex={value === field ? 0 : -1} disabled={disabled} onClick={() => onSelect(field)}
        onKeyDown={event => {
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
            : event.key === 'ArrowRight' ? (index + 1) % options.length
              : event.key === 'ArrowLeft' ? (index + options.length - 1) % options.length : -1;
          if (next < 0) return;
          event.preventDefault();
          onSelect(options[next].field);
          tabs.current?.querySelectorAll('button')[next]?.focus();
        }}>{label}</button>)}
  </div>;
}

export default function Identity({ embedded = false }: { embedded?: boolean } = {}) {
  const client = useQueryClient();
  const { state, hash, search } = useLocation();
  const today = useLocalCalendarDate();
  const userId = useAuthStore(store => store.user?.id);
  const layoutKey = userId ? `lifeos-core-identity-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const recordsKey = ['core-identity-records', userId] as const;
  const profile = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<Profile>('/profiles').then(response => response.data),
  });
  const records = useQuery({
    queryKey: recordsKey,
    queryFn: ({ signal }) => api.get<IdentityRecord[]>(recordsPath, { signal }).then(response => response.data),
  });
  const [sectionKey, setSection] = useState<SectionKey>(() =>
    (!state?.editStatement && sections.find(({ field }) => `#identity-${field}` === hash)?.field) || 'statement');
  const section = sections.find(({ field }) => field === sectionKey) ?? statementSection;
  const params = new URLSearchParams(search);
  const requestedPeriod = params.get('period');
  const requestedDate = params.get('date') ?? today;
  const linkedPeriod = periodOptions.find(period => period === requestedPeriod);
  const [view, setView] = useState<View>(() => state?.editStatement ? 'current' : linkedPeriod ?? 'current');
  const [datedPeriod, setDatedPeriod] = useState<Period>(linkedPeriod ?? 'quarterly');
  const [date, setDate] = useState(() => view !== 'current' && periodStart(view, requestedDate) ? requestedDate : today);
  const [allDates, setAllDates] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(() => state?.editStatement ? { kind: 'statement', original: '' } : null);
  const [reading, setReading] = useState<Selection | null>(null);
  const [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const readerOrigin = useRef<HTMLButtonElement | null>(null);
  const editorOrigin = useRef<HTMLElement | null>(null);
  const scope = view === 'current' ? '' : periodStart(view, date);
  const name = section.singular;
  const dates = new Map<string, IdentityRecord[]>();
  const datedRecords = records.data?.filter(record => record.period === view) ?? [];
  for (const record of datedRecords) {
    if (!allDates && record.starts_on !== scope) continue;
    if (section.field === 'statement' ? !statementOf(record.snapshot) : !itemsOf(section, record.snapshot).length) continue;
    const group = dates.get(record.starts_on) ?? [];
    group.push(record);
    dates.set(record.starts_on, group);
  }

  const save = useMutation({
    mutationFn: async ({ patch, target }: { patch: Patch; target?: Target; deleted?: boolean }) => {
      if (!target) return { profile: (await api.put<Profile>('/profiles', patch)).data };
      const { record, period, date } = target;
      const response = record ? await api.patch<IdentityRecord>(`${recordsPath}/${record.id}`, patch)
        : await api.post<IdentityRecord>(recordsPath, { ...emptySnapshot, ...patch, period, date });
      return { record: response.data };
    },
    onSuccess: (saved, { deleted }) => {
      if (saved.profile) client.setQueryData(['profile'], saved.profile);
      if (saved.record) {
        const record = saved.record;
        client.setQueryData<IdentityRecord[]>(recordsKey, previous => previous?.some(item => item.id === record.id)
          ? previous.map(item => item.id === record.id ? record : item) : [record, ...(previous ?? [])]);
        void client.invalidateQueries({ queryKey: recordsKey });
        void client.invalidateQueries({ queryKey: ['dashboard-identity-statements', userId] });
      }
      if (deleted) {
        setReading(null);
        requestAnimationFrame(() => heading.current?.focus());
      } else if (draft) {
        const target = saved.record ? targetFor(saved.record) : undefined;
        const index = draft.kind === 'item' && section.field !== 'statement'
          ? draft.index >= 0 ? draft.index : itemsOf(section, saved.record?.snapshot ?? saved.profile).length - 1
          : undefined;
        setReading({ target, index });
      }
      setDraft(null);
      setNotice(deleted ? 'Entry deleted.' : 'Changes saved.');
    },
  });
  const reset = () => { save.reset(); setNotice(''); };
  const closeEditor = () => {
    reset();
    setDraft(null);
    requestAnimationFrame(() => (editorOrigin.current?.isConnected ? editorOrigin.current : heading.current)?.focus());
  };
  const closeReader = () => {
    if (save.isPending) return;
    save.reset();
    setReading(null);
    requestAnimationFrame(() => (readerOrigin.current?.isConnected ? readerOrigin.current : heading.current)?.focus());
  };
  const currentStatement = draft?.kind === 'statement' ? draft.value ?? statementOf(profile.data) : '';
  const currentNotes = draft?.kind === 'statement' ? draft.notes ?? notesOf(profile.data) : '';
  const dirty = draft?.kind === 'statement'
    ? currentStatement.trim() !== (draft.value === undefined ? currentStatement : draft.original).trim()
      || currentNotes.trim() !== (draft.originalNotes ?? currentNotes).trim()
    : draft && (['value', 'title', 'description'] as const).some(field =>
      (draft.item[field] ?? '').trim() !== (draft.original?.[field] ?? '').trim());
  const warning = dirty ? 'Discard unsaved identity changes?' : null;
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(save.isPending ? 'Wait for your identity changes to finish saving.' : warning,
    closeEditor, undefined, undefined, undefined, save.isPending);
  const disabled = !!draft || save.isPending;
  const submit = (patch: Patch, target?: Target, deleted = false) => {
    setNotice('');
    save.mutate({ patch, target, deleted });
  };
  const targetFor = (record: IdentityRecord): Target => ({ period: record.period, date: record.starts_on, record });
  const addTarget = (): Target | undefined => {
    if (view === 'current') return undefined;
    const record = datedRecords.find(record => record.starts_on === scope
      && (section.field !== 'statement' || !statementOf(record.snapshot)));
    return { period: view, date: scope, record };
  };
  const openStatement = (value: string, notes: string, target?: Target) => {
    reset();
    editorOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDraft({ kind: 'statement', value, original: value, notes, originalNotes: notes, target });
  };
  const openItem = (index: number, item: Item, target?: Target) => {
    reset();
    editorOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDraft({ kind: 'item', index, item, original: index >= 0 ? item : undefined, target });
  };
  const saveDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || save.isPending) return;
    if (draft.kind === 'statement' && currentStatement.trim()) {
      submit({ identity_statement: currentStatement.trim(), identity_statement_notes: currentNotes.trim() }, draft.target);
    } else if (draft.kind === 'item' && section.field !== 'statement' && draft.item.value.trim()) {
      const entries = itemsOf(section, draft.target ? draft.target.record?.snapshot : profile.data);
      const item = { value: draft.item.value.trim(), title: draft.item.title?.trim(), description: draft.item.description?.trim() };
      if (draft.index < 0) entries.push(item);
      else entries[draft.index] = item;
      submit({ [section.field]: entries }, draft.target);
    }
  };

  if (profile.isLoading) return <LoadingSpinner message="Loading identity..." />;
  if (profile.error) return <ErrorMessage message="Could not load identity." onRetry={() => void profile.refetch()} />;

  const openReader = (selection: Selection, origin: HTMLButtonElement) => {
    reset();
    readerOrigin.current = origin;
    setReading(selection);
  };
  const renderEntries = (source?: Profile, target?: Target) => {
    const recordId = target?.record?.id ?? 'current';
    if (section.field === 'statement') {
      const statement = statementOf(source);
      const notes = notesOf(source).trim();
      return statement ? [<article key={recordId} className="identity-entry">
        <p className="identity-excerpt">{statement.length > 200 ? `${statement.slice(0, 200).trimEnd()}…` : statement}</p>
        {notes && <small>Has statement notes</small>}
        <button type="button" className="btn-secondary" aria-haspopup="dialog"
          onClick={event => openReader({ target }, event.currentTarget)}>{notes ? 'Statement details' : 'Read full statement'}</button>
      </article>] : [];
    }
    return itemsOf(section, source).map((item, index) => (
      <li className="identity-entry" key={`${recordId}:${index}`}>
        <strong>{item.title || item.value}</strong>
        {item.title && item.title !== item.value && <p className="identity-excerpt">{item.value}</p>}
        {item.description && <p className="identity-excerpt">{item.description}</p>}
        <button type="button" className="btn-secondary" aria-haspopup="dialog"
          aria-label={`Read details: ${item.title || item.value}`}
          onClick={event => openReader({ target, index }, event.currentTarget)}>Read details</button>
      </li>
    ));
  };

  const currentEntries = view === 'current' ? renderEntries(profile.data) : [];
  const datedLabel = view !== 'current' && scope ? periodLabel(view, scope) : '';
  const statementMode = section.field === 'statement';
  const currentStatementExists = view === 'current' && statementMode && !!statementOf(profile.data);
  const RecordCards = statementMode ? 'div' : 'ul';
  const readingTarget = reading?.target?.record
    ? targetFor(records.data?.find(record => record.id === reading.target?.record?.id) ?? reading.target.record)
    : undefined;
  const readingSource = readingTarget?.record?.snapshot ?? profile.data;
  const readingEntries = statementMode ? [] : itemsOf(section, readingSource);
  const readingItem = reading?.index === undefined ? undefined : readingEntries[reading.index];
  const readerTitle = statementMode ? 'Identity statement' : readingItem?.title || readingItem?.value || '';
  const editingExisting = draft?.kind === 'statement' ? !!draft.original || !!state?.editStatement : (draft?.index ?? -1) >= 0;
  const cancelEditor = () => { if (!save.isPending) confirmDiscard(warning, closeEditor); };
  const changeView = (next: View) => {
    if (next === view) return;
    reset();
    setView(next);
    setAllDates(false);
    setDate(today);
    if (next !== 'current') setDatedPeriod(next);
  };
  const entryCount = view === 'current' ? currentEntries.length : Array.from(dates.values()).flat().reduce((count, record) =>
    count + (statementMode ? 1 : itemsOf(section, record.snapshot).length), 0);
  return <div className="identity-workspace">
    <header className="identity-header identity-panel">
      {embedded ? <h2>Core Identity</h2> : <h1>Core Identity</h1>}
      <p>Keep what guides you today separate from what you recorded for a particular season.</p>
      <nav className="identity-actions" aria-label="Identity workspace">
        <button type="button" className="btn-secondary" aria-current={view === 'current' ? 'page' : undefined}
          disabled={disabled} onClick={() => changeView('current')}>Current identity</button>
        <button type="button" className="btn-secondary" aria-current={view !== 'current' ? 'page' : undefined}
          disabled={disabled} onClick={() => { if (view === 'current') changeView(datedPeriod); }}>Dated records</button>
      </nav>
    </header>
    <IdentityTabs id="identity-sections" label="Core Identity sections" options={sections} value={sectionKey} disabled={disabled}
      onSelect={key => { if (key !== sectionKey) { reset(); setSection(key); } }} />
    <div className="identity-view-panel" id="identity-sections-panel" role="tabpanel" aria-labelledby={`identity-sections-${sectionKey}`}>
        <section className="identity-panel identity-records" aria-labelledby={`identity-${sectionKey}`}>
          <div className="identity-heading">
            <div><h2 id={`identity-${sectionKey}`} ref={heading} tabIndex={-1}>{section.label}</h2>
              <p>{view === 'current' ? 'Your current record, separate from dated reflections.'
                : allDates ? `Browsing all ${periods[view].toLowerCase()} dates` : datedLabel || 'Choose a valid date'}</p></div>
            {(view === 'current' || (scope && records.isSuccess)) &&
              <button type="button" className="btn-primary" disabled={disabled}
                aria-haspopup="dialog"
                onClick={() => {
                  readerOrigin.current = null;
                  const target = addTarget();
                  if (currentStatementExists) openStatement(statementOf(profile.data), notesOf(profile.data));
                  else if (statementMode) openStatement('', '', target);
                  else openItem(-1, { value: '' }, target);
                }}>{currentStatementExists ? 'Edit' : 'Add'} {name}{allDates && datedLabel ? ` for ${datedLabel}` : ''}</button>}
          </div>
          <div className="identity-feedback" role="status">{save.isPending ? 'Saving changes…' : notice}</div>
          {view !== 'current' && <fieldset className="identity-fields" disabled={disabled}>
            <div className="identity-period-fields">
              <label><span id="identity-period-label">Period</span>
                <select aria-labelledby="identity-period-label" value={view} onChange={event => {
                  const next = periodOptions.find(period => period === event.currentTarget.value);
                  if (next) changeView(next);
                }}>
                  {periodOptions.map(period => <option key={period} value={period}>{periods[period]}</option>)}
                </select>
              </label>
              <PeriodPicker period={view} date={date} onChange={value => { reset(); setDate(value); setAllDates(false); }} />
            </div>
            <div className="identity-actions" role="group" aria-label="Date scope">
              <button type="button" className="btn-secondary" aria-pressed={!allDates} onClick={() => { reset(); setAllDates(false); }}>Selected period</button>
              <button type="button" className="btn-secondary" aria-pressed={allDates} onClick={() => { reset(); setAllDates(true); }}>All dates</button>
            </div>
          </fieldset>}
          <div className="identity-heading">
            {(view === 'current' || records.isSuccess) && <span role="status">{entryCount} {entryCount === 1 ? 'record' : 'records'}</span>}
            <div className="identity-actions" role="group" aria-label="Record layout">
              {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
                onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
            </div>
          </div>
          {view === 'current' ? currentEntries.length
            ? <RecordCards className={`identity-cards identity-cards-${layout}`} role={statementMode ? undefined : 'list'}>{currentEntries}</RecordCards>
            : <p>No {name} saved yet.</p>
            : records.isError ? <ErrorMessage message="Could not load Core Identity records." onRetry={() => void records.refetch()} />
              : records.isLoading ? <p>Loading saved entries…</p>
                : dates.size ? <div className="identity-date-groups">
                  {[...dates].sort(([a], [b]) => b.localeCompare(a)).map(([start, entries]) =>
                    <section className="identity-date-group" key={start}>
                      <h3>{periodLabel(view, start)}</h3>
                      <RecordCards className={`identity-cards identity-cards-${layout}`} role={statementMode ? undefined : 'list'}>
                        {entries.flatMap(record => renderEntries(record.snapshot, targetFor(record)))}
                      </RecordCards>
                    </section>)}
                </div>
                  : <p>{scope || allDates ? `No saved entries for ${allDates ? 'any date' : datedLabel}.` : 'Choose a valid date to see entries.'}</p>}
        </section>
    </div>
    {reading && (statementMode ? statementOf(readingSource) : readingItem) &&
      <RecordDialog key={readerTitle} title={readerTitle} className="identity-dialog" close={closeReader}>
        <p className="identity-destination">{readingTarget ? periodLabel(readingTarget.period, readingTarget.date) : 'Current identity'}</p>
        <p className="identity-copy">{statementMode ? statementOf(readingSource) : readingItem?.value}</p>
        {!statementMode && readingItem?.description && <p className="identity-copy">{readingItem.description}</p>}
        {statementMode && notesOf(readingSource).trim() && <details>
          <summary>Read statement notes</summary><p className="identity-copy">{notesOf(readingSource)}</p>
        </details>}
        {save.isError && save.variables?.deleted && <ErrorMessage message="Could not delete this entry."
          onRetry={() => { if (save.variables) save.mutate(save.variables); }} />}
        <div className="identity-actions">
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={closeReader}>Close</button>
          <button type="button" className="btn-secondary" disabled={save.isPending}
            onClick={() => {
              if (statementMode) openStatement(statementOf(readingSource), notesOf(readingSource), readingTarget);
              else if (readingItem && reading.index !== undefined) openItem(reading.index, readingItem, readingTarget);
            }}>{statementMode ? 'Edit statement' : 'Edit'}</button>
          <ConfirmButton className="btn-secondary" disabled={save.isPending}
            confirmationTitle={statementMode ? 'Delete this identity statement?' : `Delete "${readerTitle}"?`}
            consequence="Other entries, sections, and dates won’t change."
            confirmLabel={statementMode ? 'Delete statement' : 'Delete entry'}
            onConfirm={() => {
              if (section.field === 'statement') submit({ identity_statement: '', identity_statement_notes: '' }, readingTarget, true);
              else submit({ [section.field]: readingEntries.filter((_, position) => position !== reading.index) }, readingTarget, true);
            }}>{statementMode ? 'Delete statement' : 'Delete'}</ConfirmButton>
        </div>
      </RecordDialog>}
    {draft && <RecordDialog title={`${editingExisting ? 'Edit' : 'Add'} ${name}`}
      className="identity-dialog" close={cancelEditor}>
          <p className="identity-destination">Save to: {draft.target ? periodLabel(draft.target.period, draft.target.date) : 'Current identity'}</p>
          <form onSubmit={saveDraft}>
            <fieldset disabled={save.isPending} className="identity-fields">
              {draft.kind === 'statement' ? <>
                <label>Statement <textarea autoFocus required rows={4} value={currentStatement}
                  onChange={event => setDraft({ ...draft, original: draft.value === undefined ? currentStatement : draft.original, value: event.target.value })} /></label>
                <details>
                  <summary>Statement notes (optional)</summary>
                  <label>Notes <textarea rows={3} maxLength={5000} value={currentNotes}
                    onChange={event => setDraft({ ...draft, notes: event.target.value, originalNotes: draft.originalNotes ?? currentNotes })} /></label>
                  <small>Shown in statement details only, not on Home.</small>
                </details>
              </>
                : <>
                  <label>Name <input autoFocus required value={draft.item.value}
                    onChange={event => setDraft({ ...draft, item: { ...draft.item, value: event.target.value } })} /></label>
                  <label>Title (optional) <input value={draft.item.title ?? ''}
                    onChange={event => setDraft({ ...draft, item: { ...draft.item, title: event.target.value } })} /></label>
                  <label>Description (optional) <textarea rows={3} value={draft.item.description ?? ''}
                    onChange={event => setDraft({ ...draft, item: { ...draft.item, description: event.target.value } })} /></label>
                </>}
              <div className="identity-actions">
                <button type="submit" className="btn-primary"
                  disabled={!(draft.kind === 'statement' ? currentStatement : draft.item.value).trim()}>{save.isPending ? 'Saving…' : `Save ${name}`}</button>
                <button type="button" className="btn-secondary" onClick={cancelEditor}>Cancel</button>
              </div>
            </fieldset>
            {save.isError && <ErrorMessage message="Could not save your identity changes." />}
          </form>
        </RecordDialog>}
  </div>;
}
