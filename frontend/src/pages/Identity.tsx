import { useId, useRef, useState, type FormEvent } from 'react';
import { format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import LoadingSpinner from '../components/LoadingSpinner';
import ReadingPreview from '../components/ReadingPreview';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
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
const periodOptions = (Object.keys(periods) as View[]).map(field => ({ field, label: periods[field] }));
type IdentityRecord = { id: string; period: Period; starts_on: string; snapshot: Profile };
type Target = { period: Period; date: string; record?: IdentityRecord };
type Draft = ({ kind: 'statement'; value?: string; original: string; notes?: string; originalNotes?: string }
  | { kind: 'item'; index: number; item: Item; original?: Item }) & { target?: Target };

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
  const [view, setView] = useState<View>(() => !state?.editStatement
    && (requestedPeriod === 'yearly' || requestedPeriod === 'quarterly') ? requestedPeriod : 'current');
  const [date, setDate] = useState(() => view !== 'current' && periodStart(view, requestedDate) ? requestedDate : today);
  const [allDates, setAllDates] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(() => state?.editStatement ? { kind: 'statement', original: '' } : null);
  const [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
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
      setDraft(null);
      setNotice(deleted ? 'Entry deleted.' : 'Changes saved.');
      heading.current?.focus();
    },
  });
  const reset = () => { save.reset(); setNotice(''); };
  const closeEditor = () => { reset(); setDraft(null); heading.current?.focus(); };
  const currentStatement = draft?.kind === 'statement' ? draft.value ?? statementOf(profile.data) : '';
  const currentNotes = draft?.kind === 'statement' ? draft.notes ?? notesOf(profile.data) : '';
  const dirty = draft?.kind === 'statement'
    ? currentStatement.trim() !== (draft.value === undefined ? currentStatement : draft.original).trim()
      || currentNotes.trim() !== (draft.originalNotes ?? currentNotes).trim()
    : draft && (['value', 'title', 'description'] as const).some(field =>
      (draft.item[field] ?? '').trim() !== (draft.original?.[field] ?? '').trim());
  const warning = dirty ? 'Discard unsaved identity changes?' : null;
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(warning, closeEditor);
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
    reset(); setDraft({ kind: 'statement', value, original: value, notes, originalNotes: notes, target });
  };
  const openItem = (index: number, item: Item, target?: Target) => {
    reset(); setDraft({ kind: 'item', index, item, original: index >= 0 ? item : undefined, target });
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

  const renderEntries = (source?: Profile, target?: Target) => {
    if (section.field === 'statement') {
      const statement = statementOf(source);
      const notes = notesOf(source).trim();
      return statement ? <article className="identity-entry identity-statement dashboard-compact-card">
        <ReadingPreview text={statement} title="Identity statement" action={notes ? 'Statement details' : 'Read full statement'} notes={notes} />
        <CardActions name={target ? `${periodLabel(target.period, target.date)} identity statement` : 'Identity statement'}>{close => <>
          <button type="button" className="btn-secondary" disabled={disabled}
            onClick={() => { close(); openStatement(statement, notes, target); }}>Edit statement</button>
          <ConfirmButton className="btn-secondary" disabled={disabled}
            confirmationTitle="Delete this identity statement?"
            consequence="Other identity sections and dates won’t change."
            confirmLabel="Delete statement" onConfirm={() => { close(); submit({ identity_statement: '' }, target, true); }}>Delete statement</ConfirmButton>
        </>}</CardActions>
      </article> : null;
    }
    const entries = itemsOf(section, source);
    return entries.length ? <ul className="identity-items dashboard-card-list dashboard-compact-grid" role="list">
      {entries.map((item, index) => <li className="identity-entry" key={index}>
        <strong>{item.title || item.value}</strong>
        {item.title && item.title !== item.value && <p>{item.value}</p>}
        {item.description && <p>{item.description}</p>}
        <CardActions name={item.title || item.value}>{close => <>
          <button type="button" className="btn-secondary" disabled={disabled} aria-label={`Edit ${item.title || item.value}`}
            onClick={() => { close(); openItem(index, item, target); }}>Edit</button>
          <ConfirmButton className="btn-secondary" disabled={disabled} aria-label={`Delete ${item.title || item.value}`}
            confirmationTitle={`Delete "${item.title || item.value}"?`} consequence="Other entries, sections, and dates won’t change."
            confirmLabel="Delete entry" onConfirm={() => { close(); submit({ [section.field]: entries.filter((_, position) => position !== index) }, target, true); }}>
            Delete
          </ConfirmButton>
        </>}</CardActions>
      </li>)}
    </ul> : null;
  };

  const currentEntries = view === 'current' ? renderEntries(profile.data) : null;
  const datedLabel = view !== 'current' && scope ? periodLabel(view, scope) : '';
  return <div className="identity-workspace">
    <header>{embedded ? <h2>Core Identity</h2> : <h1>Core Identity</h1>}</header>
    <IdentityTabs id="identity-sections" label="Core Identity sections" options={sections} value={sectionKey} disabled={disabled}
      onSelect={key => { if (key !== sectionKey) { reset(); setSection(key); } }} />
    <div className="identity-view-panel" id="identity-sections-panel" role="tabpanel" aria-labelledby={`identity-sections-${sectionKey}`}>
      <label className="identity-period">Period
        <select value={view} disabled={disabled} aria-controls="identity-period-content" onChange={event => {
          const next = periodOptions.find(option => option.field === event.currentTarget.value)?.field;
          if (next && next !== view) { reset(); setView(next); setDate(today); setAllDates(false); }
        }}>
          {periodOptions.map(({ field, label }) => <option key={field} value={field}>{label}</option>)}
        </select>
      </label>
      <div id="identity-period-content">
        <section className="identity-panel" aria-labelledby={`identity-${sectionKey}`}>
          <div className="identity-heading">
            <h2 id={`identity-${sectionKey}`} ref={heading} tabIndex={-1}>{section.label}</h2>
            {((view === 'current' && !(sectionKey === 'statement' && currentEntries)) || (view !== 'current' && scope && records.isSuccess)) &&
              <button type="button" className="btn-primary" disabled={disabled}
                onClick={() => {
                  const target = addTarget();
                  if (sectionKey === 'statement') openStatement('', '', target);
                  else openItem(-1, { value: '' }, target);
                }}>Add {name}{allDates && datedLabel ? ` for ${datedLabel}` : ''}</button>}
          </div>
          <div className="identity-feedback" role="status">{save.isPending ? 'Saving changes…' : notice}</div>
          {save.isError && <ErrorMessage message={save.variables?.deleted ? 'Could not delete this entry.' : 'Could not save your identity changes.'}
            onRetry={!draft ? () => { if (save.variables) save.mutate(save.variables); } : undefined} />}
          {view !== 'current' && <fieldset className="identity-fields" disabled={disabled}>
            <div className="identity-period-fields">
              <PeriodPicker period={view} date={date} onChange={value => { reset(); setDate(value); setAllDates(false); }} />
            </div>
            <label className="identity-all-dates"><input type="checkbox" checked={allDates}
              onChange={event => { reset(); setAllDates(event.target.checked); }} /> Show all dates</label>
          </fieldset>}
          {draft && <form onSubmit={saveDraft} aria-label={`${draft.kind === 'statement' ? draft.original ? 'Edit' : 'Add' : draft.index >= 0 ? 'Edit' : 'Add'} ${name}`}>
            <fieldset disabled={save.isPending} className="identity-fields">
              {draft.target && <strong>{periodLabel(draft.target.period, draft.target.date)}</strong>}
              {draft.kind === 'statement' ? <>
                <label>Statement <textarea autoFocus required rows={4} value={currentStatement}
                  onChange={event => setDraft({ ...draft, original: draft.value === undefined ? currentStatement : draft.original, value: event.target.value })} /></label>
                <label>Notes (optional) <textarea rows={3} maxLength={5000} value={currentNotes}
                  onChange={event => setDraft({ ...draft, notes: event.target.value, originalNotes: draft.originalNotes ?? currentNotes })} />
                  <small>Shown in statement details only, not on Home.</small>
                </label>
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
                  disabled={!(draft.kind === 'statement' ? currentStatement : draft.item.value).trim()}>Save {name}</button>
                <button type="button" className="btn-secondary" onClick={() => confirmDiscard(warning, closeEditor)}>Cancel</button>
              </div>
            </fieldset>
          </form>}
          {view === 'current' ? currentEntries
            ? sectionKey === 'statement' ? <div className="dashboard-compact-grid">{currentEntries}</div> : currentEntries
            : !draft && <p>No {name} saved yet.</p>
            : records.isError ? <ErrorMessage message="Could not load Core Identity records." onRetry={() => void records.refetch()} />
              : records.isLoading ? <p>Loading saved entries…</p>
                : dates.size ? <div className={sectionKey === 'statement' ? 'dashboard-compact-grid identity-statement-grid' : 'identity-date-groups'}>
                  {[...dates].sort(([a], [b]) => b.localeCompare(a)).map(([start, entries]) =>
                    <div className="identity-date-group" key={start}>
                      <h3>{periodLabel(view, start)}</h3>
                      {entries.map(record => <div key={record.id}>{renderEntries(record.snapshot, targetFor(record))}</div>)}
                    </div>)}
                </div>
                  : !draft && <p>{scope || allDates ? `No saved entries for ${allDates ? 'any date' : datedLabel}.` : 'Choose a valid date to see entries.'}</p>}
        </section>
      </div>
    </div>
  </div>;
}
