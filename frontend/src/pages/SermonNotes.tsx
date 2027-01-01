import { useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import DOMPurify from 'dompurify';
import api from '../services/api';
import { saveWriting } from '../api/writingUpload';
import RichTextEditor from '../components/RichTextEditor';
import CardActions from '../components/CardActions';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import './GrowthLogs.css';

type SermonFields = { title: string; preached_on: string; preacher: string; scripture: string; series: string };
type SermonSummary = SermonFields & { id: string; excerpt: string; updated_at: string };
type Sermon = SermonSummary & { content: string };
type Editing = { id?: string } | null;
export const sermonNotesKey = ['sermon-notes'] as const;
const sermonsPath = '/sermon-notes';
const showDate = (value: string) => format(parseISO(value), 'PP');
// The list excerpt is tag-free text from the server; decode entities such as &amp; for display.
const plainText = (value: string) => new DOMParser().parseFromString(value, 'text/html').body.textContent ?? '';

function SermonEditor({ note, onDone }: { note?: Sermon; onDone: (saved?: Sermon) => void }) {
  const client = useQueryClient();
  const id = useId();
  const today = useLocalCalendarDate();
  const [uploadId] = useState(() => crypto.randomUUID());
  const [initialContent] = useState(() => DOMPurify.sanitize(note?.content ?? ''));
  const initial: SermonFields = note
    ? { title: note.title, preached_on: note.preached_on, preacher: note.preacher, scripture: note.scripture, series: note.series }
    : { title: '', preached_on: today, preacher: '', scripture: '', series: '' };
  const [fields, setFields] = useState(initial);
  const [content, setContent] = useState(initialContent);
  const save = useMutation({
    mutationFn: () => saveWriting(content, body => note
      ? api.put<Sermon>(`${sermonsPath}/${note.id}`, { ...fields, ...body })
      : api.post<Sermon>(sermonsPath, { ...fields, ...body }), uploadId).then(response => response.data),
    onSuccess: async saved => {
      client.setQueryData([...sermonNotesKey, saved.id], saved);
      await client.invalidateQueries({ queryKey: sermonNotesKey, exact: true });
      onDone(saved);
    },
  });
  const changed = content !== initialContent || (Object.keys(fields) as (keyof SermonFields)[]).some(key => fields[key] !== initial[key]);
  const warning = changed ? 'Discard unsaved sermon notes?' : null;
  const confirmDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(save.isPending ? 'Wait for the sermon notes to finish saving.' : warning, () => onDone(),
    undefined, undefined, undefined, save.isPending);
  const set = (key: keyof SermonFields) => (event: { target: { value: string } }) =>
    setFields(value => ({ ...value, [key]: event.target.value }));
  const valid = fields.title.trim() && fields.preached_on;
  return <form className="sermon-editor" aria-label={note ? `Edit ${note.title}` : 'New sermon note'}
    onSubmit={event => { event.preventDefault(); if (valid && !save.isPending) save.mutate(); }}>
    <div className="growth-log-fields">
      <div className="sermon-title-field"><label htmlFor={`${id}-title`}>Sermon title</label>
        <input id={`${id}-title`} required maxLength={200} autoFocus={!note} value={fields.title} onChange={set('title')}
          placeholder="e.g. The God who makes a way" /></div>
      <div><label htmlFor={`${id}-date`}>Date</label>
        <input id={`${id}-date`} type="date" required min="1900-01-01" max="9998-12-31" value={fields.preached_on} onChange={set('preached_on')} /></div>
      <div><label htmlFor={`${id}-preacher`}>Preacher (optional)</label>
        <input id={`${id}-preacher`} maxLength={200} value={fields.preacher} onChange={set('preacher')} /></div>
      <div><label htmlFor={`${id}-scripture`}>Scripture (optional)</label>
        <input id={`${id}-scripture`} maxLength={200} value={fields.scripture} onChange={set('scripture')} placeholder="e.g. Isaiah 43:16-21" /></div>
      <div><label htmlFor={`${id}-series`}>Church or series (optional)</label>
        <input id={`${id}-series`} maxLength={200} value={fields.series} onChange={set('series')} /></div>
    </div>
    <span className="sermon-notes-label" id={`${id}-notes`}>Notes</span>
    <div className="sermon-notes-editor" role="group" aria-labelledby={`${id}-notes`}>
      <RichTextEditor value={content} onChange={setContent} placeholder="Type your sermon notes…" />
    </div>
    {save.isError && <ErrorMessage message="Could not save these sermon notes. Your notes are still here; try again." />}
    <div className="growth-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !valid}>
        {save.isPending ? 'Saving…' : note ? 'Save changes' : 'Save sermon notes'}</button>
      <button type="button" className="btn-secondary" disabled={save.isPending}
        onClick={() => confirmDiscard(warning, () => onDone())}>Cancel</button>
    </div>
  </form>;
}

function OpenSermon({ id, onDone }: { id: string; onDone: () => void }) {
  const note = useQuery({ queryKey: [...sermonNotesKey, id], queryFn: ({ signal }) =>
    api.get<Sermon>(`${sermonsPath}/${id}`, { signal }).then(response => response.data) });
  if (note.isPending) return <p role="status">Loading sermon notes…</p>;
  if (note.isError) return <ErrorMessage message="Could not load these sermon notes." onRetry={() => void note.refetch()} />;
  return <SermonEditor key={note.data.updated_at} note={note.data} onDone={onDone} />;
}

function SermonCard({ note, onOpen }: { note: SermonSummary; onOpen: () => void }) {
  const client = useQueryClient();
  const remove = useMutation({ mutationFn: () => api.delete(`${sermonsPath}/${note.id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: sermonNotesKey, exact: true }) });
  const excerpt = plainText(note.excerpt);
  return <li className="growth-log-item sermon-note-item">
    <div className="growth-log-main">
      <h3><button type="button" className="sermon-note-open" onClick={onOpen}>{note.title}</button></h3>
      <p className="growth-log-meta">{[showDate(note.preached_on), note.preacher, note.series].filter(Boolean).join(' · ')}</p>
      {note.scripture && <p className="growth-log-meta">Scripture: {note.scripture}</p>}
      {excerpt && <p className="sermon-note-excerpt">{excerpt}</p>}
    </div>
    <CardActions name={note.title}>{close => <>
      <button type="button" className="btn-primary" onClick={() => { close(); onOpen(); }}>Open sermon notes</button>
      <ConfirmButton className="btn-secondary" disabled={remove.isPending} confirmationTitle={`Delete ${note.title}?`}
        consequence="This permanently removes these sermon notes." confirmLabel="Delete sermon notes"
        onConfirm={() => remove.mutate()}>Delete</ConfirmButton>
      {remove.isError && <ErrorMessage message="Could not delete these sermon notes. Try again." />}
    </>}</CardActions>
  </li>;
}

export default function SermonNotes({ layout = 'list', actions }: { layout?: 'list' | 'grid'; actions?: ReactNode }) {
  const [editing, setEditing] = useState<Editing>(null);
  const [search, setSearch] = useState('');
  const searchId = useId();
  const query = useQuery({ queryKey: sermonNotesKey,
    queryFn: ({ signal }) => api.get<SermonSummary[]>(sermonsPath, { signal }).then(response => response.data) });
  const term = search.trim().toLowerCase();
  const notes = (query.data ?? []).filter(note => [note.title, note.preacher, note.scripture, note.series, plainText(note.excerpt)]
    .join(' ').toLowerCase().includes(term));
  return <section className="reflection-panel growth-log sermon-notes" aria-labelledby="faith-sermons">
    <div className="reflection-toolbar">
      <div><h2 id="faith-sermons">Sermon notes</h2>
        <p className="reflection-hint">Write down what you hear preached and what God is saying to you through it.</p></div>
      {!editing && <div className="growth-actions growth-log-actions">{actions}
        <button type="button" className="btn-primary" onClick={() => setEditing({})}><span aria-hidden="true">+</span> New sermon note</button></div>}
    </div>
    {editing ? (editing.id
      ? <OpenSermon id={editing.id} onDone={() => setEditing(null)} />
      : <SermonEditor onDone={() => setEditing(null)} />) : <>
      {(query.data?.length ?? 0) > 0 && <div className="sermon-notes-search">
        <label htmlFor={searchId} className="visually-hidden">Search sermon notes</label>
        <input id={searchId} type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder="Search sermon notes" />
      </div>}
      {query.isPending && <p role="status">Loading sermon notes…</p>}
      {query.isError && <ErrorMessage message="Could not load sermon notes." onRetry={() => void query.refetch()} />}
      {query.data && (notes.length ? <ul className="growth-log-list" data-layout={layout} role="list">
        {notes.map(note => <SermonCard key={note.id} note={note} onOpen={() => setEditing({ id: note.id })} />)}
      </ul> : <p className="reflection-hint">{term ? 'No sermon notes match this search.' : 'No sermon notes yet.'}</p>)}
    </>}
  </section>;
}
