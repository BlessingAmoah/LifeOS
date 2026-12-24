import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import DetailPanel from '../components/DetailPanel';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import WritingFocus from '../components/WritingFocus';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import './EvidenceOfGrace.css';

const pillars = [
  { value: 'christian_life', label: 'Christian Life' },
  { value: 'personal_growth', label: 'Personal Growth' },
  { value: 'identity', label: 'Identity' },
  { value: 'employment', label: 'Employment' },
  { value: 'finance', label: 'Finance' },
  { value: 'immigration', label: 'Immigration' },
  { value: 'health', label: 'Health' },
] as const;
type Pillar = typeof pillars[number]['value'];
type EntryDraft = { pillar: string; title: string; description: string; testimony: string };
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
const entryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function EvidenceOfGrace() {
  const year = useHistoryYear()?.year ?? null;
  const [params, setParams] = useSearchParams();
  const { hash, pathname, search: locationSearch } = useLocation();
  const navigate = useNavigate();
  const selectedPillar = pillars.find(pillar => pillar.value === params.get('pillar'))?.value ?? '';
  const queryClient = useQueryClient();
  const newEntry = useRef<HTMLButtonElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [search, setSearch] = useState('');
  const [validation, setValidation] = useState('');
  const [notice, setNotice] = useState('');
  const warning = draft && (draft.title || draft.description || draft.testimony)
    ? 'Discard this unsaved Grace Log entry?' : null;
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(warning, () => setDraft(null), 'pillar');
  useEffect(() => {
    if (hash !== '#new-entry') return;
    navigate({ pathname, search: locationSearch }, { replace: true });
    setDraft(current => current ?? emptyDraft(selectedPillar));
  }, [hash, navigate, pathname, locationSearch, selectedPillar]);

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
  const create = useMutation({
    mutationFn: (entry: EntryDraft) => api.post<Entry>(endpoint, entry).then(response => response.data),
    onSuccess: saved => {
      for (const pillar of ['', saved.pillar]) {
        queryClient.setQueryData<Entry[]>(entryKey(pillar), previous =>
          previous ? [saved, ...previous.filter(entry => entry.id !== saved.id)] : previous);
      }
      void queryClient.invalidateQueries({ queryKey: ['evidence-of-grace'] });
      if (selectedPillar && selectedPillar !== saved.pillar) selectPillar(saved.pillar);
      setSearch('');
      setNotice('Entry saved.');
      closeEditor();
    },
  });

  function closeEditor() {
    setDraft(null);
    newEntry.current?.focus();
  }
  const openEditor = () => {
    setNotice('');
    setValidation('');
    create.reset();
    setDraft(emptyDraft(selectedPillar));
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
    create.mutate({ pillar: draft.pillar, title, description, testimony: draft.testimony.trim() });
  };
  const keyword = search.trim().toLowerCase();
  const returnTo = selectedPillar === 'christian_life' ? { path: '/dashboard/christian-life', label: 'Christian Life' }
    : selectedPillar === 'personal_growth' ? { path: '/dashboard/personal', label: 'Personal Growth' }
    : { path: '/dashboard', label: 'Dashboard' };
  const visible = (entries ?? []).filter(entry =>
    (year === null || entry.year === year)
    && [entry.title, entry.description, entry.testimony].some(value => value?.toLowerCase().includes(keyword)));

  return (
    <div className="evidence-of-grace-page">
      <header className="grace-header">
        <div>
          <Link to={returnTo.path}>Back to {returnTo.label}</Link>
          <div className="history-heading"><h1>Grace Log</h1><HistoryYearPicker /></div>
        </div>
        <button ref={newEntry} type="button" className="btn-primary" aria-expanded={!!draft}
          onClick={() => { if (draft) titleField.current?.focus(); else openEditor(); }}>New entry</button>
      </header>
      {notice && <p role="status">{notice}</p>}

      {draft && (
        <form className="grace-panel grace-form" onSubmit={submit} aria-labelledby="grace-editor-title">
          <h2 id="grace-editor-title">New grace entry</h2>
          <WritingFocus>
          <p>Destination: Grace Log · Pillar, title, and short reflection are required.</p>
          <fieldset disabled={create.isPending}>
            <label htmlFor="grace-title">Title</label>
            <input ref={titleField} id="grace-title" required autoFocus value={draft.title} placeholder="Give this moment a short title"
              onChange={event => setDraft({ ...draft, title: event.target.value })} />
            <label htmlFor="grace-pillar">Pillar</label>
            <select id="grace-pillar" required value={draft.pillar} onChange={event => setDraft({ ...draft, pillar: event.target.value })}>
              <option value="">Choose a pillar</option>{pillarOptions}
            </select>
            <label htmlFor="grace-reflection">Short reflection</label>
            <textarea id="grace-reflection" rows={3} required value={draft.description} placeholder="What happened, and where did you notice grace?"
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
            <button type="submit" className="btn-primary" disabled={create.isPending}>{create.isPending ? 'Saving…' : 'Save entry'}</button>
            <button type="button" className="btn-secondary" disabled={create.isPending}
              onClick={() => confirmDiscard(warning, closeEditor)}>Cancel</button>
          </div>
          </WritingFocus>
        </form>
      )}

      <section aria-labelledby="grace-entries-title">
        <div className="grace-results-heading">
          <h2 id="grace-entries-title">Recent entries</h2>
          <DetailPanel title="Filter grace entries" trigger={selectedPillar || keyword ? 'Filters · Active' : 'Filters'}>
            {close => <form className="grace-filters" onSubmit={event => {
              event.preventDefault();
              if (create.isPending) return;
              const values = new FormData(event.currentTarget);
              const pillar = values.get('pillar');
              const term = values.get('search');
              if (typeof pillar === 'string' && typeof term === 'string') {
                if (pillar !== selectedPillar) selectPillar(pillar);
                setSearch(term.trim());
                close();
              }
            }}>
              <label htmlFor="grace-filter">Filter by pillar
                <select id="grace-filter" name="pillar" defaultValue={selectedPillar} disabled={create.isPending}>
                  <option value="">All pillars</option>{pillarOptions}
                </select>
              </label>
              <label htmlFor="grace-search">Search entries
                <input id="grace-search" name="search" type="search" defaultValue={search} maxLength={200}
                  placeholder="Search title, reflection, or testimony" />
              </label>
              <button type="submit" className="btn-primary" disabled={create.isPending}>Apply filters</button>
            </form>}
          </DetailPanel>
        </div>
        <div className="grace-filter-scope">
          <span>{pillars.find(pillar => pillar.value === selectedPillar)?.label ?? 'All pillars'}</span>
          <span>{year ?? 'All years'}</span>
          {entries && <span role="status">{visible.length} {visible.length === 1 ? 'entry' : 'entries'}</span>}
          {keyword && <>
            <span>Search: {search}</span>
            <button type="button" className="btn-secondary" onClick={() => setSearch('')}>Clear search</button>
          </>}
        </div>
        {isLoading && <LoadingSpinner message="Loading grace entries..." />}
        {error && <ErrorMessage message={visible.length
          ? 'Could not refresh grace entries. Showing previously loaded entries.'
          : 'Could not load grace entries.'} onRetry={() => void refetch()} />}
        {visible.length > 0 ? (
          <ul className="grace-list dashboard-card-list" role="list">
            {visible.map(entry => (
              <li key={entry.id} className="grace-panel">
                <details>
                  <summary>
                    <strong>{entry.title}</strong>
                    <span className="grace-meta">
                      <span className="grace-pillar">{pillars.find(pillar => pillar.value === entry.pillar)?.label ?? entry.pillar}</span>
                      <time dateTime={entry.created_at}>{entryDate.format(new Date(entry.created_at))}</time>
                    </span>
                  </summary>
                  <p>{entry.description}</p>
                  {entry.testimony && <div><strong>Testimony</strong><p>{entry.testimony}</p></div>}
                  <small>{entry.quarter} {entry.year}</small>
                </details>
              </li>
            ))}
          </ul>
        ) : !isLoading && !error && entries && (
          <EmptyState icon="✨" title={keyword ? 'No matching entries' : selectedPillar ? 'No entries for this pillar' : 'No grace entries yet'}
            message={keyword ? 'Try another search or choose a different pillar.' : 'Use New entry to record a moment you want to remember.'} />
        )}
      </section>
      <details className="grace-scripture">
        <summary>Isaiah 43:19 (WEB)</summary>
        <p>Behold, I will do a new thing. It springs out now. Don&apos;t you know it? I will even make a way in the wilderness, and rivers in the desert.</p>
      </details>
    </div>
  );
}

export default EvidenceOfGrace;
