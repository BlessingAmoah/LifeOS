import { useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { addDays, format, isValid, parseISO } from 'date-fns';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import { useHabits } from '../hooks/useHabits';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePlannerTasks } from '../hooks/usePlannerTasks';
import { dueHabitCheckIns, plannerPaths, plannerTaskLink } from '../utils/planner';
import Habits from './Habits';
import PlannerTaskOverview, { isTaskOverview } from './PlannerTaskOverview';
import PlannerToday from './PlannerToday';
import Tasks from './Tasks';
import './Planner.css';

const tabs = [
  { label: 'Today', path: plannerPaths.today },
  { label: 'Tasks', path: plannerPaths.tasks },
  { label: 'Habits', path: plannerPaths.habits },
  { label: 'Calendar', path: plannerPaths.calendar },
];
const more = [
  { label: 'Weekly plan', path: plannerPaths.tasks, view: 'weekly' },
  { label: 'Monthly plan', path: plannerPaths.tasks, view: 'monthly' },
  { label: 'Quarterly plan', path: plannerPaths.tasks, view: 'quarterly' },
  { label: 'Yearly plan', path: plannerPaths.tasks, view: 'yearly' },
  { label: 'Resolutions', path: plannerPaths.tasks, view: 'resolution' },
  { label: 'Habit history', path: plannerPaths.habits, view: 'calendar' },
];

export default function Planner() {
  const { pathname, search } = useLocation();
  const path = pathname.replace(/\/$/, '');
  const params = new URLSearchParams(search);
  const currentView = params.get('view');
  const legacyDate = currentView === null && (params.has('date') || params.has('year'));
  const secondary = more.find(item => item.path === path && item.view === currentView);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const dismiss = () => {
    if (disclosure.current) disclosure.current.open = false;
    summary.current?.focus();
  };
  return <div className="planner">
    <header className="planner-heading">
      <h1>Planner</h1>
      <DetailPanel title="Add an activity" trigger="Add" triggerClassName="btn-primary">
        {close => <div className="planner-add-options">
          <Link className="btn-secondary" to={`${plannerPaths.tasks}?view=daily#add-task`} onClick={close}>Task for today</Link>
          <Link className="btn-secondary" to={`${plannerPaths.tasks}?view=todo#add-task`} onClick={close}>To-do</Link>
          <Link className="btn-secondary" to={`${plannerPaths.habits}?view=list#add-habit`} onClick={close}>Habit</Link>
        </div>}
      </DetailPanel>
    </header>
    <nav className="planner-tabs" aria-label="Planner views">
      {tabs.map(tab => <Link key={tab.path} to={tab.path} aria-current={path === tab.path && !secondary ? 'page' : undefined}>
        {tab.label}
      </Link>)}
      <details ref={disclosure} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault();
          dismiss();
        }
      }} onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }}>
        <summary ref={summary} data-current={secondary ? '' : undefined}>
          More{secondary ? `: ${secondary.label}` : ''} <span aria-hidden="true">▾</span>
        </summary>
        <div className="planner-more">
          <div className="planner-more-plans" role="group" aria-label="Plans">
            <strong>Plans</strong>
            {more.filter(item => item.path === plannerPaths.tasks).map(item =>
              <Link key={item.label} aria-current={item === secondary ? 'page' : undefined}
                to={{ pathname: item.path, search: new URLSearchParams({ view: item.view }).toString() }} onClick={dismiss}>{item.label}</Link>)}
          </div>
          {more.filter(item => item.path !== plannerPaths.tasks).map(item =>
            <Link key={item.label} aria-current={item === secondary ? 'page' : undefined}
              to={{ pathname: item.path, search: new URLSearchParams({ view: item.view }).toString() }} onClick={dismiss}>{item.label}</Link>)}
        </div>
      </details>
    </nav>
    {path === plannerPaths.tasks ? (isTaskOverview(currentView) && !legacyDate ? <PlannerTaskOverview /> : <Tasks inPlanner />)
      : path === plannerPaths.habits ? <Habits inPlanner />
      : path === plannerPaths.calendar ? <PlannerCalendar /> : <PlannerToday />}
  </div>;
}

function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' && date <= '9998-12-31' && isValid(parseISO(date));
}

function PlannerCalendar() {
  const today = useLocalCalendarDate();
  const [params, setParams] = useSearchParams();
  const dateParam = params.get('date') ?? '';
  const date = validDate(dateParam) ? dateParam : today;
  const filter = params.get('view');
  const showTasks = filter !== 'habits';
  const showHabits = filter !== 'tasks';
  const tasks = usePlannerTasks('daily', date, showTasks);
  const todos = usePlannerTasks('todo', date, showTasks);
  const habits = useHabits();
  const taskItems = [
    ...(tasks.data ?? []).map(task => ({ task, period: 'daily' as const })),
    ...(todos.data ?? []).filter(task => task.due_on === date).map(task => ({ task, period: 'todo' as const })),
  ];
  const checkIns = dueHabitCheckIns(habits.data, date).filter(item => item.dueOn === date);
  const selectDate = (nextDate: string) => {
    if (!validDate(nextDate)) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('date', nextDate);
      return next;
    });
  };
  const step = (days: number) => selectDate(format(addDays(parseISO(date), days), 'yyyy-MM-dd'));
  return <section aria-labelledby="planner-calendar">
    <h2 id="planner-calendar">Calendar</h2>
    <div className="planner-calendar-controls">
      <button type="button" className="btn-secondary" aria-label="Previous day" onClick={() => step(-1)}>‹</button>
      <label>Go to date <input type="date" min="1900-01-01" max="9998-12-31" value={date}
        onChange={event => selectDate(event.currentTarget.value)} /></label>
      <button type="button" className="btn-secondary" aria-label="Next day" onClick={() => step(1)}>›</button>
      <label>Activity type <select value={showTasks && showHabits ? 'all' : showTasks ? 'tasks' : 'habits'}
        onChange={event => {
          const value = event.currentTarget.value;
          setParams(previous => {
            const next = new URLSearchParams(previous);
            if (value === 'all') next.delete('view');
            else next.set('view', value);
            return next;
          });
        }}>
        <option value="all">All activities</option><option value="tasks">Tasks</option><option value="habits">Habits</option>
      </select></label>
    </div>
    <p>{format(parseISO(date), 'EEEE, MMMM d, yyyy')}</p>
    {showTasks && <section aria-labelledby="planner-calendar-tasks">
      <h3 id="planner-calendar-tasks">Tasks</h3>
      {(tasks.isError || todos.isError) && <ErrorMessage message="Could not load all tasks."
        onRetry={() => { if (tasks.isError) void tasks.refetch(); if (todos.isError) void todos.refetch(); }} />}
      {tasks.isSuccess && todos.isSuccess && !taskItems.length && <p>No tasks scheduled for this date.</p>}
      {taskItems.length > 0 && <ul className="planner-calendar-items">
        {taskItems.map(({ task, period }) => <li key={`${period}:${task.id}`}>
          <Link to={plannerTaskLink(task, period, date)}>{task.title}</Link>
        </li>)}
      </ul>}
    </section>}
    {showHabits && <section aria-labelledby="planner-calendar-habits">
      <h3 id="planner-calendar-habits">Habits</h3>
      {habits.isError && <ErrorMessage message="Could not load habits." onRetry={() => void habits.refetch()} />}
      {habits.isSuccess && !checkIns.length && <p>No habits scheduled for this date.</p>}
      {checkIns.length > 0 && <ul className="planner-calendar-items">
        {checkIns.map(({ habit }) => <li key={habit.id}>
          <Link to={{ pathname: plannerPaths.habits, search: new URLSearchParams({ view: 'calendar', record: habit.id }).toString() }}>
            {habit.name}
          </Link>
        </li>)}
      </ul>}
    </section>}
  </section>;
}
