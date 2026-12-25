import { addDays, addMonths, eachDayOfInterval, endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { Link, Navigate, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import { formatAppointmentTime, useImmigrationAppointments } from '../components/ImmigrationAppointments';
import { useHabits, type Habit } from '../hooks/useHabits';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { useCalendarTasks } from '../hooks/usePlannerTasks';
import api from '../services/api';
import { habitOccurrence, habitOccurrenceLog, type HabitLog } from '../utils/habitSchedule';
import { isPlannerCalendarDate, plannerHabitHistoryLink, plannerPaths } from '../utils/planner';

const categories = [
  { id: 'tasks', label: 'Tasks' }, { id: 'habits', label: 'Habits' }, { id: 'payments', label: 'Payments' },
  { id: 'appointments', label: 'Appointments' }, { id: 'deadlines', label: 'Deadlines' },
] as const;
type Category = typeof categories[number]['id'];
type CalendarItem = { id: string; title: string; date: string; to: string; detail?: string; logged?: HabitLog };
type Deadline = { id: string; title: string; deadline_calendar_date: string; completed: boolean };
type HistoryItem = { habit: Habit; log: HabitLog; scheduled: string | null };
const modes = ['day', 'month', 'history'] as const;
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const habitStatus = { completed: 'Completed', partial: 'Partial', not_today: 'Skipped', not_completed: 'Not completed' };
const dateKey = (date: Date) => format(date, 'yyyy-MM-dd');
const shortDate = (date: string) => format(parseISO(date), 'MMM d, yyyy');
type CalendarReturn = { date: string; scroll: number; link: string };
const calendarReturns = new Map<string, CalendarReturn>();
useAuthStore.subscribe((state, previous) => {
  if (!state.isAuthenticated || state.user?.id !== previous.user?.id) calendarReturns.clear();
});

export function LegacyPlannerHabitHistory() {
  const [params] = useSearchParams();
  const today = useLocalCalendarDate();
  const date = params.get('date') ?? '';
  const year = `${useHistoryYear()?.year}-01-01`;
  const initialDate = isPlannerCalendarDate(date) ? date
    : isPlannerCalendarDate(year) && !today.startsWith(year.slice(0, 4)) ? year : today;
  return <Navigate replace to={plannerHabitHistoryLink(params.get('record') ?? undefined, initialDate)} />;
}

function scheduledHabits(habits: Habit[] | undefined, days: Date[], today: string): CalendarItem[] {
  return (habits ?? []).flatMap(habit => days.flatMap(day => {
    const date = dateKey(day);
    const occurrence = habitOccurrence(habit, day);
    if (!occurrence || occurrence.dueOn !== date) return [];
    const logged = habitOccurrenceLog(habit.calendarDataWithStatus ?? [], occurrence, today);
    const history = plannerHabitHistoryLink(habit.id, date);
    return [{ id: `${habit.id}:${date}`, title: habit.name, date, to: `${history.pathname}?${history.search}`, logged }];
  }));
}

export default function PlannerCalendar() {
  const today = useLocalCalendarDate();
  const [params, setParams] = useSearchParams();
  const { key } = useLocation();
  const navigationType = useNavigationType();
  const userId = useAuthStore(auth => auth.user?.id);
  const returnKey = userId ? `${userId}:${key}` : null;
  const returning = returnKey && navigationType === 'POP' ? calendarReturns.get(returnKey) : undefined;
  const restored = useRef<CalendarReturn>();
  const requestedDate = params.get('date') ?? '';
  const date = isPlannerCalendarDate(requestedDate) ? requestedDate : returning?.date ?? today;
  const day = parseISO(date);
  const mode = modes.find(item => item === params.get('mode')) ?? 'month';
  const history = mode === 'history';
  const monthStart = startOfMonth(day);
  const monthEnd = endOfMonth(day);
  const from = dateKey(monthStart);
  const to = dateKey(monthEnd);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const month = format(day, 'MMMM yyyy');
  const filter = categories.find(item => item.id === params.get('view'))?.id ?? 'all';
  const visible = (category: Category) => history ? category === 'habits' : filter === 'all' || filter === category;
  const record = params.get('record') ?? '';
  const tasks = useCalendarTasks(from, to, visible('tasks'));
  const habits = useHabits('', visible('habits'));
  const payments = usePaymentReminders(visible('payments'));
  const appointments = useImmigrationAppointments(visible('appointments'));
  const deadlines = useQuery({
    queryKey: ['deadlines-reminders'],
    queryFn: ({ signal }) => api.get<Deadline[]>('/deadlines-reminders', { signal }).then(res => res.data),
    enabled: visible('deadlines'),
  });
  const update = (key: string, value: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  });
  const selectDate = (value: string) => { if (isPlannerCalendarDate(value)) update('date', value); };
  const step = (amount: number) => dateKey(mode === 'day' ? addDays(day, amount) : addMonths(day, amount));
  const queries = { tasks, habits, payments, appointments, deadlines };
  const items: Record<Category, CalendarItem[]> = {
    tasks: (tasks.data ?? []).flatMap(task => {
      const scheduled = task.due_on ?? task.starts_on;
      if (!scheduled) return [];
      const dueToday = task.period === 'todo' && !task.completed_at && task.due_on === today;
      const planDate = dueToday ? today : task.starts_on;
      const search = new URLSearchParams({ view: dueToday ? 'daily' : task.period, task: task.id, ...(planDate ? { date: planDate } : {}) });
      return [{ id: task.id, title: task.title, date: scheduled, to: `${plannerPaths.tasks}?${search}`,
        detail: `${task.repeat_rule ? 'Recurring task' : task.period === 'todo' ? 'Due date' : 'Plan date'}${task.completed_at ? ' · Completed' : ''}` }];
    }),
    habits: !history && visible('habits') ? scheduledHabits(habits.data, mode === 'month' ? days : [day], today) : [],
    payments: (payments.data ?? []).map(payment => ({
      id: payment.id, title: payment.name, date: payment.payment_due_date,
      to: `/dashboard/finance?${new URLSearchParams({ reminder: payment.id })}`,
      detail: payment.account_type === 'savings' || payment.account_type === 'investment' ? 'Contribution due' : 'Payment due',
    })),
    appointments: (appointments.data ?? []).map(appointment => ({
      id: appointment.id, title: appointment.title, date: appointment.appointment_date,
      to: `/dashboard/immigration?${new URLSearchParams({ view: 'appointments', appointment: appointment.id })}`,
      detail: [formatAppointmentTime(appointment), appointment.status === 'scheduled' ? '' : appointment.status].filter(Boolean).join(' · '),
    })),
    deadlines: (deadlines.data ?? []).map(deadline => ({
      id: deadline.id, title: deadline.title, date: deadline.deadline_calendar_date,
      to: `/dashboard/immigration?${new URLSearchParams({ view: 'deadlines', deadline: deadline.id })}`,
      detail: deadline.completed ? 'Completed deadline' : 'Deadline',
    })),
  };
  const visibleCategories = categories.filter(({ id }) => visible(id));
  const dayCounts = new Map<string, number>();
  const dayItems = visibleCategories.flatMap(({ id, label }) => items[id]
    .filter(item => item.date === date).map(item => ({ ...item, category: label, categoryId: id })));
  if (mode === 'month') for (const { id } of visibleCategories) {
    for (const item of items[id]) dayCounts.set(item.date, (dayCounts.get(item.date) ?? 0) + 1);
  }
  const pending = visibleCategories.some(({ id }) => queries[id].isPending);
  const failed = visibleCategories.filter(({ id }) => queries[id].isError);
  useLayoutEffect(() => {
    if (!returning || restored.current === returning || pending) return;
    restored.current = returning;
    const frame = requestAnimationFrame(() => {
      document.getElementById(returning.link)?.focus({ preventScroll: true });
      window.scrollTo({ top: returning.scroll, behavior: 'instant' });
    });
    return () => {
      cancelAnimationFrame(frame);
      restored.current = undefined;
    };
  }, [returning, pending]);
  const remember = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!returnKey || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    calendarReturns.delete(returnKey);
    calendarReturns.set(returnKey, { date, scroll: window.scrollY, link: event.currentTarget.id });
    if (calendarReturns.size > 20) {
      const oldest = calendarReturns.keys().next();
      if (!oldest.done) calendarReturns.delete(oldest.value);
    }
  };
  const historyItems: HistoryItem[] = history ? (habits.data ?? []).filter(habit => !record || habit.id === record)
    .flatMap(habit => (habit.calendarDataWithStatus ?? []).flatMap(log => {
      if (log.date < from || log.date > to || !isPlannerCalendarDate(log.date)) return [];
      const occurrence = habitOccurrence(habit, parseISO(log.date));
      return [{ habit, log, scheduled: occurrence?.dueOn ?? null }];
    })).sort((a, b) => b.log.date.localeCompare(a.log.date) || a.habit.name.localeCompare(b.habit.name)) : [];
  const historyParams = new URLSearchParams({ view: 'calendar', date, ...(record ? { record } : {}) });
  const missingHabit = Boolean(record && habits.isSuccess && !habits.data.some(habit => habit.id === record));

  return <section className="planner-calendar planner-view-stack" aria-labelledby="planner-calendar">
    <header className="planner-panel">
    <h2 id="planner-calendar">{history ? 'Habit history' : 'Calendar'}</h2>
    <p>{history ? 'Find saved check-ins by month and habit.' : 'Pick a date to see its activity without leaving Calendar.'}</p>
    <div className="planner-calendar-controls">
      <div className="planner-add-actions planner-calendar-modes" role="group" aria-label="Calendar view">
        {(['month', 'day', 'history'] as const).map(item => <button key={item} type="button" className="btn-secondary"
          aria-pressed={mode === item} onClick={() => update('mode', item === 'month' ? '' : item)}>
          {item === 'history' ? 'Habit history' : item === 'day' ? 'Day' : 'Month'}
        </button>)}
      </div>
      {history ? <label>Habit <select value={record} onChange={event => update('record', event.currentTarget.value)}>
        <option value="">All habits</option>
        {record && !habits.data?.some(habit => habit.id === record) && <option value={record}>Selected habit</option>}
        {(habits.data ?? []).map(habit => <option key={habit.id} value={habit.id}>{habit.name}</option>)}
      </select></label> : <label>Activity type <select value={filter}
        onChange={event => update('view', event.currentTarget.value === 'all' ? '' : event.currentTarget.value)}>
        <option value="all">All activities</option>
        {categories.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select></label>}
    </div>
    </header>
    <div className="planner-panel planner-calendar-controls">
      <button type="button" className="btn-secondary" aria-label={`Previous ${mode === 'day' ? 'day' : 'month'}`}
        disabled={!isPlannerCalendarDate(step(-1))} onClick={() => selectDate(step(-1))}>‹</button>
      <label>{mode === 'day' ? 'Go to date' : 'Go to month'}
        {mode === 'day' ? <input type="date" min="1900-01-01" max="9998-12-31" value={date}
          onChange={event => selectDate(event.currentTarget.value)} />
          : <input type="month" min="1900-01" max="9998-12" value={date.slice(0, 7)}
            onChange={event => selectDate(`${event.currentTarget.value}-01`)} />}
      </label>
      <button type="button" className="btn-secondary" aria-label={`Next ${mode === 'day' ? 'day' : 'month'}`}
        disabled={!isPlannerCalendarDate(step(1))} onClick={() => selectDate(step(1))}>›</button>
      <button type="button" className="btn-secondary" onClick={() => selectDate(today)}>Today</button>
    </div>
    <div className={mode === 'month' ? 'planner-calendar-layout' : undefined}>
    {mode === 'month' && <section className="planner-month planner-panel" aria-labelledby="planner-month-title">
      <h3 id="planner-month-title">{month}</h3>
      <div className="planner-month-grid">
        {weekdays.map(name => <span key={name} title={name} aria-hidden="true">{name.slice(0, 2)}</span>)}
        {Array.from({ length: (monthStart.getDay() + 6) % 7 }, (_, index) => <span key={index} aria-hidden="true" />)}
        {days.map(value => {
          const key = dateKey(value);
          const count = dayCounts.get(key) ?? 0;
          return <button type="button" className="btn-secondary" key={key} aria-pressed={key === date}
            aria-current={key === today ? 'date' : undefined} onClick={() => selectDate(key)}
            aria-label={`${format(value, 'EEEE, MMMM d, yyyy')}, ${count} ${count === 1 ? 'activity' : 'activities'}`}>
            {value.getDate()}{count > 0 && <small aria-hidden="true">{count}</small>}
          </button>;
        })}
      </div>
    </section>}
    <section className={`planner-panel${history ? '' : ' planner-panel-accent'}`}
      aria-labelledby={history ? 'planner-habit-history' : 'planner-calendar-date'}>
      {history
        ? <h3 id="planner-habit-history">Habit history · {month}</h3>
        : <div className="planner-panel-heading">
          <h3 id="planner-calendar-date"><time dateTime={date}>{format(day, 'EEEE, MMMM d, yyyy')}</time></h3>
          {!pending && !failed.length && <span className="planner-count" role="status">
            {dayItems.length} {dayItems.length === 1 ? 'activity' : 'activities'}
          </span>}
        </div>}
      {failed.map(({ id, label }) => <ErrorMessage key={id} message={`Could not load ${label.toLowerCase()}.`}
        retrying={queries[id].isFetching} onRetry={() => void queries[id].refetch()} />)}
      {pending && <p role="status">Loading calendar activities…</p>}
    {history ? <>
      {missingHabit ? <p>This habit is no longer available.</p>
        : !pending && !failed.length && !historyItems.length ? <p>No check-ins recorded this month.</p> : null}
      {historyItems.length > 0 && <ul className="planner-calendar-items" role="list">
        {historyItems.map(({ habit, log, scheduled }) => <li key={`${habit.id}:${log.date}`}>
          <strong>{habit.name} · {habitStatus[log.status]}</strong>
          <div className="planner-calendar-meta">
            <span>Check-in: <time dateTime={log.date}>{shortDate(log.date)}</time></span>
            <span>Scheduled: {scheduled ? <time dateTime={scheduled}>{shortDate(scheduled)}</time> : 'Unavailable'}</span>
          </div>
          <DetailPanel title={`${habit.name} · ${shortDate(log.date)}`} trigger="Linked record"
            triggerLabel={`Linked record for ${habit.name} on ${shortDate(log.date)}`} centered>
            {() => <PlannerCheckInLink habitId={habit.id} day={log.date} />}
          </DetailPanel>
        </li>)}
      </ul>}
      {habits.data && habits.data.length > 0 && <Link className="habit-list-link"
        id="planner-calendar-manage-habits" onClick={remember} to={`/dashboard/habits?${historyParams}`}>Manage habit check-ins</Link>}
    </> :
      <>
        {!pending && !failed.length && !dayItems.length && <p>Nothing scheduled for this date.</p>}
        {dayItems.length > 0 && <ul className="planner-calendar-items" role="list">
          {dayItems.map(item => <li key={`${item.categoryId}:${item.id}`}>
            <Link id={`planner-calendar-link-${item.categoryId}-${item.id}`} to={item.to} onClick={remember}>{item.title}</Link>
            <div className="planner-calendar-meta">
              <span>{item.category}{item.detail ? ` · ${item.detail}` : ''}</span>
              {item.categoryId === 'habits' && <span>Scheduled: <time dateTime={item.date}>{shortDate(item.date)}</time></span>}
              {item.logged && <span>Check-in: <time dateTime={item.logged.date}>{shortDate(item.logged.date)}</time> · {habitStatus[item.logged.status]}</span>}
            </div>
          </li>)}
        </ul>}
      </>}
    </section>
    </div>
  </section>;
}
