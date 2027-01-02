import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import ErrorMessage from '../components/ErrorMessage';
import CardActions from '../components/CardActions';
import { MoveTaskButton } from '../components/PlannerConversionButton';
import PlannerLayoutOptions from '../components/PlannerLayoutOptions';
import { TaskReschedule } from '../components/PlannerQuickActions';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePlannerLayout } from '../hooks/usePlannerLayout';
import { taskRepeatRules, useTaskCompletion, useTaskOverview, type OverviewTask } from '../hooks/usePlannerTasks';
import ShortHelp from '../components/ShortHelp';
import { isOverdue, plannerPaths } from '../utils/planner';
import { firstOccurrences, overdueTasks } from '../utils/plannerOverdue';

const filters = [
  { id: 'all', label: 'All open' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'unscheduled', label: 'Unscheduled' },
  { id: 'overdue', label: 'Overdue' },
] as const;
const planNames = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly', resolution: 'Resolution' };
const scheduledOn = (task: OverviewTask) => task.due_on ?? task.starts_on;
const groups = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Due today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'unscheduled', label: 'Unscheduled' },
] as const;

export function isTaskOverview(view: string | null) {
  return view === null || filters.some(filter => filter.id === view);
}

export default function PlannerTaskOverview() {
  const [params, setParams] = useSearchParams();
  const filter = filters.find(item => item.id === params.get('view')) ?? filters[0];
  const today = useLocalCalendarDate();
  const tasks = useTaskOverview();
  const completion = useTaskCompletion();
  const activityLayout = usePlannerLayout('tasks');
  const heading = useRef<HTMLHeadingElement>(null);
  const [rescheduleNotice, setRescheduleNotice] = useState('');
  const undo = useRef<HTMLButtonElement>(null);
  const selected = params.get('task');
  const focus = useCallback((element: HTMLLIElement | null) => { element?.focus(); }, []);
  // Goals live in My goals, so they are neither listed nor counted as tasks.
  const listed = (tasks.data ?? []).filter(task => task.period !== 'resolution');
  const completed = listed.filter(task => task.completed_at);
  const overdueRows = overdueTasks(listed, today);
  const grouped: Record<typeof groups[number]['id'], OverviewTask[]> = {
    overdue: overdueRows.map(row => row.task), today: [], upcoming: [], unscheduled: [] };
  for (const task of firstOccurrences(listed.filter(item => !item.completed_at && !isOverdue(item, today)))) {
    const date = scheduledOn(task);
    grouped[date === today ? 'today' : date ? 'upcoming' : 'unscheduled'].push(task);
  }
  const missed = new Map(overdueRows.map(row => [row.task.id, row.earlier.length]));
  const openCount = groups.reduce((total, { id }) => total + grouped[id].length, 0);
  const visible = groups.filter(({ id }) => grouped[id].length > 0 &&
    (filter.id === 'all' || filter.id === id || (filter.id === 'scheduled' && (id === 'today' || id === 'upcoming'))));
  const hiddenSelection = selected && !visible.some(({ id }) => grouped[id].some(task => task.id === selected)) &&
    !completed.some(task => task.id === selected);
  const hasActivePlans = grouped.upcoming.some(task => task.starts_on && task.starts_on < today && !task.due_on);

  useEffect(() => {
    if (completion.isSuccess && document.activeElement === heading.current) undo.current?.focus();
  }, [completion.isSuccess]);

  const render = (items: OverviewTask[]) => <ul className="planner-rows" role="list">
    {items.map(task => {
      const date = scheduledOn(task);
      const done = Boolean(task.completed_at);
      const overdue = isOverdue(task, today);
      const dueToday = task.period === 'todo' && !done && task.due_on === today;
      const sourceDate = dueToday ? today : task.starts_on;
      const source = new URLSearchParams({ view: dueToday ? 'daily' : task.period, task: task.id });
      if (sourceDate) source.set('date', sourceDate);
      return <li key={task.id} className={done ? 'is-done' : undefined}
        tabIndex={selected === task.id ? -1 : undefined} ref={selected === task.id ? focus : undefined}>
        <label className="planner-check">
          <input type="checkbox" checked={done} disabled={completion.isPending || task.repeat_ended}
            aria-label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
            onChange={event => {
              if (document.activeElement === event.currentTarget) heading.current?.focus();
              completion.mutate({ id: task.id, completed: event.currentTarget.checked });
            }} />
        </label>
        <div className="planner-row-title">
          <Link className="planner-detail planner-task-link" to={{ pathname: plannerPaths.tasks, search: source.toString() }}>
            {task.title}
          </Link>
          {task.repeat_rule && !done && date && <span className="planner-repeat-pill">
            {overdue ? `Missed ${format(parseISO(date), 'MMM d')}${missed.get(task.id) ? ` · ${missed.get(task.id)! + 1}×` : ''}`
              : `↻ ${date === today ? 'Today' : format(parseISO(date), 'MMM d')}`}</span>}
          <small>{overdue ? 'Overdue · ' : ''}{task.period === 'todo' ? (date ? 'Due' : 'Unscheduled') : `${planNames[task.period]}${date ? ' plan ·' : ''}`}
            {date && <> <time dateTime={date}>{date === today ? 'Today' : format(parseISO(date), 'MMM d, yyyy')}</time></>}
            {task.repeat_rule && ` · ${task.repeat_ended ? 'Repeat ended' : `Repeats ${taskRepeatRules[task.repeat_rule].toLowerCase()}`}`}
          </small>
        </div>
        {!task.repeat_ended && <CardActions name={task.title}>
          {close => <MoveTaskButton task={task} closeActions={close} />}
        </CardActions>}
        {date && (task.period === 'daily' || task.period === 'todo') && <TaskReschedule task={task} date={date}
          disabled={completion.isPending} onSaved={message => {
            setRescheduleNotice(message);
            heading.current?.focus({ preventScroll: true });
          }} />}
      </li>;
    })}
  </ul>;

  return <section className="planner-task-overview" aria-labelledby="planner-task-overview" data-activity-layout={activityLayout.layout}>
    <header className="planner-task-overview-card planner-task-overview-intro">
      <div className="planner-task-overview-heading">
        <h2 id="planner-task-overview" ref={heading} tabIndex={-1}>Tasks</h2>
        {tasks.isSuccess && <span className="planner-task-overview-count">{openCount} open</span>}
        <ShortHelp term="the task list">Goals stay in My goals and are not counted as tasks. A repeating task is shown once with its next date.</ShortHelp>
      </div>
      <p>Review open work across your plans and to-dos.</p>
      <div className="planner-task-filter" role="group" aria-label="Show tasks">
        {filters.map(({ id, label }) => <button key={id} type="button" className="btn-secondary"
          aria-pressed={filter.id === id} onClick={() => {
            setRescheduleNotice('');
            setParams(id === 'all' ? {} : { view: id });
          }}>{label}</button>)}
      </div>
      <PlannerLayoutOptions label="Tasks layout" {...activityLayout} />
    </header>
    {tasks.isPending && <p role="status">Loading tasks…</p>}
    {tasks.isError && <ErrorMessage message="Could not load tasks." onRetry={() => void tasks.refetch()} />}
    {completion.isError && <ErrorMessage message="Could not update the task. Try again." />}
    {rescheduleNotice && <p className="daily-undo" role="status">{rescheduleNotice}</p>}
    {completion.isSuccess && <div className="planner-task-overview-feedback">
      <p role="status">{completion.variables.completed ? 'Marked complete.' : 'Reopened.'}</p>
      {completion.variables.completed && <button type="button" className="btn-secondary" ref={undo}
        onClick={() => {
          heading.current?.focus();
          completion.mutate({ id: completion.variables.id, completed: false });
        }}>Undo completion</button>}
    </div>}
    {tasks.isSuccess && hiddenSelection && <p role="status">This task is not in this view.</p>}
    {visible.map(({ id, label }) => <section className="planner-task-overview-card" key={id} data-task-group={id}
      aria-labelledby={`planner-task-group-${id}`}>
      <div className="planner-task-overview-heading">
        <h3 id={`planner-task-group-${id}`}>{id === 'upcoming' && hasActivePlans ? 'Upcoming & active plans' : label}</h3>
        <span className="planner-task-overview-count">{grouped[id].length}</span>
      </div>
      {render(grouped[id])}
    </section>)}
    {tasks.isSuccess && !visible.length && <p className="planner-task-overview-card">No {filter.id === 'all' ? 'open' : filter.id} tasks.</p>}
    {completed.length > 0 && <details className="planner-task-overview-card planner-task-history"
      open={completed.some(task => task.id === selected) || undefined}>
      <summary>Recently completed ({completed.length})</summary>
      {render(completed)}
    </details>}
  </section>;
}
