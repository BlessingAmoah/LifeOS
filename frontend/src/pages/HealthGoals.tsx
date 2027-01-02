import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import { isAxiosError } from 'axios';
import CardActions from '../components/CardActions';
import ConfirmationDialog from '../components/ConfirmationDialog';
import HealthAction, { HealthActionIcon } from '../components/HealthAction';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ErrorMessage from '../components/ErrorMessage';
import LoadingSpinner from '../components/LoadingSpinner';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import api from '../services/api';
import ShortHelp from '../components/ShortHelp';
import { healthGoalPeriods, healthGoalProgress, type HealthGoalPeriod } from '../utils/healthGoalPeriods';

type Status = 'active' | 'paused' | 'completed';
type Filter = 'all' | Status;
type Layout = 'list' | 'grid';
type Period = 'one_time' | HealthGoalPeriod;
const goalSources = {
  manual: 'Manual progress', water: 'Water intake', steps: 'Steps', walked: 'Walking days',
  gym: 'Gym days', mobility: 'Stretch or mobility days', weight: 'Weight check-ins',
  active_energy_kcal: 'Move (active calories)', exercise_minutes: 'Exercise minutes', stand_hours: 'Stand hours',
  sleep_hours: 'Sleep hours', healthy_meals_rating: 'Healthy meals',
} as const;
type Source = keyof typeof goalSources;
type WaterGoal = { period: HealthGoalPeriod; target_liters: string | number | null; logged_liters: string | number | null };
type GoalForm = {
  title: string; description: string; unit: string; target_date: string; status: Status;
  period: Period; current_value?: number; target_value?: number; source: Source;
  minimum_minutes: string; minimum_meals_rating: string;
  direction: 'higher' | 'lower'; start_value?: number;
};
type HealthGoal = Omit<GoalForm, 'target_value' | 'current_value' | 'description' | 'unit' | 'target_date' | 'period' | 'source' | 'minimum_minutes' | 'minimum_meals_rating' | 'direction' | 'start_value'> & {
  id: string; target_value?: number | string | null; current_value?: number | string | null;
  description?: string | null; unit?: string | null; target_date?: string | null; period?: Period;
  metric?: Exclude<Source, 'manual'> | null;
  minimum_minutes?: number | null;
  minimum_meals_rating?: number | null;
  lower_is_better?: boolean;
  start_value?: number | string | null;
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
const dayLimits: Record<HealthGoalPeriod, number> = { daily: 1, weekly: 7, monthly: 31, quarterly: 92, yearly: 366 };
const durationOptions = [10, 15, 20, 25, 30, 40, 45, 60, 75, 90, 120];
const formatProgress = new Intl.NumberFormat(undefined, { style: 'percent' });
const waterGoal = (row: WaterGoal): HealthGoal => ({
  id: `water-${row.period}`, title: `${healthGoalPeriods[row.period]} water intake`, period: row.period, metric: 'water',
  target_value: row.target_liters, current_value: row.logged_liters, unit: 'L', status: 'active',
});
const waterGoalPath = (period: string) => `/health/water-goals/${period}`;

async function fetchGoals(signal: AbortSignal, date: string) {
  const limit = 100;
  const goals: HealthGoal[] = [];
  for (let offset = 0; ; offset += limit) {
    const { data } = await api.get<HealthGoal[]>('/health-goals', { params: { limit, offset, date }, signal });
    goals.push(...data);
    if (data.length < limit) return goals;
  }
}

function GoalEditor({ editor, today, waterGoals, waterAvailable, onSaved, onCancel }: {
  editor: Editor; today: string; waterGoals: WaterGoal[]; waterAvailable: boolean;
  onSaved: (goal: HealthGoal) => void; onCancel: () => void;
}) {
  const goal = editor.mode === 'create' ? undefined : editor.goal;
  const quick = editor.mode === 'progress';
  const { register, handleSubmit, setValue, control, formState: { isDirty, dirtyFields, defaultValues, errors } } = useForm<GoalForm>({
    defaultValues: {
      title: goal?.title ?? '', description: goal?.description ?? '', unit: goal?.unit ?? '',
      status: goal?.status ?? 'active', target_date: goal?.target_date?.slice(0, 10) ?? '',
      period: goal?.period ?? 'one_time',
      source: goal?.metric ?? 'manual',
      minimum_minutes: goal?.minimum_minutes == null ? '' : String(goal.minimum_minutes),
      minimum_meals_rating: String(goal?.minimum_meals_rating ?? 4),
      current_value: storedNumber(goal?.current_value), target_value: storedNumber(goal?.target_value),
      direction: goal?.lower_is_better ? 'lower' : 'higher',
      start_value: storedNumber(goal?.start_value ?? (goal?.lower_is_better ? goal.current_value : undefined)),
    },
  });
  const period = useWatch({ control, name: 'period' });
  const source = useWatch({ control, name: 'source' });
  const direction = useWatch({ control, name: 'direction' });
  const [currentInput, targetInput] = useWatch({ control, name: ['current_value', 'target_value'] });
  const automatic = source !== 'manual';
  const water = source === 'water';
  const gym = source === 'gym';
  const timedActivity = source === 'walked' || gym;
  const meals = source === 'healthy_meals_rating';
  const dailyOnly = source === 'sleep_hours' || source === 'stand_hours';
  const days = timedActivity || meals || source === 'mobility' || source === 'weight';
  const decimal = !automatic || water || source === 'sleep_hours';
  const allowedPeriods = gym ? { weekly: goalPeriods.weekly } : dailyOnly ? { daily: goalPeriods.daily }
    : meals ? { daily: goalPeriods.daily, weekly: goalPeriods.weekly } : automatic ? healthGoalPeriods : goalPeriods;
  const targetLabels: Partial<Record<Source, string>> = { water: 'Target (L)', walked: 'Walking days in this period',
    gym: 'Gym days each week', healthy_meals_rating: 'Days at or above the rating each week', active_energy_kcal: 'Target (active kcal)',
    exercise_minutes: 'Target (minutes)', stand_hours: 'Target (hours)', sleep_hours: 'Target (hours)' };
  const recurring = period !== 'one_time';
  const directional = !quick && !automatic && !recurring;
  const lower = directional && direction === 'lower';
  useEffect(() => {
    // New goals aim lower when they start above the target, until a direction is picked.
    if (goal || dirtyFields.direction || currentInput == null || targetInput == null) return;
    setValue('direction', Number(currentInput) > Number(targetInput) ? 'lower' : 'higher');
  }, [goal, dirtyFields.direction, currentInput, targetInput, setValue]);
  const waterDuplicate = !goal && water && waterGoals.some(row => row.period === period && row.target_liters !== null);
  const sourceField = register('source');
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
      if (water) {
        const { data: saved } = await api.put<Pick<WaterGoal, 'target_liters'>>(waterGoalPath(period), { target_liters: data.target_value });
        return waterGoal({ period: period as HealthGoalPeriod, ...saved,
          logged_liters: waterGoals.find(row => row.period === period)?.logged_liters ?? null });
      }
      const { title, target_date, current_value, source, minimum_minutes, minimum_meals_rating, direction: aim, start_value, ...rest } = data;
      const values = { ...rest, period,
        lower_is_better: directional ? aim === 'lower' : undefined,
        start_value: lower ? start_value ?? current_value ?? null : undefined, title: title.trim(), target_value: meals && period === 'daily' ? 1 : gym ? Number(data.target_value) : data.target_value,
        current_value: recurring ? undefined : current_value, target_date: recurring ? undefined : target_date || undefined,
        minimum_meals_rating: meals ? Number(minimum_meals_rating) : undefined,
        minimum_minutes: timedActivity ? minimum_minutes ? Number(minimum_minutes) : goal?.minimum_minutes != null ? null : undefined : undefined };
      // Older backends reject this path instead of silently creating a manual goal.
      if (!goal) return (await api.post<HealthGoal>(automatic ? '/health-goals/tracked' : '/health-goals',
        { ...values, metric: automatic ? source : undefined })).data;
      if (!isDirty) return goal;
      const updates = Object.fromEntries(Object.entries(values)
        .filter(([field, value]) => value !== undefined && (dirtyFields[field as keyof GoalForm]
          || (field === 'lower_is_better' && dirtyFields.direction)
          || (field === 'start_value' && (dirtyFields.direction || dirtyFields.start_value))
          || (field === 'target_value' && meals && dirtyFields.period))));
      return (await api.put<HealthGoal>(`/health-goals/${goal.id}`, updates, { params: { date: today } })).data;
    },
    onSuccess: onSaved,
  });
  const title = quick ? `Update progress: ${goal?.title}` : editor.mode === 'create' ? 'Create health goal' : 'Edit health goal';
  const currentLabel = quick && goal?.unit ? `Current value (${goal.unit})` : 'Current value';
  return <form className="health-form health-goal-editor" aria-labelledby="health-goal-editor-title"
    onSubmit={handleSubmit(data => { if (!save.isPending) save.mutate(data); })}>
    <h2 id="health-goal-editor-title" tabIndex={-1} ref={heading}>{title}</h2>
    <p>{editor.mode === 'progress' && recurring
      ? `Enter your total for the ${goalPeriods[period].toLowerCase()} period that includes ${format(parseISO(editor.date), 'PP')}.`
      : quick ? 'Update the current value without changing the target or status.'
        : automatic ? 'Progress updates automatically from your daily health logs.' : 'Set a numeric target only if it helps track this goal.'}</p>
    <fieldset className="health-log-fields" disabled={save.isPending}>
      {!quick && <>
        <div className="form-group">
          <label htmlFor="health-goal-source">Track progress from</label>
          <select id="health-goal-source" {...sourceField} disabled={!!goal}
            onChange={event => {
              const next = event.target.value as Source;
              void sourceField.onChange(event);
              const nextPeriod = next === 'gym' || next === 'healthy_meals_rating' ? 'weekly'
                : next === 'sleep_hours' || next === 'stand_hours' || (next !== 'manual' && period === 'one_time') ? 'daily' : period;
              setValue('period', nextPeriod, { shouldDirty: true });
              setValue('target_value', next === 'gym' ? 3 : next === 'healthy_meals_rating' ? 5
                : next === 'walked' && nextPeriod === 'daily' ? 1 : undefined, { shouldDirty: true });
              setValue('minimum_minutes', next === 'walked' ? '30' : '', { shouldDirty: true });
              setValue('minimum_meals_rating', '4', { shouldDirty: true });
            }}>
            {Object.entries(goalSources).map(([id, label]) => <option key={id} value={id}>
              {id === 'manual' ? label : `Daily log · ${label}`}
            </option>)}
          </select>
        </div>
        {!water && <>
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
        </>}
        <div className="form-group">
          <label htmlFor="health-goal-period">Goal period</label>
          <select id="health-goal-period" {...register('period', {
            onChange: event => { if (meals) setValue('target_value', event.target.value === 'daily' ? 1 : 5, { shouldDirty: true }); },
          })} disabled={gym || dailyOnly || (water && !!goal)}>
            {Object.entries(allowedPeriods)
              .map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
          {recurring && <p>Progress is tracked separately for each calendar period. Weeks start on Monday.</p>}
        </div>
      </>}
      <div className="form-row">
        {(quick || (!automatic && !recurring)) && <div className="form-group">
          <label htmlFor="health-goal-current">{currentLabel}</label>
          <input id="health-goal-current" type="number" step=".01" min="0" max="99999999.99"
            required={quick || defaultValues?.current_value !== undefined} {...register('current_value', { setValueAs: valueAsNumber })} />
        </div>}
        {!quick && <>
          {(!meals || period !== 'daily') && <div className="form-group" key={gym ? 'gym' : 'target'}>
            <label htmlFor="health-goal-target">{targetLabels[source] ?? 'Target value'}</label>
            {gym ? <select id="health-goal-target" {...register('target_value', { setValueAs: valueAsNumber })}>
              <option value="3">3 days</option><option value="4">4 days</option>
            </select> : <input id="health-goal-target" type="number" step={decimal ? '.01' : '1'}
              min={automatic ? decimal ? '.01' : '1' : '0'}
              max={dailyOnly ? 24 : water ? period === 'daily' ? 99.99 : 99999.99
                : days && recurring ? dayLimits[period] : automatic ? 99999999 : 99999999.99}
              required={automatic || defaultValues?.target_value !== undefined} {...register('target_value', { setValueAs: valueAsNumber })} />}
          </div>}
          {meals && <div className="form-group">
            <label htmlFor="health-goal-meals-rating">Minimum daily meals rating</label>
            <select id="health-goal-meals-rating" aria-describedby="health-goal-meals-help" {...register('minimum_meals_rating')}>
              {[1, 2, 3, 4, 5].map(rating => <option key={rating} value={rating}>{rating}/5</option>)}
            </select>
            <p id="health-goal-meals-help">Only rated days at or above this score count. Unrated days are not treated as low ratings.</p>
          </div>}
          {timedActivity && <div className="form-group">
            <label htmlFor="health-goal-duration">Minimum minutes per {gym ? 'gym' : 'walking'} day</label>
            <select id="health-goal-duration" aria-describedby="health-goal-duration-help" {...register('minimum_minutes')}>
              <option value="">Any duration</option>
              {Array.from(new Set([...durationOptions, ...(goal?.minimum_minutes == null ? [] : [goal.minimum_minutes])])).sort((a, b) => a - b)
                .map(minutes => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
            </select>
            <p id="health-goal-duration-help">With a minimum set, only days with enough logged minutes count.</p>
          </div>}
          {!automatic && <div className="form-group">
            <label htmlFor="health-goal-unit">Unit</label>
            <input id="health-goal-unit" maxLength={50} placeholder="e.g., walks" {...register('unit')} />
          </div>}
        </>}
      </div>
      {directional && <div className="form-row">
        <fieldset className="form-group health-goal-direction">
          <legend>Direction <ShortHelp term="goal direction">
            Lower is better counts down from the starting value to the target, for goals like weight or screen time.
          </ShortHelp></legend>
          <label><input type="radio" value="higher" {...register('direction')} /> Higher is better</label>
          <label><input type="radio" value="lower" {...register('direction')} /> Lower is better</label>
        </fieldset>
        {lower && <div className="form-group">
          <label htmlFor="health-goal-start">Starting value</label>
          <input id="health-goal-start" type="number" step=".01" min="0" max="99999999.99"
            {...register('start_value', { setValueAs: valueAsNumber })} />
        </div>}
      </div>}
      {!quick && !water && <div className="form-row">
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
    {gym && <p>Pick 3 or 4 gym days per week. Each qualifying date counts once.</p>}
    {source === 'weight' && <p>Counts days with a recorded weight, not whether your weight went up or down.</p>}
    {waterDuplicate && <p role="status">A water goal already tracks this period. Edit that goal from the list.</p>}
    {save.isError && <ErrorMessage message={isAxiosError<{ error?: string }>(save.error) && save.error.response?.status === 409
      ? 'A goal already tracks this metric for this period.' : 'Could not save your health goal. Your changes are still here.'} />}
    <div className="daily-actions">
      <HealthAction type="submit" className="btn-primary" icon="save"
        label={save.isPending ? 'Saving…' : quick ? 'Save progress' : editor.mode === 'create' ? 'Create goal' : 'Save goal'}
        disabled={save.isPending || waterDuplicate || (water && !waterAvailable)} />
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
  const result = healthGoalProgress(goal);
  const ratio = result?.ratio;
  const hasProgress = ratio !== undefined;
  const lower = !!goal.lower_is_better;
  const reached = goal.status === 'active' && ((goal.period != null && goal.period !== 'one_time') || lower) && !!result?.done;
  const values = target !== undefined ? lower ? `${current ?? 'Not logged'} → ${target}${unit}` : `${current ?? 'Not logged'} / ${target}${unit}`
    : current !== undefined && current !== 0 ? `${current}${unit} · No target set` : 'No numeric target set';
  return <li id={goalId(goal.id)} tabIndex={-1} className="health-goal">
    <div className="health-card-heading">
      <h3>{goal.title}</h3>
      <span className="health-goal-status" data-status={reached ? 'reached' : goal.status}>
        {reached ? 'Target met' : statuses[goal.status]}
      </span>
    </div>
    <p className="health-goal-meta">{goalPeriods[goal.period ?? 'one_time']} · {goalSources[goal.metric ?? 'manual']}
      {lower && <> · ↓ Lower is better <ShortHelp term={`direction for ${goal.title}`}>
        {`Progress counts down from ${storedNumber(goal.start_value) ?? current}${unit} to ${target}${unit}.`}
      </ShortHelp></>}</p>
    <div className="health-goal-reading">
      <strong>{values}</strong>
      {ratio !== undefined && <span>{lower && !result?.done ? `${result?.remaining}${unit} to go` : formatProgress.format(ratio)}</span>}
      {hasProgress && <progress max={lower ? 1 : target} value={lower ? ratio : Math.max(0, Math.min(current ?? 0, target ?? 0))}
        aria-label={`Progress for ${goal.title}`} aria-valuetext={values} />}
    </div>
    {goal.minimum_minutes != null && <p className="health-goal-rule">At least {goal.minimum_minutes} minutes per day</p>}
    {goal.minimum_meals_rating != null && <p className="health-goal-rule">At least {goal.minimum_meals_rating}/5 per day</p>}
    {(goal.description || goal.target_date) && <details className="health-goal-details">
      <summary>Goal details</summary>
      {goal.description && <p>{goal.description}</p>}
      {goal.target_date && <p>Target date: <time dateTime={goal.target_date.slice(0, 10)}>
        {format(parseISO(goal.target_date.slice(0, 10)), 'PP')}
      </time></p>}
    </details>}
    <div className="health-card-actions">
      {goal.metric ? <Link to="/dashboard/health?view=today#log-today" className="btn-secondary health-icon-action"
        aria-label={`Update ${goal.title} from daily log`} title={`Update ${goal.title} from daily log`}>
        <HealthActionIcon icon="progress" />
      </Link> : <HealthAction id={`${actionId(goal.id)}-progress`} icon="progress" label={`Update progress for ${goal.title}`}
        disabled={busy} onClick={() => onEdit('progress')} />}
      <CardActions name={goal.title} triggerId={actionId(goal.id)} triggerClassName="health-icon-action">{close => <>
        <button type="button" className="btn-secondary" aria-label={`Edit ${goal.title}`} disabled={busy}
          onClick={() => { close(); onEdit('edit'); }}><HealthActionIcon icon="edit" /> Edit</button>
        <button type="button" className="btn-danger" aria-label={`Delete ${goal.title}`} disabled={busy}
          onClick={() => { close(); onRemove(); }}><HealthActionIcon icon="delete" /> Delete</button>
      </>}</CardActions>
    </div>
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
  const waterKey = ['health-water-goals', userId, today];
  const layoutKey = userId ? `lifeos-health-goal-layout:${userId}` : null;
  const [layout, setLayout] = useState<Layout>(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const cache = useQueryClient();
  const { data: goals, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: currentGoalsKey, queryFn: ({ signal }) => fetchGoals(signal, today),
  });
  const water = useQuery({
    queryKey: waterKey,
    queryFn: ({ signal }) => api.get<WaterGoal[]>('/health/water-goals', { params: { date: today }, signal }).then(res => res.data),
  });
  const waterRows = useMemo(() => (water.data ?? []).filter(row => row.target_liters !== null).map(waterGoal), [water.data]);
  const allGoals = [...(goals ?? []), ...waterRows];
  const updateWaterRow = (period: HealthGoalPeriod, target: WaterGoal['target_liters']) => {
    cache.setQueryData<WaterGoal[]>(waterKey, previous => [
      ...(previous ?? []).filter(row => row.period !== period),
      { period, target_liters: target, logged_liters: previous?.find(row => row.period === period)?.logged_liters ?? null },
    ]);
    void cache.invalidateQueries({ queryKey: ['health-water-goals', userId] });
  };
  const remove = useMutation({
    mutationFn: (goal: HealthGoal) => goal.metric === 'water'
      ? api.put(waterGoalPath(goal.period!), { target_liters: null }) : api.delete(`/health-goals/${goal.id}`),
    onSuccess: (_, removed) => {
      if (removed.metric === 'water') updateWaterRow(removed.period as HealthGoalPeriod, null);
      else {
        cache.setQueryData<HealthGoal[]>(currentGoalsKey, previous => previous?.filter(goal => goal.id !== removed.id));
        void cache.invalidateQueries({ queryKey: goalsKey });
      }
      void cache.invalidateQueries({ queryKey: ['health', 'insight-goal'] });
      setMessage('Health goal deleted.');
      heading.current?.focus();
    },
  });
  useEffect(() => {
    if (!linkedId) focusedLink.current = null;
    if (!linkedId || linkedId === focusedLink.current || editor) return;
    const linked = [...(goals ?? []), ...waterRows].find(goal => goal.id === linkedId);
    if (!linked) return;
    if (filter !== 'all' && filter !== linked.status) { setFilter('all'); return; }
    document.getElementById(goalId(linkedId))?.focus();
    focusedLink.current = linkedId;
  }, [linkedId, goals, waterRows, filter, editor]);
  useEffect(() => {
    if (editor || !returnTo.current) return;
    (document.getElementById(returnTo.current) ?? heading.current)?.focus();
    returnTo.current = null;
  }, [editor]);

  const open = (next: Editor) => {
    setMessage('');
    remove.reset();
    returnTo.current = next.mode === 'create' ? 'health-add-goal'
      : `${actionId(next.goal.id)}${next.mode === 'progress' ? '-progress' : ''}`;
    setEditor(next);
  };
  const saveGoal = (saved: HealthGoal) => {
    if (saved.metric === 'water') updateWaterRow(saved.period as HealthGoalPeriod, saved.target_value ?? null);
    else if (editor?.mode !== 'progress' || editor.date === today) {
      cache.setQueryData<HealthGoal[]>(currentGoalsKey, previous => previous?.some(goal => goal.id === saved.id)
        ? previous.map(goal => goal.id === saved.id ? saved : goal) : [saved, ...(previous ?? [])]);
    }
    void cache.invalidateQueries({ queryKey: goalsKey });
    void cache.invalidateQueries({ queryKey: ['health', 'insight-goal'] });
    if (filter !== 'all' && filter !== saved.status) setFilter('all');
    returnTo.current = `${actionId(saved.id)}${editor?.mode === 'progress' ? '-progress' : ''}`;
    setMessage(editor?.mode === 'progress' ? 'Progress saved.' : 'Health goal saved.');
    setEditor(null);
  };
  const items = allGoals.filter(goal => filter === 'all' || filter === goal.status);
  return <section className="health-goals-panel" aria-labelledby="health-goals-title">
    <div className="health-goals-bar">
      <div><h2 id="health-goals-title" ref={heading} tabIndex={-1}>Health goals</h2>
        {(goals || water.data) && <p>{items.length} {items.length === 1 ? 'goal' : 'goals'}</p>}
      </div>
      <button id="health-add-goal" type="button" className="btn-primary" disabled={!!editor || remove.isPending}
        onClick={() => open({ mode: 'create' })}>Add goal</button>
    </div>
    {editor ? <GoalEditor editor={editor} today={today} waterGoals={water.data ?? []} waterAvailable={water.isSuccess}
      onSaved={saveGoal} onCancel={() => setEditor(null)} /> : <>
      {(goals || water.data) && <div className="health-goals-bar">
        <div className="health-goals-options" role="group" aria-label="Goal status">
          {filters.map(status => <button key={status} type="button" className="btn-secondary"
            aria-pressed={status === filter} onClick={() => setFilter(status)}>
            {statuses[status]} ({status === 'all' ? allGoals.length : allGoals.filter(goal => goal.status === status).length})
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
      {(isPending || water.isPending) && <LoadingSpinner message="Loading goals..." size="medium" />}
      {isError && <ErrorMessage message="Could not load health goals." onRetry={() => { void refetch(); }} retrying={isFetching} />}
      {water.isError && <ErrorMessage message="Could not load water targets." onRetry={() => { void water.refetch(); }} retrying={water.isFetching} />}
      {remove.isError && <ErrorMessage message="Could not delete the health goal." />}
      {items.length ? <ul className={`health-goals-list${layout === 'grid' ? ' health-card-grid' : ''}`} role="list">
        {items.map(goal => <GoalItem key={goal.id} goal={goal} busy={remove.isPending}
          onEdit={mode => open({ mode, goal, date: today })} onRemove={() => { setMessage(''); setToDelete(goal); }} />)}
      </ul> : goals && water.data && <p className="health-goals-empty">{allGoals.length ? `No ${filter} goals.` : 'No health goals yet. Add a goal to get started.'}</p>}
    </>}
    <div role="status">{message}</div>
    {toDelete && <ConfirmationDialog title={`Delete “${toDelete.title}”?`} consequence="This goal will be removed. Your daily logs won’t change."
      confirmLabel="Delete goal" confirmIcon={<HealthActionIcon icon="delete" />} onCancel={() => setToDelete(null)} onConfirm={() => {
        remove.mutate(toDelete);
        setToDelete(null);
      }} />}
  </section>;
}
