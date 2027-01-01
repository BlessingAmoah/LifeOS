import { useEffect, useRef, useState, type RefObject } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { useForm } from 'react-hook-form';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { CareerGoalChip, CareerGoalSelect } from '../components/CareerGoalLink';
import api from '../services/api';
import { fetchHistory, isInHistoryYear } from '../utils/history';
import './CareerMilestones.css';

const types = {
  promotion: 'Promotion', role_change: 'Role change', skill_achievement: 'Skill achievement',
  certification: 'Certification', project_completion: 'Project completion', recognition: 'Recognition', other: 'Other',
} as const;
const typeOptions = Object.entries(types).map(([type, label]) => <option key={type} value={type}>{label}</option>);
const layouts = { timeline: 'Timeline', list: 'List', grid: 'Grid' } as const;
type Layout = keyof typeof layouts;
type MilestoneType = keyof typeof types;
type MilestoneForm = {
  title: string; milestone_type: MilestoneType; achieved_date: string;
  description: string; impact: string; skills_gained: string; recognition: string; career_goal_id: string;
};
type Milestone = Pick<MilestoneForm, 'title' | 'milestone_type' | 'achieved_date'> & {
  id: string; description: string | null; impact: string | null; skills_gained: string[] | null; recognition: string | null;
  career_goal_id?: string | null;
};
type MilestonePatch = Partial<Omit<MilestoneForm, 'skills_gained' | 'career_goal_id'> & { skills_gained: string[]; career_goal_id: string | null }>;

const key = ['career-milestones'] as const;
export const careerMilestonesQuery = (year: number | null) => queryOptions({
  queryKey: [...key, year],
  queryFn: ({ signal }) => fetchHistory<Milestone>('/career-milestones', year, signal, { paginateAll: true }),
});
const allMilestones = careerMilestonesQuery(null);
const titleId = (id: string) => `career-milestone-title-${id}`;
const actionId = (id: string) => `career-milestone-actions-${id}`;
const match = (milestone: Milestone, query: string, type: MilestoneType | '', year: number | null) =>
  (!type || milestone.milestone_type === type) && isInHistoryYear(year, milestone.achieved_date) &&
  [milestone.title, milestone.description, milestone.impact, milestone.recognition, ...(milestone.skills_gained ?? [])]
    .some(value => value?.toLocaleLowerCase().includes(query));

function MilestoneEditor({ milestone, today, busy, error, onSubmit, onCancel }: {
  milestone: Milestone | null; today: string; busy: boolean; error: boolean;
  onSubmit: (data: MilestonePatch) => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const firstField = useRef<HTMLInputElement | null>(null);
  const { register, handleSubmit, formState: { errors, dirtyFields } } = useForm<MilestoneForm>({
    defaultValues: {
      title: milestone?.title ?? '', milestone_type: milestone?.milestone_type ?? 'other',
      achieved_date: milestone?.achieved_date.slice(0, 10) ?? today, description: milestone?.description ?? '',
      impact: milestone?.impact ?? '', skills_gained: milestone?.skills_gained?.join('\n') ?? '', recognition: milestone?.recognition ?? '',
      career_goal_id: milestone?.career_goal_id ?? '',
    },
  });
  const titleField = register('title', { validate: value => Boolean(value.trim()) || 'Enter a milestone title.' });
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    firstField.current?.focus();
    return () => panel?.close();
  }, []);

  return <dialog ref={dialog} className="detail-panel detail-panel-centered career-milestone-dialog" aria-labelledby="career-milestone-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <header className="detail-panel-heading"><h2 id="career-milestone-editor-title">{milestone ? 'Edit milestone' : 'Add milestone'}</h2></header>
    <form className="detail-panel-content" onSubmit={handleSubmit(data => {
      const fields = { ...data, title: data.title.trim(), skills_gained: data.skills_gained.split(/\r?\n/).map(skill => skill.trim()).filter(Boolean),
        career_goal_id: data.career_goal_id || null };
      onSubmit(milestone ? Object.fromEntries(Object.entries(fields).filter(([field]) => dirtyFields[field as keyof MilestoneForm])) : fields);
    })}>
      <fieldset className="career-milestone-fields" disabled={busy}>
        <label>Milestone title * <input required maxLength={255} aria-invalid={Boolean(errors.title)}
          aria-describedby={errors.title ? 'career-milestone-title-error' : undefined} {...titleField}
          ref={node => { titleField.ref(node); firstField.current = node; }} /></label>
        {errors.title && <p id="career-milestone-title-error" role="alert">{errors.title.message}</p>}
        <div className="career-milestone-field-grid">
          <label><span id="career-milestone-type-edit-label">Type</span>
            <select aria-labelledby="career-milestone-type-edit-label" {...register('milestone_type')}>{typeOptions}</select>
          </label>
          <label>Date achieved * <input type="date" required {...register('achieved_date', { required: true })} /></label>
        </div>
        <label>Description <textarea rows={2} {...register('description')} /></label>
        <label>Impact <textarea rows={2} placeholder="What changed because of this work?" {...register('impact')} /></label>
        <label>Skills gained <textarea rows={2} placeholder="One skill per line" {...register('skills_gained')} /></label>
        <label>Recognition <textarea rows={2} {...register('recognition')} /></label>
        <CareerGoalSelect current={milestone?.career_goal_id} {...register('career_goal_id')} />
      </fieldset>
      {error && <ErrorMessage message="Could not save your milestone. Your changes are still here." />}
      <div className="career-milestone-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save milestone'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

function MilestoneCard({ milestone, layout, busy, onEdit, onDelete }: {
  milestone: Milestone; layout: Layout; busy: boolean; onEdit: () => void; onDelete: () => void;
}) {
  const Heading = layout === 'timeline' ? 'h4' : 'h3';
  const date = milestone.achieved_date.slice(0, 10);
  const skills = milestone.skills_gained ?? [];
  const showImpact = milestone.impact && layout !== 'list';
  return <li className="milestone-card">
    <div className="milestone-header">
      <div className="career-milestone-identity">
        <Heading id={titleId(milestone.id)} tabIndex={-1}>{milestone.title}</Heading>
        <div className="career-milestone-options">
          <span className="career-milestone-badge">{types[milestone.milestone_type]}</span>
          <time className="career-milestone-muted" dateTime={date}>{format(parseISO(date), 'PP')}</time>
          <CareerGoalChip id={milestone.career_goal_id} />
        </div>
      </div>
      <CardActions name={milestone.title} triggerId={actionId(milestone.id)}>{close => <>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { close(); onEdit(); }}>Edit milestone</button>
        <button type="button" className="btn-secondary career-delete" disabled={busy} onClick={() => { close(); onDelete(); }}>Delete milestone</button>
      </>}</CardActions>
    </div>
    {showImpact && <p className="career-milestone-copy"><strong>Impact:</strong> {milestone.impact}</p>}
    {(milestone.description || (!showImpact && milestone.impact) || milestone.recognition || skills.length > 0) && <details>
      <summary>Milestone details</summary>
      {milestone.description && <p className="career-milestone-copy"><strong>Description:</strong> {milestone.description}</p>}
      {!showImpact && milestone.impact && <p className="career-milestone-copy"><strong>Impact:</strong> {milestone.impact}</p>}
      {milestone.recognition && <p className="career-milestone-copy"><strong>Recognition:</strong> {milestone.recognition}</p>}
      {skills.length > 0 && <div>
        <strong>Skills gained</strong>
        <ul className="career-milestone-skills" role="list" aria-label="Skills gained">
          {skills.map((skill, index) => <li key={`${skill}-${index}`}>{skill}</li>)}
        </ul>
      </div>}
    </details>}
  </li>;
}

export default function CareerMilestones({ linkedId, adding, onCloseAdd, addButton }: {
  linkedId: string | null; adding: boolean; onCloseAdd: () => void; addButton: RefObject<HTMLButtonElement | null>;
}) {
  const account = useAuthStore(state => state.user?.id);
  const layoutKey = account ? `lifeos-career-milestone-layout:${account}` : null;
  const [layout, setLayout] = useState<Layout>(() => {
    const saved = readLocalWorkspace<string>(layoutKey, 'timeline');
    return saved === 'grid' || saved === 'list' ? saved : 'timeline';
  });
  const [type, setType] = useState<MilestoneType | ''>('');
  const [search, setSearch] = useState('');
  const [oldest, setOldest] = useState(false);
  const [editing, setEditing] = useState<Milestone | null>(null);
  const [confirm, setConfirm] = useState<Milestone | null>(null);
  const [message, setMessage] = useState('');
  const [focusAfter, setFocusAfter] = useState<string | null>(null);
  const focusedLink = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const today = useLocalCalendarDate();
  const scope = useHistoryYear();
  const year = scope?.year ?? null;
  const cache = useQueryClient();
  const milestones = useQuery(allMilestones);
  const data = milestones.data;
  const query = search.trim().toLocaleLowerCase();
  const years = [...new Set([Number(today.slice(0, 4)), ...(year === null ? [] : [year]),
    ...(data ?? []).map(item => Number(item.achieved_date.slice(0, 4)))])].sort((a, b) => b - a);
  const filtered = (data ?? []).filter(item => match(item, query, type, year)).sort((a, b) =>
    (oldest ? 1 : -1) * a.achieved_date.slice(0, 10).localeCompare(b.achieved_date.slice(0, 10)) ||
    a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const yearGroups = new Map<string, Milestone[]>();
  if (layout === 'timeline') for (const milestone of filtered) {
    const groupYear = milestone.achieved_date.slice(0, 4);
    const group = yearGroups.get(groupYear);
    if (group) group.push(milestone);
    else yearGroups.set(groupYear, [milestone]);
  }
  const clearFilters = () => { setType(''); setSearch(''); if (year !== null) scope?.selectYear(null); };
  const dismiss = () => { if (adding) onCloseAdd(); else setEditing(null); };

  const save = useMutation({
    mutationFn: async ({ id, data: patch }: { id?: string; data: MilestonePatch }) => id
      ? (await api.put<Milestone>(`/career-milestones/${id}`, patch)).data
      : (await api.post<Milestone>('/career-milestones', patch)).data,
    onSuccess: saved => {
      cache.setQueryData<Milestone[]>(allMilestones.queryKey, previous => previous?.some(item => item.id === saved.id)
        ? previous.map(item => item.id === saved.id ? saved : item) : [saved, ...(previous ?? [])]);
      void cache.invalidateQueries({ queryKey: key });
      if (adding) clearFilters();
      const outside = !adding && !match(saved, query, type, year);
      setMessage(adding ? 'Milestone added.' : `Milestone saved.${outside ? ' The milestone is outside the current filters.' : ''}`);
      setFocusAfter(actionId(saved.id));
      dismiss();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/career-milestones/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<Milestone[]>(allMilestones.queryKey, previous => previous?.filter(item => item.id !== id));
      void cache.invalidateQueries({ queryKey: key });
      setMessage('Milestone deleted.');
      setFocusAfter('heading');
    },
    onError: (_, id) => setFocusAfter(actionId(id)),
  });
  const busy = save.isPending || remove.isPending;
  const resetFeedback = () => { setMessage(''); save.reset(); remove.reset(); };
  const closeEditor = () => {
    setFocusAfter(editing ? actionId(editing.id) : 'add');
    save.reset();
    dismiss();
  };
  useEffect(() => {
    if (adding || editing || confirm || !focusAfter) return;
    const target = focusAfter === 'add' ? addButton.current : document.getElementById(focusAfter);
    (target ?? heading.current)?.focus();
    setFocusAfter(null);
  }, [adding, editing, confirm, focusAfter, addButton]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || adding || editing || confirm) return;
    const linked = data?.find(item => item.id === linkedId);
    if (!linked) return;
    if (!isInHistoryYear(year, linked.achieved_date)) { scope?.selectYear(null); return; }
    if (!match(linked, query, type, year)) { setSearch(''); setType(''); return; }
    const target = document.getElementById(titleId(linkedId));
    if (target) { target.focus(); focusedLink.current = linkedId; }
  }, [linkedId, data, adding, editing, confirm, year, scope, query, type]);

  const renderList = (items: Milestone[]) => <ul role="list" className={layout === 'list' ? 'milestones-list' : `milestones-list milestones-${layout}`}>
    {items.map(item => <MilestoneCard key={item.id} milestone={item} layout={layout} busy={busy}
      onEdit={() => { resetFeedback(); setEditing(item); }} onDelete={() => { resetFeedback(); setConfirm(item); }} />)}
  </ul>;

  return <section className="career-milestones-panel" aria-labelledby="career-milestones-title">
    <div className="career-milestone-bar">
      <h2 id="career-milestones-title" tabIndex={-1} ref={heading}>Your milestones</h2>
      {!!data?.length && <div className="career-milestone-options" role="group" aria-label="Milestone layout">
        {(Object.keys(layouts) as Layout[]).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
          onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{layouts[mode]}</button>)}
      </div>}
    </div>
    {milestones.isPending && <LoadingSpinner message="Loading milestones..." />}
    {milestones.isError && <ErrorMessage message={data ? 'Could not refresh milestones. Showing previously loaded records.' : 'Could not load milestones.'}
      onRetry={() => void milestones.refetch()} retrying={milestones.isFetching} />}
    <div className="career-milestone-filters">
      {!!data?.length && <>
        <label>Search milestones <input ref={searchInput} type="search" value={search} placeholder="Title, impact, skills, or recognition"
          onChange={event => setSearch(event.target.value)} /></label>
        <label><span id="career-milestone-type-label">Type</span>
          <select aria-labelledby="career-milestone-type-label" value={type} onChange={event => setType(event.target.value as MilestoneType | '')}>
            <option value="">All types</option>{typeOptions}
          </select>
        </label>
      </>}
      <label><span id="career-milestone-year-label">Year</span>
        <select aria-labelledby="career-milestone-year-label" value={year ?? ''}
          onChange={event => scope?.selectYear(event.target.value ? Number(event.target.value) : null)}>
          <option value="">All years</option>{years.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      {!!data?.length && <label><span id="career-milestone-sort-label">Sort by</span>
        <select aria-labelledby="career-milestone-sort-label" value={oldest ? 'oldest' : 'recent'}
          onChange={event => setOldest(event.target.value === 'oldest')}>
          <option value="recent">Newest first</option><option value="oldest">Oldest first</option>
        </select>
      </label>}
    </div>
    {remove.isError && <ErrorMessage message="Could not delete the milestone." />}
    {linkedId && milestones.isSuccess && focusedLink.current !== linkedId && !milestones.data.some(item => item.id === linkedId) &&
      <p role="status">The milestone isn’t available in this list.</p>}
    {data?.length === 0 && <EmptyState compact title="No milestones yet" message="Add an achievement you want to remember." />}
    {!!data?.length && <>
      <p role="status" className="career-milestone-muted">
        Showing {filtered.length} of {data.length} {data.length === 1 ? 'milestone' : 'milestones'}
      </p>
      {!filtered.length ? <div className="career-milestones-empty">
        <p>No milestones match these filters.</p>
        <button type="button" className="btn-secondary" onClick={() => { clearFilters(); searchInput.current?.focus(); }}>Clear filters</button>
      </div> : layout === 'timeline' ? <div className="career-milestone-groups">
        {[...yearGroups].map(([groupYear, items]) => <div key={groupYear} className="career-milestone-group">
          <div className="career-milestone-year"><h3>{groupYear}</h3>
            <span className="career-milestone-muted">{items.length} {items.length === 1 ? 'milestone' : 'milestones'}</span>
          </div>
          {renderList(items)}
        </div>)}
      </div> : renderList(filtered)}
    </>}
    <div role="status">{message}</div>
    {(adding || editing) && <MilestoneEditor milestone={editing} today={today} busy={save.isPending} error={save.isError} onCancel={closeEditor}
      onSubmit={patch => {
        if (busy) return;
        if (!Object.keys(patch).length) { closeEditor(); return; }
        if (adding) { setMessage(''); remove.reset(); }
        save.mutate({ id: editing?.id, data: patch });
      }} />}
    {confirm && <ConfirmationDialog title={`Delete “${confirm.title}”?`} consequence="This permanently removes the milestone and its saved details."
      confirmLabel="Delete milestone" onCancel={() => { setFocusAfter(actionId(confirm.id)); setConfirm(null); }}
      onConfirm={() => { remove.mutate(confirm.id); setConfirm(null); }} />}
  </section>;
}
