import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { useForm } from 'react-hook-form';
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
import './CareerImpact.css';
import CloseButton from '../components/CloseButton';

const types = { project: 'Project', metric: 'Metric', problem_solved: 'Problem solved', achievement: 'Achievement',
  recognition: 'Recognition', other: 'Other' } as const;
type ImpactType = keyof typeof types;
type ImpactNote = { id: string; title: string; impact_type: ImpactType | null; description: string; date_achieved: string;
  metrics: string | null; skills_demonstrated: string[] | null; tags: string[] | null; career_goal_id?: string | null; created_at: string };
type ImpactForm = { title: string; impact_type: ImpactType; description: string; date_achieved: string; metrics: string;
  skills_demonstrated: string; tags: string; career_goal_id: string };
type ImpactPatch = Partial<Omit<ImpactForm, 'skills_demonstrated' | 'tags' | 'career_goal_id'>
  & { skills_demonstrated: string[]; tags: string[]; career_goal_id: string | null }>;
const queryKey = (year: number | null) => ['impact-notes', year] as const;
const headingId = (id: string) => `impact-title-${id}`;
const triggerId = (id: string) => `impact-open-${id}`;
const dateOnly = (value: string) => value.slice(0, 10);
const typeLabel = (row: ImpactNote) => types[row.impact_type ?? 'project'] ?? row.impact_type;
const typeOptions = Object.entries(types).map(([id, label]) => <option key={id} value={id}>{label}</option>);
const newest = (a: ImpactNote, b: ImpactNote) => dateOnly(b.date_achieved).localeCompare(dateOnly(a.date_achieved)) ||
  (b.created_at ?? '').localeCompare(a.created_at ?? '') || a.id.localeCompare(b.id);

export function useCareerImpact(year: number | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKey(year),
    queryFn: ({ signal }) => fetchHistory<ImpactNote>('/impact-notes', year, signal, { paginateAll: true }),
    enabled,
  });
}

function ImpactDate({ value }: { value: string }) {
  const date = dateOnly(value);
  return <time dateTime={date}>{format(parseISO(date), 'PP')}</time>;
}

function ImpactDialog({ title, children, onClose, closeButton = false }: {
  title: string; children: ReactNode; onClose: () => void; closeButton?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-impact-focus]')?.focus();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="detail-panel detail-panel-centered career-impact-dialog" aria-labelledby="impact-dialog-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="detail-panel-heading"><h2 id="impact-dialog-title">{title}</h2>
      {closeButton && <CloseButton onClick={onClose} />}
    </header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}

function ImpactDetails({ row, onClose, onEdit, onDelete, deleting }: {
  row: ImpactNote; onClose: () => void; onEdit: () => void; onDelete: () => void; deleting: boolean;
}) {
  const [drafting, setDrafting] = useState(false);
  const [bullet, setBullet] = useState(() => `- ${row.title.trim()}${row.metrics?.trim() ? ` — ${row.metrics.trim().replace(/\s+/g, ' ')}` : ''}`);
  const [notice, setNotice] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (drafting) input.current?.focus(); }, [drafting]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bullet);
      setNotice('Copied resume bullet.');
    } catch {
      input.current?.focus();
      input.current?.select();
      setNotice('Text selected. Use your device’s Copy command.');
    }
  };
  return <ImpactDialog title={row.title} onClose={onClose} closeButton>
    <div className="career-impact-stack">
      <div className="career-impact-options"><span className="career-impact-badge">{typeLabel(row)}</span><ImpactDate value={row.date_achieved} /></div>
      {row.metrics?.trim() && <div><h3>Measured result</h3><p className="career-impact-result">{row.metrics}</p></div>}
      <div><h3>What you did</h3><p className="career-impact-copy">{row.description}</p></div>
      {!!row.skills_demonstrated?.length && <p><strong>Skills:</strong> {row.skills_demonstrated.join(' · ')}</p>}
      {!!row.tags?.length && <p><strong>Tags:</strong> {row.tags.join(' · ')}</p>}
      <CareerGoalChip id={row.career_goal_id} />
      <div className="career-impact-options">
        <button type="button" className="btn-secondary" aria-expanded={drafting} aria-controls="impact-bullet-draft"
          onClick={() => { setNotice(''); setDrafting(!drafting); }}>Draft a resume bullet</button>
        <button type="button" className="btn-secondary" onClick={onEdit}>Edit note</button>
        <button type="button" className="btn-secondary career-delete" disabled={deleting} onClick={onDelete}>Delete note</button>
      </div>
      <div id="impact-bullet-draft" className="career-impact-stack" hidden={!drafting}>
        <label>Resume bullet draft<textarea ref={input} rows={3} value={bullet} onChange={event => {
          setBullet(event.target.value); setNotice('');
        }} /></label>
        <p>Review the wording and figures before pasting. This does not change your note or add anything to a resume automatically.</p>
        <div className="career-impact-options"><button type="button" className="btn-primary" disabled={!bullet.trim()}
          onClick={() => void copy()}>Copy bullet</button>{notice && <p role="status">{notice}</p>}</div>
      </div>
    </div>
  </ImpactDialog>;
}

function ImpactEditor({ row, today, busy, error, onSave, onClose }: {
  row: ImpactNote | null; today: string; busy: boolean; error: boolean; onSave: (patch: ImpactPatch) => void; onClose: () => void;
}) {
  const initial: ImpactForm = { title: row?.title ?? '', impact_type: row?.impact_type ?? 'project',
    description: row?.description ?? '', date_achieved: row ? dateOnly(row.date_achieved) : today, metrics: row?.metrics ?? '',
    skills_demonstrated: row?.skills_demonstrated?.join(', ') ?? '', tags: row?.tags?.join(', ') ?? '',
    career_goal_id: row?.career_goal_id ?? '' };
  const { register, handleSubmit, formState: { errors } } = useForm<ImpactForm>({ defaultValues: initial });
  return <ImpactDialog title={row ? 'Edit impact note' : 'Add impact note'} onClose={() => { if (!busy) onClose(); }}>
    <form className="career-impact-stack" onSubmit={handleSubmit(data => {
      const parts = (value: string) => [...new Set(value.split(',').map(entry => entry.trim()).filter(Boolean))];
      const patch: ImpactPatch = { ...data, title: data.title.trim(), description: data.description.trim(), metrics: data.metrics.trim(),
        skills_demonstrated: parts(data.skills_demonstrated), tags: parts(data.tags), career_goal_id: data.career_goal_id || null };
      onSave(row ? Object.fromEntries((Object.keys(data) as (keyof ImpactForm)[])
        .filter(key => data[key] !== initial[key]).map(key => [key, patch[key]])) : patch);
    })}>
      <fieldset className="career-impact-fields career-impact-stack" disabled={busy}>
        <label>Title *<input data-impact-focus required maxLength={255} placeholder="e.g., Cut CI build time"
          aria-invalid={!!errors.title} aria-describedby={errors.title ? 'impact-title-error' : undefined}
          {...register('title', { validate: value => !!value.trim() || 'Enter a title.' })} />
          {errors.title && <span id="impact-title-error" role="alert">{errors.title.message}</span>}
        </label>
        <div className="career-impact-metadata">
          <label>Type<select aria-label="Note type" {...register('impact_type')}>{typeOptions}</select></label>
          <label>Date achieved<input required type="date" {...register('date_achieved')} /></label>
        </div>
        <label>What you did *<textarea required rows={4} aria-invalid={!!errors.description}
          aria-describedby={errors.description ? 'impact-description-error' : undefined}
          {...register('description', { validate: value => !!value.trim() || 'Describe what you did.' })} />
          {errors.description && <span id="impact-description-error" role="alert">{errors.description.message}</span>}
        </label>
        <label>Measured result<textarea rows={2} placeholder="e.g., Reduced median build time from 15 to 9 minutes" {...register('metrics')} /></label>
        <label>Skills, comma-separated<input placeholder="e.g., CI/CD, Performance tuning" {...register('skills_demonstrated')} /></label>
        <label>Tags, comma-separated<input placeholder="e.g., Platform, Developer experience" {...register('tags')} /></label>
        <CareerGoalSelect current={row?.career_goal_id} {...register('career_goal_id')} />
      </fieldset>
      {error && <ErrorMessage message="Could not save your impact note. Your changes are still here." />}
      <div className="career-impact-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save impact note'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </ImpactDialog>;
}

export default function CareerImpact({ library, year, linkedId, adding, addButton, onCloseAdd }: {
  library: UseQueryResult<ImpactNote[]>; year: number | null; linkedId: string | null; adding: boolean;
  addButton: RefObject<HTMLButtonElement | null>; onCloseAdd: () => void;
}) {
  const account = useAuthStore(state => state.user?.id);
  const layoutKey = account ? `lifeos-career-impact-layout:${account}` : null;
  const [layout, setLayout] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [measured, setMeasured] = useState(false);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [skill, setSkill] = useState('');
  const [sort, setSort] = useState('newest');
  const [details, setDetails] = useState<ImpactNote | null>(null);
  const [editing, setEditing] = useState<ImpactNote | null>(null);
  const [deleting, setDeleting] = useState<ImpactNote | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const returnTo = useRef('');
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusedLink = useRef<string | null>(null);
  const cache = useQueryClient();
  const scope = useHistoryYear();
  const today = useLocalCalendarDate();
  const rows = library.data;
  const editorOpen = adding || !!editing;
  const allSkills = [...new Set((rows ?? []).flatMap(row => row.skills_demonstrated ?? []))].sort((a, b) => a.localeCompare(b));
  const measuredRows = (rows ?? []).filter(row => row.metrics?.trim());
  const featured = measuredRows.sort(newest)[0];
  const text = search.trim().toLocaleLowerCase();
  const matches = (row: ImpactNote) => (!measured || !!row.metrics?.trim()) &&
    (!type || type === (row.impact_type ?? 'project')) && (!skill || row.skills_demonstrated?.includes(skill)) &&
    [row.title, row.description, row.metrics ?? '', ...(row.skills_demonstrated ?? []), ...(row.tags ?? [])]
      .some(value => value.toLocaleLowerCase().includes(text));
  const shown = (rows ?? []).filter(matches).sort((a, b) => sort === 'oldest' ? newest(b, a)
    : sort === 'title' ? a.title.localeCompare(b.title) || newest(a, b) : newest(a, b));
  const clear = () => { setMeasured(false); setSearch(''); setType(''); setSkill(''); };
  const showDetails = (row: ImpactNote, trigger: string) => { returnTo.current = trigger; setDetails(row); };
  const dismiss = () => { if (adding) onCloseAdd(); setEditing(null); };
  const updateLibrary = (id: string, saved?: ImpactNote) => {
    for (const [key, notes] of cache.getQueriesData<ImpactNote[]>({ queryKey: ['impact-notes'] })) if (notes) {
      const remaining = notes.filter(row => row.id !== id);
      const filterYear = key[1];
      cache.setQueryData(key, saved && isInHistoryYear(typeof filterYear === 'number' ? filterYear : null, saved.date_achieved)
        ? [saved, ...remaining].sort(newest) : remaining);
    }
    void cache.invalidateQueries({ queryKey: ['impact-notes'] });
  };
  const save = useMutation({
    mutationFn: async (patch: ImpactPatch) => (editing
      ? await api.put<ImpactNote>(`/impact-notes/${editing.id}`, patch)
      : await api.post<ImpactNote>('/impact-notes', patch)).data,
    onSuccess: saved => {
      updateLibrary(saved.id, saved);
      if (!editing) clear();
      const visible = isInHistoryYear(year, saved.date_achieved) && (!editing || matches(saved));
      setNotice(`Impact note ${editing ? 'updated' : 'added'}.${visible ? '' : ' This note is outside the current filters.'}`);
      setFocus(headingId(saved.id)); dismiss();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/impact-notes/${id}`),
    onSuccess: (_, id) => { updateLibrary(id); setNotice('Impact note deleted.'); setFocus('heading'); },
    onError: () => setFocus(returnTo.current),
  });
  const closeEditor = () => { setFocus(editing ? returnTo.current : 'add'); save.reset(); dismiss(); };
  useEffect(() => {
    if (!focus || editorOpen || details || deleting) return;
    const target = focus === 'add' ? addButton.current : document.getElementById(focus);
    (target ?? heading.current)?.focus(); setFocus(null);
  }, [addButton, focus, editorOpen, details, deleting]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || editorOpen || details || deleting || !rows?.some(row => row.id === linkedId)) return;
    const target = document.getElementById(headingId(linkedId));
    if (!target) { clear(); return; }
    focusedLink.current = linkedId;
    target.focus();
  }, [linkedId, rows, editorOpen, details, deleting, measured, text, type, skill]);

  return <>
    {featured && <section className="career-impact-panel career-impact-spotlight" aria-labelledby="impact-featured">
      <h2 id="impact-featured">Latest measured result</h2>
      <h3>{featured.title}</h3>
      <p className="career-impact-result">{featured.metrics}</p>
      <div><button id="open-impact-spotlight" type="button" className="btn-secondary" aria-haspopup="dialog"
        onClick={() => showDetails(featured, 'open-impact-spotlight')}>Open measured result</button></div>
    </section>}
    <section className="career-impact-panel" aria-labelledby="impact-library">
      <div className="career-impact-bar"><h2 id="impact-library" ref={heading} tabIndex={-1}>Impact library</h2>
        {!!rows?.length && <div className="career-impact-options" role="group" aria-label="Impact layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
            onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>}
      </div>
      {!!rows?.length && <div className="career-impact-options" role="group" aria-label="Quick filters">
        <button type="button" className="btn-secondary" aria-pressed={!measured} onClick={() => setMeasured(false)}>All notes ({rows.length})</button>
        <button type="button" className="btn-secondary" aria-pressed={measured} onClick={() => setMeasured(true)}>With metrics ({measuredRows.length})</button>
      </div>}
      <div className="career-impact-filters">
        {!!rows?.length && <>
          <label>Search impact notes<input ref={input} type="search" value={search} placeholder="Title, result, skill, or tag"
            onChange={event => setSearch(event.target.value)} /></label>
          <label>Type<select aria-label="Type" value={type} onChange={event => setType(event.target.value)}>
            <option value="">All types</option>{typeOptions}
          </select></label>
          <label>Skill<select aria-label="Skill" value={skill} onChange={event => setSkill(event.target.value)}>
            <option value="">All skills</option>{skill && !allSkills.includes(skill) && <option value={skill}>{skill}</option>}
            {allSkills.map(value => <option key={value}>{value}</option>)}
          </select></label>
        </>}
        <HistoryYearPicker />
        {!!rows?.length && <label>Sort by<select aria-label="Sort by" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title A–Z</option>
        </select></label>}
      </div>
      {library.isPending && <LoadingSpinner message="Loading impact notes…" />}
      {library.isError && <ErrorMessage message={rows?.length ? 'Could not refresh impact notes. Showing previously loaded records.' : 'Could not load impact notes.'}
        onRetry={() => void library.refetch()} retrying={library.isFetching} />}
      {rows?.length === 0 && !library.isError && !editorOpen && <EmptyState compact title="No impact notes yet"
        message={year ? `No impact notes were recorded in ${year}. Choose another year or add a note.` : 'Capture a result or achievement to use in your resume or interviews.'} />}
      {!!rows?.length && <>
        <div className="career-impact-bar">
          <p role="status">{shown.length ? `${shown.length} of ${rows.length} ${rows.length === 1 ? 'note' : 'notes'}` : 'No impact notes match these filters.'}</p>
          {(measured || text || type || skill || year) && <button type="button" className="btn-secondary" onClick={() => {
            clear(); if (year) scope?.selectYear(null); (input.current ?? heading.current)?.focus();
          }}>Clear filters</button>}
        </div>
        <ul className="career-impact-list" data-layout={layout} role="list">
          {shown.map(row => <li key={row.id} className="impact-card career-impact-stack">
            <div className="impact-header"><h3 id={headingId(row.id)} tabIndex={-1}>{row.title}</h3></div>
            <div className="career-impact-options">
              <span className="career-impact-badge">{typeLabel(row)}</span><ImpactDate value={row.date_achieved} />
              <CareerGoalChip id={row.career_goal_id} />
            </div>
            {row.metrics?.trim() ? <p className="career-impact-result">{row.metrics}</p> : <p>No metric recorded</p>}
            {!!row.skills_demonstrated?.length && <p>{row.skills_demonstrated.join(' · ')}</p>}
            <div><button id={triggerId(row.id)} type="button" className="btn-secondary" aria-haspopup="dialog"
              aria-label={`Open impact note: ${row.title}`} onClick={() => showDetails(row, triggerId(row.id))}>Open impact note</button></div>
          </li>)}
        </ul>
      </>}
      {linkedId && library.isSuccess && !rows?.some(row => row.id === linkedId) && <p role="status">The linked note isn’t available in this view.</p>}
      {notice && <p role="status">{notice}</p>}
      {remove.isError && <ErrorMessage message="Could not delete the impact note." />}
    </section>
    {details && <ImpactDetails row={details} deleting={remove.isPending}
      onClose={() => { setDetails(null); setFocus(returnTo.current); }}
      onEdit={() => { save.reset(); setNotice(''); setEditing(details); setDetails(null); }}
      onDelete={() => { remove.reset(); setNotice(''); setDeleting(details); setDetails(null); }} />}
    {editorOpen && <ImpactEditor row={editing} today={today} busy={save.isPending} error={save.isError} onClose={closeEditor}
      onSave={patch => { if (Object.keys(patch).length) save.mutate(patch); else closeEditor(); }} />}
    {deleting && <ConfirmationDialog title="Delete impact note?" consequence={`“${deleting.title}” will be permanently deleted.`}
      confirmLabel="Delete note" onCancel={() => { setDetails(deleting); setDeleting(null); }}
      onConfirm={() => { remove.mutate(deleting.id); setDeleting(null); }} />}
  </>;
}
