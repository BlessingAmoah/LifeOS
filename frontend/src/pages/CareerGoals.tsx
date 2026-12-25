import { useEffect, useRef, useState } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import EmptyState from '../components/EmptyState';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { fetchHistory } from '../utils/history';

const statuses = { all: 'All', active: 'Active', paused: 'Paused', completed: 'Completed', abandoned: 'Abandoned' } as const;
const priorityOrder = { high: 0, medium: 1, low: 2 } as const;
type Filter = keyof typeof statuses;
type Status = Exclude<Filter, 'all'>;
type Sort = 'date' | 'priority' | 'recent';
type Layout = 'list' | 'grid';
type GoalForm = {
  title: string; description: string; target_date: string; status: Status;
  priority: keyof typeof priorityOrder; category: string;
};
type CareerGoal = Omit<GoalForm, 'description' | 'target_date' | 'category'> & {
  id: string; description: string | null; target_date: string | null;
  category: string | null; created_at: string;
};
type GoalPatch = Partial<Omit<GoalForm, 'target_date'> & { target_date: string | null }>;
type Editor = { goal?: CareerGoal };

const careerGoalsKey = ['career-goals'] as const;
export const careerGoalsQuery = queryOptions({
  queryKey: [...careerGoalsKey, 'all'],
  queryFn: ({ signal }) => fetchHistory<CareerGoal>('/career-goals', null, signal, { paginateAll: true }),
});

const titleId = (id: string) => `career-goal-title-${id}`;
const actionId = (id: string) => `career-goal-actions-${id}`;
const dateOnly = (value: string | null | undefined) => value?.slice(0, 10) ?? '';
const matchesSearch = (goal: CareerGoal, query: string) => [goal.title, goal.description, goal.category]
  .some(value => value?.toLocaleLowerCase().includes(query));
const targetOrder = (a: CareerGoal, b: CareerGoal) =>
  (dateOnly(a.target_date) || '9999-12-31').localeCompare(dateOnly(b.target_date) || '9999-12-31');
const byPriority = (a: CareerGoal, b: CareerGoal) => priorityOrder[a.priority] - priorityOrder[b.priority];

function GoalEditor({ editor, busy, error, onSubmit, onCancel }: {
  editor: Editor; busy: boolean; error: boolean; onSubmit: (data: GoalPatch) => void; onCancel: () => void;
}) {
  const { goal } = editor;
  const dialog = useRef<HTMLDialogElement>(null);
  const { register, handleSubmit, formState: { errors, dirtyFields } } = useForm<GoalForm>({
    defaultValues: {
      title: goal?.title ?? '', description: goal?.description ?? '', category: goal?.category ?? '',
      target_date: dateOnly(goal?.target_date), status: goal?.status ?? 'active', priority: goal?.priority ?? 'medium',
    },
  });
  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    panel?.querySelector('input')?.focus();
    return () => panel?.close();
  }, []);

  return <dialog ref={dialog} className="detail-panel detail-panel-centered career-goal-dialog" aria-labelledby="career-goal-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <header className="detail-panel-heading">
      <h2 id="career-goal-editor-title">{goal ? 'Edit career goal' : 'New Career Goal'}</h2>
    </header>
    <form className="detail-panel-content" onSubmit={handleSubmit(data => {
      const { target_date, ...rest } = data;
      const fields = { ...rest, title: data.title.trim(), description: data.description.trim(), category: data.category.trim(),
        target_date: target_date || (goal ? null : undefined) };
      onSubmit(goal ? Object.fromEntries(Object.entries(fields).filter(([field]) => dirtyFields[field as keyof GoalForm])) : fields);
    })}>
      <fieldset className="career-goal-fields" disabled={busy}>
        <label>Title * <input required maxLength={255} aria-invalid={Boolean(errors.title)}
          aria-describedby={errors.title ? 'career-goal-title-error' : undefined}
          {...register('title', { validate: value => Boolean(value.trim()) || 'Enter a goal title.' })} /></label>
        {errors.title && <p id="career-goal-title-error" role="alert">{errors.title.message}</p>}
        <label>Description <textarea rows={3} {...register('description')} /></label>
        <div className="career-goal-controls">
          <label>Target date <input type="date" {...register('target_date')} /></label>
          <label>Category <input maxLength={100} {...register('category')} /></label>
          <label>Status <select {...register('status')}>
            {Object.entries(statuses).filter(([value]) => value !== 'all').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Priority <select {...register('priority')}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
          </select></label>
        </div>
      </fieldset>
      {error && <ErrorMessage message="Could not save your career goal. Your changes are still here." />}
      <div className="career-goal-options">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save goal'}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </dialog>;
}

export default function CareerGoals({ linkedId }: { linkedId: string | null }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('date');
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-career-goal-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirm, setConfirm] = useState<CareerGoal | null>(null);
  const [message, setMessage] = useState('');
  const [focusAfter, setFocusAfter] = useState<string | null>(null);
  const focusedLink = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const cache = useQueryClient();
  const goals = useQuery(careerGoalsQuery);
  const key = careerGoalsQuery.queryKey;
  const query = search.trim().toLocaleLowerCase();
  const matches = (goals.data ?? []).filter(goal => matchesSearch(goal, query));
  const filtered = matches.filter(goal => filter === 'all' || goal.status === filter).sort((a, b) => {
    if (sort === 'recent') return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || a.title.localeCompare(b.title);
    if (sort === 'priority') return byPriority(a, b) || targetOrder(a, b) || a.title.localeCompare(b.title);
    return targetOrder(a, b) || byPriority(a, b) || a.title.localeCompare(b.title);
  });
  const today = useLocalCalendarDate();

  const save = useMutation({
    mutationFn: async ({ goal, data }: { goal?: CareerGoal; data: GoalPatch }) => goal
      ? (await api.put<CareerGoal>(`/career-goals/${goal.id}`, data)).data
      : (await api.post<CareerGoal>('/career-goals', data)).data,
    onSuccess: (saved, { goal, data }) => {
      cache.setQueryData<CareerGoal[]>(key, previous => previous?.some(item => item.id === saved.id)
        ? previous.map(item => item.id === saved.id ? saved : item) : [saved, ...(previous ?? [])]);
      void cache.invalidateQueries({ queryKey: careerGoalsKey });
      if (editor) {
        if (!goal) setSearch('');
        if (filter !== 'all' && filter !== saved.status) setFilter('all');
        setEditor(null);
        setMessage('Career goal saved.');
      } else setMessage(data.status === 'completed' ? 'Goal marked complete.' : 'Goal reopened.');
      setFocusAfter(actionId(saved.id));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/career-goals/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<CareerGoal[]>(key, previous => previous?.filter(goal => goal.id !== id));
      void cache.invalidateQueries({ queryKey: careerGoalsKey });
      setMessage('Career goal deleted.');
      setFocusAfter(actionId(id));
    },
  });
  const busy = save.isPending || remove.isPending;
  const resetFeedback = () => { setMessage(''); save.reset(); remove.reset(); };
  const openNew = () => { resetFeedback(); setEditor({}); };
  const closeEditor = () => {
    setFocusAfter(editor?.goal ? actionId(editor.goal.id) : 'career-add-goal');
    setEditor(null);
    save.reset();
  };

  useEffect(() => {
    if (editor || confirm || !focusAfter) return;
    const target = focusAfter === 'career-add-goal' ? addButton.current : document.getElementById(focusAfter);
    (target ?? heading.current)?.focus();
    setFocusAfter(null);
  }, [editor, confirm, focusAfter]);
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || editor || confirm) return;
    const linked = goals.data?.find(goal => goal.id === linkedId);
    if (!linked) return;
    if (filter !== 'all' && filter !== linked.status) { setFilter('all'); return; }
    if (!matchesSearch(linked, query)) { setSearch(''); return; }
    document.getElementById(titleId(linkedId))?.focus();
    focusedLink.current = linkedId;
  }, [linkedId, goals.data, editor, confirm, query, filter]);

  return <section className="career-goals-panel" aria-labelledby="career-goals-title">
    <div className="career-goal-bar"><h2 id="career-goals-title" tabIndex={-1} ref={heading}>Your goals</h2>
      {!goals.isPending && goals.data?.length !== 0 &&
        <button ref={addButton} type="button" className="btn-primary" disabled={busy} onClick={openNew}>Add goal</button>}
    </div>
    {!!goals.data?.length && <>
      <div className="career-goal-controls">
        <label>Search goals <input ref={searchInput} type="search" value={search} placeholder="Title, description, or category"
          onChange={event => setSearch(event.target.value)} /></label>
        <label>Sort by <select value={sort} onChange={event => setSort(event.target.value as Sort)}>
          <option value="date">Target date</option><option value="priority">Priority</option><option value="recent">Recently added</option>
        </select></label>
      </div>
      <div className="career-goal-bar">
        <div className="career-goal-options" role="group" aria-label="Goal status">
          {(Object.keys(statuses) as Filter[]).map(status => <button key={status} type="button" className="btn-secondary"
            aria-pressed={status === filter} onClick={() => setFilter(status)}>{statuses[status]} ({status === 'all' ? matches.length :
              matches.filter(goal => goal.status === status).length})</button>)}
        </div>
        <div className="career-goal-options" role="group" aria-label="Goal layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={layout === mode}
            onClick={() => { setLayout(mode); writeLocalWorkspace(layoutKey, mode); }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>
      <p className="career-goal-muted" role="status">Showing {filtered.length} of {goals.data.length} {goals.data.length === 1 ? 'goal' : 'goals'}</p>
    </>}
    {goals.isPending && <LoadingSpinner message="Loading career goals..." />}
    {goals.isError && <ErrorMessage message={goals.data ? 'Could not refresh career goals. Showing previously loaded goals.' : 'Could not load career goals.'}
      onRetry={() => void goals.refetch()} retrying={goals.isFetching} />}
    {!editor && save.isError && <ErrorMessage message="Could not change the goal status." />}
    {remove.isError && <ErrorMessage message="Could not delete the career goal." />}
    {linkedId && goals.isSuccess && !goals.data.some(goal => goal.id === linkedId) &&
      <p role="status">The goal isn’t available in this list.</p>}
    {goals.data?.length === 0 && !editor && <EmptyState compact title="No career goals yet"
      message="Add a goal to track what you want to achieve next." actionLabel="Create Goal" onAction={openNew} actionRef={addButton} />}
    {!!goals.data?.length && (filtered.length ? <ul role="list" className={`career-goals-list${layout === 'grid' ? ' career-goals-grid' : ''}`}>
      {filtered.map(goal => {
        const target = dateOnly(goal.target_date);
        const overdue = goal.status === 'active' && target && target < today;
        return <li key={goal.id} className="goal-card">
          <div className="goal-header">
            <div><h3 id={titleId(goal.id)} tabIndex={-1}>{goal.title}</h3>
              {goal.category && <p className="career-goal-muted">{goal.category}</p>}</div>
            <CardActions name={goal.title} triggerId={actionId(goal.id)}>{close => <>
              {goal.status !== 'abandoned' && <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
                close(); resetFeedback();
                save.mutate({ goal, data: { status: goal.status === 'completed' ? 'active' : 'completed' } });
              }}>{goal.status === 'completed' ? 'Reopen goal' : 'Mark complete'}</button>}
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => { close(); resetFeedback(); setEditor({ goal }); }}>Edit</button>
              <button type="button" className="btn-danger" disabled={busy}
                onClick={() => { close(); resetFeedback(); setConfirm(goal); }}>Delete</button>
            </>}</CardActions>
          </div>
          <div className="career-goal-options">
            <span className="career-goal-badge" data-tone={goal.status}>{statuses[goal.status]}</span>
            <span className="career-goal-badge" data-tone={goal.priority}>{goal.priority[0].toUpperCase()}{goal.priority.slice(1)} priority</span>
            {overdue && <span className="career-goal-badge" data-tone="overdue">Overdue</span>}
          </div>
          <p className="career-goal-muted">{target ? <>Target: <time dateTime={target}>{format(parseISO(target), 'PP')}</time></> : 'No target date'}</p>
          {goal.description && <p className="career-goal-description">{goal.description}</p>}
        </li>;
      })}
    </ul> : <div className="career-goals-empty">
      <p>No goals match these filters.</p>
      <button type="button" className="btn-secondary" onClick={() => {
        setFilter('all'); setSearch(''); searchInput.current?.focus();
      }}>Clear filters</button>
    </div>)}
    <div role="status">{message}</div>
    {editor && <GoalEditor editor={editor} busy={save.isPending} error={save.isError} onCancel={closeEditor}
      onSubmit={data => {
        if (busy) return;
        if (!Object.keys(data).length) closeEditor();
        else save.mutate({ goal: editor.goal, data });
      }} />}
    {confirm && <ConfirmationDialog title={`Delete “${confirm.title}”?`} consequence="This goal will be permanently removed." confirmLabel="Delete goal"
      onCancel={() => { setFocusAfter(actionId(confirm.id)); setConfirm(null); }}
      onConfirm={() => { remove.mutate(confirm.id); setConfirm(null); }} />}
  </section>;
}
