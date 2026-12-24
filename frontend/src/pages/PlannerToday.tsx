import { useCallback, useEffect, useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import PlannerConversionButton from '../components/PlannerConversionButton';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import { useHabits } from '../hooks/useHabits';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { taskRepeatRules, usePlannerTasks, useTaskCompletion } from '../hooks/usePlannerTasks';
import api from '../services/api';
import { habitStreak, type HabitLog } from '../utils/habitSchedule';
import { plannerHabitHistoryLink, plannerPaths, plannerTaskLink, todayHabitCheckIns, todayTodoTasks } from '../utils/planner';

export default function PlannerToday() {
  const today = useLocalCalendarDate();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const habitsHeading = useRef<HTMLHeadingElement>(null);
  const tasksHeading = useRef<HTMLHeadingElement>(null);
  const cache = useQueryClient();
  const tasks = usePlannerTasks('daily', today);
  const todos = usePlannerTasks('todo', today);
  const habits = useHabits();
  const todayTasks = [
    ...todayTodoTasks(todos.data, today).map(task => ({ task, period: 'todo' as const })),
    ...(tasks.data ?? []).map(task => ({ task, period: 'daily' as const })),
  ];
  const overdue = (todos.data ?? []).filter(task => !task.completed_at && task.due_on && task.due_on < today)
    .sort((a, b) => a.due_on!.localeCompare(b.due_on!));
  const nextTodo = (todos.data ?? []).filter(task => !task.completed_at && task.due_on && task.due_on > today)
    .sort((a, b) => a.due_on!.localeCompare(b.due_on!))[0];
  const checkIns = todayHabitCheckIns(habits.data, today);
  const habitsDue = checkIns.filter(item => !item.skipped).length;
  const tasksDone = todayTasks.filter(({ task }) => task.completed_at).length;
  const habitsDone = checkIns.filter(item => item.done).length;
  const total = todayTasks.length + habitsDue;
  const selected = todayTasks.find(({ task }) => task.id === params.get('task'));
  const focusTask = useCallback((element: HTMLLIElement | null) => element?.focus(), []);
  const ready = tasks.isSuccess && todos.isSuccess && habits.isSuccess;
  const updateTask = useTaskCompletion();
  const updateHabit = useMutation({
    mutationFn: ({ id, status, date }: { id: string; status: HabitLog['status']; date: string }) =>
      api.post(`/habits/${id}/logs`, { status, completed_on: date }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['habits'] }),
  });

  useEffect(() => {
    if (hash === '#planner-habits') habitsHeading.current?.focus();
    else if (hash === '#planner-tasks') tasksHeading.current?.focus();
  }, [hash]);

  return <section className="planner-today" aria-labelledby="planner-today">
    <header className="planner-progress">
      <h2 id="planner-today">Today <time dateTime={today}>{format(parseISO(today), 'EEE, MMM d')}</time></h2>
      {ready && total > 0 ? <>
        <p><strong>{tasksDone + habitsDone} of {total} done</strong> · Tasks {tasksDone}/{todayTasks.length} · Habits {habitsDone}/{habitsDue}</p>
        <progress aria-label="Today’s progress" value={tasksDone + habitsDone} max={total} />
      </> : <p>{ready ? 'Nothing due' : tasks.isError || todos.isError || habits.isError
        ? 'Today’s progress is incomplete.' : 'Checking today’s plan…'}</p>}
    </header>
    {overdue.length > 0 && <aside className="planner-overdue" aria-label="Overdue, outside today’s progress">
      <Link to={`${plannerPaths.tasks}?view=overdue`}>Overdue ({overdue.length})</Link>
      <span>{overdue[0].title} · Due {format(parseISO(overdue[0].due_on!), 'MMM d')}</span>
    </aside>}
    <section aria-labelledby="planner-tasks">
      <h3 id="planner-tasks" tabIndex={-1} ref={tasksHeading}>Tasks</h3>
      {(tasks.isError || todos.isError) && <ErrorMessage message="Could not load all tasks."
        onRetry={() => { if (tasks.isError) void tasks.refetch(); if (todos.isError) void todos.refetch(); }} />}
      {updateTask.isError && <ErrorMessage message="Could not update the task. Try again." />}
      {tasks.isSuccess && todos.isSuccess && !todayTasks.length && <p>No tasks due today.</p>}
      {tasks.isSuccess && todos.isSuccess && params.has('task') && !selected && <p role="status">This task is not in today’s plan.</p>}
      {todayTasks.length > 0 && <ul className="planner-rows" role="list">
        {todayTasks.map(item => {
          const { task, period } = item;
          const done = Boolean(task.completed_at);
          const targeted = item === selected;
          return <li key={`${period}:${task.id}`} className={done ? 'is-done' : undefined}
            tabIndex={targeted ? -1 : undefined} ref={targeted ? focusTask : undefined}>
            <label className="planner-check">
              <input type="checkbox" checked={done} disabled={updateTask.isPending || task.repeat_ended}
                aria-label={`${done ? 'Reopen' : 'Complete'} ${task.title}`}
                onChange={event => updateTask.mutate({ id: task.id, completed: event.target.checked })} />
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
            {!task.repeat_rule && <CardActions name={task.title}>
              {close => <PlannerConversionButton kind="task" id={task.id} closeActions={close} />}
            </CardActions>}
          </li>;
        })}
      </ul>}
    </section>
    <section aria-labelledby="planner-habits">
      <h3 id="planner-habits" tabIndex={-1} ref={habitsHeading}>Habits</h3>
      {habits.isError && <ErrorMessage message="Could not load habits." onRetry={() => void habits.refetch()} />}
      {updateHabit.isError && <ErrorMessage message="Could not save the habit check-in. Try again." />}
      {habits.isSuccess && <p>{habitsDue > habitsDone
        ? `${habitsDue - habitsDone} ${habitsDue - habitsDone === 1 ? 'habit' : 'habits'} still to check in`
        : checkIns.length ? 'No outstanding check-ins.' : 'No habits due today.'}</p>}
      {checkIns.length > 0 && <ul className="planner-rows" role="list">
        {checkIns.map(({ habit, dueOn, done, skipped, log }) => {
          const status = done ? 'Done' : skipped ? 'Skipped' : log?.status === 'partial' ? 'Partial' : '';
          const habitLink = { pathname: plannerPaths.habits, search: new URLSearchParams({ view: 'list', record: habit.id }).toString() };
          return <li className={done ? 'is-done' : undefined} key={habit.id}>
            <label className="planner-check">
              <input type="checkbox" checked={done} disabled={updateHabit.isPending}
                aria-label={`${done ? 'Reopen' : 'Complete'} ${habit.name}`}
                onChange={event => updateHabit.mutate({ id: habit.id, status: event.target.checked ? 'completed' : 'not_completed',
                  date: done ? log?.date ?? today : today })} />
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
              {habit.recurring === false && <PlannerConversionButton kind="habit" id={habit.id} closeActions={close} />}
              {!done && <button type="button" className="btn-secondary" disabled={updateHabit.isPending} onClick={() => {
                close();
                updateHabit.mutate({ id: habit.id, status: skipped ? 'not_completed' : 'not_today', date: skipped ? log?.date ?? today : today });
              }}>{skipped ? 'Undo skip' : 'Skip check-in'}</button>}
              <Link className="btn-secondary" to={habitLink} onClick={close}>Open in Habits</Link>
            </>}</CardActions>
          </li>;
        })}
      </ul>}
    </section>
    {nextTodo?.due_on && <section aria-labelledby="planner-upcoming">
      <h3 id="planner-upcoming">Upcoming</h3>
      <ul className="planner-calendar-items"><li>
        <Link to={`${plannerPaths.calendar}?date=${nextTodo.due_on}`}>{nextTodo.title} · {format(parseISO(nextTodo.due_on), 'MMM d')}</Link>
      </li></ul>
    </section>}
  </section>;
}
