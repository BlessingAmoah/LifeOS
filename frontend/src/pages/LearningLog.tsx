import { useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import CardActions from '../components/CardActions';
import { CareerGoalChip, CareerGoalSelect } from '../components/CareerGoalLink';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import './GrowthLogs.css';

const types = { book: 'Book', course: 'Course', lesson: 'Lesson' } as const;
const statuses = { planned: 'Planned', in_progress: 'In progress', done: 'Completed' } as const;
type EntryType = keyof typeof types;
type Status = keyof typeof statuses;
export type LearningEntry = {
  id: string; entry_type: EntryType; title: string; source: string; status: Status; progress: string;
  key_lesson: string; application: string; applied_on: string | null; career_goal_id: string | null;
};
type Draft = Omit<LearningEntry, 'id'>;
export const learningLogKey = ['learning-log'] as const;
const blankEntry: Draft = { entry_type: 'book', title: '', source: '', status: 'planned', progress: '', key_lesson: '', application: '', applied_on: null, career_goal_id: null };
const showDate = (value: string) => format(parseISO(value), 'PP');

function LearningForm({ entry, onDone }: { entry?: LearningEntry; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const today = useLocalCalendarDate();
  const [draft, setDraft] = useState<Draft>(() => entry ? {
    entry_type: entry.entry_type, title: entry.title, source: entry.source, status: entry.status, progress: entry.progress,
    key_lesson: entry.key_lesson, application: entry.application, applied_on: entry.applied_on, career_goal_id: entry.career_goal_id ?? null,
  } : blankEntry);
  const applied = draft.application.trim() !== '';
  const save = useMutation({
    mutationFn: (value: Draft) => {
      const payload = { ...value, applied_on: value.application.trim() ? value.applied_on || today : null };
      return entry ? api.put(`/learning-log/${entry.id}`, payload) : api.post('/learning-log', payload);
    },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: learningLogKey }); onDone(); },
  });
  const set = (key: keyof Draft) => (event: { target: { value: string } }) => setDraft(value => ({ ...value, [key]: event.target.value }));
  return <form className="growth-log-form" aria-label={entry ? `Edit ${entry.title}` : 'New learning entry'}
    onSubmit={event => { event.preventDefault(); if (draft.title.trim()) save.mutate(draft); }}>
    <div className="growth-log-fields">
      <div><label htmlFor={`${id}-type`}>Type</label>
        <select id={`${id}-type`} value={draft.entry_type} onChange={set('entry_type')}>
          {Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>
      <div><label htmlFor={`${id}-title`}>Title</label>
        <input id={`${id}-title`} required maxLength={200} value={draft.title} onChange={set('title')} /></div>
      <div><label htmlFor={`${id}-source`}>Author or source (optional)</label>
        <input id={`${id}-source`} maxLength={200} value={draft.source} onChange={set('source')} /></div>
      <div><label htmlFor={`${id}-status`}>Status</label>
        <select id={`${id}-status`} value={draft.status} onChange={set('status')}>
          {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>
      <div><label htmlFor={`${id}-progress`}>Progress (optional)</label>
        <input id={`${id}-progress`} maxLength={60} value={draft.progress} onChange={set('progress')} placeholder="e.g. 62% or Module 4 of 9" /></div>
    </div>
    <label htmlFor={`${id}-lesson`}>Key lesson</label>
    <textarea id={`${id}-lesson`} rows={2} maxLength={4000} value={draft.key_lesson} onChange={set('key_lesson')} />
    <label htmlFor={`${id}-application`}>How I applied it</label>
    <textarea id={`${id}-application`} rows={2} maxLength={4000} value={draft.application} onChange={set('application')}
      aria-describedby={`${id}-application-hint`} />
    <p id={`${id}-application-hint`} className="reflection-hint">An entry counts as applied once you describe how you used it.</p>
    {applied && <div className="growth-log-fields"><div><label htmlFor={`${id}-applied`}>Applied on</label>
      <input id={`${id}-applied`} type="date" min="1900-01-01" max="9998-12-31" value={draft.applied_on ?? today}
        onChange={set('applied_on')} /></div></div>}
    <CareerGoalSelect current={entry?.career_goal_id} value={draft.career_goal_id ?? ''}
      onChange={event => setDraft(value => ({ ...value, career_goal_id: event.target.value || null }))} />
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !draft.title.trim()}>
        {save.isPending ? 'Saving…' : entry ? 'Save changes' : 'Save entry'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onDone}>Cancel</button>
    </div>
    {save.isError && <ErrorMessage message="Could not save this learning entry. Your draft is still here; try again." />}
  </form>;
}

const stateLabels = { planned: 'Planned', in_progress: 'In progress', done: 'Completed', applied: 'Applied' } as const;
type State = keyof typeof stateLabels;
const stateOf = (entry: LearningEntry): State => entry.applied_on ? 'applied' : entry.status;
const draftOf = ({ id: _id, ...draft }: LearningEntry): Draft => ({ ...draft, career_goal_id: draft.career_goal_id ?? null });

function ApplyForm({ entry, onDone }: { entry: LearningEntry; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const today = useLocalCalendarDate();
  const [application, setApplication] = useState(entry.application);
  const [appliedOn, setAppliedOn] = useState(entry.applied_on ?? today);
  const save = useMutation({
    mutationFn: () => api.put(`/learning-log/${entry.id}`, { ...draftOf(entry), application, applied_on: appliedOn || today }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: learningLogKey }); onDone(); },
  });
  return <form className="growth-log-form" aria-label={`Application for ${entry.title}`}
    onSubmit={event => { event.preventDefault(); if (application.trim()) save.mutate(); }}>
    <label htmlFor={`${id}-application`}>How I applied it</label>
    <textarea id={`${id}-application`} required rows={3} maxLength={4000} value={application}
      onChange={event => setApplication(event.target.value)} />
    <div className="growth-log-fields"><div><label htmlFor={`${id}-applied`}>Applied on</label>
      <input id={`${id}-applied`} type="date" min="1900-01-01" max="9998-12-31" value={appliedOn}
        onChange={event => setAppliedOn(event.target.value)} /></div></div>
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !application.trim()}>
        {save.isPending ? 'Saving…' : 'Save application'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onDone}>Cancel</button>
    </div>
    {save.isError && <ErrorMessage message="Could not save how you applied this. Try again." />}
  </form>;
}

function LearningActions({ entry, close }: { entry: LearningEntry; close: () => void }) {
  const client = useQueryClient();
  const [mode, setMode] = useState<'menu' | 'edit' | 'apply'>('menu');
  const refresh = () => client.invalidateQueries({ queryKey: learningLogKey });
  const status = useMutation({ mutationFn: (value: Status) => api.put(`/learning-log/${entry.id}`, { ...draftOf(entry), status: value }),
    onSuccess: async () => { await refresh(); close(); } });
  const remove = useMutation({ mutationFn: () => api.delete(`/learning-log/${entry.id}`), onSuccess: refresh });
  const busy = status.isPending || remove.isPending;
  if (mode === 'edit') return <LearningForm entry={entry} onDone={close} />;
  if (mode === 'apply') return <ApplyForm entry={entry} onDone={close} />;
  return <>
    <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode('edit')}>Edit entry</button>
    {(Object.keys(statuses) as Status[]).filter(value => value !== entry.status).map(value => <button key={value} type="button"
      className="btn-secondary" disabled={busy} onClick={() => status.mutate(value)}>Mark {stateLabels[value].toLowerCase()}</button>)}
    <button type="button" className={entry.applied_on ? 'btn-secondary' : 'btn-primary'} disabled={busy}
      onClick={() => setMode('apply')}>{entry.applied_on ? 'Edit application' : 'Mark applied'}</button>
    <ConfirmButton className="btn-secondary" disabled={busy} confirmationTitle={`Delete ${entry.title}?`}
      consequence="This removes the entry, its key lesson, and how you applied it from your learning log."
      confirmLabel="Delete entry" onConfirm={() => remove.mutate()}>Delete</ConfirmButton>
    {(status.isError || remove.isError) && <ErrorMessage message="Could not update this entry. Try again." />}
  </>;
}

function LearningItem({ entry }: { entry: LearningEntry }) {
  const state = stateOf(entry);
  return <li className="growth-log-item" data-state={state}>
    <div className="growth-log-main">
      <h3>{entry.title}</h3>
      <p className="growth-log-meta">{[types[entry.entry_type], entry.source,
        state === 'applied' && entry.status !== 'done' && statuses[entry.status], entry.progress].filter(Boolean).join(' · ')}</p>
      <CareerGoalChip id={entry.career_goal_id} />
      {entry.key_lesson && <p className="growth-log-text"><strong>Key lesson:</strong> {entry.key_lesson}</p>}
      {entry.applied_on ? <p className="growth-log-text"><strong>Applied {showDate(entry.applied_on)}:</strong> {entry.application}</p>
        : entry.status !== 'planned' && <p className="reflection-hint">Not applied yet</p>}
    </div>
    <span className="growth-status" data-status={state}>{stateLabels[state]}</span>
    <CardActions name={entry.title}>{close => <LearningActions entry={entry} close={close} />}</CardActions>
  </li>;
}

export default function LearningLog({ layout = 'list', actions }: { layout?: 'list' | 'grid'; actions?: ReactNode }) {
  const [type, setType] = useState<EntryType | ''>('');
  const [state, setState] = useState<State | ''>('');
  const [adding, setAdding] = useState(false);
  const year = useLocalCalendarDate().slice(0, 4);
  const query = useQuery({ queryKey: learningLogKey,
    queryFn: ({ signal }) => api.get<LearningEntry[]>('/learning-log', { signal }).then(response => response.data) });
  const all = query.data ?? [];
  const archived = all.filter(entry => entry.applied_on && entry.applied_on.slice(0, 4) < year);
  const entries = all.filter(entry => !archived.includes(entry));
  const typed = entries.filter(entry => !type || entry.entry_type === type);
  const shown = typed.filter(entry => !state || stateOf(entry) === state);
  const archiveYears = [...new Set(archived.map(entry => entry.applied_on!.slice(0, 4)))].sort().reverse();
  return <section className="reflection-panel growth-log" aria-labelledby="growth-learning-log">
    <div className="reflection-toolbar">
      <div><h2 id="growth-learning-log">Learning log</h2>
        <p className="reflection-hint">Books, courses, and lessons, with what you learned and how you applied it.</p></div>
      <div className="growth-actions growth-log-actions">{actions}
        {!adding && <button type="button" className="btn-primary" onClick={() => setAdding(true)}><span aria-hidden="true">+</span> Add learning entry</button>}</div>
    </div>
    {adding && <LearningForm onDone={() => setAdding(false)} />}
    <div className="growth-chips growth-log-filter" role="group" aria-label="Filter learning by status">
      {([['', 'All'], ...Object.entries(stateLabels)] as [State | '', string][]).map(([value, label]) => <button key={value || 'all'}
        type="button" className="growth-chip" aria-label={`${label} (${query.data ? typed.filter(entry => !value || stateOf(entry) === value).length : '…'})`} aria-pressed={state === value}
        onClick={() => setState(value)}>{label}<span className="growth-chip-count">{query.data ? typed.filter(entry => !value || stateOf(entry) === value).length : '…'}</span></button>)}
    </div>
    <div className="reflection-filters">
      <div className="reflection-picker"><label htmlFor="learning-log-type">Show</label>
        <select id="learning-log-type" value={type} onChange={event => setType(event.target.value as EntryType | '')}>
          <option value="">All types ({entries.length})</option>
          {Object.entries(types).map(([value, label]) => <option key={value} value={value}>
            {label}s ({entries.filter(entry => entry.entry_type === value).length})</option>)}
        </select></div>
      {query.data && <p className="reflection-hint" role="status">{shown.length} shown · {shown.filter(entry => entry.applied_on).length} applied</p>}
    </div>
    {query.isPending && <p role="status">Loading learning log…</p>}
    {query.isError && <ErrorMessage message="Could not load your learning log." onRetry={() => void query.refetch()} />}
    {query.data && (shown.length ? <ul className="growth-log-list" data-layout={layout} role="list">
      {shown.map(entry => <LearningItem key={entry.id} entry={entry} />)}
    </ul> : <p className="reflection-hint">{state ? `No ${stateLabels[state].toLowerCase()} entries${type ? ` of this type` : ''}.`
      : type ? `No ${types[type].toLowerCase()}s logged yet.` : 'Nothing logged yet. Add a book, course, or lesson.'}</p>)}
    {archived.length > 0 && <details className="growth-log-archive">
      <summary>Archive · {archived.length} applied before {year}</summary>
      {archiveYears.map(archiveYear => <section key={archiveYear} aria-labelledby={`learning-archive-${archiveYear}`}>
        <h3 id={`learning-archive-${archiveYear}`}>{archiveYear}</h3>
        <ul className="growth-log-list" data-layout={layout} role="list">
          {archived.filter(entry => entry.applied_on!.startsWith(archiveYear)).map(entry => <LearningItem key={entry.id} entry={entry} />)}
        </ul>
      </section>)}
    </details>}
  </section>;
}
