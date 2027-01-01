import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueries, useQueryClient } from '@tanstack/react-query';
import { endOfWeek, format, parseISO, startOfWeek } from 'date-fns';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import { commitmentPath, commitmentRecordPath, type CommitmentAction } from '../components/QuarterlyCommitmentAction';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import {
  plannerTasksPath, usePlannerTasks,
  type GoalMilestone, type GoalOutcome, type GoalQuarter, type LifeArea,
} from '../hooks/usePlannerTasks';
import { isLifeArea, lifeAreas } from '../utils/lifeAreas';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { financeMoney } from '../utils/finance';
import { healthGoalPeriods, type HealthGoalPeriod } from '../utils/healthGoalPeriods';
import { plannerPaths } from '../utils/planner';
import PlannerAdd from './PlannerAdd';

type SourceGoal = { id: string; title: string; status: string; target_date?: string | null;
  unit?: string };
type SavingsGoal = Omit<SourceGoal, 'title'> & { name: string; current_amount: string; target_amount: string; currency: string };
type FinancePlan = SourceGoal & { plan_type: string; current_amount: string | null; target_amount: string };
type HealthGoal = SourceGoal & { current_value?: string | number | null; target_value?: string | number | null;
  period?: HealthGoalPeriod | 'one_time' };
type Area = 'Finance' | 'Employment' | 'Health' | 'Planner';
type GoalStatus = 'attention' | 'active' | 'paused' | 'completed';
type GoalLayout = 'list' | 'grid';
type Outcome = GoalOutcome;
type Goal = { path: string; title: string; area: Area; lifeArea: LifeArea | null; detail: string; status: GoalStatus;
  taskId?: string; outcome?: Outcome; date?: string; cadence?: string; periodLabel?: string; progress?: { current: number; target: number }; commitment?: string;
  year?: number | null; target?: string | null; milestones?: GoalMilestone[] };
type AreaFilter = LifeArea | 'none' | '';
const quarters = [1, 2, 3, 4] as const;
const lifeAreaEntries = Object.entries(lifeAreas) as [LifeArea, string][];
const lifeAreaName = (area: LifeArea | null) => area ? lifeAreas[area] : 'No life area';
const statuses = ['attention', 'active', 'paused', 'completed'] as const;
// A goal belongs to its set year, else its target year. Undated goals and unfinished goals from earlier years show in the current year.
function goalInYear(goal: Goal, selected: number, current: number) {
  if (goal.year != null) return goal.year === selected;
  const dated = goal.date ? Number(goal.date.slice(0, 4)) : null;
  if (dated === selected) return true;
  return selected === current && (dated == null || (dated < current && goal.status !== 'completed'));
}
const statusNames = { all: 'All', attention: 'Needs attention', active: 'Active', paused: 'Paused', completed: 'Completed' };
const outcomeNames: Record<Outcome, string> = { in_progress: 'In progress', partial: 'Partial', completed: 'Completed', not_completed: 'Not completed' };
const groupNames = { ...statusNames, active: 'Active goals' };
const dateKey = (date?: string | null) => date?.slice(0, 10) || undefined;
const goalStatus = (status: string, today: string, date?: string): GoalStatus =>
  status.toLowerCase().startsWith('complete') ? 'completed' : status === 'paused' ? 'paused'
    : date && date < today ? 'attention' : 'active';

async function fetchPagedGoals<T>(path: string, signal: AbortSignal, date?: string) {
  const limit = 100;
  const rows: T[] = [];
  for (let offset = 0; ; offset += limit) {
    const { data } = await api.get<T[]>(path, { signal, params: { limit, offset, date } });
    rows.push(...data);
    if (data.length < limit) return rows;
  }
}

function progress(current?: string | number | null, target?: string | number | null): Goal['progress'] {
  const value = Number(current), max = Number(target);
  if (current == null || !Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return undefined;
  return { current: Math.min(max, Math.max(0, value)), target: max };
}

function labelPeriod(period: HealthGoalPeriod, today: string) {
  const day = parseISO(today);
  switch (period) {
    case 'daily': return format(day, 'PP');
    case 'weekly': {
      const start = startOfWeek(day, { weekStartsOn: 1 });
      const end = endOfWeek(day, { weekStartsOn: 1 });
      return `${format(start, 'MMM d')} – ${format(end, 'MMM d')}`;
    }
    case 'monthly': return format(day, 'MMMM yyyy');
    case 'quarterly': return format(day, "'Q'Q yyyy");
    case 'yearly': return format(day, 'yyyy');
  }
}

function GoalProgress({ goal }: { goal: Goal }) {
  return <div className="planner-goal-progress">
    <p>{goal.detail}</p>
    {goal.periodLabel && <p className="planner-goal-meta">{goal.periodLabel}</p>}
    {goal.progress && <progress aria-label={`Progress for ${goal.title}`} aria-valuetext={goal.detail}
      value={goal.progress.current} max={goal.progress.target} />}
  </div>;
}

function GoalOutcome({ goal }: { goal: Goal & { taskId: string; outcome: Outcome } }) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (status: Outcome) => api.patch(`${plannerTasksPath}/${goal.taskId}/goal-status`, { status }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['planner-tasks'] }),
  });
  const id = useId();
  return <div className="planner-goal-outcome">
    <label htmlFor={id}>Goal status</label>
    <select id={id} value={change.isPending ? change.variables : goal.outcome} disabled={change.isPending}
      aria-label={`Status for ${goal.title}`} onChange={event => change.mutate(event.target.value as Outcome)}>
      {Object.entries(outcomeNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    {change.isError && <p role="alert" className="planner-goal-meta">Could not update this goal. Try again.</p>}
  </div>;
}

const useGoalRefresh = () => {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['planner-tasks'] });
};

function GoalPlanEditor({ goal, taskId, onDone }: { goal: Goal; taskId: string; onDone: () => void }) {
  const refresh = useGoalRefresh();
  const [area, setArea] = useState<LifeArea | ''>(goal.lifeArea ?? '');
  const [year, setYear] = useState(goal.year ? String(goal.year) : '');
  const [target, setTarget] = useState(goal.target ?? '');
  const save = useMutation({
    mutationFn: () => api.patch(`${plannerTasksPath}/${taskId}/goal-plan`, {
      life_area: area || null, goal_year: year ? Number(year) : null, annual_target: target.trim() || null,
    }),
    onSuccess: async () => { await refresh(); onDone(); },
  });
  const id = useId();
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(); };
  return <form className="planner-goal-plan-form" aria-label={`Plan for ${goal.title}`} onSubmit={submit}>
    <fieldset disabled={save.isPending}>
      <div><label htmlFor={`${id}-area`}>Life area</label>
        <select id={`${id}-area`} value={area} onChange={event => setArea(isLifeArea(event.target.value) ? event.target.value : '')}>
          <option value="">No life area</option>
          {lifeAreaEntries.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>
      <div><label htmlFor={`${id}-year`}>Year</label>
        <input id={`${id}-year`} type="number" inputMode="numeric" min={1900} max={9998} step={1} value={year}
          onChange={event => setYear(event.target.value)} /></div>
      <div><label htmlFor={`${id}-target`}>Annual target (optional)</label>
        <input id={`${id}-target`} maxLength={200} value={target} onChange={event => setTarget(event.target.value)} /></div>
      <div className="planner-goal-inline-actions">
        <button type="submit" className="btn-primary">{save.isPending ? 'Saving…' : 'Save plan'}</button>
        <button type="button" className="btn-secondary" onClick={onDone}>Cancel</button>
      </div>
    </fieldset>
    {save.isError && <p role="alert" className="planner-goal-meta">Could not save this plan. Try again.</p>}
  </form>;
}

function MilestoneQuarter({ goal, taskId, quarter, milestone, current }: {
  goal: Goal; taskId: string; quarter: GoalQuarter; milestone?: GoalMilestone; current: boolean;
}) {
  const refresh = useGoalRefresh();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const path = `${plannerTasksPath}/${taskId}/milestones/${quarter}`;
  const label = `Q${quarter} milestone for ${goal.title}`;
  const change = useMutation({
    mutationFn: (action: { kind: 'save'; title: string } | { kind: 'clear' } | { kind: 'status'; status: Outcome }) =>
      action.kind === 'save' ? api.put(path, { title: action.title })
        : action.kind === 'clear' ? api.delete(path) : api.patch(`${path}/status`, { status: action.status }),
    onSuccess: async (_, action) => { await refresh(); if (action.kind !== 'status') setEditing(false); },
  });
  const id = useId();
  const pendingStatus = change.isPending && change.variables.kind === 'status' ? change.variables.status : undefined;
  return <li className="planner-goal-quarter" data-current={current || undefined} data-milestone={milestone?.status ?? 'none'}>
    <span className="planner-goal-quarter-label">Q{quarter}{current && <span className="visually-hidden"> (this quarter)</span>}</span>
    {editing ? <form className="planner-goal-milestone-form" onSubmit={event => {
      event.preventDefault();
      if (title.trim()) change.mutate({ kind: 'save', title: title.trim() });
    }}>
      <label htmlFor={`${id}-title`} className="visually-hidden">{label}</label>
      <input id={`${id}-title`} value={title} maxLength={200} required autoFocus disabled={change.isPending}
        onChange={event => setTitle(event.target.value)} />
      <div className="planner-goal-inline-actions">
        <button type="submit" className="btn-primary" disabled={change.isPending || !title.trim()} aria-label={`Save ${label}`}>Save</button>
        {milestone && <button type="button" className="btn-secondary" disabled={change.isPending} aria-label={`Clear ${label}`}
          onClick={() => change.mutate({ kind: 'clear' })}>Clear</button>}
        <button type="button" className="btn-secondary" disabled={change.isPending} onClick={() => { change.reset(); setEditing(false); }}>Cancel</button>
      </div>
    </form> : <>
      <p className="planner-goal-quarter-title">{milestone?.title ?? 'No milestone'}</p>
      {milestone && <select value={pendingStatus ?? milestone.status} disabled={change.isPending}
        aria-label={`Q${quarter} milestone status for ${goal.title}`}
        onChange={event => change.mutate({ kind: 'status', status: event.target.value as Outcome })}>
        {Object.entries(outcomeNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>}
      <button type="button" className="btn-secondary" aria-label={`${milestone ? 'Edit' : 'Add'} ${label}`}
        onClick={() => { change.reset(); setTitle(milestone?.title ?? ''); setEditing(true); }}>{milestone ? 'Edit' : 'Add'}</button>
    </>}
    {change.isError && <p role="alert" className="planner-goal-meta">Could not update this milestone. Try again.</p>}
  </li>;
}

function GoalCard({ goal, today, selected = false }: { goal: Goal; today: string; selected?: boolean }) {
  const dateLabel = goal.status === 'attention' ? 'Past target' : 'Target';
  const [planning, setPlanning] = useState(selected);
  const card = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) card.current?.scrollIntoView({ block: 'start' });
  }, [selected]);
  const currentYear = Number(today.slice(0, 4));
  const currentQuarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  return <li ref={card} className="planner-goal-card" data-selected={selected || undefined} data-status={goal.status} data-outcome={goal.outcome} data-life-area={goal.lifeArea ?? 'none'}>
    <div className="planner-goal-main">
      <div className="planner-goal-card-meta">
        <span className="planner-goal-area">{lifeAreaName(goal.lifeArea)}</span>
        <span className="planner-goal-meta">{goal.area}{goal.year ? ` · ${goal.year}` : ''}</span>
        <span className="planner-count planner-goal-badge">{goal.outcome && goal.outcome !== 'in_progress' ? outcomeNames[goal.outcome]
          : goal.status === 'attention' ? 'Past target'
          : goal.status === 'active' && goal.cadence ? goal.cadence : statusNames[goal.status]}</span>
      </div>
      <h4><Link to={goal.path}>{goal.title}</Link></h4>
      <GoalProgress goal={goal} />
      {goal.date && <p className="planner-goal-meta">{dateLabel}: <time dateTime={goal.date}>{format(parseISO(goal.date), 'PP')}</time></p>}
      {goal.target && <p className="planner-goal-target">Annual target: {goal.target}</p>}
      {goal.commitment && <p className="planner-goal-meta">Audit commitment: {goal.commitment}</p>}
      {goal.taskId && goal.outcome && <GoalOutcome goal={{ ...goal, taskId: goal.taskId, outcome: goal.outcome }} />}
      {goal.taskId && <>
        <ol className="planner-goal-milestones" aria-label={`Quarterly milestones for ${goal.title}`}>
          {quarters.map(quarter => <MilestoneQuarter key={quarter} goal={goal} taskId={goal.taskId!} quarter={quarter}
            milestone={goal.milestones?.find(item => item.quarter === quarter)}
            current={quarter === currentQuarter && (goal.year ?? currentYear) === currentYear} />)}
        </ol>
        {planning ? <GoalPlanEditor goal={goal} taskId={goal.taskId} onDone={() => setPlanning(false)} />
          : <button type="button" className="btn-secondary planner-goal-plan-button" aria-label={`Edit plan for ${goal.title}`}
            onClick={() => setPlanning(true)}>{goal.lifeArea ? 'Edit plan' : 'Assign life area'}</button>}
      </>}
    </div>
    <DetailPanel title={goal.title} trigger="View goal" triggerLabel={`View ${goal.title}`} centered>
      {close => <>
        <p>{lifeAreaName(goal.lifeArea)} · {goal.area} · {goal.outcome ? outcomeNames[goal.outcome] : statusNames[goal.status]}{goal.cadence ? ` · ${goal.cadence}` : ''}</p>
        <GoalProgress goal={goal} />
        {goal.target && <p>Annual target{goal.year ? ` for ${goal.year}` : ''}: {goal.target}</p>}
        {goal.date && <p>{dateLabel}: <time dateTime={goal.date}>{format(parseISO(goal.date), 'PP')}</time></p>}
        {goal.commitment && <p>Audit commitment: {goal.commitment}</p>}
        <Link className="btn-primary planner-goal-source" to={goal.path} onClick={close}>Open in {goal.area}</Link>
      </>}
    </DetailPanel>
  </li>;
}

export default function PlannerGoals() {
  const today = useLocalCalendarDate();
  const year = Number(today.slice(0, 4));
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  const [area, setArea] = useState<AreaFilter>('');
  const [params] = useSearchParams();
  // Year-end review links here with ?year=&goal= to revise one Planner goal.
  const [goalYear, setGoalYear] = useState(() => {
    const requested = Number(params.get('year'));
    return Number.isInteger(requested) && requested >= 1900 && requested <= 9998 ? requested : year;
  });
  const [selectedGoal] = useState(() => params.get('goal'));
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<GoalStatus | 'all'>('all');
  const userId = useAuthStore(state => state.user?.id);
  const layoutKey = userId ? `lifeos-planner-goals-layout:${userId}` : null;
  const [savedLayout, setSavedLayout] = useState<{ key: string | null; layout: GoalLayout } | null>(null);
  const layout = savedLayout?.key === layoutKey ? savedLayout.layout
    : readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list';
  const controlsId = useId();
  const savings = useQuery({ queryKey: ['savings-goals'], queryFn: ({ signal }) =>
    api.get<SavingsGoal[]>('/savings-goals', { signal }).then(response => response.data) });
  const plans = useQuery({ queryKey: ['financial-plans'], queryFn: ({ signal }) =>
    api.get<FinancePlan[]>('/financial-plans', { signal }).then(response => response.data) });
  const career = useQuery({ queryKey: ['career-goals', 'overview'], queryFn: ({ signal }) =>
    fetchPagedGoals<SourceGoal>('/career-goals', signal) });
  const health = useQuery({ queryKey: ['health-goals', today, 'overview'], queryFn: ({ signal }) =>
    fetchPagedGoals<HealthGoal>('/health-goals', signal, today) });
  const resolutions = usePlannerTasks('resolution', today);
  const commitments = useQueries({ queries: [`Q${quarter}/${year}`, quarter === 1 ? `Q4/${year - 1}` : `Q${quarter - 1}/${year}`].map(period => ({
    queryKey: ['commitment-actions', period],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<CommitmentAction[]>(`${commitmentPath}/${period}`, { signal }).then(response => response.data),
  })) });
  const goals = new Map<string, Goal>();
  for (const goal of savings.data ?? []) goals.set(`savings_goal:${goal.id}`, {
    path: `/dashboard/finance?view=goals&goal=${encodeURIComponent(goal.id)}&goalType=savings`, title: goal.name,
    area: 'Finance', lifeArea: 'finance', detail: `Saved: ${financeMoney(goal.currency, goal.current_amount)} of ${financeMoney(goal.currency, goal.target_amount)}`,
    status: goalStatus(goal.status, today, dateKey(goal.target_date)), date: dateKey(goal.target_date),
    progress: progress(goal.current_amount, goal.target_amount),
  });
  for (const plan of plans.data ?? []) {
    if (plan.status === 'cancelled') continue;
    const amount = plan.current_amount === null ? 'Not recorded' : financeMoney('USD', plan.current_amount);
    goals.set(`financial_plan:${plan.id}`, {
      path: `/dashboard/finance?view=goals&goal=${encodeURIComponent(plan.id)}&goalType=plan`, title: plan.title,
      area: 'Finance', lifeArea: 'finance', detail: `${plan.plan_type === 'debt_payoff' ? 'Paid down' : 'Recorded progress'}: ${amount} of ${financeMoney('USD', plan.target_amount)}`,
      status: goalStatus(plan.status, today, dateKey(plan.target_date)), date: dateKey(plan.target_date),
      progress: progress(plan.current_amount, plan.target_amount),
    });
  }
  const abandoned = new Set((career.data ?? []).filter(goal => goal.status === 'abandoned').map(goal => `career_goal:${goal.id}`));
  for (const goal of career.data ?? []) {
    if (abandoned.has(`career_goal:${goal.id}`)) continue;
    goals.set(`career_goal:${goal.id}`, {
      path: `/dashboard/employment?view=goals&record=${encodeURIComponent(goal.id)}`, title: goal.title,
      area: 'Employment', lifeArea: 'career', detail: 'Career goal', date: dateKey(goal.target_date),
      status: goalStatus(goal.status, today, dateKey(goal.target_date)),
    });
  }
  for (const goal of health.data ?? []) {
    const period = goal.period === 'one_time' ? undefined : goal.period;
    const unit = goal.unit ? ` ${goal.unit}` : '';
    const detail = goal.current_value == null ? 'No progress logged'
      : goal.target_value == null ? `${Number(goal.current_value)}${unit} logged`
        : `${Number(goal.current_value)} of ${Number(goal.target_value)}${unit}`;
    goals.set(`health_goal:${goal.id}`, {
      path: `/dashboard/health?view=goals&goal=${encodeURIComponent(goal.id)}`, title: goal.title,
      area: 'Health', lifeArea: 'health', detail, cadence: period ? healthGoalPeriods[period] : 'One-time',
      date: period ? undefined : dateKey(goal.target_date),
      status: goalStatus(goal.status, today, period ? undefined : dateKey(goal.target_date)),
      periodLabel: period && labelPeriod(period, today), progress: progress(goal.current_value, goal.target_value),
    });
  }
  for (const task of resolutions.data ?? []) {
    const outcome: Outcome = task.completed_at ? 'completed' : task.goal_status ?? 'in_progress';
    goals.set(`task:${task.id}`, {
      path: `${plannerPaths.tasks}?view=resolution&task=${encodeURIComponent(task.id)}`, title: task.title, area: 'Planner',
      lifeArea: isLifeArea(task.life_area) ? task.life_area : null, year: task.goal_year ?? null, target: task.annual_target ?? null,
      milestones: task.milestones ?? [],
      detail: task.notes || 'Planner goal', date: dateKey(task.due_on), taskId: task.id, outcome,
      status: outcome === 'not_completed' ? 'attention' : goalStatus(outcome === 'completed' ? 'completed' : 'active', today, dateKey(task.due_on)),
    });
  }
  for (const query of commitments) for (const action of query.data ?? []) {
    const key = `${action.destination}:${action.record_id}`;
    const goal = goals.get(key);
    if (goal) goal.commitment ??= action.commitment;
    else if (action.title && !abandoned.has(key) && action.progress !== 'abandoned') goals.set(key, {
      path: commitmentRecordPath(action), title: action.title, commitment: action.commitment,
      area: action.destination === 'career_goal' ? 'Employment' : action.destination === 'savings_goal' ? 'Finance' : 'Planner',
      lifeArea: action.destination === 'career_goal' ? 'career' : action.destination === 'savings_goal' ? 'finance' : null,
      detail: action.destination === 'habit' ? action.progress ?? 'Linked habit' : 'Linked action',
      status: goalStatus(action.progress ?? 'active', today),
    });
  }
  const sources = [savings, plans, career, health, resolutions, ...commitments];
  const namedSources = [
    { label: 'savings goals', query: savings }, { label: 'financial plans', query: plans },
    { label: 'employment goals', query: career }, { label: 'health goals', query: health },
    { label: 'resolutions', query: resolutions },
    ...commitments.map((query, index) => ({ label: `${index ? 'previous' : 'current'} quarter Audit commitments`, query })),
  ];
  const term = search.trim().toLowerCase();
  const inYear = [...goals.entries()].filter(([, goal]) => goalInYear(goal, goalYear, year));
  const years = [...new Set([year - 1, year, year + 1, goalYear,
    ...[...goals.values()].flatMap(goal => goal.year ?? (goal.date ? [Number(goal.date.slice(0, 4))] : []))])].sort((a, b) => a - b);
  const matching = inYear.filter(([, goal]) => (!area || (goal.lifeArea ?? 'none') === area) && [
    goal.title, goal.area, lifeAreaName(goal.lifeArea), goal.detail, goal.target, goal.commitment, goal.cadence, goal.periodLabel,
  ].filter(Boolean).join(' ').toLowerCase().includes(term));
  const summaryQuarter = goalYear === year ? quarter : goalYear < year ? 4 : 1;
  const summary = [...lifeAreaEntries, ...(inYear.some(([, goal]) => !goal.lifeArea) ? [['none', 'No life area'] as const] : [])]
    .map(([key, label]) => {
      const rows = inYear.map(([, goal]) => goal).filter(goal => (goal.lifeArea ?? 'none') === key);
      return { key, label, total: rows.length, onTrack: rows.filter(goal => goal.status !== 'attention').length,
        milestones: rows.flatMap(goal => goal.milestones?.filter(item => item.quarter === summaryQuarter) ?? []) };
    });
  const groups = statuses.map(status => ({ status, rows: matching.filter(([, goal]) => status === goal.status) }));
  const count = filter === 'all' ? matching.length : groups.find(group => group.status === filter)?.rows.length ?? 0;
  const ready = sources.every(query => query.isSuccess);
  const clearFilters = () => { setSearch(''); setArea(''); setFilter('all'); setGoalYear(year); };
  return <section className="planner-goals planner-view-stack" aria-labelledby="planner-goals-title">
    <header className="planner-panel planner-panel-heading planner-goal-heading">
      <div>
        <h2 id="planner-goals-title">My goals</h2>
        <p>Add a Planner goal here, or review goals from Finance, Employment, and Health.</p>
      </div>
      <div className="planner-add-actions"><PlannerAdd goalOnly onGoalAdded={clearFilters} /></div>
    </header>
    <div className="planner-goal-controls">
      <div className="planner-goal-options" role="group" aria-label="Goal status">
        {(['all', ...statuses] as const).map(status => <button key={status} type="button" className="btn-secondary"
          aria-pressed={status === filter} onClick={() => setFilter(status)}>
          {statusNames[status]} ({status === 'all' ? matching.length : groups.find(group => group.status === status)?.rows.length})
        </button>)}
      </div>
      <div className="planner-goal-fields">
        <div><label htmlFor={`${controlsId}-search`}>Search goals</label>
          <input id={`${controlsId}-search`} type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Search title, area, or commitment" /></div>
        <div><label htmlFor={`${controlsId}-area`}>Life area</label>
          <select id={`${controlsId}-area`} value={area}
            onChange={event => setArea(isLifeArea(event.target.value) || event.target.value === 'none' ? event.target.value as AreaFilter : '')}>
            <option value="">All life areas</option>
            {lifeAreaEntries.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            <option value="none">No life area</option>
          </select></div>
        <div><label htmlFor={`${controlsId}-year`}>Year</label>
          <select id={`${controlsId}-year`} value={goalYear} onChange={event => setGoalYear(Number(event.target.value))}>
            {years.map(item => <option key={item} value={item}>{item}</option>)}
          </select></div>
        <button type="button" className="btn-secondary" onClick={clearFilters}>
          Clear filters
        </button>
      </div>
      <div className="planner-goal-result-bar">
        <p role="status">{count} {count === 1 ? 'goal' : 'goals'} {ready ? 'match' : 'found so far'}</p>
        <div className="planner-goal-options" role="group" aria-label="Goal layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary" aria-pressed={mode === layout}
            onClick={() => { setSavedLayout({ key: layoutKey, layout: mode }); writeLocalWorkspace(layoutKey, mode); }}>
            {mode === 'list' ? 'List' : 'Grid'}
          </button>)}
        </div>
      </div>
    </div>
    <section className="planner-panel planner-goal-summary" aria-labelledby={`${controlsId}-summary`}>
      <h3 id={`${controlsId}-summary`}>Life areas in {goalYear}</h3>
      <table>
        <thead><tr><th scope="col">Life area</th><th scope="col">Goals</th><th scope="col">On track</th>
          <th scope="col">Q{summaryQuarter} milestone</th></tr></thead>
        <tbody>{summary.map(row => <tr key={row.key} data-empty={!row.total || undefined}>
          <th scope="row"><button type="button" className="planner-goal-summary-area" aria-pressed={area === row.key}
            onClick={() => setArea(area === row.key ? '' : row.key)}>{row.label}</button></th>
          <td data-label="Goals">{row.total}</td>
          <td data-label="On track">{row.onTrack}</td>
          <td data-label={`Q${summaryQuarter} milestone`}>{row.milestones.length
            ? row.milestones.map(item => `${item.title} (${outcomeNames[item.status]})`).join('; ') : '—'}</td>
        </tr>)}</tbody>
      </table>
    </section>
    {sources.some(query => query.isPending) && <p role="status">Loading goal sources…</p>}
    {namedSources.filter(({ query }) => query.isError).map(({ label, query }) => <ErrorMessage key={label}
      message={`Could not load ${label}. Available goals are shown.`} retryLabel={`Retry ${label}`}
      retrying={query.isFetching} onRetry={() => void query.refetch()} />)}
    <div className="planner-view-stack planner-goal-results" data-layout={layout}>
      {groups.filter(({ status, rows }) => rows.length && (filter === 'all' || filter === status)).map(({ status, rows }) => {
        const title = `${groupNames[status]} (${rows.length})`;
        const list = <ul className="planner-goal-list">{rows.map(([key, goal]) => <GoalCard key={key} goal={goal} today={today}
          selected={Boolean(selectedGoal) && goal.taskId === selectedGoal} />)}</ul>;
        return filter === 'all' && !term && (status === 'paused' || status === 'completed')
          ? <details key={status} className="planner-panel planner-disclosure"><summary>{title}</summary>{list}</details>
          : <section key={status} className="planner-goal-group" aria-labelledby={`planner-goals-${status}`}>
            <h3 id={`planner-goals-${status}`}>{title}</h3>{list}
          </section>;
      })}
      {!count && ready && <p className="planner-panel">{goals.size ? 'No goals match these filters.' : 'No goals or linked commitments yet.'}</p>}
    </div>
  </section>;
}
