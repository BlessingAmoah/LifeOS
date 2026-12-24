import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import ErrorMessage from '../components/ErrorMessage';
import CardActions from '../components/CardActions';
import PlannerConversionButton from '../components/PlannerConversionButton';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { taskRepeatRules, useTaskCompletion, useTaskOverview, type OverviewTask } from '../hooks/usePlannerTasks';
import { plannerPaths } from '../utils/planner';

const filters = [
  { id: 'all', label: 'All open' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'unscheduled', label: 'Unscheduled' },
  { id: 'overdue', label: 'Overdue' },
] as const;
const planNames = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly', resolution: 'Resolution' };
const scheduledOn = (task: OverviewTask) => task.due_on ?? task.starts_on;
const isOverdue = (task: OverviewTask, today: string) => Boolean(!task.completed_at && task.due_on && task.due_on < today);

export function isTaskOverview(view: string | null) {
  return view === null || filters.some(filter => filter.id === view);
}

export default function PlannerTaskOverview() {
  const [params, setParams] = useSearchParams();
  const filter = filters.find(item => item.id === params.get('view')) ?? filters[0];
  const today = useLocalCalendarDate();
  const tasks = useTaskOverview();
  const completion = useTaskCompletion();
  const selected = params.get('task');
  const focus = useCallback((element: HTMLLIElement | null) => { element?.focus(); }, []);
  const open = (tasks.data ?? []).filter(task => !task.completed_at);
  const completed = (tasks.data ?? []).filter(task => task.completed_at);
  const visible = open.filter(task => {
    if (filter.id === 'overdue') return isOverdue(task, today);
    if (filter.id === 'scheduled') return scheduledOn(task) && !isOverdue(task, today);
    if (filter.id === 'unscheduled') return !scheduledOn(task);
    return true;
  });
  const hiddenSelection = selected && !visible.some(task => task.id === selected) && !completed.some(task => task.id === selected);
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
            onChange={event => completion.mutate({ id: task.id, completed: event.target.checked })} />
        </label>
        <div className="planner-row-title">
          <Link className="planner-detail planner-task-link" to={{ pathname: plannerPaths.tasks, search: source.toString() }}>
            {task.title}
          </Link>
          <small>{overdue ? 'Overdue · ' : ''}{task.period === 'todo' ? (date ? 'Due' : 'Unscheduled') : `${planNames[task.period]}${date ? ' plan ·' : ''}`}
            {date && <> <time dateTime={date}>{date === today ? 'Today' : format(parseISO(date), 'MMM d, yyyy')}</time></>}
            {task.repeat_rule && ` · ${task.repeat_ended ? 'Repeat ended' : `Repeats ${taskRepeatRules[task.repeat_rule].toLowerCase()}`}`}
          </small>
        </div>
        {!task.repeat_rule && <CardActions name={task.title}>
          {close => <PlannerConversionButton kind="task" id={task.id} closeActions={close} />}
        </CardActions>}
      </li>;
    })}
  </ul>;

  return <section aria-labelledby="planner-task-overview">
    <header className="planner-heading">
      <h2 id="planner-task-overview">Tasks</h2>
      <label className="planner-task-filter">Show tasks <select value={filter.id} onChange={event => {
        const view = event.currentTarget.value;
        setParams(view === 'all' ? {} : { view });
      }}>
        {filters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
    </header>
    {tasks.isPending && <p role="status">Loading tasks…</p>}
    {tasks.isError && <ErrorMessage message="Could not load tasks." onRetry={() => void tasks.refetch()} />}
    {completion.isError && <ErrorMessage message="Could not update the task. Try again." />}
    {completion.isSuccess && <div>
      <p role="status">{completion.variables.completed ? 'Marked complete.' : 'Reopened.'}</p>
      {completion.variables.completed && <button type="button" className="btn-secondary"
        onClick={() => completion.mutate({ id: completion.variables.id, completed: false })}>Undo completion</button>}
    </div>}
    {tasks.isSuccess && hiddenSelection && <p role="status">This task is not in this view.</p>}
    {visible.length > 0 ? render(visible) : tasks.isSuccess && <p>No {filter.id === 'all' ? 'open' : filter.id} tasks.</p>}
    {completed.length > 0 && <details className="planner-task-history" open={completed.some(task => task.id === selected) || undefined}>
      <summary>Recently completed ({completed.length})</summary>
      {render(completed)}
    </details>}
  </section>;
}
