import { useId, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import CardActions from '../components/CardActions';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import './GrowthLogs.css';

export type Prayer = {
  id: string; title: string; for_whom: string; scripture: string; notes: string; started_on: string;
  answered_on: string | null; answer: string; testimony_entry_id: number | null;
};
type PrayerDraft = Pick<Prayer, 'title' | 'for_whom' | 'scripture' | 'notes'>;
type Filter = 'praying' | 'answered' | 'all';
export const prayerRequestsKey = ['prayer-requests'] as const;
const blankPrayer: PrayerDraft = { title: '', for_whom: '', scripture: '', notes: '' };
const showDate = (value: string) => format(parseISO(value), 'PP');
const filterLabels: Record<Filter, string> = { all: 'All', praying: 'Praying', answered: 'Answered' };

function PrayerForm({ prayer, onDone }: { prayer?: Prayer; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const today = useLocalCalendarDate();
  const [draft, setDraft] = useState<PrayerDraft>(() => prayer
    ? { title: prayer.title, for_whom: prayer.for_whom, scripture: prayer.scripture, notes: prayer.notes } : blankPrayer);
  const save = useMutation({
    mutationFn: async (value: PrayerDraft) => {
      if (prayer) await api.put(`/prayer-requests/${prayer.id}`, value);
      else await api.post('/prayer-requests', { ...value, started_on: today });
    },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: prayerRequestsKey }); onDone(); },
  });
  const set = (key: keyof PrayerDraft) => (event: { target: { value: string } }) => setDraft(value => ({ ...value, [key]: event.target.value }));
  return <form className="growth-log-form" aria-label={prayer ? `Edit ${prayer.title}` : 'New prayer request'}
    onSubmit={event => { event.preventDefault(); if (draft.title.trim()) save.mutate(draft); }}>
    <div className="growth-log-fields">
      <div><label htmlFor={`${id}-title`}>Prayer request</label>
        <input id={`${id}-title`} required maxLength={200} value={draft.title} onChange={set('title')} placeholder="What are you praying for?" /></div>
      <div><label htmlFor={`${id}-for`}>For (optional)</label>
        <input id={`${id}-for`} maxLength={200} value={draft.for_whom} onChange={set('for_whom')} placeholder="Who is this for?" /></div>
      <div><label htmlFor={`${id}-scripture`}>Scripture (optional)</label>
        <input id={`${id}-scripture`} maxLength={200} value={draft.scripture} onChange={set('scripture')} placeholder="e.g. Philippians 4:6" /></div>
    </div>
    <label htmlFor={`${id}-notes`}>Notes</label>
    <textarea id={`${id}-notes`} rows={3} maxLength={4000} value={draft.notes} onChange={set('notes')} />
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !draft.title.trim()}>
        {save.isPending ? 'Saving…' : prayer ? 'Save changes' : 'Save prayer request'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onDone}>Cancel</button>
    </div>
    {save.isError && <ErrorMessage message="Could not save this prayer request. Your draft is still here; try again." />}
  </form>;
}

function AnswerForm({ prayer, onDone }: { prayer: Prayer; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const today = useLocalCalendarDate();
  const [answeredOn, setAnsweredOn] = useState(prayer.answered_on ?? today);
  const [answer, setAnswer] = useState(prayer.answer);
  const outOfRange = Boolean(answeredOn) && (answeredOn < prayer.started_on || answeredOn > today);
  const save = useMutation({
    mutationFn: () => api.put(`/prayer-requests/${prayer.id}/answer`, { answered_on: answeredOn, answer }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: prayerRequestsKey }); onDone(); },
  });
  return <form className="growth-log-form" aria-label={`Answer for ${prayer.title}`}
    onSubmit={event => { event.preventDefault(); if (answeredOn && !outOfRange) save.mutate(); }}>
    <div className="growth-log-fields">
      <div><label htmlFor={`${id}-date`}>Answered on</label>
        <input id={`${id}-date`} type="date" required min={prayer.started_on} max={today} value={answeredOn}
          onChange={event => setAnsweredOn(event.target.value)} /></div>
    </div>
    <label htmlFor={`${id}-answer`}>How it was answered</label>
    <textarea id={`${id}-answer`} rows={3} maxLength={4000} value={answer} onChange={event => setAnswer(event.target.value)} />
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !answeredOn || outOfRange}>
        {save.isPending ? 'Saving…' : prayer.answered_on ? 'Save answer' : 'Mark answered'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onDone}>Cancel</button>
    </div>
    {outOfRange && <ErrorMessage message={`Choose a date from ${showDate(prayer.started_on)} to today.`} />}
    {save.isError && <ErrorMessage message="Could not save the answer. Try again." />}
  </form>;
}

function PrayerActions({ prayer, close }: { prayer: Prayer; close: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'menu' | 'edit' | 'answer'>('menu');
  const refresh = () => client.invalidateQueries({ queryKey: prayerRequestsKey });
  const reopen = useMutation({ mutationFn: () => api.post(`/prayer-requests/${prayer.id}/reopen`),
    onSuccess: async () => { await refresh(); close(); } });
  const remove = useMutation({ mutationFn: () => api.delete(`/prayer-requests/${prayer.id}`), onSuccess: refresh });
  const busy = reopen.isPending || remove.isPending;
  const share = () => navigate('/dashboard/evidence-of-grace?pillar=christian_life#new-entry', { state: {
    prayerRequestId: prayer.id,
    graceDraft: { pillar: 'christian_life', title: `Answered prayer: ${prayer.title}`.slice(0, 255),
      description: prayer.answer || `God answered my prayer for ${prayer.title}.`,
      testimony: [`Praying since ${showDate(prayer.started_on)}${prayer.for_whom ? ` for ${prayer.for_whom}` : ''}.`,
        prayer.scripture && `Scripture: ${prayer.scripture}`].filter(Boolean).join(' ') },
  } });
  if (mode === 'edit') return <PrayerForm prayer={prayer} onDone={close} />;
  if (mode === 'answer') return <AnswerForm prayer={prayer} onDone={close} />;
  return <>
    <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode('edit')}>Edit prayer request</button>
    <button type="button" className={prayer.answered_on ? 'btn-secondary' : 'btn-primary'} disabled={busy}
      onClick={() => setMode('answer')}>{prayer.answered_on ? 'Edit answer' : 'Mark answered'}</button>
    {prayer.answered_on && !prayer.testimony_entry_id
      && <button type="button" className="btn-secondary" disabled={busy} onClick={() => { close(); share(); }}>Share as testimony</button>}
    {prayer.answered_on && <ConfirmButton className="btn-secondary" disabled={busy} confirmationTitle="Move back to Praying?"
      help="The answer and date are removed. The testimony stays in the Grace Log."
      confirmLabel="Move to Praying" onConfirm={() => reopen.mutate()}>Mark as praying</ConfirmButton>}
    <ConfirmButton className="btn-secondary" disabled={busy} confirmationTitle={`Delete ${prayer.title}?`}
      help="Removes the prayer request and its answer. A shared testimony stays in the Grace Log."
      confirmLabel="Delete prayer request" onConfirm={() => remove.mutate()}>Delete</ConfirmButton>
    {(reopen.isError || remove.isError) && <ErrorMessage message="Could not update this prayer request. Try again." />}
  </>;
}

function PrayerCard({ prayer }: { prayer: Prayer }) {
  const state = prayer.answered_on ? 'answered' : 'praying';
  return <li className="growth-log-item" data-state={state}>
    <div className="growth-log-main">
      <h3>{prayer.title}</h3>
      <p className="growth-log-meta">{prayer.for_whom && `For ${prayer.for_whom} · `}Since {showDate(prayer.started_on)}
        {prayer.answered_on && ` · Answered ${showDate(prayer.answered_on)}`}</p>
      {prayer.scripture && <p className="growth-log-meta">Scripture: {prayer.scripture}</p>}
      {prayer.notes && <p className="growth-log-text">{prayer.notes}</p>}
      {prayer.answered_on && prayer.answer && <p className="growth-log-text"><strong>How it was answered:</strong> {prayer.answer}</p>}
      {prayer.testimony_entry_id && <p className="growth-log-meta">
        <Link to="/dashboard/evidence-of-grace?pillar=christian_life">Testimony <span aria-hidden="true">↗</span></Link></p>}
    </div>
    <span className="growth-status" data-status={state}>{filterLabels[state]}</span>
    <CardActions name={prayer.title}>{close => <PrayerActions prayer={prayer} close={close} />}</CardActions>
  </li>;
}

export default function PrayerRequests({ layout = 'list', actions }: { layout?: 'list' | 'grid'; actions?: ReactNode }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const year = useLocalCalendarDate().slice(0, 4);
  const query = useQuery({ queryKey: prayerRequestsKey,
    queryFn: ({ signal }) => api.get<Prayer[]>('/prayer-requests', { signal }).then(response => response.data) });
  const all = query.data ?? [];
  const archived = all.filter(prayer => prayer.answered_on && prayer.answered_on.slice(0, 4) < year);
  const prayers = all.filter(prayer => !archived.includes(prayer));
  const counts: Record<Filter, number> = { praying: prayers.filter(prayer => !prayer.answered_on).length,
    answered: prayers.filter(prayer => prayer.answered_on).length, all: prayers.length };
  const shown = prayers.filter(prayer => filter === 'all' || (filter === 'answered') === Boolean(prayer.answered_on));
  const archiveYears = [...new Set(archived.map(prayer => prayer.answered_on!.slice(0, 4)))].sort().reverse();
  return <section className="reflection-panel growth-log" aria-labelledby="faith-prayer">
    <div className="reflection-toolbar">
      <div><h2 id="faith-prayer">Prayer requests</h2>
        <p className="reflection-hint">Keep the requests you are carrying and remember how God answered.</p></div>
      <div className="growth-actions growth-log-actions">{actions}
        {!adding && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><span aria-hidden="true">+</span> Add prayer request</button>}</div>
    </div>
    {adding && <PrayerForm onDone={() => setAdding(false)} />}
    <div className="growth-chips growth-log-filter" role="group" aria-label="Show prayer requests">
      {(Object.keys(filterLabels) as Filter[]).map(value => <button key={value} type="button"
        className="growth-chip" aria-label={`${filterLabels[value]} (${query.data ? counts[value] : '…'})`} aria-pressed={filter === value}
        onClick={() => setFilter(value)}>{filterLabels[value]}<span className="growth-chip-count">{query.data ? counts[value] : '…'}</span></button>)}
    </div>
    {query.isPending && <p role="status">Loading prayer requests…</p>}
    {query.isError && <ErrorMessage message="Could not load prayer requests." onRetry={() => void query.refetch()} />}
    {query.data && (shown.length ? <ul className="growth-log-list" data-layout={layout} role="list">
      {shown.map(prayer => <PrayerCard key={prayer.id} prayer={prayer} />)}
    </ul> : <p className="reflection-hint">{filter === 'answered' ? `No prayers answered in ${year} yet.`
      : filter === 'praying' ? 'No open prayer requests.' : 'No prayer requests yet.'}</p>)}
    {archived.length > 0 && <details className="growth-log-archive">
      <summary>Archive · {archived.length} answered before {year}</summary>
      {archiveYears.map(archiveYear => <section key={archiveYear} aria-labelledby={`prayer-archive-${archiveYear}`}>
        <h3 id={`prayer-archive-${archiveYear}`}>{archiveYear}</h3>
        <ul className="growth-log-list" data-layout={layout} role="list">
          {archived.filter(prayer => prayer.answered_on!.startsWith(archiveYear)).map(prayer => <PrayerCard key={prayer.id} prayer={prayer} />)}
        </ul>
      </section>)}
    </details>}
  </section>;
}
