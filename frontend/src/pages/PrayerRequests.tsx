import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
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
const filterLabels: Record<Filter, string> = { praying: 'Praying', answered: 'Answered', all: 'All' };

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
  const save = useMutation({
    mutationFn: () => api.put(`/prayer-requests/${prayer.id}/answer`, { answered_on: answeredOn, answer }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: prayerRequestsKey }); onDone(); },
  });
  return <form className="growth-log-form" aria-label={`Answer for ${prayer.title}`}
    onSubmit={event => { event.preventDefault(); if (answeredOn) save.mutate(); }}>
    <div className="growth-log-fields">
      <div><label htmlFor={`${id}-date`}>Answered on</label>
        <input id={`${id}-date`} type="date" required min="1900-01-01" max="9998-12-31" value={answeredOn}
          onChange={event => setAnsweredOn(event.target.value)} /></div>
    </div>
    <label htmlFor={`${id}-answer`}>How it was answered</label>
    <textarea id={`${id}-answer`} rows={3} maxLength={4000} value={answer} onChange={event => setAnswer(event.target.value)} />
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !answeredOn}>
        {save.isPending ? 'Saving…' : prayer.answered_on ? 'Save answer' : 'Mark answered'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onDone}>Cancel</button>
    </div>
    {save.isError && <ErrorMessage message="Could not save the answer. Try again." />}
  </form>;
}

function PrayerCard({ prayer }: { prayer: Prayer }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'edit' | 'answer'>('view');
  const refresh = () => client.invalidateQueries({ queryKey: prayerRequestsKey });
  const reopen = useMutation({ mutationFn: () => api.post(`/prayer-requests/${prayer.id}/reopen`), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.delete(`/prayer-requests/${prayer.id}`), onSuccess: refresh });
  const busy = reopen.isPending || remove.isPending;
  const share = () => navigate('/dashboard/evidence-of-grace?pillar=christian_life#new-entry', { state: {
    prayerRequestId: prayer.id,
    graceDraft: { pillar: 'christian_life', title: `Answered prayer: ${prayer.title}`.slice(0, 255),
      description: prayer.answer || `God answered my prayer for ${prayer.title}.`,
      testimony: [`Praying since ${showDate(prayer.started_on)}${prayer.for_whom ? ` for ${prayer.for_whom}` : ''}.`,
        prayer.scripture && `Scripture: ${prayer.scripture}`].filter(Boolean).join(' ') },
  } });
  return <li className="growth-card growth-log-item" data-state={prayer.answered_on ? 'answered' : 'praying'}>
    <h3>{prayer.title}</h3>
    <p className="reflection-hint">{prayer.answered_on ? `Answered · ${showDate(prayer.answered_on)}` : `Praying · since ${showDate(prayer.started_on)}`}</p>
    {mode === 'edit' ? <PrayerForm prayer={prayer} onDone={() => setMode('view')} /> : <>
      {prayer.for_whom && <p><strong>For:</strong> {prayer.for_whom}</p>}
      {prayer.scripture && <p><strong>Scripture:</strong> {prayer.scripture}</p>}
      {prayer.notes && <p className="growth-log-text">{prayer.notes}</p>}
      {prayer.answered_on && prayer.answer && mode !== 'answer' && <p className="growth-log-text"><strong>How it was answered:</strong> {prayer.answer}</p>}
      {mode === 'answer' ? <AnswerForm prayer={prayer} onDone={() => setMode('view')} /> : <div className="growth-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode('edit')}>Edit</button>
        <button type="button" className={prayer.answered_on ? 'btn-secondary' : 'btn-primary'} disabled={busy}
          onClick={() => setMode('answer')}>{prayer.answered_on ? 'Edit answer' : 'Mark answered'}</button>
        {prayer.answered_on && <button type="button" className="btn-secondary" disabled={busy} onClick={() => reopen.mutate()}>Reopen</button>}
        {prayer.answered_on && (prayer.testimony_entry_id
          ? <Link className="btn-secondary" to="/dashboard/evidence-of-grace?pillar=christian_life">View testimony</Link>
          : <button type="button" className="btn-secondary" disabled={busy} onClick={share}>Share as testimony</button>)}
        <ConfirmButton className="btn-secondary" disabled={busy} confirmationTitle={`Delete ${prayer.title}?`}
          consequence="This removes the prayer request and its answer. A shared Grace Log testimony stays in the Grace Log."
          confirmLabel="Delete prayer request" onConfirm={() => remove.mutate()}>Delete</ConfirmButton>
      </div>}
      {(reopen.isError || remove.isError) && <ErrorMessage message="Could not update this prayer request. Try again." />}
    </>}
  </li>;
}

export default function PrayerRequests() {
  const [filter, setFilter] = useState<Filter>('praying');
  const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: prayerRequestsKey,
    queryFn: ({ signal }) => api.get<Prayer[]>('/prayer-requests', { signal }).then(response => response.data) });
  const prayers = query.data ?? [];
  const counts: Record<Filter, number> = { praying: prayers.filter(prayer => !prayer.answered_on).length,
    answered: prayers.filter(prayer => prayer.answered_on).length, all: prayers.length };
  const shown = prayers.filter(prayer => filter === 'all' || (filter === 'answered') === Boolean(prayer.answered_on));
  return <section className="reflection-panel growth-log" aria-labelledby="faith-prayer">
    <div className="reflection-toolbar">
      <div><h2 id="faith-prayer">Prayer</h2>
        <p className="reflection-hint">Keep the requests you are carrying and remember how God answered.</p></div>
      {!adding && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>Add prayer request</button>}
    </div>
    {adding && <PrayerForm onDone={() => setAdding(false)} />}
    <div className="growth-actions growth-log-filter" role="group" aria-label="Show prayer requests">
      {(Object.keys(filterLabels) as Filter[]).map(value => <button key={value} type="button"
        className={filter === value ? 'btn-primary' : 'btn-secondary'} aria-pressed={filter === value}
        onClick={() => setFilter(value)}>{filterLabels[value]} ({query.data ? counts[value] : '…'})</button>)}
    </div>
    {query.isPending && <p role="status">Loading prayer requests…</p>}
    {query.isError && <ErrorMessage message="Could not load prayer requests." onRetry={() => void query.refetch()} />}
    {query.data && (shown.length ? <ul className="growth-log-list" role="list">
      {shown.map(prayer => <PrayerCard key={prayer.id} prayer={prayer} />)}
    </ul> : <p className="reflection-hint">{filter === 'answered' ? 'No answered prayers yet.'
      : filter === 'praying' ? 'No open prayer requests.' : 'No prayer requests yet.'}</p>)}
  </section>;
}
