import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import './GrowthLogs.css';

const types = { book: 'Book', course: 'Course', lesson: 'Lesson' } as const;
const statuses = { planned: 'Planned', in_progress: 'In progress', done: 'Done' } as const;
type EntryType = keyof typeof types;
type Status = keyof typeof statuses;
export type LearningEntry = {
  id: string; entry_type: EntryType; title: string; source: string; status: Status; progress: string;
  key_lesson: string; application: string; applied_on: string | null;
};
type Draft = Omit<LearningEntry, 'id'>;
export const learningLogKey = ['learning-log'] as const;
const blankEntry: Draft = { entry_type: 'book', title: '', source: '', status: 'planned', progress: '', key_lesson: '', application: '', applied_on: null };
const showDate = (value: string) => format(parseISO(value), 'PP');

function LearningForm({ entry, onDone }: { entry?: LearningEntry; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const today = useLocalCalendarDate();
  const [draft, setDraft] = useState<Draft>(() => entry ? {
    entry_type: entry.entry_type, title: entry.title, source: entry.source, status: entry.status, progress: entry.progress,
    key_lesson: entry.key_lesson, application: entry.application, applied_on: entry.applied_on,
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
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !draft.title.trim()}>
        {save.isPending ? 'Saving…' : entry ? 'Save changes' : 'Save entry'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onDone}>Cancel</button>
    </div>
    {save.isError && <ErrorMessage message="Could not save this learning entry. Your draft is still here; try again." />}
  </form>;
}

function LearningItem({ entry }: { entry: LearningEntry }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const remove = useMutation({ mutationFn: () => api.delete(`/learning-log/${entry.id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: learningLogKey }) });
  return <li className="growth-card growth-log-item" data-state={entry.applied_on ? 'applied' : entry.status}>
    <small className="reflection-category">{types[entry.entry_type]}</small>
    <h3>{entry.title}</h3>
    {entry.source && <p className="reflection-hint">{entry.source}</p>}
    {editing ? <LearningForm entry={entry} onDone={() => setEditing(false)} /> : <>
      <p>{statuses[entry.status]}{entry.progress && ` · ${entry.progress}`}</p>
      {entry.key_lesson && <p className="growth-log-text"><strong>Key lesson:</strong> {entry.key_lesson}</p>}
      {entry.applied_on ? <p className="growth-log-text"><strong>Applied · {showDate(entry.applied_on)}:</strong> {entry.application}</p>
        : entry.status !== 'planned' && <p className="reflection-hint">Not applied yet</p>}
      <div className="growth-actions">
        <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => setEditing(true)}>Edit</button>
        <ConfirmButton className="btn-secondary" disabled={remove.isPending} confirmationTitle={`Delete ${entry.title}?`}
          consequence="This removes the entry, its key lesson, and how you applied it from your learning log."
          confirmLabel="Delete entry" onConfirm={() => remove.mutate()}>Delete</ConfirmButton>
      </div>
      {remove.isError && <ErrorMessage message="Could not delete this entry. Try again." />}
    </>}
  </li>;
}

export default function LearningLog() {
  const [type, setType] = useState<EntryType | ''>('');
  const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: learningLogKey,
    queryFn: ({ signal }) => api.get<LearningEntry[]>('/learning-log', { signal }).then(response => response.data) });
  const entries = query.data ?? [];
  const shown = entries.filter(entry => !type || entry.entry_type === type);
  return <section className="reflection-panel growth-log" aria-labelledby="growth-learning-log">
    <div className="reflection-toolbar">
      <div><h2 id="growth-learning-log">Learning log</h2>
        <p className="reflection-hint">Books, courses, and lessons, with what you learned and how you applied it.</p></div>
      {!adding && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>Add learning entry</button>}
    </div>
    {adding && <LearningForm onDone={() => setAdding(false)} />}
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
    {query.data && (shown.length ? <ul className="growth-log-list" role="list">
      {shown.map(entry => <LearningItem key={entry.id} entry={entry} />)}
    </ul> : <p className="reflection-hint">{type ? `No ${types[type].toLowerCase()}s logged yet.` : 'Nothing logged yet. Add a book, course, or lesson.'}</p>)}
  </section>;
}
