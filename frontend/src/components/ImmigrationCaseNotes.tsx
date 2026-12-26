import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useForm } from 'react-hook-form';
import api from '../services/api';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { isInHistoryYear } from '../utils/history';
import ConfirmationDialog from './ConfirmationDialog';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import EmptyState from './EmptyState';
import ErrorMessage from './ErrorMessage';
import HistoryYearPicker from './HistoryYearPicker';
import LoadingSpinner from './LoadingSpinner';
import './DetailPanel.css';

export interface CaseNote {
  id: string;
  note_date: string;
  note_type: string | null;
  title: string | null;
  content: string;
  tags: string[];
  created_at: string;
}

interface NoteFields {
  note_date: string;
  note_type: string;
  title: string;
  content: string;
  tags: string;
}

const noteTitle = (note: CaseNote) => note.title?.trim() || 'Untitled note';
const uniqueOptions = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
const discardMessage = 'Discard your unsaved changes to this case note?';
const discardLabels = { cancel: 'Keep editing', confirm: 'Discard changes' };

function NoteDialog({ title, close, children, focusTitle = false }: {
  title: string; close: () => void; children: ReactNode; focusTitle?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    if (focusTitle) dialog?.querySelector('h3')?.focus();
    return () => dialog?.close();
  }, [focusTitle]);

  return <dialog ref={ref} aria-labelledby={titleId} className="detail-panel detail-panel-centered immigration-note-dialog"
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="detail-panel-heading"><h3 id={titleId} tabIndex={focusTitle ? -1 : undefined}>{title}</h3></header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}

function NoteMetadata({ note, calendarLabel }: { note: CaseNote; calendarLabel: (date: string) => string }) {
  const date = note.note_date.slice(0, 10);
  return <div className="immigration-note-actions">
    <time className="deadline-meta" dateTime={date}>{calendarLabel(date)}</time>
    {note.note_type && <span className="immigration-note-tag">{note.note_type}</span>}
  </div>;
}

function NoteTags({ tags }: { tags?: string[] }) {
  return !!tags?.length && <ul className="immigration-note-tags" aria-label="Tags" role="list">
    {[...new Set(tags)].map(tag => <li className="immigration-note-tag" key={tag}>{tag}</li>)}
  </ul>;
}

export default function ImmigrationCaseNotes({ notes, loading, readError, today, calendarLabel, userId }: {
  notes: CaseNote[]; loading: boolean; readError: ReactNode; today: string;
  calendarLabel: (date: string) => string; userId?: string;
}) {
  const history = useHistoryYear();
  const queryClient = useQueryClient();
  const layoutKey = userId ? `lifeos-immigration-case-notes-layout:${userId}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [readingId, setReadingId] = useState<string>();
  const [editor, setEditor] = useState<{ id?: string }>();
  const [confirmation, setConfirmation] = useState<'discard' | 'delete'>();
  const [notice, setNotice] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const readerTrigger = useRef<HTMLButtonElement | null>(null);
  const filterId = useId();
  const formId = useId();
  const { register, reset, handleSubmit, formState: { isDirty, errors } } = useForm<NoteFields>();

  const reading = notes.find(note => note.id === readingId);
  const types = uniqueOptions(notes.map(note => note.note_type ?? ''));
  const tags = uniqueOptions(notes.flatMap(note => note.tags ?? []));
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = notes.filter(note => isInHistoryYear(history?.year ?? null, note.note_date)
    && (!type || note.note_type === type) && (!tag || note.tags?.includes(tag))
    && terms.every(term => [note.title, note.note_type, note.content, ...(note.tags ?? [])].join(' ').toLowerCase().includes(term)));
  const filtered = !!(terms.length || history?.year || type || tag);
  const clearFilters = () => {
    setSearch(''); setType(''); setTag('');
    if (history?.year) history.selectYear(null);
    searchField.current?.focus();
  };
  const closeEditor = () => {
    setEditor(undefined);
    requestAnimationFrame(() => (editButton.current ?? addButton.current)?.focus());
  };
  const closeReader = () => {
    setReadingId(undefined);
    requestAnimationFrame(() => (readerTrigger.current?.isConnected ? readerTrigger.current : addButton.current)?.focus());
  };
  const restoreFilters = (updated: CaseNote[]) => {
    if (type && !updated.some(note => note.note_type === type)) setType('');
    if (tag && !updated.some(note => note.tags?.includes(tag))) setTag('');
  };
  const save = useMutation({
    mutationFn: async (fields: NoteFields) => {
      const payload = {
        ...fields, title: fields.title.trim(), note_type: fields.note_type.trim(), content: fields.content.trim(),
        tags: [...new Set(fields.tags.split(',').map(value => value.trim()).filter(Boolean))],
      };
      return (editor?.id
        ? await api.put<CaseNote>(`/case-notes/${editor.id}`, payload)
        : await api.post<CaseNote>('/case-notes', payload)).data;
    },
    onSuccess: saved => {
      const updated = [saved, ...notes.filter(note => note.id !== saved.id)].sort((a, b) =>
        b.note_date.slice(0, 10).localeCompare(a.note_date.slice(0, 10)) || (b.created_at ?? '').localeCompare(a.created_at ?? ''));
      queryClient.setQueryData(['case-notes'], updated);
      void queryClient.invalidateQueries({ queryKey: ['case-notes'] });
      restoreFilters(updated);
      setEditor(undefined);
      setReadingId(saved.id);
      setNotice('Case note saved.');
      if (reading) requestAnimationFrame(() => editButton.current?.focus());
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/case-notes/${id}`),
    onSuccess: (_, id) => {
      const updated = notes.filter(note => note.id !== id);
      queryClient.setQueryData(['case-notes'], updated);
      void queryClient.invalidateQueries({ queryKey: ['case-notes'] });
      restoreFilters(updated);
      setNotice('Case note deleted.');
      closeReader();
    },
  });
  const askToClose = () => {
    if (save.isPending) return;
    if (isDirty) setConfirmation('discard');
    else closeEditor();
  };
  useDraftNavigationWarning(editor && (isDirty || save.isPending) ? discardMessage : null,
    closeEditor, undefined, undefined, discardLabels, save.isPending);

  const startEditor = (note?: CaseNote) => {
    save.reset();
    setNotice('');
    reset({
      note_date: note?.note_date.slice(0, 10) ?? today, title: note?.title ?? '', note_type: note?.note_type ?? '',
      content: note?.content ?? '', tags: note?.tags?.join(', ') ?? '',
    });
    setEditor({ id: note?.id });
  };
  const errorMessage = (error: unknown, fallback: string) => {
    const message = isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : null;
    return typeof message === 'string' && message.trim() ? message : fallback;
  };

  return <section className="immigration-case-notes" aria-labelledby={`${filterId}-heading`}>
    <div className="immigration-note-toolbar">
      <div><h2 id={`${filterId}-heading`}>Case Notes</h2><p className="deadline-meta">Find advice, calls, and case updates.</p></div>
      <button ref={addButton} type="button" className="btn-primary" aria-haspopup="dialog" disabled={loading || !!readError}
        onClick={() => { readerTrigger.current = null; startEditor(); }}>Add Note</button>
    </div>
    {readError}
    {notice && <p role="status">{notice}</p>}
    {loading ? <LoadingSpinner message="Loading case notes..." size="large" /> : <section className="immigration-document-controls" aria-labelledby={`${filterId}-archive`}>
      <div className="immigration-note-toolbar">
        <h3 id={`${filterId}-archive`}>Note archive</h3>
        <div className="immigration-note-actions" role="group" aria-label="Note layout">
          {(['list', 'grid'] as const).map(value => <button key={value} type="button" aria-pressed={layout === value}
            className={layout === value ? 'btn-primary' : 'btn-secondary'}
            onClick={() => { setLayout(value); writeLocalWorkspace(layoutKey, value); }}>{value === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>
      <div className="immigration-document-filters immigration-note-filters">
        <label htmlFor={`${filterId}-search`}>Search notes<input ref={searchField} id={`${filterId}-search`} type="search" value={search}
          placeholder="Title, note text, or tag" onChange={event => setSearch(event.target.value)} /></label>
        <HistoryYearPicker label="Year" />
        <div className="immigration-note-filter"><label htmlFor={`${filterId}-type`}>Note type</label>
          <select id={`${filterId}-type`} value={type} onChange={event => setType(event.target.value)}>
          <option value="">All types</option>{types.map(value => <option key={value}>{value}</option>)}
        </select></div>
        <div className="immigration-note-filter"><label htmlFor={`${filterId}-tag`}>Tag</label>
          <select id={`${filterId}-tag`} value={tag} onChange={event => setTag(event.target.value)}>
          <option value="">All tags</option>{tags.map(value => <option key={value}>{value}</option>)}
        </select></div>
      </div>
      <div className="immigration-note-toolbar"><p className="deadline-meta" role="status">{shown.length} of {notes.length} {notes.length === 1 ? 'note' : 'notes'}</p>
        {filtered && <button type="button" className="btn-secondary" onClick={clearFilters}>Clear filters</button>}</div>
      {shown.length > 0 ? <ul className="notes-list immigration-note-results" data-layout={layout} role="list">
        {shown.map(note => <li key={note.id} className="note-card immigration-note-card">
          <h4>{noteTitle(note)}</h4><NoteMetadata note={note} calendarLabel={calendarLabel} />
          <p className="immigration-note-excerpt">{note.content.length > 180 ? `${note.content.slice(0, 180).trimEnd()}…` : note.content}</p>
          <NoteTags tags={note.tags} />
          <div><button type="button" className="btn-secondary" aria-haspopup="dialog" aria-label={`Read note: ${noteTitle(note)}`}
            onClick={event => { readerTrigger.current = event.currentTarget; remove.reset(); setReadingId(note.id); }}>Read note</button></div>
        </li>)}
      </ul> : !readError && !editor && <EmptyState compact title={filtered ? 'No matching notes' : 'No case notes yet'}
        message={filtered ? 'Try another search or clear the filters.' : 'Keep track of advice, calls, or case updates.'} />}
    </section>}

    {reading && <NoteDialog title={noteTitle(reading)} close={() => { if (!remove.isPending) closeReader(); }} focusTitle>
      <NoteMetadata note={reading} calendarLabel={calendarLabel} />
      <p className="immigration-note-body">{reading.content}</p>
      <NoteTags tags={reading.tags} />
      {remove.isError && <ErrorMessage message={errorMessage(remove.error, 'Failed to delete case note')} />}
      <div className="immigration-note-toolbar">
        <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={closeReader}>Close note</button>
        <div className="immigration-note-actions">
          <button ref={editButton} type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => startEditor(reading)}>Edit note</button>
          <button type="button" className="btn-danger" disabled={remove.isPending} onClick={() => setConfirmation('delete')}>
            {remove.isPending ? 'Deleting…' : 'Delete note'}
          </button>
        </div>
      </div>
    </NoteDialog>}
    {editor && <NoteDialog title={editor.id ? 'Edit Case Note' : 'Add Case Note'} close={askToClose}>
      <form className="immigration-form" onSubmit={handleSubmit(fields => save.mutate(fields))} aria-busy={save.isPending}>
        {save.isError && <ErrorMessage message={errorMessage(save.error, 'Failed to save case note')} />}
        <fieldset disabled={save.isPending}>
          <div className="form-group"><label htmlFor={`${formId}-title`}>Title</label>
            <input id={`${formId}-title`} type="text" autoFocus {...register('title')} /></div>
          <div className="status-form-grid">
            <div className="form-group"><label htmlFor={`${formId}-date`}>Note date *</label>
              <input id={`${formId}-date`} type="date" required {...register('note_date', { required: true })} /></div>
            <div className="form-group"><label htmlFor={`${formId}-type`}>Note type</label>
              <input id={`${formId}-type`} placeholder="e.g., Phone call" {...register('note_type')} /></div>
          </div>
          <div className="form-group"><label htmlFor={`${formId}-content`}>Content *</label>
            <textarea id={`${formId}-content`} rows={6} required aria-invalid={!!errors.content}
              aria-describedby={errors.content ? `${formId}-content-error` : undefined}
              {...register('content', { validate: value => !!value.trim() || 'Enter some note content.' })} />
            {errors.content && <p id={`${formId}-content-error`} role="alert">{errors.content.message}</p>}
          </div>
          <div className="form-group"><label htmlFor={`${formId}-tags`}>Tags (comma-separated)</label>
            <input id={`${formId}-tags`} {...register('tags')} /></div>
          <div className="immigration-note-actions">
            <button type="submit" className="btn-primary">{save.isPending ? 'Saving…' : 'Save note'}</button>
            <button type="button" className="btn-secondary" onClick={askToClose}>Cancel</button>
          </div>
        </fieldset>
      </form>
    </NoteDialog>}
    {confirmation === 'discard' && <ConfirmationDialog title="Unsaved changes" consequence={discardMessage}
      cancelLabel={discardLabels.cancel} confirmLabel={discardLabels.confirm}
      onCancel={() => setConfirmation(undefined)} onConfirm={() => { setConfirmation(undefined); closeEditor(); }} />}
    {confirmation === 'delete' && reading && <ConfirmationDialog title="Delete case note?"
      consequence={`“${noteTitle(reading)}” will be permanently deleted.`} cancelLabel="Keep note" confirmLabel="Delete note"
      onCancel={() => setConfirmation(undefined)} onConfirm={() => { setConfirmation(undefined); remove.mutate(reading.id); }} />}
  </section>;
}
