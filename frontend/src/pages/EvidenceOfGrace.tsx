import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import RecordDialog from '../components/RecordDialog';
import CardActions from '../components/CardActions';
import ConfirmButton from '../components/ConfirmButton';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { getCalendarQuarter } from '../utils/quarterly';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import HistoryYearPicker from '../components/HistoryYearPicker';
import WritingFocus from '../components/WritingFocus';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import './EvidenceOfGrace.css';

import { graceEntryDate, gracePillarLabel, gracePillars as pillars } from '../utils/graceEntries';
type Pillar = typeof pillars[number]['value'];
type EntryDraft = { pillar: string; title: string; description: string; testimony: string };
type EditorDraft = EntryDraft & { id?: Entry['id'] };
type Entry = Omit<EntryDraft, 'pillar' | 'testimony'> & {
  id: string;
  pillar: Pillar;
  testimony: string | null;
  quarter: string;
  year: number;
  created_at: string;
};

const endpoint = '/stewardship/evidence-of-grace';
const entryKey = (pillar: string) => ['evidence-of-grace', pillar];
const emptyDraft = (pillar: string): EntryDraft => ({ pillar, title: '', description: '', testimony: '' });
const pillarOptions = pillars.map(({ value, label }) => <option key={value} value={value}>{label}</option>);
const layouts = ['list', 'grid'] as const;
const quarterOf = (entry: Entry) => `${entry.year} · ${entry.quarter}`;
type Layout = typeof layouts[number];
// Other pages can open a prefilled new entry with navigation state, e.g. an answered prayer shared as testimony.
type NewEntryState = { graceDraft?: Partial<EntryDraft>; prayerRequestId?: string } | null;

function EntryMetadata({ entry }: { entry: Entry }) {
  return <div className="grace-meta">
    <span className="grace-pillar" title={gracePillarLabel(entry.pillar)}>{gracePillarLabel(entry.pillar)}</span>
    <time dateTime={entry.created_at}>{graceEntryDate.format(new Date(entry.created_at))}</time>
    {entry.testimony && <span>Has testimony</span>}
  </div>;
}

function EvidenceOfGrace() {
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-grace-log-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const year = useHistoryYear()?.year ?? null;
  const [params, setParams] = useSearchParams();
  const { hash, pathname, search: locationSearch, state: locationState } = useLocation();
  const navigate = useNavigate();
  const selectedPillar = pillars.find(pillar => pillar.value === params.get('pillar'))?.value ?? '';
  const queryClient = useQueryClient();
  const newEntry = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const savedScope = useRef<Entry | null>(null);
  const readerReturn = useRef<Entry['id'] | null>(null);
  const linkedPrayer = useRef<string | null>(null);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [reading, setReading] = useState<Entry | null>(null);
  const [search, setSearch] = useState('');
  const [jumpTarget, setJumpTarget] = useState('');
  const [quarters, setQuarters] = useState<{ scope: string; open: Map<string, boolean> }>();
  const [savedQuarter, setSavedQuarter] = useState('');
  const [validation, setValidation] = useState('');
  const [notice, setNotice] = useState('');
  const warning = draft && (draft.title || draft.description || draft.testimony)
    ? 'Discard this unsaved Grace Log entry?' : null;
  const selectPillar = (pillar: string) => {
    const next = new URLSearchParams(params);
    if (pillar) next.set('pillar', pillar);
    else next.delete('pillar');
    setParams(next);
  };
  const { data: entries, isLoading, error, refetch } = useQuery({
    queryKey: entryKey(selectedPillar),
    queryFn: () => api.get<Entry[]>(endpoint, { params: selectedPillar ? { pillar: selectedPillar } : {} })
      .then(response => response.data),
  });
  const today = useLocalCalendarDate();
  const create = useMutation({
    mutationFn: ({ id, ...entry }: EditorDraft) => (id
      ? api.put<Entry>(`${endpoint}/${id}`, entry)
      : api.post<Entry>(endpoint, { ...entry, ...(({ quarter, year }) => ({ quarter, year }))(getCalendarQuarter(today)) }))
      .then(response => response.data),
    onSuccess: (saved, { id }) => {
      if (id) {
        void queryClient.invalidateQueries({ queryKey: ['evidence-of-grace'] });
        setNotice('Entry updated.');
        readerReturn.current = saved.id;
        setDraft(null);
        setReading(saved);
        return;
      }
      for (const pillar of ['', saved.pillar]) {
        queryClient.setQueryData<Entry[]>(entryKey(pillar), previous =>
          previous ? [saved, ...previous.filter(entry => entry.id !== saved.id)] : previous);
      }
      void queryClient.invalidateQueries({ queryKey: ['evidence-of-grace'] });
      setSearch('');
      setSavedQuarter(quarterOf(saved));
      setQuarters(undefined);
      setNotice('Entry saved.');
      savedScope.current = saved;
      readerReturn.current = saved.id;
      setDraft(null);
      setReading(saved);
      const prayerId = linkedPrayer.current;
      linkedPrayer.current = null;
      if (prayerId) {
        api.put(`/prayer-requests/${prayerId}/testimony`, { testimony_entry_id: saved.id })
          .then(() => queryClient.invalidateQueries({ queryKey: ['prayer-requests'] }))
          .catch(() => setNotice('Entry saved, but it could not be linked to your prayer request.'));
      }
    },
  });
  const remove = useMutation({
    mutationFn: (entry: Entry) => api.delete(`${endpoint}/${entry.id}`),
    onSuccess: () => {
      setNotice('Entry deleted.');
      void queryClient.invalidateQueries({ queryKey: ['evidence-of-grace'] });
      void queryClient.invalidateQueries({ queryKey: ['prayer-requests'] });
    },
    onError: () => setNotice('Could not delete the entry. Try again.'),
  });
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(warning, () => setDraft(null), 'pillar', undefined, undefined, create.isPending);

  useEffect(() => {
    if (hash !== '#new-entry') return;
    const prefill = (locationState as NewEntryState)?.graceDraft;
    const prayerId = (locationState as NewEntryState)?.prayerRequestId;
    navigate({ pathname, search: locationSearch }, { replace: true });
    if (prefill) linkedPrayer.current = typeof prayerId === 'string' ? prayerId : null;
    setDraft(current => current ?? { ...emptyDraft(selectedPillar), ...prefill });
  }, [hash, navigate, pathname, locationSearch, locationState, selectedPillar]);

  useEffect(() => {
    const saved = savedScope.current;
    if (draft || !saved) return;
    savedScope.current = null;
    const next = new URLSearchParams(params);
    if (selectedPillar && selectedPillar !== saved.pillar) next.set('pillar', saved.pillar);
    if (year !== null && year !== saved.year) {
      next.delete('year');
      next.delete('previous');
    }
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [draft, params, selectedPillar, setParams, year]);

  useEffect(() => {
    const id = readerReturn.current;
    if (reading || isLoading || id === null) return;
    readerReturn.current = null;
    (document.getElementById(`grace-read-${id}`) ?? newEntry.current)?.focus();
  }, [reading, isLoading]);

  function cancelEditor() {
    if (create.isPending) return;
    confirmDiscard(warning, () => {
      setDraft(null);
      linkedPrayer.current = null;
      requestAnimationFrame(() => newEntry.current?.focus());
    });
  }
  const openEditor = () => {
    setNotice('');
    setValidation('');
    create.reset();
    linkedPrayer.current = null;
    setDraft(emptyDraft(selectedPillar));
  };
  const openEdit = (entry: Entry) => {
    setNotice('');
    setValidation('');
    create.reset();
    linkedPrayer.current = null;
    setDraft({ id: entry.id, pillar: entry.pillar, title: entry.title, description: entry.description, testimony: entry.testimony ?? '' });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || create.isPending) return;
    const title = draft.title.trim();
    const description = draft.description.trim();
    if (!title || !description) {
      setValidation('Enter a title and a short reflection.');
      return;
    }
    setValidation('');
    create.mutate({ id: draft.id, pillar: draft.pillar, title, description, testimony: draft.testimony.trim() });
  };
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = Boolean(selectedPillar || year !== null || terms.length);
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    next.delete('pillar');
    next.delete('year');
    next.delete('previous');
    if (next.toString() !== params.toString()) setParams(next);
    setSearch('');
    searchField.current?.focus();
  };
  const returnTo = selectedPillar === 'christian_life' ? { path: '/dashboard/christian-life', label: 'Christian life' }
    : selectedPillar === 'personal_growth' ? { path: '/dashboard/personal', label: 'Personal growth' }
    : { path: '/dashboard', label: 'Dashboard' };
  const visible = (entries ?? []).filter(entry => {
    const text = [entry.title, entry.description, entry.testimony].join(' ').toLowerCase();
    return (year === null || entry.year === year) && terms.every(term => text.includes(term));
  }).sort((a, b) => b.year - a.year || b.quarter.localeCompare(a.quarter)
    || Date.parse(b.created_at) - Date.parse(a.created_at));
  const groups = new Map<string, Entry[]>();
  for (const entry of visible) {
    const key = quarterOf(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  const scope = JSON.stringify([selectedPillar, year, terms]);
  const quarterOptions = Array.from(groups.keys());
  const selectedQuarter = groups.has(jumpTarget) ? jumpTarget : quarterOptions[0];
  const setQuarterOpen = (quarter: string, open: boolean) => {
    setQuarters(previous => ({
      scope,
      open: new Map(previous?.scope === scope ? previous.open : undefined).set(quarter, open),
    }));
  };
  const jumpToQuarter = () => {
    if (!selectedQuarter) return;
    setQuarterOpen(selectedQuarter, true);
    const heading = document.getElementById(`grace-quarter-${quarterOptions.indexOf(selectedQuarter)}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="evidence-of-grace-page">
      <header className="grace-header grace-panel">
        <div>
          <Link to={returnTo.path}>Back to {returnTo.label}</Link>
          <h1>Grace Log</h1>
          <p>Remember moments of grace and what they meant to you.</p>
        </div>
        <button ref={newEntry} type="button" className="btn-primary" aria-haspopup="dialog"
          onClick={openEditor}>New entry</button>
      </header>

      <section className="grace-panel grace-scripture" aria-labelledby="grace-scripture-title">
        <h2 id="grace-scripture-title">Isaiah 43:19 (WEB)</h2>
        <blockquote>Behold, I will do a new thing. It springs out now. Don&apos;t you know it? I will even make a way in the wilderness, and rivers in the desert.</blockquote>
      </section>

      {draft && (
        <RecordDialog title={draft.id ? 'Edit grace entry' : 'New grace entry'} className="grace-dialog" close={cancelEditor}>
          <form className="grace-form" onSubmit={submit}>
            <p>Destination: Grace Log · Pillar, title, and short reflection are required.</p>
            <WritingFocus actions={focusButton => <>
              <fieldset disabled={create.isPending}>
                <label htmlFor="grace-title">Title</label>
                <input id="grace-title" required autoFocus maxLength={255} value={draft.title} placeholder="Give this moment a short title"
                  onChange={event => setDraft({ ...draft, title: event.target.value })} />
                <label htmlFor="grace-pillar">Pillar</label>
                <select id="grace-pillar" required value={draft.pillar} onChange={event => setDraft({ ...draft, pillar: event.target.value })}>
                  <option value="">Choose a pillar</option>{pillarOptions}
                </select>
                <label htmlFor="grace-reflection">Short reflection</label>
                <textarea id="grace-reflection" rows={4} required value={draft.description} placeholder="What happened, and where did you notice grace?"
                  onChange={event => setDraft({ ...draft, description: event.target.value })} />
                <details>
                  <summary>Add testimony (optional)</summary>
                  <label htmlFor="grace-testimony">Testimony</label>
                  <textarea id="grace-testimony" rows={3} value={draft.testimony}
                    onChange={event => setDraft({ ...draft, testimony: event.target.value })} />
                </details>
              </fieldset>
              {validation && <ErrorMessage message={validation} />}
              {create.isError && <ErrorMessage message="Could not save your entry. Your reflection is still here; try again." />}
              <div className="grace-actions">
                <button type="submit" className="btn-primary" disabled={create.isPending}>{create.isPending ? 'Saving…' : draft.id ? 'Save changes' : 'Save entry'}</button>
                <button type="button" className="btn-secondary" disabled={create.isPending} onClick={cancelEditor}>Cancel</button>
                {focusButton}
              </div>
            </>}>{null}</WritingFocus>
          </form>
        </RecordDialog>
      )}

      <section className="grace-panel grace-archive" aria-labelledby="grace-entries-title">
        <div className="grace-results-heading">
          <h2 id="grace-entries-title">Entry archive</h2>
          <div className="grace-actions" role="group" aria-label="Entry layout">
            {layouts.map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
              onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
          </div>
        </div>
        <div className="grace-filters">
          <label htmlFor="grace-search">Search entries
            <input ref={searchField} id="grace-search" type="search" value={search} maxLength={200}
              onChange={event => setSearch(event.target.value)} placeholder="Title, reflection, or testimony" />
          </label>
          <label htmlFor="grace-filter">
            <span id="grace-filter-label">Pillar</span>
            <select id="grace-filter" aria-labelledby="grace-filter-label" value={selectedPillar} onChange={event => selectPillar(event.target.value)}>
              <option value="">All pillars</option>{pillarOptions}
            </select>
          </label>
          <HistoryYearPicker />
        </div>
        <div className="grace-results-heading grace-filter-scope">
          {entries && <span role="status">{visible.length} {visible.length === 1 ? 'entry' : 'entries'}</span>}
          {notice && <span role="status">{notice}</span>}
          {filtered && <button type="button" className="btn-secondary" onClick={clearFilters}>Clear filters</button>}
        </div>
        {isLoading && <LoadingSpinner message="Loading grace entries..." />}
        {error && <ErrorMessage message={visible.length
          ? 'Could not refresh grace entries. Showing previously loaded entries.'
          : 'Could not load grace entries.'} onRetry={() => void refetch()} />}
        {groups.size > 1 && <div className="grace-jump">
          <label htmlFor="grace-jump-quarter">Jump to quarter
            <select id="grace-jump-quarter" value={selectedQuarter} onChange={event => setJumpTarget(event.target.value)}>
              {quarterOptions.map(period => <option key={period} value={period}>{period} ({groups.get(period)?.length})</option>)}
            </select>
          </label>
          <button type="button" className="btn-secondary" onClick={jumpToQuarter}>Go to quarter</button>
        </div>}
        {Array.from(groups, ([period, records], index) => {
          const open = (quarters?.scope === scope ? quarters.open.get(period) : undefined)
            ?? (filtered || index === 0 || period === savedQuarter);
          const headingId = `grace-quarter-${index}`;
          const recordsId = `${headingId}-records`;
          return <section className="grace-quarter" key={period} aria-labelledby={headingId}>
            <h3><button type="button" id={headingId} aria-expanded={open} aria-controls={recordsId}
              onClick={() => setQuarterOpen(period, !open)}>{period} ({records.length})</button></h3>
            <div id={recordsId} hidden={!open}>
              {open && <ul className={`grace-list grace-list-${layout} dashboard-card-list`} role="list">
                {records.map(entry => (
                  <li key={entry.id} className="grace-panel grace-card">
                    <div className="grace-card-top">
                      <h4>{entry.title}</h4>
                      <CardActions name={entry.title}>{close => <>
                        <button type="button" className="btn-secondary" onClick={() => { close(); openEdit(entry); }}>Edit entry</button>
                        <ConfirmButton className="btn-secondary" disabled={remove.isPending}
                          confirmationTitle={`Delete “${entry.title}”?`}
                          help="Removes it from your Grace Log. A linked prayer keeps its answer."
                          confirmLabel="Delete entry" onConfirm={() => { close(); remove.mutate(entry); }}>Delete</ConfirmButton>
                      </>}</CardActions>
                    </div>
                    <EntryMetadata entry={entry} />
                    <p className="grace-excerpt">{entry.description?.length > 180
                      ? `${entry.description.slice(0, 180).trimEnd()}…` : entry.description}</p>
                    <button type="button" className="btn-secondary" id={`grace-read-${entry.id}`}
                      aria-label={`Read entry: ${entry.title}`} aria-haspopup="dialog"
                      onClick={() => { readerReturn.current = entry.id; setReading(entry); }}>Read entry</button>
                  </li>
                ))}
              </ul>}
            </div>
          </section>;
        })}
        {!visible.length && !isLoading && !error && entries && (
          <EmptyState icon="✨" title={filtered ? 'No matching entries' : 'No grace entries yet'}
            message={filtered ? 'Try another search or clear the filters.' : 'Use New entry to record a moment you want to remember.'} />
        )}
      </section>
      {reading && <RecordDialog title={reading.title} className="grace-dialog" close={() => setReading(null)} focusTitle>
        <EntryMetadata entry={reading} />
        <p className="grace-reading-copy">{reading.description}</p>
        {reading.testimony && <details>
          <summary>Read testimony</summary>
          <p className="grace-reading-copy">{reading.testimony}</p>
        </details>}
        <button type="button" className="btn-secondary" onClick={() => setReading(null)}>Close</button>
      </RecordDialog>}
    </div>
  );
}

export default EvidenceOfGrace;
