import { addDays, addMonths, differenceInCalendarDays, eachDayOfInterval, endOfMonth, format, parseISO, startOfMonth } from 'date-fns';
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, Navigate, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import DetailPanel from '../components/DetailPanel';
import ErrorMessage from '../components/ErrorMessage';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import PlannerLayoutOptions from '../components/PlannerLayoutOptions';
import { formatAppointmentTime, useImmigrationAppointments } from '../hooks/useImmigrationAppointments';
import { useHabits, type Habit } from '../hooks/useHabits';
import { useAuthStore } from '../context/AuthContext';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { usePlannerLayout } from '../hooks/usePlannerLayout';
import { useCalendarTasks } from '../hooks/usePlannerTasks';
import api from '../services/api';
import { habitOccurrence, habitOccurrenceLog, habitTarget, habitWeekDone, type HabitLog } from '../utils/habitSchedule';
import { habitDay } from '../utils/habitStats';
import { financeMoney } from '../utils/finance';
import { isPlannerCalendarDate, plannerHabitCheckInsLink, plannerHabitHistoryLink, plannerPaths } from '../utils/planner';

const categories = [
  { id: 'tasks', label: 'Tasks', single: 'Task' }, { id: 'habits', label: 'Habits', single: 'Habit' },
  { id: 'payments', label: 'Payments', single: 'Payment' }, { id: 'appointments', label: 'Appointments', single: 'Appointment' },
  { id: 'deadlines', label: 'Deadlines', single: 'Deadline' },
] as const;
type Category = typeof categories[number]['id'];
type CalendarItem = { id: string; title: string; date: string; to: string; detail?: string; logged?: HabitLog; habitId?: string };
type Deadline = { id: string; title: string; deadline_calendar_date: string; completed: boolean };
type HistoryItem = { habit: Habit; log: HabitLog; scheduled: string | null };
const modes = ['agenda', 'month', 'day', 'history'] as const;
const modeLabels = { agenda: ['7 days', 'Next 7 days'], month: ['Month'], day: ['Day'], history: ['History', 'Habit history'] };
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const habitStatus = { completed: 'Completed', partial: 'Partial', not_today: 'Skipped', not_completed: 'Not completed' };
const historyMarks = { completed: ['✓', 'done'], partial: ['◐', 'partial'], not_completed: ['✕', 'missed'], not_today: ['S', 'skipped'] } as const;
type HistoryStatus = keyof typeof historyMarks;
const historyStatuses = Object.keys(historyMarks) as HistoryStatus[];
const historyOpenDays = 7;
const dateKey = (date: Date) => format(date, 'yyyy-MM-dd');
const shortDate = (date: string) => format(parseISO(date), 'MMM d, yyyy');
const calendarMax = '9998-12-31';
const dayMonthMax = 3;
const count = (total: number, one: string, many = `${one}s`) => `${total} ${total === 1 ? one : many}`;
function weekLabel(start: Date, end: Date) {
  if (start.getFullYear() !== end.getFullYear()) return `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
  return `${format(start, 'MMM d')} – ${format(end, start.getMonth() === end.getMonth() ? 'd' : 'MMM d')}`;
}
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
    const target = habitTarget(habit);
    // A times-per-week habit shows once, on the first day of its week, with that week's progress.
    if (!occurrence || (target > 1 ? occurrence.from : occurrence.dueOn) !== date) return [];
    const logs = habit.calendarDataWithStatus ?? [];
    const done = target > 1 ? habitWeekDone(logs, occurrence, today) : 0;
    const logged = target > 1 ? done >= target ? habitOccurrenceLog(logs, { ...occurrence, dueOn: date }, today) : undefined
      : habitOccurrenceLog(logs, occurrence, today);
    const history = plannerHabitHistoryLink(habit.id, date);
    return [{ id: `${habit.id}:${date}`, title: habit.name, date, to: `${history.pathname}?${history.search}`, logged, habitId: habit.id,
      detail: target > 1 ? `${done} of ${target} this week`
        : logged ? `Checked in${logged.date === date ? '' : ` ${shortDate(logged.date)}`} · ${habitStatus[logged.status]}` : undefined }];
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
  const mode = modes.find(item => item === params.get('mode')) ?? (requestedDate ? 'month' : 'agenda');
  const agenda = mode === 'agenda';
  const history = mode === 'history';
  const daily = mode === 'day';
  const dateInput = agenda || daily;
  const agendaLayout = usePlannerLayout('calendar-agenda');
  const dayLayout = usePlannerLayout('calendar-day');
  const historyLayout = usePlannerLayout('calendar-history');
  const monthStart = startOfMonth(day);
  const monthEnd = endOfMonth(day);
  const from = dateKey(monthStart);
  const to = dateKey(monthEnd);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const agendaEnd = dateKey(addDays(day, 6));
  const weekEnd = agendaEnd > calendarMax ? calendarMax : agendaEnd;
  const week = agenda ? eachDayOfInterval({ start: day, end: parseISO(weekEnd) }) : [];
  const month = format(day, 'MMMM yyyy');
  const filter = categories.find(item => item.id === params.get('view'))?.id ?? 'all';
  const visible = (category: Category) => history ? category === 'habits' : filter === 'all' || filter === category;
  const record = params.get('record') ?? '';
  const tasks = useCalendarTasks(agenda ? date : from, agenda ? weekEnd : to, visible('tasks'));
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
  const selectDate = (value: string) => {
    if (!isPlannerCalendarDate(value)) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('date', value);
      if (agenda) next.set('mode', 'agenda');
      return next;
    });
  };
  const step = (amount: number) => dateKey(dateInput ? addDays(day, (agenda ? 7 : 1) * amount) : addMonths(day, amount));
  const unit = agenda ? '7 days' : daily ? 'day' : 'month';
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
    habits: visible('habits') && !history ? scheduledHabits(habits.data, agenda ? week : mode === 'month' ? days : [day], today) : [],
    payments: (payments.data ?? []).map(payment => ({
      id: payment.id, title: payment.name, date: payment.payment_due_date,
      to: `/dashboard/finance?${new URLSearchParams({ reminder: payment.id })}`,
      detail: (({ contribution, amount }) => [amount && financeMoney(payment.currency, amount), contribution ? 'Contribution due' : 'Payment due']
        .filter(Boolean).join(' · '))(payment.account_type === 'savings' || payment.account_type === 'investment'
        ? { contribution: true, amount: payment.contribution_amount } : { contribution: false, amount: payment.payment_reminder_amount }),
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
  const calendarItems = visibleCategories.flatMap(({ id, single }) => items[id]
    .map(item => ({ ...item, category: single, categoryId: id })));
  const byDate = new Map<string, typeof calendarItems>();
  for (const item of calendarItems) {
    const existing = byDate.get(item.date);
    if (existing) existing.push(item);
    else byDate.set(item.date, [item]);
  }
  const dayItems = byDate.get(date) ?? [];
  const agendaDays = week.map(value => ({ date: dateKey(value), items: byDate.get(dateKey(value)) ?? [] }))
    .filter(group => group.items.length > 0);
  const agendaCount = agendaDays.reduce((total, group) => total + group.items.length, 0);
  const agendaGroups: { start: string; end: string; items: typeof calendarItems; habits: typeof calendarItems }[] = [];
  const habitSet = (rows: typeof calendarItems) => rows.map(item => item.habitId).sort().join('|');
  for (const group of agendaDays) {
    const habitItems = group.items.filter(item => item.categoryId === 'habits');
    const others = group.items.filter(item => item.categoryId !== 'habits');
    const previous = agendaGroups[agendaGroups.length - 1];
    if (previous && !others.length && !previous.items.length && previous.start !== today
      && ![...habitItems, ...previous.habits].some(item => item.logged) && habitSet(previous.habits) === habitSet(habitItems)
      && differenceInCalendarDays(parseISO(group.date), parseISO(previous.end)) === 1) previous.end = group.date;
    else agendaGroups.push({ start: group.date, end: group.date, items: others, habits: habitItems });
  }
  const agendaTotals = visibleCategories.map(({ id, single }) => ({ id, single, total: agendaDays
    .reduce((total, group) => total + group.items.filter(item => item.categoryId === id).length, 0) }))
    .filter(item => item.total > 0);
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
      const occurrence = habitDay(habit, parseISO(log.date));
      return [{ habit, log, scheduled: occurrence?.dueOn ?? null }];
    })).sort((a, b) => b.log.date.localeCompare(a.log.date) || a.habit.name.localeCompare(b.habit.name)) : [];
  const historyFold = `${from}|${record}`;
  const [historyExpanded, setHistoryExpanded] = useState('');
  const historyDays: { date: string; rows: HistoryItem[] }[] = [];
  for (const item of historyItems) {
    const last = historyDays[historyDays.length - 1];
    if (last?.date === item.log.date) last.rows.push(item);
    else historyDays.push({ date: item.log.date, rows: [item] });
  }
  const shownHistoryDays = historyExpanded === historyFold ? historyDays : historyDays.slice(0, historyOpenDays);
  const tallyHistory = (rows: HistoryItem[]) => {
    const counts: Record<HistoryStatus, number> = { completed: 0, partial: 0, not_completed: 0, not_today: 0 };
    for (const { log } of rows) if (log.status in counts) counts[log.status as HistoryStatus]++;
    const counted = counts.completed + counts.partial + counts.not_completed;
    return { counts, rate: counted ? Math.round(counts.completed / counted * 100) : null };
  };
  const historyTotal = tallyHistory(historyItems);
  const historyHabits = record ? [] : (habits.data ?? []).flatMap(habit => {
    const rows = historyItems.filter(item => item.habit.id === habit.id);
    return rows.length ? [{ habit, ...tallyHistory(rows) }] : [];
  });
  const historyMark = (status: string) => {
    const mark = historyMarks[status as HistoryStatus];
    return <span className={`planner-history-mark planner-history-${mark ? status : 'other'}`} aria-hidden="true">{mark?.[0] ?? '•'}</span>;
  };
  const checkInsLink = plannerHabitCheckInsLink({ date, ...(record ? { record } : {}) });
  const missingHabit = Boolean(record && habits.isSuccess && !habits.data.some(habit => habit.id === record));
  const itemLink = (item: typeof calendarItems[number]) =>
    <Link id={`planner-calendar-link-${item.categoryId}-${item.id}-${item.date}`} to={item.to} onClick={remember}>{item.title}</Link>;
  const activityList = (rows: typeof calendarItems, grid = false) =>
    <ul className="planner-calendar-items" role="list" data-grid={grid || undefined}>
      {rows.map(item => <li key={`${item.categoryId}:${item.id}:${item.date}`} className={`planner-calendar-item planner-tone-${item.categoryId}`}>
        {itemLink(item)}
        <span className="planner-calendar-type">{item.category}</span>
        {item.detail && <p className="planner-calendar-meta">{item.detail}</p>}
      </li>)}
    </ul>;
  const habitLine = (rows: typeof calendarItems, range: boolean) =>
    <p className="planner-calendar-habits planner-tone-habits">
      <span>{range ? 'Habits each day:' : 'Habits:'}</span>
      {rows.map((item, index) => <span key={item.id}>
        {itemLink(item)}
        {item.logged && (item.logged.status === 'completed'
          ? <span className="planner-calendar-done"><span aria-hidden="true"> ✓</span><span className="planner-visually-hidden"> Completed</span></span>
          : <span className="planner-calendar-done"> ({habitStatus[item.logged.status]})</span>)}
        {index < rows.length - 1 && <span aria-hidden="true">, </span>}
      </span>)}
    </p>;
  const periodLabel = agenda ? weekLabel(day, parseISO(weekEnd)) : daily ? format(day, 'EEE, MMM d, yyyy') : month;
  const openPicker = (event: MouseEvent<HTMLInputElement>) => {
    try { event.currentTarget.showPicker?.(); } catch { /* Browsers without picker support keep the native input. */ }
  };

  return <section className="planner-calendar planner-view-stack" aria-labelledby="planner-calendar">
    <header className="planner-panel planner-calendar-toolbar">
      <div className="planner-calendar-title">
        <h2 id="planner-calendar">{history ? 'Habit history' : 'Calendar'}</h2>
        <p>{history ? 'Saved check-ins by month and habit' : agenda ? 'Upcoming activity across your workspaces' : 'Pick a date to see its activity'}</p>
      </div>
      <div className="planner-calendar-modes" role="group" aria-label="Calendar view">
        {modes.map(item => <button key={item} type="button" className="btn-secondary" aria-label={modeLabels[item][1]}
          aria-pressed={mode === item} onClick={() => update('mode', item)}>
          {modeLabels[item][0]}
        </button>)}
      </div>
      <div className="planner-calendar-controls">
        <div className="planner-calendar-nav">
          <button type="button" className="btn-secondary" aria-label={`Previous ${unit}`}
            disabled={!isPlannerCalendarDate(step(-1))} onClick={() => selectDate(step(-1))}>‹</button>
          <div className="planner-calendar-period">
            <span aria-hidden="true">{periodLabel}</span>
            <label><span className="planner-visually-hidden">{agenda ? 'Start date' : daily ? 'Go to date' : 'Go to month'}</span>
            {dateInput ? <input type="date" min="1900-01-01" max={calendarMax} value={date} onClick={openPicker}
              onChange={event => selectDate(event.currentTarget.value)} />
              : <input type="month" min="1900-01" max="9998-12" value={date.slice(0, 7)} onClick={openPicker}
                onChange={event => selectDate(`${event.currentTarget.value}-01`)} />}
            </label>
          </div>
          <button type="button" className="btn-secondary" aria-label={agenda ? 'Go forward 7 days' : `Next ${unit}`}
            disabled={!isPlannerCalendarDate(step(1))} onClick={() => selectDate(step(1))}>›</button>
        </div>
        <div className="planner-calendar-filters">
          <button type="button" className="btn-secondary" onClick={() => selectDate(today)}>Today</button>
          {history ? <label><span className="planner-visually-hidden">Habit</span>
            <select value={record} onChange={event => update('record', event.currentTarget.value)}>
              <option value="">All habits</option>
              {record && !habits.data?.some(habit => habit.id === record) && <option value={record}>Selected habit</option>}
              {(habits.data ?? []).map(habit => <option key={habit.id} value={habit.id}>{habit.name}</option>)}
            </select></label> : <label><span className="planner-visually-hidden">Activity type</span>
            <select value={filter} onChange={event => update('view', event.currentTarget.value === 'all' ? '' : event.currentTarget.value)}>
              <option value="all">All activities</option>
              {categories.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select></label>}
          {agenda && <PlannerLayoutOptions label="Agenda layout" {...agendaLayout} />}
          {daily && <PlannerLayoutOptions label="Day layout" {...dayLayout} />}
          {history && <PlannerLayoutOptions label="Habit history layout" {...historyLayout} />}
        </div>
      </div>
    </header>
    <div className={mode === 'month' ? 'planner-calendar-layout' : undefined}>
    {mode === 'month' && <section className="planner-month planner-panel" aria-labelledby="planner-month-title">
      <h3 id="planner-month-title" className="planner-visually-hidden">{month}</h3>
      <div className="planner-month-grid">
        {weekdays.map(name => <span key={name} className="planner-month-weekname" title={name} aria-hidden="true">{name.slice(0, 3)}</span>)}
        {Array.from({ length: (monthStart.getDay() + 6) % 7 }, (_, index) => <span key={index} className="planner-month-blank" aria-hidden="true" />)}
        {days.map(value => {
          const key = dateKey(value);
          const entries = byDate.get(key) ?? [];
          return <button type="button" className="btn-secondary" key={key} aria-pressed={key === date}
            aria-current={key === today ? 'date' : undefined} data-past={key < today || undefined} onClick={() => selectDate(key)}
            aria-label={`${format(value, 'EEEE, MMMM d, yyyy')}, ${count(entries.length, 'activity', 'activities')}`}>
            <span className="planner-month-day">{value.getDate()}</span>
            <span className="planner-month-weekday" aria-hidden="true">{format(value, 'EEE')}</span>
            {entries.length > 0 && <span className="planner-month-dots" aria-hidden="true">
              {entries.slice(0, dayMonthMax).map(item => <i key={`${item.categoryId}:${item.id}`} className={`planner-tone-${item.categoryId}`} />)}
              {entries.length > dayMonthMax && <small>+{entries.length - dayMonthMax}</small>}
            </span>}
          </button>;
        })}
      </div>
      <p className="planner-calendar-legend">
        {visibleCategories.map(({ id, label }) => <span key={id} className={`planner-tone-${id}`}><i aria-hidden="true" />{label}</span>)}
      </p>
    </section>}
    <section className="planner-panel" aria-labelledby={history ? 'planner-habit-history' : 'planner-calendar-date'}>
      {agenda ? <>
        <h3 id="planner-calendar-date" className="planner-visually-hidden">
          <time dateTime={date}>{shortDate(date)}</time> – <time dateTime={weekEnd}>{shortDate(weekEnd)}</time>
        </h3>
        {!pending && !failed.length && agendaCount > 0 && <p className="planner-calendar-summary" role="status">
          <span><b>{agendaCount}</b> {agendaCount === 1 ? 'activity' : 'activities'}<span className="planner-visually-hidden">
            {` across ${count(agendaDays.length, 'day')}`}</span></span>
          {agendaTotals.map(({ id, single, total }) => <span key={id} className={`planner-tone-${id}`}><i aria-hidden="true" />
            {id === 'habits' ? count(total, 'habit check-in') : count(total, single.toLowerCase())}</span>)}
        </p>}
      </> : history
        ? <h3 id="planner-habit-history">Habit history · {month}</h3>
        : <div className="planner-panel-heading">
          <h3 id="planner-calendar-date"><time dateTime={date}>{format(day, 'EEEE, MMMM d, yyyy')}</time></h3>
          {!pending && !failed.length && <span className="planner-count" role="status">
            {count(dayItems.length, 'activity', 'activities')}
          </span>}
        </div>}
      {failed.map(({ id, label }) => <ErrorMessage key={id} message={`Could not load ${label.toLowerCase()}.`}
        retrying={queries[id].isFetching} onRetry={() => void queries[id].refetch()} />)}
      {pending && <p role="status">Loading calendar activities…</p>}
    {history ? <>
      {missingHabit ? <p>This habit is no longer available.</p>
        : !pending && !failed.length && !historyItems.length ? <p>No check-ins recorded this month.</p> : null}
      {historyItems.length > 0 && <>
        <p className="planner-history-totals">
          {historyStatuses.map(status => <span key={status}>{historyMark(status)}
            {historyTotal.counts[status]} {historyMarks[status][1]}</span>)}
          {historyTotal.rate !== null && <span>{historyTotal.rate}% completion</span>}
        </p>
        {historyHabits.length > 1 && <table className="planner-history-habits">
          <caption className="planner-visually-hidden">Completion by habit, {month}</caption>
          <thead><tr><th scope="col">Habit</th><th scope="col">Completion</th>
            {historyStatuses.map(status => <th key={status} scope="col" className="planner-history-count">
              <span aria-hidden="true">{historyMarks[status][0]}</span>
              <span className="planner-visually-hidden">{habitStatus[status]}</span></th>)}</tr></thead>
          <tbody>{historyHabits.map(({ habit, counts, rate }) => <tr key={habit.id}>
            <th scope="row"><button type="button" className="planner-history-habit" aria-label={`Show only ${habit.name}`}
              onClick={() => update('record', habit.id)}>{habit.name}</button></th>
            <td>{rate === null ? '—' : <span className="planner-history-rate">
              <span className="planner-history-meter" aria-hidden="true"><i style={{ inlineSize: `${rate}%` }} /></span>{rate}%</span>}</td>
            {historyStatuses.map(status => <td key={status} className="planner-history-count">{counts[status]}</td>)}
          </tr>)}</tbody>
        </table>}
        <h4 className="planner-history-log-title">Check-ins · newest first</h4>
        <div className="planner-history-days" data-grid={historyLayout.layout === 'grid' || undefined}>
          {shownHistoryDays.map(group => <section key={group.date} className="planner-history-day" aria-labelledby={`history-${group.date}`}>
            <h5 id={`history-${group.date}`}><time dateTime={group.date}>{format(parseISO(group.date), 'EEE, MMM d')}</time>
              {group.date === today && <span className="planner-count">Today</span>}</h5>
            <ul className="planner-calendar-items planner-history-rows" role="list">
              {group.rows.map(({ habit, log, scheduled }) => <li key={habit.id} className="planner-calendar-item planner-tone-habits">
                {historyMark(log.status)}
                <span className="planner-history-name">
                  <strong>{habit.name}<span className="planner-history-status"> · {habitStatus[log.status as HistoryStatus] ?? log.status}</span></strong>
                  {scheduled && scheduled !== log.date && <small>Logged late · due <time dateTime={scheduled}>
                    {format(parseISO(scheduled), 'EEE, MMM d')}</time></small>}
                </span>
                <DetailPanel title={`${habit.name} · ${shortDate(log.date)}`} trigger={<span aria-hidden="true">⋯</span>}
                  triggerClassName="btn-secondary card-actions-trigger"
                  triggerLabel={`Linked record for ${habit.name} on ${shortDate(log.date)}`} centered>
                  {() => <>
                    <PlannerCheckInLink habitId={habit.id} day={log.date} />
                    <Link className="habit-list-link" onClick={remember} to={plannerHabitCheckInsLink({ date: log.date, record: habit.id })}>Edit in Habits</Link>
                  </>}
                </DetailPanel>
              </li>)}
            </ul>
          </section>)}
        </div>
        {historyDays.length > shownHistoryDays.length && <button type="button" className="btn-secondary planner-history-more"
          onClick={() => setHistoryExpanded(historyFold)}>
          Show {historyDays.length - shownHistoryDays.length} earlier {historyDays.length - shownHistoryDays.length === 1 ? 'day' : 'days'}
        </button>}
      </>}
      {habits.data && habits.data.length > 0 && <Link className="habit-list-link"
        id="planner-calendar-manage-habits" onClick={remember} to={checkInsLink}>Manage habit check-ins</Link>}
    </> : agenda ?
      <>
        {!pending && !failed.length && !agendaDays.length && <p>No matching activities in this range.</p>}
        {agendaGroups.length > 0 && <div className="planner-calendar-agenda" data-grid={agendaLayout.layout === 'grid' || undefined}>
          {agendaGroups.map(group => <section key={group.start} className="planner-calendar-agenda-day" aria-labelledby={`agenda-${group.start}`}>
            <h4 id={`agenda-${group.start}`}><span>
              <time dateTime={group.start}>{format(parseISO(group.start), 'EEE, MMM d')}</time>
              {group.end !== group.start && <> – <time dateTime={group.end}>{format(parseISO(group.end), 'EEE, MMM d')}</time></>}
            </span>{group.start === today && <span className="planner-count">Today</span>}</h4>
            {group.items.length > 0 && activityList(group.items)}
            {group.habits.length > 0 && habitLine(group.habits, group.end !== group.start)}
          </section>)}
        </div>}
      </> :
      <>
        {!pending && !failed.length && !dayItems.length && <p>Nothing scheduled for this date.</p>}
        {dayItems.length > 0 && activityList(dayItems, daily && dayLayout.layout === 'grid')}
      </>}
    </section>
    </div>
  </section>;
}
