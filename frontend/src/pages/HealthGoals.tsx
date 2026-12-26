import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import { healthGoalPeriods, type HealthGoalPeriod } from '../utils/healthGoalPeriods';

type Status = 'active' | 'paused' | 'completed';
type Filter = 'all' | Status;
type Layout = 'list' | 'grid';
type Period = 'one_time' | HealthGoalPeriod;
type GoalForm = {
  title: string; description: string; unit: string; target_date: string; status: Status;
  period: Period; current_value?: number; target_value?: number;
};
type HealthGoal = Omit<GoalForm, 'target_value' | 'current_value' | 'description' | 'unit' | 'target_date' | 'period'> & {
  id: string; target_value?: number | string | null; current_value?: number | string | null;
  description?: string | null; unit?: string | null; target_date?: string | null; period?: Period;
};
type Editor = { mode: 'create' } | { mode: 'edit' | 'progress'; goal: HealthGoal; date: string };

const statuses = { all: 'All', active: 'Active', paused: 'Paused', completed: 'Completed' } satisfies Record<Filter, string>;
const goalPeriods = { one_time: 'One-time', ...healthGoalPeriods };
const filters: Filter[] = ['all', 'active', 'paused', 'completed'];
const goalsKey = ['health-goals'] as const;
const goalId = (id: string) => `health-goal-${id}`;
const actionId = (id: string) => `health-goal-actions-${id}`;
const valueAsNumber = (value: string | number) => value === '' ? undefined : Number(value);
const storedNumber = (value: number | string | null | undefined) => value == null ? undefined : Number(value);

async function fetchGoals(signal: AbortSignal, date: string) {
  const limit = 100;
  const goals: HealthGoal[] = [];
  for (let offset = 0; ; offset += limit) {
    const { data } = await api.get<HealthGoal[]>('/health-goals', { params: { limit, offset, date }, signal });
    goals.push(...data);
    if (data.length < limit) return goals;
  }
}

function GoalEditor({ editor, today, onSaved, onCancel }: {
  editor: Editor; today: string; onSaved: (goal: HealthGoal) => void; onCancel: () => void;
}) {
  const goal = editor.mode === 'create' ? undefined : editor.goal;
  const quick = editor.mode === 'progress';
  const { register, handleSubmit, control, formState: { isDirty, dirtyFields, defaultValues, errors } } = useForm<GoalForm>({
    defaultValues: {
      title: goal?.title ?? '', description: goal?.description ?? '', unit: goal?.unit ?? '',
      status: goal?.status ?? 'active', target_date: goal?.target_date?.slice(0, 10) ?? '',
      period: goal?.period ?? 'one_time',
      current_value: storedNumber(goal?.current_value), target_value: storedNumber(goal?.target_value),
    },
  });
  const period = useWatch({ control, name: 'period' });
  const recurring = period !== 'one_time';
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmDiscard = useConfirmDraftDiscard();
  const warning = isDirty ? 'Discard unsaved health goal changes?' : null;
  useDraftNavigationWarning(warning, onCancel);
  useEffect(() => { heading.current?.focus(); }, []);

  const save = useMutation({
    mutationFn: async (data: GoalForm) => {
      if (editor.mode === 'progress') {
        const path = `/health-goals/${editor.goal.id}`;
        if (!recurring) return (await api.put<HealthGoal>(path, { current_value: data.current_value })).data;
        const { data: saved } = await api.put<Pick<HealthGoal, 'current_value'>>(`${path}/period-progress`,
          { period, current_value: data.current_value }, { params: { date: editor.date } });
        return { ...editor.goal, ...saved };
      }
      const { title, target_date, current_value, ...rest } = data;
      const values = { ...rest, title: title.trim(),
        current_value: recurring ? undefined : current_value, target_date: recurring ? undefined : target_date || undefined };
      if (!goal) return (await api.post<HealthGoal>('/health-goals', values)).data;
      if (!isDirty) return goal;
      const updates = Object.fromEntries(Object.entries(values)
        .filter(([field, value]) => value !== undefined && dirtyFields[field as keyof GoalForm]));
      return (await api.put<HealthGoal>(`/health-goals/${goal.id}`, updates, { params: { date: today } })).data;
    },
    onSuccess: onSaved,
  });
  const title = quick ? `Update progress: ${goal?.title}` : editor.mode === 'create' ? 'Create Health Goal' : 'Edit health goal';
  const currentLabel = quick && goal?.unit ? `Current value (${goal.unit})` : 'Current value';
  return <form className="health-form health-goal-editor" aria-labelledby="health-goal-editor-title"
    onSubmit={handleSubmit(data => { if (!save.isPending) save.mutate(data); })}>
    <h2 id="health-goal-editor-title" tabIndex={-1} ref={heading}>{title}</h2>
    <p>{editor.mode === 'progress' && recurring
      ? `Enter your total for the ${goalPeriods[period].toLowerCase()} period that includes ${format(parseISO(editor.date), 'PP')}.`
      : quick ? 'Update the current value without changing the target or status.' : 'Set a numeric target only if it helps track this goal.'}</p>
    <fieldset className="health-log-fields" disabled={save.isPending}>
      {!quick && <>
        <div className="form-group">
          <label htmlFor="health-goal-title">Title *</label>
          <input id="health-goal-title" required maxLength={255} aria-invalid={!!errors.title}
            aria-describedby={errors.title ? 'health-goal-title-error' : undefined}
            {...register('title', { validate: value => !!value.trim() || 'Enter a goal title.' })} />
          {errors.title && <p id="health-goal-title-error" role="alert">{errors.title.message}</p>}
        </div>
        <div className="form-group">
          <label htmlFor="health-goal-description">Description</label>
          <textarea id="health-goal-description" rows={2} {...register('description')} />
        </div>
        <div className="form-group">
          <label htmlFor="health-goal-period">Goal period</label>
          <select id="health-goal-period" {...register('period')}>
            {Object.entries(goalPeriods).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
          {recurring && <p>Progress is tracked separately for each calendar period. Weeks start on Monday.</p>}
        </div>
      </>}
      <div className="form-row">
        {(quick || !recurring) && <div className="form-group">
          <label htmlFor="health-goal-current">{currentLabel}</label>
          <input id="health-goal-current" type="number" step=".01" min="0" max="99999999.99"
            required={quick || defaultValues?.current_value !== undefined} {...register('current_value', { setValueAs: valueAsNumber })} />
        </div>}
        {!quick && <>
          <div className="form-group">
            <label htmlFor="health-goal-target">Target value</label>
            <input id="health-goal-target" type="number" step=".01" min="0" max="99999999.99"
              required={defaultValues?.target_value !== undefined} {...register('target_value', { setValueAs: valueAsNumber })} />
          </div>
          <div className="form-group">
            <label htmlFor="health-goal-unit">Unit</label>
            <input id="health-goal-unit" maxLength={50} placeholder="e.g., walks" {...register('unit')} />
          </div>
        </>}
      </div>
      {!quick && <div className="form-row">
        {!recurring && <div className="form-group">
          <label htmlFor="health-goal-date">Target date</label>
          <input id="health-goal-date" type="date" required={!!defaultValues?.target_date} {...register('target_date')} />
        </div>}
        <div className="form-group">
          <label htmlFor="health-goal-status">Status</label>
          <select id="health-goal-status" {...register('status')}>
            <option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option>
          </select>
        </div>
      </div>}
    </fieldset>
    {save.isError && <ErrorMessage message="Could not save your health goal. Your changes are still here." />}
    <div className="daily-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending}>
        {save.isPending ? 'Saving…' : quick ? 'Save progress' : editor.mode === 'create' ? 'Create Goal' : 'Save goal'}
      </button>
      <button type="button" className="btn-secondary" disabled={save.isPending}
        onClick={() => confirmDiscard(warning, onCancel)}>Cancel</button>
    </div>
  </form>;
}

function GoalItem({ goal, busy, onEdit, onRemove }: {
  goal: HealthGoal; busy: boolean; onEdit: (mode: 'edit' | 'progress') => void; onRemove: () => void;
}) {
  const current = storedNumber(goal.current_value);
  const target = storedNumber(goal.target_value);
  const unit = goal.unit ? ` ${goal.unit}` : '';
  const hasProgress = target !== undefined && target > 0 && current !== undefined;
  const values = target !== undefined ? `${current ?? 'Not logged'} / ${target}${unit}`
    : current !== undefined && current !== 0 ? `${current}${unit} · No target set` : 'No numeric target set';
  return <li id={goalId(goal.id)} tabIndex={-1} className="health-goal">
    <div className="health-goal-heading">
      <div><h3>{goal.title}</h3>
        <span className="health-goal-status" data-status={goal.status}>{statuses[goal.status]}</span>
      </div>
      <CardActions name={goal.title} triggerId={actionId(goal.id)}>{close => <>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { close(); onEdit('progress'); }}>Update progress</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { close(); onEdit('edit'); }}>Edit</button>
        <button type="button" className="btn-danger" disabled={busy} onClick={() => { close(); onRemove(); }}>Delete</button>
      </>}</CardActions>
    </div>
    {goal.description && <p>{goal.description}</p>}
    <p>{goalPeriods[goal.period ?? 'one_time']} goal</p>
    <div><strong>{values}</strong>
      {hasProgress && <progress max={target} value={Math.max(0, Math.min(current, target))}
        aria-label={`Progress for ${goal.title}`} aria-valuetext={values} />}
    </div>
    {goal.target_date && <p>Target date: <time dateTime={goal.target_date.slice(0, 10)}>
      {format(parseISO(goal.target_date.slice(0, 10)), 'PP')}
    </time></p>}
  </li>;
}

export default function HealthGoals() {
  const [params] = useSearchParams();
  const linkedId = params.get('goal');
  const focusedLink = useRef<string | null>(null);
  const returnTo = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [toDelete, setToDelete] = useState<HealthGoal | null>(null);
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const userId = useAuthStore(state => state.user?.id);
  const today = useLocalCalendarDate();
  const currentGoalsKey = [...goalsKey, today];
  const layoutKey = userId ? `lifeos-health-goal-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const cache = useQueryClient();
  const { data: goals, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: currentGoalsKey, queryFn: ({ signal }) => fetchGoals(signal, today),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/health-goals/${id}`),
    onSuccess: (_, id) => {
      cache.setQueryData<HealthGoal[]>(currentGoalsKey, previous => previous?.filter(goal => goal.id !== id));
      void cache.invalidateQueries({ queryKey: goalsKey });
      setMessage('Health goal deleted.');
      heading.current?.focus();
    },
  });
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || editor) return;
    const linked = goals?.find(goal => goal.id === linkedId);
    if (!linked) return;
    if (filter !== 'all' && filter !== linked.status) { setFilter('all'); return; }
    document.getElementById(goalId(linkedId))?.focus();
    focusedLink.current = linkedId;
  }, [linkedId, goals, filter, editor]);
  useEffect(() => {
    if (editor || !returnTo.current) return;
    (document.getElementById(returnTo.current) ?? heading.current)?.focus();
    returnTo.current = null;
  }, [editor]);

  const open = (next: Editor) => {
    setMessage('');
    remove.reset();
    returnTo.current = next.mode === 'create' ? 'health-add-goal' : actionId(next.goal.id);
    setEditor(next);
  };
  const saveGoal = (saved: HealthGoal) => {
    if (editor?.mode !== 'progress' || editor.date === today) {
      cache.setQueryData<HealthGoal[]>(currentGoalsKey, previous => previous?.some(goal => goal.id === saved.id)
        ? previous.map(goal => goal.id === saved.id ? saved : goal) : [saved, ...(previous ?? [])]);
    }
    void cache.invalidateQueries({ queryKey: goalsKey });
    if (filter !== 'all' && filter !== saved.status) setFilter('all');
    returnTo.current = actionId(saved.id);
    setMessage(editor?.mode === 'progress' ? 'Progress saved.' : 'Health goal saved.');
    setEditor(null);
  };
  const items = (goals ?? []).filter(goal => filter === 'all' || filter === goal.status);
  return <section className="health-goals-panel" aria-labelledby="health-goals-title">
    <div className="health-goals-bar">
      <div><h2 id="health-goals-title" ref={heading} tabIndex={-1}>Health goals</h2>
        {goals && <p>{items.length} {items.length === 1 ? 'goal' : 'goals'}</p>}
      </div>
      <button id="health-add-goal" type="button" className="btn-primary" disabled={!!editor || remove.isPending}
        onClick={() => open({ mode: 'create' })}>Add goal</button>
    </div>
    {editor ? <GoalEditor editor={editor} today={today} onSaved={saveGoal} onCancel={() => setEditor(null)} /> : <>
      {goals && <div className="health-goals-bar">
        <div className="health-goals-options" role="group" aria-label="Goal status">
          {filters.map(status => <button key={status} type="button" className="btn-secondary"
            aria-pressed={status === filter} onClick={() => setFilter(status)}>
            {statuses[status]} ({status === 'all' ? goals.length : goals.filter(goal => goal.status === status).length})
          </button>)}
        </div>
        <div className="health-goals-options" role="group" aria-label="Goal layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
            aria-pressed={mode === layout} onClick={() => {
              setLayout(mode);
              writeLocalWorkspace(layoutKey, mode);
            }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
        </div>
      </div>}
      {isPending && <LoadingSpinner message="Loading goals..." size="medium" />}
      {isError && <ErrorMessage message="Could not load health goals." onRetry={() => { void refetch(); }} retrying={isFetching} />}
      {remove.isError && <ErrorMessage message="Could not delete the health goal." />}
      {goals && (items.length ? <ul className={`health-goals-list${layout === 'grid' ? ' health-goals-list-grid' : ''}`}>
        {items.map(goal => <GoalItem key={goal.id} goal={goal} busy={remove.isPending}
          onEdit={mode => open({ mode, goal, date: today })} onRemove={() => { setMessage(''); setToDelete(goal); }} />)}
      </ul> : <p className="health-goals-empty">{goals.length ? `No ${filter} goals.` : 'No health goals yet. Add a goal to get started.'}</p>)}
    </>}
    <div role="status">{message}</div>
    {toDelete && <ConfirmationDialog title={`Delete “${toDelete.title}”?`} consequence="This goal will be permanently removed."
      confirmLabel="Delete goal" onCancel={() => setToDelete(null)} onConfirm={() => {
        remove.mutate(toDelete.id);
        setToDelete(null);
      }} />}
  </section>;
}
