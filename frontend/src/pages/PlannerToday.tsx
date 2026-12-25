import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import PlannerConversionButton, { MoveTaskButton } from '../components/PlannerConversionButton';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import { DailyProgress, DailyUndo, useDailyActivityActions } from '../components/DailyActivityFeedback';
import { useAuthStore } from '../context/AuthContext';
import { useDailyActivity } from '../hooks/useDailyActivity';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { taskRepeatRules } from '../hooks/usePlannerTasks';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { habitStreak } from '../utils/habitSchedule';
import { plannerHabitHistoryLink, plannerPaths, plannerTaskLink } from '../utils/planner';

export default function PlannerToday() {
  const today = useLocalCalendarDate();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const userId = useAuthStore(auth => auth.user?.id);
  const layoutKey = userId ? `lifeos-planner-today-layout:${userId}` : null;
  const [layout, setLayout] = useState<'list' | 'grid'>(() =>
    readLocalWorkspace<string>(layoutKey, 'list') === 'grid' ? 'grid' : 'list');
  const habitsHeading = useRef<HTMLHeadingElement>(null);
  const tasksHeading = useRef<HTMLHeadingElement>(null);
  const completedSummary = useRef<HTMLElement>(null);
  const daily = useDailyActivity(today);
  const { tasks, todos, habits, todayTasks, checkIns, habitsDone, habitsDue } = daily;
  const actions = useDailyActivityActions();
  const overdue = (todos.data ?? []).filter(task => !task.completed_at && task.due_on && task.due_on < today)
    .sort((a, b) => a.due_on!.localeCompare(b.due_on!));
  const nextTodo = (todos.data ?? []).filter(task => !task.completed_at && task.due_on && task.due_on > today)
    .sort((a, b) => a.due_on!.localeCompare(b.due_on!))[0];
  const selected = todayTasks.find(({ task }) => task.id === params.get('task'));
  const completed = todayTasks.filter(item => item.task.completed_at && item !== selected);
  const visibleTasks = todayTasks.filter(item => !item.task.completed_at || item === selected);
  const focusTask = useCallback((element: HTMLLIElement | null) => element?.focus(), []);

  useEffect(() => {
    if (hash === '#planner-habits') habitsHeading.current?.focus();
    else if (hash === '#planner-tasks') tasksHeading.current?.focus();
  }, [hash]);

  return <section className="planner-today" aria-labelledby="planner-today">
    <header className="planner-progress planner-today-card">
      <h2 id="planner-today">Today <time dateTime={today}>{format(parseISO(today), 'EEEE, MMM d')}</time></h2>
      <div className="planner-progress-values"><DailyProgress daily={daily} compact showPercentage /></div>
      <div className="planner-add-actions planner-today-display" role="group" aria-label="Today tasks and habits layout">
        {(['list', 'grid'] as const).map(mode => <button key={mode} type="button" className="btn-secondary"
          aria-pressed={layout === mode} onClick={() => {
            setLayout(mode);
            writeLocalWorkspace(layoutKey, mode);
          }}>{mode === 'list' ? 'List' : 'Grid'}</button>)}
      </div>
    </header>
    <DailyUndo actions={actions} />
    <div className="planner-today-layout">
      <div className="planner-today-stack" data-activity-layout={layout}>
        <section className="planner-today-card planner-today-tasks" aria-labelledby="planner-tasks">
          <div className="planner-today-card-heading">
            <h3 id="planner-tasks" tabIndex={-1} ref={tasksHeading}>Tasks</h3>
            {tasks.isSuccess && todos.isSuccess && <span className="planner-today-count">{daily.tasksDone} / {todayTasks.length} done</span>}
          </div>
          {(tasks.isError || todos.isError) && <ErrorMessage message="Could not load all tasks."
            onRetry={() => { if (tasks.isError) void tasks.refetch(); if (todos.isError) void todos.refetch(); }} />}
          {tasks.isSuccess && todos.isSuccess && !todayTasks.length && <p>No tasks due today.</p>}
          {tasks.isSuccess && todos.isSuccess && params.has('task') && !selected && <p role="status">This task is not in today’s plan.</p>}
          {visibleTasks.length > 0 && renderTasks(visibleTasks)}
          {completed.length > 0 && <details className="planner-today-disclosure">
            <summary ref={completedSummary}>Completed tasks ({completed.length})</summary>
            {renderTasks(completed)}
          </details>}
        </section>
        <section className="planner-today-card" aria-labelledby="planner-habits">
          <div className="planner-today-card-heading">
            <h3 id="planner-habits" tabIndex={-1} ref={habitsHeading}>Habits</h3>
            {habits.isSuccess && <span className="planner-today-count">{habitsDone} / {habitsDue} done</span>}
          </div>
          {habits.isError && <ErrorMessage message="Could not load habits." onRetry={() => void habits.refetch()} />}
          {habits.isSuccess && <p>{habitsDue > habitsDone
            ? `${habitsDue - habitsDone} ${habitsDue - habitsDone === 1 ? 'habit' : 'habits'} still to check in`
            : checkIns.length ? 'No outstanding check-ins.' : 'No habits due today.'}</p>}
          {checkIns.length > 0 && renderHabits(checkIns)}
        </section>
      </div>
      {(overdue.length > 0 || nextTodo?.due_on || daily.catchUp.length > 0) && <aside className="planner-today-stack"
        aria-label="Follow-up outside today’s progress">
        {overdue.length > 0 && <section className="planner-today-card planner-overdue" aria-labelledby="planner-overdue-title">
          <h3 id="planner-overdue-title"><Link to={`${plannerPaths.tasks}?view=overdue`}>Overdue ({overdue.length})</Link></h3>
          <p>{overdue[0].title} · Due {format(parseISO(overdue[0].due_on!), 'MMM d')}</p>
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
          <details className="planner-today-disclosure">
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
              <DetailPanel title={task.title} trigger={task.title} triggerClassName="planner-detail">
                {close => <>
                  {task.due_on && <p>Due {format(parseISO(task.due_on), 'MMM d, yyyy')}</p>}
                  <p>{task.notes || 'No notes.'}</p>
                  <Link className="btn-secondary" to={plannerTaskLink(task, done ? period : 'daily', today)} onClick={close}>Open in Tasks</Link>
                </>}
              </DetailPanel>
              <small>{targeted ? 'Selected task · ' : ''}{period === 'todo' ? 'Due today' : 'Daily task'}
                {task.repeat_rule && ` · ${task.repeat_ended ? 'Repeat ended' : `Repeats ${taskRepeatRules[task.repeat_rule].toLowerCase()}`}`}
                {done ? ' · Done' : ''}</small>
            </div>
            {!task.repeat_ended && <CardActions name={task.title}>
              {close => <MoveTaskButton task={task} closeActions={close} />}
            </CardActions>}
          </li>;
        })}
    </ul>;
  }

  function renderHabits(rows: typeof checkIns) {
    return <ul className="planner-rows" role="list">
        {rows.map(({ habit, dueOn, done, skipped, log }) => {
          const status = done ? 'Done' : skipped ? 'Skipped' : log?.status === 'partial' ? 'Partial' : '';
          const habitLink = { pathname: plannerPaths.habits, search: new URLSearchParams({ view: 'list', record: habit.id }).toString() };
          return <li className={done ? 'is-done' : undefined} key={habit.id}>
            <label className="planner-check">
              <input type="checkbox" checked={done} disabled={actions.busy}
                aria-label={`${done ? 'Reopen' : 'Complete'} ${habit.name}`}
                onChange={event => actions.changeHabit(habit, done ? log?.date ?? today : today,
                  event.target.checked ? 'completed' : 'not_completed')} />
            </label>
            <div className="planner-row-title">
              <DetailPanel title={habit.name} trigger={habit.name} triggerClassName="planner-detail">
                {close => <>
                  <p>{habit.recurring === false ? 'One-time habit' : `${habit.frequency ?? 'daily'} habit`} · Due {format(parseISO(dueOn), 'MMM d, yyyy')}</p>
                  {habit.recurring !== false && <p>Current streak: {habitStreak(habit, habit.calendarDataWithStatus ?? [], today)}</p>}
                  {log ? <PlannerCheckInLink key={log.date} habitId={habit.id} day={log.date} />
                    : <p>Save a check-in before linking a record.</p>}
                  <Link className="btn-secondary" to={plannerHabitHistoryLink(habit.id, today)} onClick={close}>Open habit history</Link>
                  <Link className="btn-secondary" to={habitLink} onClick={close}>Open in Habits</Link>
                </>}
              </DetailPanel>
              <small>{status || (dueOn < today ? `Due ${format(parseISO(dueOn), 'MMM d')}` : 'Due today')}</small>
            </div>
            <CardActions name={habit.name}>{close => <>
              <PlannerConversionButton kind="habit" id={habit.id} closeActions={close} />
              {!done && <button type="button" className="btn-secondary" disabled={actions.busy} onClick={() => {
                close();
                actions.changeHabit(habit, skipped ? log?.date ?? today : today, skipped ? 'not_completed' : 'not_today');
              }}>{skipped ? 'Undo skip' : 'Skip check-in'}</button>}
              <Link className="btn-secondary" to={habitLink} onClick={close}>Open in Habits</Link>
            </>}</CardActions>
          </li>;
        })}
    </ul>;
  }
}
