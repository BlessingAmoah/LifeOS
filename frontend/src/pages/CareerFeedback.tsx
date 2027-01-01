import { useEffect, useRef, useState, type RefObject } from 'react';
import { format, parseISO } from 'date-fns';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import HistoryYearPicker from '../components/HistoryYearPicker';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { CareerGoalChip, CareerGoalSelect } from '../components/CareerGoalLink';
import api from '../services/api';
import { fetchHistory, isInHistoryYear } from '../utils/history';
import './CareerFeedback.css';

const types = { general: 'General', performance: 'Performance review', strength: 'Strength', improvement: 'Improvement', career: 'Career' } as const;
type FeedbackType = keyof typeof types;
type FeedbackNote = { id: string; source: string; feedback_type: FeedbackType | null; content: string; received_date: string;
  action_items: string[] | null; tags: string[] | null; career_goal_id?: string | null; created_at: string };
type FeedbackForm = { source: string; feedback_type: FeedbackType; content: string; received_date: string; action_items: string; tags: string;
  career_goal_id: string };
type FeedbackPatch = Partial<Omit<FeedbackForm, 'action_items' | 'tags' | 'career_goal_id'>
  & { action_items: string[]; tags: string[]; career_goal_id: string | null }>;
type QuickFilter = '' | 'actions' | 'strength';
const queryKey = (year: number | null) => ['feedback-notes', year] as const;
const headingId = (id: string) => `feedback-title-${id}`;
const actionsId = (id: string) => `feedback-actions-${id}`;
const dateOnly = (value: string) => value.slice(0, 10);
const typeOptions = Object.entries(types).map(([id, label]) => <option key={id} value={id}>{label}</option>);
const newest = (a: FeedbackNote, b: FeedbackNote) => dateOnly(b.received_date).localeCompare(dateOnly(a.received_date)) ||
  (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id);

export function useCareerFeedback(year: number | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKey(year),
    queryFn: ({ signal }) => fetchHistory<FeedbackNote>('/feedback-notes', year, signal, { paginateAll: true }),
    enabled,
  });
}

function FeedbackEditor({ row, today, busy, error, onSave, onClose }: {
  row: FeedbackNote | null; today: string; busy: boolean; error: boolean; onSave: (patch: FeedbackPatch) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const initial: FeedbackForm = { source: row?.source ?? '', feedback_type: row?.feedback_type ?? 'general',
    content: row?.content ?? '', received_date: row ? dateOnly(row.received_date) : today,
    action_items: row?.action_items?.join('\n') ?? '', tags: row?.tags?.join(', ') ?? '', career_goal_id: row?.career_goal_id ?? '' };
  const { register, handleSubmit, setFocus, formState: { errors } } = useForm<FeedbackForm>({ defaultValues: initial });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    setFocus('source');
    return () => element?.close();
  }, [setFocus]);
  return <dialog ref={dialog} className="detail-panel detail-panel-centered career-feedback-dialog" aria-labelledby="feedback-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="detail-panel-heading"><h2 id="feedback-editor-title">{row ? 'Edit feedback' : 'Add feedback'}</h2></header>
    <div className="detail-panel-content">
      <form className="career-feedback-stack" onSubmit={handleSubmit(data => {
        const parts = (value: string, separator: string | RegExp) => value.split(separator).map(entry => entry.trim()).filter(Boolean);
        const patch: FeedbackPatch = { ...data, source: data.source.trim(), content: data.content.trim(),
          action_items: parts(data.action_items, /\r?\n/), tags: [...new Set(parts(data.tags, ','))], career_goal_id: data.career_goal_id || null };
        onSave(row ? Object.fromEntries((Object.keys(data) as (keyof FeedbackForm)[])
          .filter(key => data[key] !== initial[key]).map(key => [key, patch[key]])) : patch);
      })}>
        <fieldset className="career-feedback-stack career-feedback-fields" disabled={busy}>
          <div className="career-feedback-metadata">
            <label>Source *<input required maxLength={255} placeholder="e.g., Engineering manager"
              aria-invalid={!!errors.source} aria-describedby={errors.source ? 'feedback-source-error' : undefined}
              {...register('source', { validate: value => !!value.trim() || 'Enter a source.' })} />
              {errors.source && <span id="feedback-source-error" role="alert">{errors.source.message}</span>}
            </label>
            <label>Type<select aria-label="Type" {...register('feedback_type')}>{typeOptions}</select></label>
            <label>Received date<input required type="date" {...register('received_date')} /></label>
          </div>
          <label>Feedback *<textarea required rows={4} aria-invalid={!!errors.content}
            aria-describedby={errors.content ? 'feedback-content-error' : undefined}
            {...register('content', { validate: value => !!value.trim() || 'Enter the feedback.' })} />
            {errors.content && <span id="feedback-content-error" role="alert">{errors.content.message}</span>}
          </label>
          <label>Action items, one per line<textarea rows={3} {...register('action_items')} /></label>
          <label>Tags, comma-separated<input placeholder="e.g., communication, leadership" {...register('tags')} /></label>
          <CareerGoalSelect current={row?.career_goal_id} {...register('career_goal_id')} />
        </fieldset>
        {error && <ErrorMessage message="Could not save your feedback. Your changes are still here." />}
        <div className="career-feedback-options">
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save feedback'}</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  </dialog>;
}

export default function CareerFeedback({ library, year, linkedId, adding, addButton, onCloseAdd }: {
  library: UseQueryResult<FeedbackNote[]>; year: number | null; linkedId: string | null; adding: boolean;
  addButton: RefObject<HTMLButtonElement | null>; onCloseAdd: () => void;
}) {
  const account = useAuthStore(state => state.user?.id);
  const layoutKey = account ? `lifeos-career-feedback-layout:${account}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [quick, setQuick] = useState<QuickFilter>('');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [sort, setSort] = useState('newest');
  const [editing, setEditing] = useState<FeedbackNote | null>(null);
  const [deleting, setDeleting] = useState<FeedbackNote | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusedLink = useRef<string | null>(null);
  const scope = useHistoryYear();
  const today = useLocalCalendarDate();
  const cache = useQueryClient();
  const rows = library.data;
  const editorOpen = adding || !!editing;
  const allTags = [...new Set((rows ?? []).flatMap(row => row.tags ?? []))].sort((a, b) => a.localeCompare(b));
  const text = search.trim().toLocaleLowerCase();
  const matches = (row: FeedbackNote) => (quick !== 'actions' || !!row.action_items?.length) &&
    (quick !== 'strength' || row.feedback_type === 'strength') && (!type || type === (row.feedback_type ?? 'general')) &&
    (!tag || row.tags?.includes(tag)) &&
    [row.source, row.content, ...(row.tags ?? []), ...(row.action_items ?? [])].some(value => value.toLocaleLowerCase().includes(text));
  const shown = (rows ?? []).filter(matches).sort((a, b) => sort === 'oldest' ? newest(b, a)
    : sort === 'source' ? a.source.localeCompare(b.source) || newest(a, b) : newest(a, b));
  const clear = (mode: QuickFilter = '') => { setQuick(mode); setSearch(''); setType(''); setTag(''); };
  const dismiss = () => { if (adding) onCloseAdd(); setEditing(null); };
  const updateLibrary = (id: string, saved?: FeedbackNote) => {
    for (const [key, notes] of cache.getQueriesData<FeedbackNote[]>({ queryKey: ['feedback-notes'] })) if (notes) {
      const remaining = notes.filter(row => row.id !== id);
      const filterYear = key[1];
      cache.setQueryData(key, saved && isInHistoryYear(typeof filterYear === 'number' ? filterYear : null, saved.received_date)
        ? [saved, ...remaining] : remaining);
    }
    void cache.invalidateQueries({ queryKey: ['feedback-notes'] });
  };
  const save = useMutation({
    mutationFn: async (patch: FeedbackPatch) => (editing
      ? await api.put<FeedbackNote>(`/feedback-notes/${editing.id}`, patch)
      : await api.post<FeedbackNote>('/feedback-notes', patch)).data,
    onSuccess: saved => {
      updateLibrary(saved.id, saved);
      if (!editing) clear();
      const visible = isInHistoryYear(year, saved.received_date) && (!editing || matches(saved));
      setNotice(`Feedback ${editing ? 'updated' : 'added'}.${visible ? '' : ' This note is outside the current filters.'}`);
      setFocus(headingId(saved.id)); dismiss();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/feedback-notes/${id}`),
    onSuccess: (_, id) => { updateLibrary(id); setNotice('Feedback deleted.'); setFocus('heading'); },
    onError: (_, id) => setFocus(actionsId(id)),
  });
  const closeEditor = () => {
    setFocus(editing ? actionsId(editing.id) : 'add');
    save.reset(); dismiss();
  };
  useEffect(() => {
    if (!focus || editorOpen || deleting) return;
    const target = focus === 'add' ? addButton.current : document.getElementById(focus);
    (target ?? heading.current)?.focus(); setFocus(null);
  }, [addButton, focus, editorOpen, deleting]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || editorOpen || !rows?.some(row => row.id === linkedId)) return;
    const target = document.getElementById(headingId(linkedId));
    if (!target) { setQuick(''); setSearch(''); setTag(''); setType(''); return; }
    focusedLink.current = linkedId;
    target.focus();
  }, [linkedId, rows, editorOpen, quick, text, tag, type]);

  const quickViews: [QuickFilter, string, number][] = [
    ['', 'All feedback', rows?.length ?? 0],
    ['actions', 'With action items', rows?.filter(row => row.action_items?.length).length ?? 0],
    ['strength', 'Strengths', rows?.filter(row => row.feedback_type === 'strength').length ?? 0],
  ];
  return <>
    {!!rows?.length && <section className="career-feedback-panel" aria-labelledby="feedback-summary">
      <h2 id="feedback-summary">Feedback at a glance</h2>
      <div className="career-feedback-summary" role="group" aria-label="Quick filters">
        {quickViews.map(([value, name, count]) => <button key={value} type="button" className="btn-secondary"
          aria-pressed={quick === value && (!!value || !(text || type || tag))} onClick={() => { clear(value); heading.current?.focus(); }}>
          <strong>{count}</strong><span>{name}</span>
        </button>)}
      </div>
    </section>}
    <section className="career-feedback-panel" aria-labelledby="feedback-library">
      <div className="career-feedback-bar"><h2 id="feedback-library" ref={heading} tabIndex={-1}>Feedback library</h2>
        {!!rows?.length && <div className="career-feedback-options" role="group" aria-label="Feedback layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
            onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>}
      </div>
      <div className="career-feedback-filters">
        {!!rows?.length && <>
          <label>Search feedback<input ref={input} type="search" value={search} placeholder="Source, feedback, action item, or tag"
            onChange={event => setSearch(event.target.value)} /></label>
          <label>Type<select aria-label="Type" value={type} onChange={event => setType(event.target.value)}>
            <option value="">All types</option>{typeOptions}
          </select></label>
          <label>Tag<select aria-label="Tag" value={tag} onChange={event => setTag(event.target.value)}>
            <option value="">All tags</option>{tag && !allTags.includes(tag) && <option value={tag}>{tag}</option>}
            {allTags.map(value => <option key={value}>{value}</option>)}
          </select></label>
        </>}
        <HistoryYearPicker />
        {!!rows?.length && <label>Sort by<select aria-label="Sort by" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="source">Source A–Z</option>
        </select></label>}
      </div>
      {library.isPending && <LoadingSpinner message="Loading feedback notes…" />}
      {library.isError && <ErrorMessage
        message={rows ? 'Could not refresh feedback notes. Showing previously loaded records.' : 'Could not load feedback notes.'}
        onRetry={() => void library.refetch()} retrying={library.isFetching} />}
      {rows?.length === 0 && !editorOpen && <EmptyState compact title="No feedback notes yet"
        message={year ? `No feedback was recorded in ${year}. Choose another year or add a note.` : 'Record feedback and any actions you want to follow up on.'} />}
      {!!rows?.length && <>
        <div className="career-feedback-bar">
          <p role="status">{shown.length ? `${shown.length} of ${rows.length} ${rows.length === 1 ? 'note' : 'notes'}` : 'No feedback matches these filters.'}</p>
          {(quick || text || type || tag || year) && <button type="button" className="btn-secondary" onClick={() => {
            clear(); if (year) scope?.selectYear(null); (input.current ?? heading.current)?.focus();
          }}>Clear filters</button>}
        </div>
        <ul className="career-feedback-list" data-layout={layout} role="list">
          {shown.map(row => <li key={row.id} className="feedback-card career-feedback-stack" data-type={row.feedback_type}>
            <div className="feedback-header">
              <h3 id={headingId(row.id)} tabIndex={-1}>{row.source}</h3>
              <CardActions name={row.source} triggerId={actionsId(row.id)}>{close => <>
                <button type="button" className="btn-secondary" onClick={() => {
                  close(); save.reset(); setNotice(''); setEditing(row);
                }}>Edit feedback</button>
                <button type="button" className="btn-secondary career-delete" disabled={remove.isPending} onClick={() => {
                  close(); remove.reset(); setNotice(''); setDeleting(row);
                }}>Delete feedback</button>
              </>}</CardActions>
            </div>
            <div className="career-feedback-options">
              <span className="career-feedback-badge">{types[row.feedback_type ?? 'general'] ?? row.feedback_type}</span>
              <time dateTime={dateOnly(row.received_date)}>{format(parseISO(dateOnly(row.received_date)), 'PP')}</time>
              {!!row.action_items?.length && <span>{row.action_items.length} {row.action_items.length === 1 ? 'action item' : 'action items'}</span>}
              <CareerGoalChip id={row.career_goal_id} />
            </div>
            {!!row.tags?.length && <div className="career-feedback-options">
              {[...new Set(row.tags)].map(value => <button key={value} type="button" className="btn-secondary"
                onClick={() => { clear(); setTag(value); heading.current?.focus(); }}>{value}</button>)}
            </div>}
            <details>
              <summary>Read feedback</summary>
              <div className="career-feedback-details career-feedback-stack">
                <p>{row.content}</p>
                {!!row.action_items?.length && <div><strong>Action items</strong>
                  <ul>{row.action_items.map((value, index) => <li key={index}>{value}</li>)}</ul>
                </div>}
              </div>
            </details>
          </li>)}
        </ul>
      </>}
      {linkedId && library.isSuccess && !rows?.some(row => row.id === linkedId) && <p role="status">The linked note isn’t available in this year.</p>}
      {notice && <p role="status">{notice}</p>}
      {remove.isError && <ErrorMessage message="Could not delete the feedback note." />}
    </section>
    {editorOpen && <FeedbackEditor row={editing} today={today} busy={save.isPending} error={save.isError}
      onClose={closeEditor} onSave={patch => { if (Object.keys(patch).length) save.mutate(patch); else closeEditor(); }} />}
    {deleting && <ConfirmationDialog title="Delete feedback?" consequence={`The note from “${deleting.source}” will be permanently deleted.`}
      confirmLabel="Delete feedback" onCancel={() => { setFocus(actionsId(deleting.id)); setDeleting(null); }}
      onConfirm={() => { remove.mutate(deleting.id); setDeleting(null); }} />}
  </>;
}
