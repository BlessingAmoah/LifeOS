import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams, type To } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import ShortHelp from '../components/ShortHelp';
import api from '../services/api';
import type { Task } from '../hooks/usePlannerTasks';
import PlannerConversionButton, { MoveTaskButton } from '../components/PlannerConversionButton';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import { DailyProgress, DailyUndo, useDailyActivityActions } from '../components/DailyActivityFeedback';
import PlannerLayoutOptions from '../components/PlannerLayoutOptions';
import { HabitQuickCheckIn, TaskReschedule } from '../components/PlannerQuickActions';
import type { PlanReturn } from '../components/PlannerReturnLink';
import { useDailyActivity } from '../hooks/useDailyActivity';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { taskRepeatRules } from '../hooks/usePlannerTasks';
import { usePlannerLayout } from '../hooks/usePlannerLayout';
import { habitStreak } from '../utils/habitStats';
import { flexibleWeek } from '../utils/habitWeek';
import { overdueTasks } from '../utils/plannerOverdue';
import { isPlannerCalendarDate, plannerHabitHistoryLink, plannerPaths, plannerTaskLink } from '../utils/planner';

const overdueRows = 5;

function OverdueRow({ task, earlier, busy, complete }: { task: Task; earlier: Task[]; busy: boolean; complete: () => void }) {
  const queryClient = useQueryClient();
  // Earlier misses of the same repeat are cleared together, so one row stands for them all.
  const skip = useMutation({
    mutationFn: async (all: boolean) => {
      for (const item of all ? [...earlier, task] : earlier) await api.delete(`/planner-tasks/${item.id}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['planner-tasks'] }),
  });
  const due = format(parseISO(task.due_on!), 'MMM d');
  return <li>
    <span className="planner-row-title">{task.title}</span>
    <span className="planner-overdue-actions">
      <span className="planner-overdue-pill">{task.repeat_rule ? `Missed ${due}${earlier.length ? ` · ${earlier.length + 1}×` : ''}` : `Due ${due}`}</span>
      {task.repeat_rule && <>
        <button type="button" className="btn-secondary" disabled={busy || skip.isPending} aria-label={`Mark ${task.title} from ${due} done`}
          onClick={() => { complete(); if (earlier.length) skip.mutate(false); }}>Done</button>
        <button type="button" className="btn-secondary" disabled={busy || skip.isPending} aria-label={`Skip ${task.title} from ${due}`}
          onClick={() => skip.mutate(true)}>{skip.isPending ? 'Skipping…' : 'Skip'}</button>
      </>}
    </span>
    {skip.isError && <p role="alert">Could not skip this task. Try again.</p>}
  </li>;
}

const filters = [
  ['all', 'All activities'], ['open', 'Needs action'], ['reviewed', 'Completed or skipped'],
  ['tasks', 'Tasks only'], ['habits', 'Habits only'],
] as const;

export default function PlannerToday() {
  const today = useLocalCalendarDate();
  const [params, setParams] = useSearchParams();
  const { hash, state } = useLocation();
  const navigate = useNavigate();
  const requestedDate = params.get('date') ?? '';
  const date = isPlannerCalendarDate(requestedDate) ? requestedDate : today;
  const filter = filters.find(([value]) => value === params.get('filter'))?.[0] ?? 'all';
  const returning: PlanReturn | undefined = state?.restorePlan;
  const activityLayout = usePlannerLayout('today');
  const filterControl = useRef<HTMLSelectElement>(null);
  const [rescheduleNotice, setRescheduleNotice] = useState('');
  const habitsHeading = useRef<HTMLHeadingElement>(null);
  const tasksHeading = useRef<HTMLHeadingElement>(null);
  const completedSummary = useRef<HTMLElement>(null);
  const daily = useDailyActivity(date);
  const { tasks, todos, habits, todayTasks, checkIns, habitsDone, habitsDue } = daily;
  const actions = useDailyActivityActions();
  const overdue = overdueTasks(todos.data, today);
  const nextTodo = (todos.data ?? []).filter(task => !task.completed_at && task.due_on && task.due_on > today)
    .sort((a, b) => a.due_on!.localeCompare(b.due_on!))[0];
  const selected = todayTasks.find(({ task }) => task.id === params.get('task'));
  const completed = todayTasks.filter(item => item.task.completed_at && item !== selected);
  const visibleTasks = todayTasks.filter(item => filter === 'reviewed' ? item.task.completed_at : !item.task.completed_at || item === selected);
  const visibleHabits = checkIns.filter(item => filter === 'open' ? !item.done && !item.skipped :
    filter === 'reviewed' ? item.done || item.skipped : true);
  const focusTask = useCallback((element: HTMLLIElement | null) => element?.focus(), []);

  useEffect(() => {
    if (hash === '#planner-habits') habitsHeading.current?.focus();
    else if (hash === '#planner-tasks') tasksHeading.current?.focus();
  }, [hash]);
  const pending = tasks.isPending || todos.isPending || habits.isPending;
  useEffect(() => {
    if (!returning || pending) return;
    const frame = requestAnimationFrame(() => {
      (document.getElementById(returning.trigger) ?? filterControl.current)?.focus({ preventScroll: true });
      window.scrollTo({ top: returning.scroll, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [returning, pending]);

  const select = (name: 'date' | 'filter', value: string) => {
    setRescheduleNotice('');
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete('task');
    setParams(next);
  };
  const openRecord = (event: MouseEvent<HTMLAnchorElement>, to: To, trigger: string, close: () => void) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const origin = new URLSearchParams(params);
    origin.set('date', date);
    const returnToPlan: PlanReturn = { search: origin.toString(), trigger, scroll: window.scrollY };
    close();
    void navigate(to, { state: { returnToPlan } });
  };

  return <section className="planner-today" aria-labelledby="planner-today">
    <header className="planner-progress planner-today-card">
      <h2 id="planner-today">{date === today ? 'Today' : 'Daily plan'} <time dateTime={date}>{format(parseISO(date), 'EEEE, MMM d')}</time></h2>
      <div className="planner-progress-values"><DailyProgress daily={daily} compact showPercentage selectedDay={date !== today} /></div>
      <div className="planner-today-controls">
        <label>Plan date <input type="date" min="1900-01-01" max="9998-12-31" value={date} onChange={event => {
          if (isPlannerCalendarDate(event.currentTarget.value)) select('date', event.currentTarget.value);
        }} /></label>
        {date !== today && <button type="button" className="btn-secondary" onClick={() => select('date', '')}>Go to today</button>}
        <label htmlFor="planner-today-filter">Show</label>
        <select id="planner-today-filter" ref={filterControl} value={filter} onChange={event => select('filter', event.target.value === 'all' ? '' : event.target.value)}>
          {filters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <PlannerLayoutOptions label="Today tasks and habits layout" {...activityLayout} />
      </div>
    </header>
    <DailyUndo actions={actions} />
    {rescheduleNotice && <p className="daily-undo" role="status">{rescheduleNotice}</p>}
    <div className="planner-today-layout">
      <div className="planner-today-stack" data-activity-layout={activityLayout.layout}>
        {filter !== 'habits' && <section className="planner-today-card planner-today-tasks" aria-labelledby="planner-tasks">
          <div className="planner-today-card-heading">
            <h3 id="planner-tasks" tabIndex={-1} ref={tasksHeading}>Tasks</h3>
            {tasks.isSuccess && todos.isSuccess && <span className="planner-today-count">{daily.tasksDone} / {todayTasks.length} done</span>}
          </div>
          {(tasks.isError || todos.isError) && <ErrorMessage message="Could not load all tasks."
            onRetry={() => { if (tasks.isError) void tasks.refetch(); if (todos.isError) void todos.refetch(); }} />}
          {tasks.isSuccess && todos.isSuccess && !(visibleTasks.length || (filter !== 'open' && completed.length)) &&
            <p>{filter === 'open' ? 'No tasks need action.' : filter === 'reviewed' ? 'No completed tasks.' : date === today ? 'No tasks due today.' : 'No tasks due on this date.'}</p>}
          {tasks.isSuccess && todos.isSuccess && params.has('task') && !selected && <p role="status">This task is not in {date === today ? 'today’s' : 'this'} plan.</p>}
          {visibleTasks.length > 0 && renderTasks(visibleTasks)}
          {completed.length > 0 && filter !== 'open' && filter !== 'reviewed' && <details className="planner-today-disclosure"
            open={completed.some(({task}) => returning?.trigger === `today-task-${task.id}`) || undefined}>
            <summary ref={completedSummary}>Completed tasks ({completed.length})</summary>
            {renderTasks(completed)}
          </details>}
        </section>}
        {filter !== 'tasks' && <section className="planner-today-card" aria-labelledby="planner-habits">
          <div className="planner-today-card-heading">
            <h3 id="planner-habits" tabIndex={-1} ref={habitsHeading}>Habits</h3>
            {habits.isSuccess && <span className="planner-today-count">{habitsDone} / {habitsDue} done</span>}
          </div>
          {habits.isError && <ErrorMessage message="Could not load habits." onRetry={() => void habits.refetch()} />}
          {habits.isSuccess && <p>{habitsDue > habitsDone
            ? `${habitsDue - habitsDone} ${habitsDue - habitsDone === 1 ? 'habit' : 'habits'} still to check in`
            : checkIns.length ? 'No outstanding check-ins.' : date === today ? 'No habits due today.' : 'No habits due on this date.'}</p>}
          {visibleHabits.length ? renderHabits(visibleHabits) : habits.isSuccess && filter === 'reviewed' && <p>No completed or skipped check-ins.</p>}
        </section>}
      </div>
      {date === today && (overdue.length > 0 || nextTodo?.due_on || daily.catchUp.length > 0) && <aside className="planner-today-stack"
        aria-label="Follow-up outside today’s progress">
        {overdue.length > 0 && <section className="planner-today-card planner-overdue" aria-labelledby="planner-overdue-title">
          <div className="planner-today-card-heading">
            <h3 id="planner-overdue-title"><Link to={`${plannerPaths.tasks}?view=overdue`}>Overdue ({overdue.length})</Link></h3>
            <ShortHelp term="overdue tasks">The count matches the rows listed. A missed repeat is its own row, separate from the current one; several misses of the same repeat share one row.</ShortHelp>
          </div>
          <ul className="planner-rows planner-overdue-rows" role="list">
            {overdue.slice(0, overdueRows).map(({ task, earlier }) => <OverdueRow key={task.id} task={task} earlier={earlier}
              busy={actions.busy} complete={() => actions.changeTask(task, true)} />)}
          </ul>
          {overdue.length > overdueRows && <Link to={`${plannerPaths.tasks}?view=overdue`}>View all {overdue.length}</Link>}
        </section>}
        {nextTodo?.due_on && <section className="planner-today-card" aria-labelledby="planner-upcoming">
          <h3 id="planner-upcoming">Upcoming</h3>
          <ul className="planner-calendar-items"><li>
            <Link to={`${plannerPaths.calendar}?date=${nextTodo.due_on}`}>{nextTodo.title} · {format(parseISO(nextTodo.due_on), 'MMM d')}</Link>
          </li></ul>
        </section>}
        {daily.catchUp.length > 0 && <section className="planner-today-card" aria-labelledby="planner-catch-up">
          <h3 id="planner-catch-up">Habit catch-up</h3>
          <p>Earlier in this period · not counted in today’s progress.</p>
          <details className="planner-today-disclosure" open={daily.catchUp.some(({habit}) => returning?.trigger === `today-habit-${habit.id}`) || undefined}>
            <summary>Earlier check-ins ({daily.catchUp.length})</summary>
            {renderHabits(daily.catchUp)}
          </details>
        </section>}
      </aside>}
    </div>
  </section>;

  function renderTasks(rows: typeof todayTasks) {
    return <ul className="planner-rows" role="list">
      {rows.map(item => {
          const { task, period } = item;
          const done = Boolean(task.completed_at);
          const targeted = item === selected;
          const trigger = `today-task-${task.id}`;
          const record = plannerTaskLink(task, done || date !== today ? period : 'daily', date);
          return <li key={`${period}:${task.id}`} className={done ? 'is-done' : undefined}
            tabIndex={targeted ? -1 : undefined} ref={targeted ? focusTask : undefined}>
            <label className="planner-check">
              <input type="checkbox" checked={done} disabled={actions.busy || task.repeat_ended}
                aria-label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
                onChange={event => {
                  if (event.currentTarget === document.activeElement) {
                    const destination = targeted
                      ? event.currentTarget.closest('li')
                      : !done ? completedSummary.current ?? tasksHeading.current : tasksHeading.current;
                    destination?.focus();
                  }
                  actions.changeTask(task, event.currentTarget.checked);
                }} />
            </label>
            <div className="planner-row-title">
              <DetailPanel title={task.title} trigger={task.title} triggerId={trigger} triggerClassName="planner-detail">
                {close => <>
                  {task.due_on && <p>Due {format(parseISO(task.due_on), 'MMM d, yyyy')}</p>}
                  <p>{task.notes || 'No notes.'}</p>
                  <Link className="btn-secondary" to={record} onClick={event => openRecord(event, record, trigger, close)}>Open in Tasks</Link>
                </>}
              </DetailPanel>
              <small>{targeted ? 'Selected task · ' : ''}{period === 'todo' ? date === today ? 'Due today' : 'To-do' : 'Daily task'}
                {task.repeat_rule && ` · ${task.repeat_ended ? 'Repeat ended' : `Repeats ${taskRepeatRules[task.repeat_rule].toLowerCase()}`}`}
                {done ? ' · Done' : ''}</small>
            </div>
            {!task.repeat_ended && <CardActions name={task.title}>
              {close => <MoveTaskButton task={task} closeActions={close} />}
            </CardActions>}
            <TaskReschedule task={task} date={date} disabled={actions.busy} onSaved={message => {
              setRescheduleNotice(message);
              tasksHeading.current?.focus({ preventScroll: true });
            }} />
          </li>;
        })}
    </ul>;
  }

  function renderHabits(rows: typeof checkIns) {
    return <ul className="planner-rows" role="list">
        {rows.map(({ habit, dueOn, done, skipped, log, week }) => {
          const status = done ? 'Done' : skipped ? 'Skipped' : log?.status === 'partial' ? 'Partial' : '';
          const habitLink = { pathname: plannerPaths.habits, search: new URLSearchParams({ view: 'list', record: habit.id }).toString() };
          const trigger = `today-habit-${habit.id}`;
          const logDate = log?.date ?? date;
          return <li className={done ? 'is-done' : undefined} key={habit.id}>
            <label className="planner-check">
              <input type="checkbox" checked={done} disabled={actions.busy || date > today}
                aria-label={`${done ? 'Reopen' : 'Complete'} ${habit.name}`}
                onChange={event => actions.changeHabit(habit, done ? logDate : date,
                  event.target.checked ? 'completed' : 'not_completed')} />
            </label>
            <div className="planner-row-title">
              <DetailPanel title={habit.name} trigger={habit.name} triggerId={trigger} triggerClassName="planner-detail">
                {close => <>
                  <p>{habit.recurring === false ? 'One-time habit' : `${habit.frequency ?? 'daily'} habit`} · Due {format(parseISO(dueOn), 'MMM d, yyyy')}</p>
                  {habit.recurring !== false && <p>{date === today ? 'Current streak' : 'Streak'}: {habitStreak(habit, habit.calendarDataWithStatus ?? [], date)}{week && ' met weeks'}</p>}
                  {log ? <PlannerCheckInLink key={log.date} habitId={habit.id} day={log.date} />
                    : <p>Save a check-in before linking a record.</p>}
                  <Link className="btn-secondary" to={plannerHabitHistoryLink(habit.id, date)} onClick={close}>Open habit history</Link>
                  <Link className="btn-secondary" to={habitLink} onClick={event => openRecord(event, habitLink, trigger, close)}>Open in Habits</Link>
                </>}
              </DetailPanel>
              <small>{week && `${week.done} of ${week.target} this week${status || dueOn === today ? ' · ' : ''}`}
                {status || (dueOn === today ? 'Due today' : week ? '' : flexibleWeek(habit) ? 'Due by Sunday' : `Due ${format(parseISO(dueOn), 'MMM d')}`)}</small>
            </div>
            <CardActions name={habit.name}>{close => <>
              <PlannerConversionButton kind="habit" id={habit.id} closeActions={close} />
              {!done && <button type="button" className="btn-secondary" disabled={actions.busy || date > today} onClick={() => {
                close();
                actions.changeHabit(habit, skipped ? logDate : date, skipped ? 'not_completed' : 'not_today');
              }}>{skipped ? 'Undo skip' : 'Skip check-in'}</button>}
              <Link className="btn-secondary" to={habitLink} onClick={event => openRecord(event, habitLink, trigger, close)}>Open in Habits</Link>
            </>}</CardActions>
            {date <= today && <HabitQuickCheckIn name={habit.name} date={logDate} status={log?.status} disabled={actions.busy}
              onSave={next => {
                if (filter === 'open' || filter === 'reviewed') filterControl.current?.focus({ preventScroll: true });
                actions.changeHabit(habit, logDate, next, true);
              }} />}
          </li>;
        })}
    </ul>;
  }
}
