import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueries, useQueryClient } from '@tanstack/react-query';
import { endOfWeek, format, parseISO, startOfWeek } from 'date-fns';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import CardActions from '../components/CardActions';
import ErrorMessage from '../components/ErrorMessage';
import { commitmentPath, commitmentRecordPath, type CommitmentAction } from '../components/QuarterlyCommitmentAction';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import {
  plannerTasksPath, usePlannerTasks,
  type GoalMilestone, type GoalOutcome, type GoalQuarter, type GoalResult, type LifeArea,
} from '../hooks/usePlannerTasks';
import { isLifeArea, lifeAreas } from '../utils/lifeAreas';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { financeMoney } from '../utils/finance';
import { healthGoalPeriods, healthGoalProgress, type HealthGoalPeriod } from '../utils/healthGoalPeriods';
import { plannerPaths } from '../utils/planner';
import ShortHelp from '../components/ShortHelp';
import PlannerAdd from './PlannerAdd';

type SourceGoal = { id: string; title: string; status: string; target_date?: string | null;
  unit?: string };
type SavingsGoal = Omit<SourceGoal, 'title'> & { name: string; current_amount: string; target_amount: string; currency: string };
type FinancePlan = SourceGoal & { plan_type: string; current_amount: string | null; target_amount: string };
type HealthGoal = SourceGoal & { current_value?: string | number | null; target_value?: string | number | null;
  lower_is_better?: boolean; start_value?: string | number | null;
  period?: HealthGoalPeriod | 'one_time' };
type Area = 'Finance' | 'Employment' | 'Health' | 'Planner';
type GoalStatus = 'attention' | 'active' | 'paused' | 'completed' | 'released';
type GoalLayout = 'list' | 'grid';
type Outcome = GoalOutcome;
type Goal = { path: string; title: string; area: Area; lifeArea: LifeArea | null; detail: string; status: GoalStatus;
  taskId?: string; outcome?: GoalResult; date?: string; cadence?: string; periodLabel?: string; progress?: { current: number; target: number }; commitment?: string;
  year?: number | null; target?: string | null; milestones?: GoalMilestone[];
  // Base API path for this goal's Q1–Q4 milestones, and the year they belong to.
  milestonePath?: string; milestoneYear?: number; quarterProgress?: QuarterProgress[]; measure?: Measure };
type SourceMilestone = GoalMilestone & { goal_type: string; goal_id: string };
// Calculated progress for one Finance, Employment, or Health goal quarter.
type QuarterProgress = { goal_type: string; goal_id: string; quarter: GoalQuarter; status: Outcome | null; live: boolean;
  value: number | null; target: number | null; start?: number | null; end?: number | null;
  items?: { kind: string; id: string; title: string; date: string }[] };
type Measure = { kind: 'money'; currency: string } | { kind: 'count' } | { kind: 'health'; unit: string };
const measureHelp: Record<Measure['kind'], string> = {
  money: 'A quarter compares the saved amount before it starts with the amount at its end. The target is a quarter of the annual goal unless you set one.',
  count: 'A quarter counts the impact notes, learning, milestones, and feedback linked to this goal. One linked record completes it unless you set a target.',
  health: 'A quarter adds up what you logged toward this goal during those months, against the goal target for every period in the quarter.',
};
const proofNames: Record<string, string> = { impact: 'Impact', learning: 'Learning', milestone: 'Milestone', feedback: 'Feedback' };
function formatMeasure(measure: Measure | undefined, value: number) {
  if (measure?.kind === 'money') return financeMoney(measure.currency, String(value));
  const number = Number(value.toFixed(2)).toLocaleString();
  if (measure?.kind === 'count') return `${number} ${value === 1 ? 'record' : 'records'}`;
  return measure?.kind === 'health' && measure.unit ? `${number} ${measure.unit}` : number;
}
const goalMilestonesPath = '/goal-milestones';
type AreaFilter = LifeArea | 'none' | '';
const quarters = [1, 2, 3, 4] as const;
const lifeAreaEntries = Object.entries(lifeAreas) as [LifeArea, string][];
const lifeAreaName = (area: LifeArea | null) => area ? lifeAreas[area] : 'No life area';
const statuses = ['attention', 'active', 'paused', 'completed', 'released'] as const;
// A goal belongs to its set year, else its target year. Undated goals and unfinished goals from earlier years show in the current year.
function goalInYear(goal: Goal, selected: number, current: number) {
  if (goal.year != null) return goal.year === selected;
  const dated = goal.date ? Number(goal.date.slice(0, 4)) : null;
  if (dated === selected) return true;
  return selected === current && (dated == null || (dated < current && goal.status !== 'completed' && goal.status !== 'released'));
}
const statusNames = { all: 'All', attention: 'Needs attention', active: 'Active', paused: 'Paused', completed: 'Completed', released: 'Released' };
const outcomeNames: Record<Outcome, string> = { in_progress: 'In progress', partial: 'Partial', completed: 'Completed', not_completed: 'Not completed' };
const resultNames: Record<GoalResult, string> = { ...outcomeNames, released: 'Released' };
const groupNames = { ...statusNames, active: 'Active goals' };
type Chip = 'on_track' | 'attention' | 'partial' | 'not_completed' | 'completed' | 'released' | 'paused';
const chips: Chip[] = ['on_track', 'attention', 'partial', 'not_completed', 'completed', 'released', 'paused'];
const chipNames: Record<Chip, string> = { on_track: 'On track', attention: 'Past target', partial: 'Partial',
  not_completed: 'Not completed', completed: 'Completed', released: 'Released', paused: 'Paused' };
// A recorded outcome wins over the date-based status, so a partial goal past its target reads "Partial".
const goalChip = (goal: Goal): Chip => goal.status === 'released' || goal.status === 'completed' ? goal.status
  : goal.outcome === 'partial' || goal.outcome === 'not_completed' ? goal.outcome
    : goal.status === 'active' ? 'on_track' : goal.status;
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

function GoalOutcome({ goal, onChanged }: { goal: Goal & { taskId: string; outcome: GoalResult }; onChanged: () => void }) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: (status: GoalResult) => api.patch(`${plannerTasksPath}/${goal.taskId}/goal-status`, { status }),
    // A new status can move the row to another group, so close the actions panel before the list refreshes.
    onSuccess: () => { onChanged(); return client.invalidateQueries({ queryKey: ['planner-tasks'] }); },
  });
  const id = useId();
  return <div className="planner-goal-outcome">
    <label htmlFor={id}>Goal status</label>
    <select id={id} value={change.isPending ? change.variables : goal.outcome} disabled={change.isPending}
      aria-label={`Status for ${goal.title}`} onChange={event => change.mutate(event.target.value as GoalResult)}>
      {Object.entries(resultNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    {goal.outcome !== 'released' && <button type="button" className="btn-secondary" disabled={change.isPending}
      onClick={() => change.mutate('released')}>{change.isPending && change.variables === 'released' ? 'Releasing…' : 'Release goal'}</button>}
    {change.isError && <p role="alert" className="planner-goal-meta">Could not update this goal. Try again.</p>}
  </div>;
}

const useGoalRefresh = () => {
  const client = useQueryClient();
  return () => Promise.all([client.invalidateQueries({ queryKey: ['planner-tasks'] }),
    client.invalidateQueries({ queryKey: ['goal-milestones'] })]);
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

// A manual status wins; otherwise calculated progress decides, and a plain milestone shows its own status.
function quarterState(goal: Goal, quarter: GoalQuarter) {
  const milestone = goal.milestones?.find(row => row.quarter === quarter);
  const auto = goal.quarterProgress?.find(row => row.quarter === quarter);
  const state: Outcome | 'none' = milestone?.status_manual ? milestone.status : auto?.status ?? milestone?.status ?? 'none';
  return { milestone, auto, state, automatic: !milestone?.status_manual && !!auto?.status };
}

function QuarterProgressSummary({ goal, quarter, progress }: { goal: Goal; quarter: GoalQuarter; progress?: QuarterProgress }) {
  const measure = goal.measure;
  if (!progress || progress.value === null) {
    return <p className="planner-goal-meta">{progress && !progress.live && progress.status === null && progress.target !== null
      && progress.value === null ? 'No progress recorded for this quarter.' : 'Nothing to measure for this quarter yet.'}</p>;
  }
  const kind = measure?.kind ?? 'health';
  return <div className="planner-goal-auto" data-live={progress.live || undefined}>
    <p className="planner-goal-auto-heading">
      <strong>{progress.live ? 'So far this quarter' : `Q${quarter} result`}</strong>
      <ShortHelp term={`Q${quarter} progress for ${goal.title}`}>{measureHelp[kind]}</ShortHelp>
    </p>
    <dl>
      <div><dt>{kind === 'count' ? 'Linked' : kind === 'money' ? 'Saved' : 'Logged'}</dt>
        <dd>{formatMeasure(measure, progress.value)}</dd></div>
      {progress.target !== null && <div><dt>Target</dt><dd>{formatMeasure(measure, progress.target)}</dd></div>}
      {progress.start != null && progress.end != null && <div><dt>Start → end</dt>
        <dd>{formatMeasure(measure, progress.start)} → {formatMeasure(measure, progress.end)}</dd></div>}
    </dl>
    {!!progress.items?.length && <ul className="planner-goal-proof" aria-label={`Linked records in Q${quarter}`}>
      {progress.items.map(item => <li key={`${item.kind}:${item.id}`}>
        <span>{proofNames[item.kind] ?? item.kind}</span> {item.title}{' '}
        <time dateTime={item.date}>{format(parseISO(item.date), 'PP')}</time>
      </li>)}
    </ul>}
  </div>;
}

function MilestoneQuarter({ goal, basePath, quarter }: { goal: Goal; basePath: string; quarter: GoalQuarter }) {
  const refresh = useGoalRefresh();
  const { milestone, auto, state, automatic } = quarterState(goal, quarter);
  // Finance, Employment, and Health goals calculate progress; Planner goals keep manual milestones only.
  const measured = !!goal.quarterProgress;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('');
  const path = `${basePath}/${quarter}`;
  const label = `Q${quarter} milestone for ${goal.title}`;
  const change = useMutation({
    mutationFn: (action: { kind: 'save'; title: string; target: string } | { kind: 'clear' } | { kind: 'status'; status: Outcome | 'auto' }) =>
      action.kind === 'save' ? api.put(path, measured
        ? { title: action.title || null, target: action.target ? Number(action.target) : null } : { title: action.title })
        : action.kind === 'clear' ? api.delete(path) : api.patch(`${path}/status`, { status: action.status }),
    onSuccess: async (_, action) => { await refresh(); if (action.kind !== 'status') setEditing(false); },
  });
  const id = useId();
  const pendingStatus = change.isPending && change.variables.kind === 'status' ? change.variables.status : undefined;
  const canSave = title.trim() || (measured && Number(target) > 0);
  const statusValue = pendingStatus ?? (measured && !milestone?.status_manual ? 'auto' : milestone?.status ?? 'in_progress');
  return <div className="planner-goal-quarter" data-milestone={state}>
    <h4>Q{quarter} milestone</h4>
    {measured && <QuarterProgressSummary goal={goal} quarter={quarter} progress={auto} />}
    {editing ? <form className="planner-goal-milestone-form" onSubmit={event => {
      event.preventDefault();
      if (canSave) change.mutate({ kind: 'save', title: title.trim(), target });
    }}>
      <label htmlFor={`${id}-title`} className={measured ? undefined : 'visually-hidden'}>
        {measured ? <>Milestone <span className="planner-goal-meta">(optional)</span><span className="visually-hidden"> {label}</span></> : label}
      </label>
      <input id={`${id}-title`} value={title} maxLength={200} required={!measured} autoFocus disabled={change.isPending}
        aria-label={label} onChange={event => setTitle(event.target.value)} />
      {measured && <>
        <label htmlFor={`${id}-target`}>Quarter target <span className="planner-goal-meta">(optional)</span></label>
        <input id={`${id}-target`} type="number" inputMode="decimal" min={0.01} step="any" value={target}
          aria-label={`Q${quarter} target for ${goal.title}`} placeholder={auto?.target != null && !milestone?.target
            ? String(auto.target) : undefined} disabled={change.isPending} onChange={event => setTarget(event.target.value)} />
      </>}
      <div className="planner-goal-inline-actions">
        <button type="submit" className="btn-primary" disabled={change.isPending || !canSave} aria-label={`Save ${label}`}>Save</button>
        {milestone && <button type="button" className="btn-secondary" disabled={change.isPending} aria-label={`Clear ${label}`}
          onClick={() => change.mutate({ kind: 'clear' })}>Clear</button>}
        <button type="button" className="btn-secondary" disabled={change.isPending} onClick={() => { change.reset(); setEditing(false); }}>Cancel</button>
      </div>
    </form> : <>
      <p className="planner-goal-quarter-title">{milestone?.title || (measured ? 'No milestone note.' : 'No milestone yet.')}</p>
      {measured && milestone?.target != null && <p className="planner-goal-meta">Quarter target: {formatMeasure(goal.measure, milestone.target)}</p>}
      {(milestone || measured) && <div className="planner-goal-outcome">
        <label htmlFor={`${id}-status`}>Status</label>
        <select id={`${id}-status`} value={statusValue} disabled={change.isPending}
          aria-label={`Q${quarter} milestone status for ${goal.title}`}
          onChange={event => change.mutate({ kind: 'status', status: event.target.value as Outcome | 'auto' })}>
          {measured && <option value="auto">Automatic{auto?.status ? ` (${outcomeNames[auto.status]})` : ''}</option>}
          {Object.entries(outcomeNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </div>}
      {automatic && <p className="planner-goal-meta">Marked automatically.</p>}
      <button type="button" className="btn-secondary" aria-label={`${milestone?.title || milestone?.target ? 'Edit' : 'Add'} ${label}`}
        onClick={() => {
          change.reset(); setTitle(milestone?.title ?? ''); setTarget(milestone?.target == null ? '' : String(milestone.target)); setEditing(true);
        }}>{milestone?.title || milestone?.target ? 'Edit' : measured ? 'Add note or target' : 'Add milestone'}</button>
    </>}
    {change.isError && <p role="alert" className="planner-goal-meta">Could not update this milestone. Try again.</p>}
  </div>;
}

const milestoneMarks: Record<Outcome | 'none', string> = { completed: '✓', partial: '◐', not_completed: '✕', in_progress: '●', none: '+' };

// Q1–Q4 chips; each opens one drawer that can switch between quarters.
function QuarterStrip({ goal, basePath, today }: { goal: Goal; basePath: string; today: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [quarter, setQuarter] = useState<GoalQuarter | null>(null);
  const titleId = useId();
  const currentYear = Number(today.slice(0, 4));
  const currentQuarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  const stripYear = goal.milestoneYear ?? goal.year ?? currentYear;
  const isCurrent = (item: GoalQuarter) => item === currentQuarter && stripYear === currentYear;
  const describe = (item: GoalQuarter) => {
    const { milestone, auto, state, automatic } = quarterState(goal, item);
    if (state === 'none') return milestone?.title || 'not set';
    const measured = automatic && auto?.value != null
      ? ` automatically, ${formatMeasure(goal.measure, auto.value)}${auto.target != null ? ` of ${formatMeasure(goal.measure, auto.target)}` : ''}` : '';
    return `${milestone?.title || 'not set'}, ${outcomeNames[state]}${measured}`;
  };
  return <>
    <ol className="planner-goal-qstrip" aria-label={`Quarterly milestones for ${goal.title}`}>
      {quarters.map(item => {
        const { state, automatic } = quarterState(goal, item);
        return <li key={item}>
          <button type="button" className="planner-goal-q" data-milestone={state} data-current={isCurrent(item) || undefined}
            data-automatic={automatic || undefined} aria-haspopup="dialog"
            aria-label={`Q${item} milestone for ${goal.title}: ${describe(item)}${isCurrent(item) ? ' (this quarter)' : ''}`}
            onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              setQuarter(item);
              dialog.current?.showModal();
            }}>Q{item}<span aria-hidden="true">{milestoneMarks[state]}</span></button>
        </li>;
      })}
    </ol>
    <dialog ref={dialog} className="detail-panel planner-goal-drawer" aria-labelledby={titleId}
      onClose={event => { if (!event.currentTarget.open) setQuarter(null); }}>
      <header className="detail-panel-heading">
        <h3 id={titleId}>{goal.title}</h3>
        <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()}>Close details</button>
      </header>
      {quarter && <div className="detail-panel-content">
        <p className="planner-goal-meta">{lifeAreaName(goal.lifeArea)} · {stripYear}</p>
        <div className="planner-goal-options planner-goal-quarter-switch" role="group" aria-label="Quarter">
          {quarters.map(item => <button key={item} type="button" className="btn-secondary" aria-pressed={item === quarter}
            data-milestone={quarterState(goal, item).state} onClick={() => setQuarter(item)}>
            Q{item}{isCurrent(item) && <span className="visually-hidden"> (this quarter)</span>}
          </button>)}
        </div>
        <MilestoneQuarter key={quarter} goal={goal} basePath={basePath} quarter={quarter} />
      </div>}
    </dialog>
  </>;
}

function GoalRow({ goal, today, selected = false }: { goal: Goal; today: string; selected?: boolean }) {
  const dateLabel = goal.status === 'attention' ? 'Past target' : 'Target';
  const [planning, setPlanning] = useState(selected);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'start' });
  }, [selected]);
  const chip = goalChip(goal);
  const planLabel = goal.lifeArea ? 'Edit plan' : 'Assign life area';
  return <li ref={row} className="planner-goal-row" data-selected={selected || undefined} data-status={goal.status}
    data-outcome={goal.outcome} data-chip={chip} data-life-area={goal.lifeArea ?? 'none'}>
    <div className="planner-goal-main">
      <h4><Link to={goal.path}>{goal.title}</Link></h4>
      <p className="planner-goal-meta">
        <span className="planner-goal-area">{lifeAreaName(goal.lifeArea)}</span>
        {' '}{goal.area}{goal.year ? ` · ${goal.year}` : ''}{goal.cadence ? ` · ${goal.cadence}` : ''}
        {goal.date && <> · {dateLabel}: <time dateTime={goal.date}>{format(parseISO(goal.date), 'PP')}</time></>}
      </p>
      {!goal.taskId && <GoalProgress goal={goal} />}
      {goal.target && <p className="planner-goal-target">Annual target: {goal.target}</p>}
      {goal.commitment && <p className="planner-goal-meta">Audit commitment: {goal.commitment}</p>}
    </div>
    <span className="planner-goal-chip" data-chip={chip}>{chipNames[chip]}</span>
    {goal.milestonePath ? <QuarterStrip goal={goal} basePath={goal.milestonePath} today={today} />
      : <span className="planner-goal-no-strip" />}
    <CardActions name={goal.title}>{close => <>
      <p>{lifeAreaName(goal.lifeArea)} · {goal.area} · {chipNames[chip]}</p>
      {goal.taskId && goal.detail !== 'Planner goal' && <p>{goal.detail}</p>}
      {goal.taskId && goal.outcome && <GoalOutcome goal={{ ...goal, taskId: goal.taskId, outcome: goal.outcome }} onChanged={close} />}
      {goal.taskId && <button type="button" className="btn-secondary" aria-label={`Edit plan for ${goal.title}`}
        onClick={() => { close(); setPlanning(true); }}>{planLabel}</button>}
      <Link className="btn-primary" to={goal.path} onClick={close}>Open in {goal.area}</Link>
    </>}</CardActions>
    {planning && goal.taskId && <GoalPlanEditor goal={goal} taskId={goal.taskId} onDone={() => setPlanning(false)} />}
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
  const [filter, setFilter] = useState<Chip | 'all'>('all');
  const [showEmptyAreas, setShowEmptyAreas] = useState(false);
  // The life-area summary starts open on wider screens and collapsed on phones.
  const [areasOpen, setAreasOpen] = useState(() => typeof matchMedia !== 'function' || matchMedia('(min-width: 768px)').matches);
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
  const sourceMilestones = useQuery({ queryKey: ['goal-milestones', goalYear], queryFn: ({ signal }) =>
    api.get<SourceMilestone[]>(goalMilestonesPath, { signal, params: { year: goalYear } }).then(response => response.data) });
  const quarterProgress = useQuery({ queryKey: ['goal-milestones', goalYear, 'progress', today], queryFn: ({ signal }) =>
    api.get<QuarterProgress[]>(`${goalMilestonesPath}/progress`, { signal, params: { year: goalYear, today } })
      .then(response => response.data) });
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
    progress: progress(goal.current_amount, goal.target_amount), measure: { kind: 'money', currency: goal.currency },
  });
  for (const plan of plans.data ?? []) {
    if (plan.status === 'cancelled') continue;
    const amount = plan.current_amount === null ? 'Not recorded' : financeMoney('USD', plan.current_amount);
    goals.set(`financial_plan:${plan.id}`, {
      path: `/dashboard/finance?view=goals&goal=${encodeURIComponent(plan.id)}&goalType=plan`, title: plan.title,
      area: 'Finance', lifeArea: 'finance', detail: `${plan.plan_type === 'debt_payoff' ? 'Paid down' : 'Recorded progress'}: ${amount} of ${financeMoney('USD', plan.target_amount)}`,
      status: goalStatus(plan.status, today, dateKey(plan.target_date)), date: dateKey(plan.target_date),
      progress: progress(plan.current_amount, plan.target_amount), measure: { kind: 'money', currency: 'USD' },
    });
  }
  const abandoned = new Set((career.data ?? []).filter(goal => goal.status === 'abandoned').map(goal => `career_goal:${goal.id}`));
  for (const goal of career.data ?? []) {
    if (abandoned.has(`career_goal:${goal.id}`)) continue;
    goals.set(`career_goal:${goal.id}`, {
      path: `/dashboard/employment?view=goals&record=${encodeURIComponent(goal.id)}`, title: goal.title,
      area: 'Employment', lifeArea: 'career', detail: 'Career goal', date: dateKey(goal.target_date),
      status: goalStatus(goal.status, today, dateKey(goal.target_date)), measure: { kind: 'count' },
    });
  }
  for (const goal of health.data ?? []) {
    const period = goal.period === 'one_time' ? undefined : goal.period;
    const unit = goal.unit ? ` ${goal.unit}` : '';
    const direction = goal.lower_is_better ? healthGoalProgress(goal) : undefined;
    const detail = goal.current_value == null ? 'No progress logged'
      : goal.target_value == null ? `${Number(goal.current_value)}${unit} logged`
        : direction ? direction.done ? `${Number(goal.current_value)}${unit} · target ${Number(goal.target_value)}${unit} reached`
          : `${direction.remaining}${unit} to go · ${Number(goal.current_value)} → ${Number(goal.target_value)}${unit}`
          : `${Number(goal.current_value)} of ${Number(goal.target_value)}${unit}`;
    goals.set(`health_goal:${goal.id}`, {
      path: `/dashboard/health?view=goals&goal=${encodeURIComponent(goal.id)}`, title: goal.title,
      area: 'Health', lifeArea: 'health', detail, cadence: period ? healthGoalPeriods[period] : 'One-time',
      date: period ? undefined : dateKey(goal.target_date),
      status: goalStatus(goal.status, today, period ? undefined : dateKey(goal.target_date)),
      periodLabel: period && labelPeriod(period, today),
      progress: direction ? { current: Math.round(direction.ratio * 100), target: 100 } : progress(goal.current_value, goal.target_value),
      measure: { kind: 'health', unit: goal.unit ?? '' },
    });
  }
  for (const task of resolutions.data ?? []) {
    const outcome: GoalResult = task.completed_at ? 'completed' : task.goal_status ?? 'in_progress';
    goals.set(`task:${task.id}`, {
      path: `${plannerPaths.tasks}?view=resolution&task=${encodeURIComponent(task.id)}`, title: task.title, area: 'Planner',
      lifeArea: isLifeArea(task.life_area) ? task.life_area : null, year: task.goal_year ?? null, target: task.annual_target ?? null,
      milestones: task.milestones ?? [],
      detail: task.notes || 'Planner goal', date: dateKey(task.due_on), taskId: task.id, outcome,
      milestonePath: `${plannerTasksPath}/${task.id}/milestones`,
      status: outcome === 'not_completed' ? 'attention' : outcome === 'released' ? 'released' : goalStatus(outcome === 'completed' ? 'completed' : 'active', today, dateKey(task.due_on)),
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
  // Finance, Employment, and Health goals keep Q1–Q4 milestones per year.
  for (const [key, goal] of goals) {
    const [type, id] = key.split(':');
    if (goal.taskId || !['savings_goal', 'financial_plan', 'career_goal', 'health_goal'].includes(type)) continue;
    goal.milestonePath = `${goalMilestonesPath}/${type}/${id}/${goalYear}`;
    goal.milestoneYear = goalYear;
    goal.milestones = (sourceMilestones.data ?? []).filter(row => row.goal_type === type && row.goal_id === id)
      .map(({ quarter, title, status, target, status_manual }) => ({ quarter, title, status, target, status_manual }));
    goal.quarterProgress = (quarterProgress.data ?? []).filter(row => row.goal_type === type && row.goal_id === id);
  }
  const sources = [savings, plans, career, health, resolutions, ...commitments];
  const namedSources = [
    { label: 'savings goals', query: savings }, { label: 'financial plans', query: plans },
    { label: 'employment goals', query: career }, { label: 'health goals', query: health },
    { label: 'resolutions', query: resolutions }, { label: 'quarterly milestones', query: sourceMilestones },
    { label: 'quarter progress', query: quarterProgress },
    ...commitments.map((query, index) => ({ label: `${index ? 'previous' : 'current'} quarter Audit commitments`, query })),
  ];
  const term = search.trim().toLowerCase();
  const inYear = [...goals.entries()].filter(([, goal]) => goalInYear(goal, goalYear, year));
  const years = [...new Set([year - 1, year, year + 1, goalYear,
    ...[...goals.values()].flatMap(goal => goal.year ?? (goal.date ? [Number(goal.date.slice(0, 4))] : []))])].sort((a, b) => a - b);
  const matching = inYear.filter(([, goal]) => (!area || (goal.lifeArea ?? 'none') === area) && [
    goal.title, goal.area, lifeAreaName(goal.lifeArea), goal.detail, goal.target, goal.commitment, goal.cadence, goal.periodLabel,
  ].filter(Boolean).join(' ').toLowerCase().includes(term));
  const summary = [...lifeAreaEntries, ...(inYear.some(([, goal]) => !goal.lifeArea) ? [['none', 'No life area'] as const] : [])]
    .map(([key, label]) => {
      const rows = inYear.map(([, goal]) => goal).filter(goal => (goal.lifeArea ?? 'none') === key);
      return { key, label, total: rows.length, onTrack: rows.filter(goal => goalChip(goal) === 'on_track').length };
    });
  const usedAreas = summary.filter(row => row.total);
  const emptyAreas = summary.filter(row => !row.total);
  const chipCounts = Object.fromEntries(chips.map(chip => [chip, matching.filter(([, goal]) => goalChip(goal) === chip).length])) as Record<Chip, number>;
  const shown = filter === 'all' ? matching : matching.filter(([, goal]) => goalChip(goal) === filter);
  const groups = statuses.map(status => ({ status, rows: shown.filter(([, goal]) => status === goal.status) }));
  const count = shown.length;
  const ready = sources.every(query => query.isSuccess);
  const clearFilters = () => { setSearch(''); setArea(''); setFilter('all'); setGoalYear(year); };
  const filtered = Boolean(term || area || filter !== 'all' || goalYear !== year);
  return <section className="planner-goals planner-panel planner-goal-card" aria-labelledby="planner-goals-title">
    <header className="planner-goal-heading">
      <h2 id="planner-goals-title">My goals<span aria-hidden="true"> · {goalYear}</span></h2>
      <label htmlFor={`${controlsId}-year`} className="visually-hidden">Year</label>
      <select id={`${controlsId}-year`} className="planner-goal-year" value={goalYear} onChange={event => setGoalYear(Number(event.target.value))}>
        {years.map(item => <option key={item} value={item}>{item}</option>)}
      </select>
      <div className="planner-add-actions"><PlannerAdd goalOnly onGoalAdded={clearFilters} /></div>
    </header>
    <section className="planner-goal-summary" aria-labelledby={`${controlsId}-summary`}>
      <details open={areasOpen} onToggle={event => setAreasOpen(event.currentTarget.open)}>
        <summary>
          <h3 id={`${controlsId}-summary`}>Life areas<span className="visually-hidden"> in {goalYear}</span></h3>
          <span className="planner-count">{usedAreas.filter(row => row.key !== 'none').length} of {lifeAreaEntries.length} with goals</span>
        </summary>
        <div className="planner-goal-area-chips" role="group" aria-label="Filter by life area">
          {[...usedAreas, ...(showEmptyAreas ? emptyAreas : [])].map(row => <button key={row.key} type="button"
            className="planner-goal-area-chip" data-empty={!row.total || undefined} aria-pressed={area === row.key}
            onClick={() => setArea(area === row.key ? '' : row.key)}>
            {row.label} <b>{row.total}</b>{' '}
            <span className="visually-hidden">{row.total === 1 ? 'goal' : 'goals'}, {row.onTrack} on track</span>
          </button>)}
          {emptyAreas.length > 0 && <button type="button" className="planner-goal-empty-toggle"
            aria-expanded={showEmptyAreas} onClick={() => setShowEmptyAreas(value => !value)}>
            {showEmptyAreas ? 'Hide empty areas' : `Show ${emptyAreas.length} empty ${emptyAreas.length === 1 ? 'area' : 'areas'}`}
          </button>}
        </div>
      </details>
    </section>
    <div className="planner-goal-controls">
      <div className="growth-chips planner-goal-status-chips" role="group" aria-label="Goal status">
        {(['all', ...chips] as const).filter(chip => chip === 'all' || chip === filter || chipCounts[chip])
          .map(chip => {
            const label = chip === 'all' ? 'All' : chipNames[chip];
            const total = chip === 'all' ? matching.length : chipCounts[chip];
            return <button key={chip} type="button" className="growth-chip" data-chip={chip} aria-label={`${label} (${total})`}
              aria-pressed={chip === filter} onClick={() => setFilter(chip)}>
              {label}<span className="growth-chip-count">{total}</span>
            </button>;
          })}
      </div>
      <div className="planner-goal-toolbar">
        <label htmlFor={`${controlsId}-search`} className="visually-hidden">Search goals</label>
        <input id={`${controlsId}-search`} type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder="Search goals" />
        <label htmlFor={`${controlsId}-area`} className="visually-hidden">Life area</label>
        <select id={`${controlsId}-area`} value={area}
          onChange={event => setArea(isLifeArea(event.target.value) || event.target.value === 'none' ? event.target.value as AreaFilter : '')}>
          <option value="">All life areas</option>
          {lifeAreaEntries.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          <option value="none">No life area</option>
        </select>
        {filtered && <button type="button" className="btn-secondary" onClick={clearFilters}>Clear filters</button>}
        <p role="status" className="planner-goal-meta">{count} {count === 1 ? 'goal' : 'goals'} {ready ? 'match' : 'found so far'}</p>
        <div className="growth-actions growth-layout-toggle planner-goal-layout" role="group" aria-label="Goal layout">
          {(['list', 'grid'] as const).map(mode => <button key={mode} type="button"
            className={mode === layout ? 'btn-primary' : 'btn-secondary'} aria-pressed={mode === layout}
            onClick={() => { setSavedLayout({ key: layoutKey, layout: mode }); writeLocalWorkspace(layoutKey, mode); }}>
            {mode === 'list' ? 'List' : 'Grid'}
          </button>)}
        </div>
      </div>
    </div>
    {sources.some(query => query.isPending) && <p role="status">Loading goal sources…</p>}
    {namedSources.filter(({ query }) => query.isError).map(({ label, query }) => <ErrorMessage key={label}
      message={`Could not load ${label}. Available goals are shown.`} retryLabel={`Retry ${label}`}
      retrying={query.isFetching} onRetry={() => void query.refetch()} />)}
    <div className="planner-view-stack planner-goal-results" data-layout={layout}>
      {groups.filter(({ rows }) => rows.length).map(({ status, rows }) => {
        const title = `${groupNames[status]} (${rows.length})`;
        const list = <ul className="planner-goal-list">{rows.map(([key, goal]) => <GoalRow key={key} goal={goal} today={today}
          selected={Boolean(selectedGoal) && goal.taskId === selectedGoal} />)}</ul>;
        return filter === 'all' && !term && (status === 'paused' || status === 'released')
          ? <details key={status} className="planner-disclosure planner-goal-group"><summary>{title}</summary>{list}</details>
          : <section key={status} className="planner-goal-group" aria-labelledby={`planner-goals-${status}`}>
            <h3 id={`planner-goals-${status}`}>{title}</h3>{list}
          </section>;
      })}
      {!count && ready && <p className="planner-panel">{goals.size ? 'No goals match these filters.' : 'No goals or linked commitments yet.'}</p>}
    </div>
  </section>;
}
