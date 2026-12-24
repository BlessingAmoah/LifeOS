import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { addDays, format, parseISO } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import DashboardModules, { useDashboardModuleSettings } from '../components/DashboardModules';
import HomeDailyShortcuts from '../components/HomeDailyShortcuts';
import ReminderSnooze, { reminderKey, useReminderSnoozes } from '../components/ReminderSnooze';
import { formatAppointmentTime, isUpcomingAppointment, useImmigrationAppointments } from '../components/ImmigrationAppointments';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useLiveNetWorth } from '../hooks/useLiveNetWorth';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useCalendarTasks } from '../hooks/usePlannerTasks';
import { plannerPaths } from '../utils/planner';
import { useDailyActivity } from '../hooks/useDailyActivity';
import { DailyProgress, DailyUndo, useDailyActivityActions } from '../components/DailyActivityFeedback';
import { readLocalWorkspace, useWorkspacePreferences, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useWorkspaceCapture } from '../components/WorkspaceCapture';
import { financeMoney } from '../utils/finance';
import { getNetWorthDisplay } from '../utils/netWorthDisplay';
import { daysBetweenCalendarDates, getReportingDate, reminderWindowDays, subscribeToReportingDate } from '../utils/reportingPeriod';
import { formatQuarter, getCalendarQuarter } from '../utils/quarterly';
import { expirationRecordKey, getImmigrationExpirations, statusExpirationWindow, type TimelineDates } from '../utils/immigrationStatus';
import './Dashboard.css';

type DashboardDeadline = {
  id: string;
  title: string;
  deadline_calendar_date: string;
  completed: boolean;
  is_critical: boolean;
};
type GraceEntry = { id: string; pillar: string; title: string; description: string };
type DashboardProfile = { identityStatement?: string | null; identity_statement?: string | null };
type PeriodStatements = { yearly: string | null; quarterly: string | null };
type DashboardCareerGoal = { title: string };
type DashboardHealthLog = { logged_on: string };
type DashboardGrowthContent = { content: Record<string, string> };
type PillarSummary = {
  key: readonly string[];
  load: (signal: AbortSignal) => Promise<string | null>;
  loading: string;
  empty: string;
  unavailable: string;
};

const immigrationDeadlinesPath = '/dashboard/immigration?view=deadlines';
const immigrationDeadlinePath = (id: string) => `${immigrationDeadlinesPath}&deadline=${encodeURIComponent(id)}`;
const financePath = '/dashboard/finance';
const habitsPath = `${plannerPaths.today}#planner-habits`;
const visibleReminderCount = 3;

const employmentSummary: PillarSummary = {
  key: ['career-goals', 'dashboard-active'],
  load: async signal => {
    const { data: [goal] } = await api.get<DashboardCareerGoal[]>('/career-goals', {
      signal, params: { status: 'active', limit: 1 },
    });
    return goal ? `Active goal: ${goal.title}` : null;
  },
  loading: 'Loading career goals…',
  empty: 'No active career goals',
  unavailable: 'Career goals unavailable',
};

const healthSummary: PillarSummary = {
  key: ['health', 'dashboard-latest'],
  load: async signal => {
    const { data: [log] } = await api.get<DashboardHealthLog[]>('/health', {
      signal, params: { limit: 1 },
    });
    return log ? `Latest log: ${format(parseISO(log.logged_on.slice(0, 10)), 'MMM d, yyyy')}` : null;
  },
  loading: 'Loading health logs…',
  empty: 'No health logs yet',
  unavailable: 'Health logs unavailable',
};

function growthSummary(pillar: 'christian_life' | 'personal_growth', label: string): PillarSummary {
  return {
    key: ['growth-content', pillar, 'dashboard'],
    load: async signal => {
      const { data } = await api.get<DashboardGrowthContent>(`/stewardship/growth/${pillar}`, { signal });
      const count = Object.values(data.content).filter(text => text.trim()).length;
      return count ? `${count} saved ${count === 1 ? 'reflection' : 'reflections'}` : null;
    },
    loading: `Loading ${label} reflections…`,
    empty: 'No reflections saved yet',
    unavailable: `${label} reflections unavailable`,
  };
}

const christianLifeSummary = growthSummary('christian_life', 'Christian Life');
const personalGrowthSummary = growthSummary('personal_growth', 'Personal Growth');

function GettingStarted({ userId, openOnArrival, planPath, showFinance }: {
  userId: string | undefined; openOnArrival: boolean; planPath: string; showFinance: boolean;
}) {
  const key = userId ? `lifeos-getting-started-skipped:${userId}` : null;
  const [preferences, setPreferences] = useState(() => {
    try {
      const skipped = Boolean(key && localStorage.getItem(key) === 'true');
      return { open: openOnArrival && !skipped, skipped, error: '' };
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      return { open: openOnArrival, skipped: false, error: 'Could not load your Getting started preference on this browser.' };
    }
  });
  const capture = useWorkspaceCapture();
  const skip = () => {
    let message = '';
    try {
      if (key) localStorage.setItem(key, 'true');
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      message = 'Getting started was closed, but your choice could not be saved on this browser.';
    }
    setPreferences({ open: false, skipped: true, error: message });
    document.getElementById('dashboard-quarter-title')?.focus({ preventScroll: true });
  };
  if (preferences.skipped) return preferences.error ? <p role="alert">{preferences.error}</p> : null;
  return <>
    <details className="dashboard-getting-started" open={preferences.open}
      onToggle={event => {
        const open = event.currentTarget.open;
        setPreferences(previous => previous.open === open ? previous : { ...previous, open });
      }}>
      <summary>Getting started</summary>
      <p>Pick one thing to try. Everything else can wait.</p>
      <div className="dashboard-getting-started-actions">
        <Link to={planPath} className="btn-primary">Add a task</Link>
        <Link to={habitsPath} className="btn-secondary">Track a habit</Link>
        {showFinance && <button type="button" className="btn-secondary"
          onClick={event => capture('expense', event.currentTarget)}>Log an expense</button>}
        <button type="button" className="btn-secondary" onClick={skip}>Skip for now</button>
      </div>
    </details>
    {preferences.error && <p role="alert">{preferences.error}</p>}
  </>;
}

function LivePillarSummary({ summary, userId }: { summary: PillarSummary; userId: string | undefined }) {
  const { ref, visible } = useDashboardVisibility<HTMLSpanElement>();
  const { data, isPending, isError } = useQuery({
    queryKey: [...summary.key, userId],
    queryFn: ({ signal }) => summary.load(signal),
    enabled: visible,
  });
  return <span ref={ref} aria-live="polite" className="dashboard-live-summary">
    {isError ? summary.unavailable : isPending ? summary.loading : data ?? summary.empty}
  </span>;
}

function useDashboardVisibility<T extends HTMLElement = HTMLDivElement>() {
  const [node, ref] = useState<T | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (visible || !node) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, visible]);
  return { ref, visible };
}

function TodayActions({ today, userId, showFinance, showHealth, daily, actions, extra }: {
  userId: string | undefined;
  today: string; showFinance: boolean; showHealth: boolean; daily: ReturnType<typeof useDailyActivity>;
  actions: ReturnType<typeof useDailyActivityActions>; extra?: ReactNode;
}) {
  const remaining = daily.habits.isSuccess ? daily.habitsDue - daily.habitsDone : undefined;
  const taskRow = ({ task, period }: typeof daily.todayTasks[number]) => <li key={`${period}:${task.id}`}>
    <label><input type="checkbox" checked={Boolean(task.completed_at)} disabled={actions.busy || task.repeat_ended}
      aria-label={`${task.completed_at ? 'Reopen' : 'Complete'} ${task.title}`}
      onChange={event => actions.changeTask(task, event.currentTarget.checked)} /></label>
    <Link to={`${plannerPaths.today}?task=${encodeURIComponent(task.id)}`}>{task.title}</Link><small>Task</small>
  </li>;
  const habitRow = ({ habit, log, done, skipped }: typeof daily.checkIns[number]) => <li key={habit.id}>
    <label><input type="checkbox" checked={done} disabled={actions.busy || skipped}
      aria-label={`${done ? 'Reopen' : 'Complete'} ${habit.name}`}
      onChange={event => actions.changeHabit(habit, done ? log?.date ?? today : today,
        event.currentTarget.checked ? 'completed' : 'not_completed')} /></label>
    <Link to={{ pathname: plannerPaths.habits, search: `record=${habit.id}` }}>{habit.name}</Link>
    <small>{skipped ? 'Skipped' : log?.status === 'partial' ? 'Habit · Partial' : 'Habit'}</small>
    {skipped && <button type="button" className="btn-secondary" disabled={actions.busy}
      onClick={() => actions.changeHabit(habit, log?.date ?? today, 'not_completed')}>Undo skip</button>}
  </li>;
  const openTasks = daily.todayTasks.filter(({ task }) => !task.completed_at);
  const openHabits = daily.checkIns.filter(item => !item.done && !item.skipped);
  const finishedTasks = daily.todayTasks.filter(({ task }) => task.completed_at);
  const finishedHabits = daily.checkIns.filter(item => item.done || item.skipped);
  return <section className="dashboard-today" aria-labelledby="dashboard-today-title">
    <div className="dashboard-today-heading">
      <h2 id="dashboard-today-title">Today</h2>
      <time dateTime={today}>{format(parseISO(today), 'MMM d')}</time>
      <Link to={plannerPaths.today}>Open Planner</Link>
    </div>
    <DailyProgress daily={daily} />
    <DailyUndo actions={actions} />
    {(openTasks.length > 0 || openHabits.length > 0) && <ul className="dashboard-day-items" role="list">
      {openTasks.map(taskRow)}{openHabits.map(habitRow)}
    </ul>}
    {remaining !== undefined && remaining > 0 && <Link className="dashboard-habit-summary" to={habitsPath}>
      {remaining} {remaining === 1 ? 'check-in' : 'check-ins'} left
    </Link>}
    {(finishedTasks.length > 0 || finishedHabits.length > 0) && <details>
      <summary>Completed ({daily.tasksDone + daily.habitsDone})
        {finishedHabits.length > daily.habitsDone && ` · ${finishedHabits.length - daily.habitsDone} skipped`}</summary>
      <ul className="dashboard-day-items" role="list">{finishedTasks.map(taskRow)}{finishedHabits.map(habitRow)}</ul>
    </details>}
    <HomeDailyShortcuts userId={userId} showFinance={showFinance} showHealth={showHealth} />
    {extra}
  </section>;
}

function DashboardHome({ userId }: { userId: string | undefined }) {
  const { state, search, key: locationKey } = useLocation();
  const snoozes = useReminderSnoozes(userId);
  const moduleSettings = useDashboardModuleSettings(userId);
  const [pinnedTarget, setPinnedTarget] = useState<HTMLDivElement | null>(null);
  const financeVisibility = useDashboardVisibility<HTMLAnchorElement>();
  const graceVisibility = useDashboardVisibility();
  const showFinance = !moduleSettings.preferences.find(item => item.id === 'finance')?.hidden;
  const showHealth = !moduleSettings.preferences.find(item => item.id === 'health')?.hidden;
  const { preferences } = useWorkspacePreferences();
  const [revealedOn, setRevealedOn] = useState<string>();
  const reveal = revealedOn === locationKey;
  useEffect(() => { setRevealedOn(undefined); }, [locationKey]);
  useEffect(() => {
    const remask = () => { if (document.visibilityState === 'hidden') setRevealedOn(undefined); };
    document.addEventListener('visibilitychange', remask);
    return () => document.removeEventListener('visibilitychange', remask);
  }, []);
  const balancesHidden = preferences.hideHomeBalances && !reveal;
  const today = useLocalCalendarDate();
  const daily = useDailyActivity(today);
  const actions = useDailyActivityActions();
  const { tasks, todos, habits } = daily;
  const starterKey = userId ? `lifeos-getting-started-completed:${userId}` : null;
  const [onboarded, setOnboarded] = useState(() => readLocalWorkspace(starterKey, false));
  const completedStarter = daily.tasksDone + daily.habitsDone > 0;
  useEffect(() => {
    if (!completedStarter || onboarded) return;
    setOnboarded(true);
    writeLocalWorkspace(starterKey, true);
  }, [completedStarter, onboarded, starterKey]);
  const calendar = useCalendarTasks(today, format(addDays(parseISO(today), reminderWindowDays), 'yyyy-MM-dd'), true);
  const planPath = `${plannerPaths.tasks}?view=daily#add-task`;
  // Profile data
  const { data: profile, isLoading: profileLoading, error: profileError } = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<DashboardProfile>('/profiles').then(res => res.data),
  });

  const identityStatement = profile?.identityStatement ?? profile?.identity_statement ?? '';
  const periodStatements = useQuery({
    queryKey: ['dashboard-identity-statements', userId, today],
    queryFn: ({ signal }) => api.get<PeriodStatements>('/profiles/identity-records/statements', {
      params: { date: today }, signal,
    }).then(response => response.data),
    enabled: !!userId,
  });
  const [reportingDate, setReportingDate] = useState(getReportingDate);
  useEffect(() => subscribeToReportingDate(setReportingDate), []);

  // Financial snapshot
  const { data: financialDashboard, isPending: financePending, isError: financeError } = useQuery({
    queryKey: ['financial-dashboard', 'dashboard', reportingDate.slice(0, 7), userId],
    queryFn: ({ signal }) => api.get('/financial-dashboard', {
      signal,
      params: { year: Number(reportingDate.slice(0, 4)), month: Number(reportingDate.slice(5, 7)) },
    }).then(res => res.data),
    enabled: !!profile && showFinance && !balancesHidden && financeVisibility.visible,
  });

  const liveNetWorth = useLiveNetWorth(reportingDate, !!profile && showFinance && !balancesHidden && financeVisibility.visible, userId);
  const liveTotals = liveNetWorth.data?.currencies;
  const { data: manualSnapshot, isPending: manualPending, isError: manualError } = useQuery({
    queryKey: ['latest-net-worth', userId],
    queryFn: ({ signal }) => api.get('/net-worth/latest', { signal }).then(res => res.data),
    enabled: !!profile && showFinance && !balancesHidden && financeVisibility.visible && !liveNetWorth.isError && liveTotals?.length === 0,
  });

  const deadlines = useQuery({
    queryKey: ['deadlines-reminders', 'incomplete'],
    queryFn: ({ signal }) => api.get<DashboardDeadline[]>('/deadlines-reminders?completed=false', { signal }).then(res => res.data),
  });
  const payments = usePaymentReminders(!!profile);
  const appointments = useImmigrationAppointments(true);
  const immigrationStatuses = useQuery({
    queryKey: ['status-timeline'],
    queryFn: ({ signal }) => api.get<TimelineDates[]>('/status-timeline', { signal }).then(res => res.data),
    enabled: !!profile,
  });
  const immigrationChecklist = useQuery({
    queryKey: ['document-checklist'],
    queryFn: ({ signal }) => api.get<Parameters<typeof getImmigrationExpirations>[1]>('/document-checklist', { signal }).then(res => res.data),
    enabled: !!profile,
  });
  const immigrationUploads = useQuery({
    queryKey: ['uploaded-documents'],
    queryFn: ({ signal }) => api.get<Parameters<typeof getImmigrationExpirations>[2]>('/uploaded-documents', { signal }).then(res => res.data),
    enabled: !!profile,
  });

  // Evidence of Grace (recent)
  const historyYear = useHistoryYear()?.year ?? null;
  const graceSearch = new URLSearchParams(search);
  for (const key of [...graceSearch.keys()]) if (key !== 'year' && key !== 'previous') graceSearch.delete(key);
  const gracePath = { pathname: '/dashboard/evidence-of-grace', search: graceSearch.toString() };
  const grace = useQuery({
    queryKey: ['evidence-of-grace', 'dashboard-recent', historyYear, userId],
    queryFn: ({ signal }) => api.get<GraceEntry[]>('/stewardship/evidence-of-grace', {
      signal, params: { year: historyYear ?? undefined, limit: 3 },
    }).then(res => res.data),
    enabled: !!profile && graceVisibility.visible,
  });

  const quarter = getCalendarQuarter(today);

  // Calculate financial metrics
  let netWorthFocus = 'Live net worth: Loading…';
  if (liveNetWorth.isError) {
    netWorthFocus = 'Live net worth: Unavailable';
  } else if (liveTotals?.length) {
    const amounts = liveTotals.map(({ currency, net, missing, review, stale }) => {
      const amount = financeMoney(currency, net, `${currency} awaiting values`);
      return `${amount}${net !== null && (missing || review) ? ' (partial)' : net !== null && stale ? ' (outdated)' : ''}`;
    });
    netWorthFocus = `Live net worth: ${amounts.join(' · ')}`;
  } else if (liveTotals && !manualPending) {
    const snapshot = manualSnapshot ? getNetWorthDisplay(manualSnapshot) : null;
    netWorthFocus = snapshot && snapshot.netWorthValue !== null
      ? `Manual net worth: ${snapshot.netWorth}`
      : manualError ? 'Net worth: Unavailable' : 'Live net worth: No values recorded';
  }
  const cashFlow = financialDashboard?.overview;
  const savingsInsight = financePending ? 'Loading savings rate…'
    : financeError || !cashFlow ? 'Savings rate unavailable'
    : cashFlow.income <= 0 ? 'No USD income recorded this month'
    : cashFlow.net_cash_flow < 0 ? 'USD spending exceeded income this month'
    : cashFlow.net_cash_flow === 0 ? 'USD income and spending broke even'
    : `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(financialDashboard.health_indicators.savings_rate)}% USD savings rate`;

  const incompleteDeadlines = (deadlines.data ?? []).filter(deadline => !deadline.completed);
  const expirationQueries = [immigrationStatuses, immigrationChecklist, immigrationUploads];
  const expirationFailures = expirationQueries.filter(query => query.isError);
  const expirationLoading = expirationQueries.some(query => query.isPending);
  const expirations = getImmigrationExpirations(immigrationStatuses.data ?? [],
    immigrationChecklist.data ?? [], immigrationUploads.data ?? [], today).map(expiration => ({
    id: expiration.id, title: expiration.title, date: expiration.date, isExpiration: true, urgent: false,
    path: `/dashboard/immigration?${new URLSearchParams({ view: expiration.source, [expirationRecordKey[expiration.source]]: expiration.recordId })}`,
  }));
  const immigrationReminders = [
    ...incompleteDeadlines.map(deadline => ({
      id: `immigration-${deadline.id}`, title: deadline.title, date: deadline.deadline_calendar_date,
      path: immigrationDeadlinePath(deadline.id), isExpiration: false, urgent: deadline.is_critical,
    })),
    ...expirations,
  ].sort((a, b) => a.date.localeCompare(b.date) || Number(a.isExpiration) - Number(b.isExpiration) || a.title.localeCompare(b.title));
  const priorityDeadline = immigrationReminders[0];
  const daysUntilDeadline = priorityDeadline ? daysBetweenCalendarDates(priorityDeadline.date, today) : null;
  const nextExpiration = expirations.find(expiration => expiration.id !== priorityDeadline?.id);
  const deadlineInsight = daysUntilDeadline === null
    ? expirationQueries.every(query => query.isSuccess) ? `No saved expirations in the next ${statusExpirationWindow} days` : undefined
    : priorityDeadline?.isExpiration ? `Expires ${format(parseISO(priorityDeadline.date), 'MMM d, yyyy')}`
    : daysUntilDeadline > 0 ? `Manual deadline in ${daysUntilDeadline} days` : undefined;
  const plannerReminder = (task: NonNullable<typeof todos.data>[number], date: string, period = 'todo') => ({
    id: `planner-${task.id}`, title: task.title, date,
    path: `${plannerPaths.tasks}?${new URLSearchParams({ view: period, date, task: task.id })}`,
    isExpiration: false, urgent: false, source: 'Planner',
  });
  const calendarItems = (calendar.data ?? []).flatMap(task => {
    const date = task.due_on ?? task.scheduled_on ?? task.starts_on;
    return !date || task.completed_at || date === today && daily.todayTasks.some(item => item.task.id === task.id)
      ? [] : [plannerReminder(task, date, task.period)];
  });
  const overdueTodos = (todos.data ?? []).flatMap(task => !task.completed_at && task.due_on && task.due_on < today
    ? [plannerReminder(task, task.due_on)] : []);
  type Reminder = { id: string; title: string; date: string; path: string; isExpiration: boolean; urgent: boolean;
    source: string; time?: string; sortTime?: string };
  const sources: Reminder[] = [
    ...(payments.data ?? []).map(payment => ({
      id: `finance-${payment.id}`, title: payment.name, date: payment.payment_due_date, isExpiration: false, urgent: false, source: 'Finance',
      path: `${financePath}?reminder=${encodeURIComponent(payment.id)}`,
    })),
    ...immigrationReminders.map(item => ({ ...item, source: 'Immigration' })),
    ...calendarItems,
    ...overdueTodos,
    ...(appointments.data ?? []).filter(item => isUpcomingAppointment(item, today)).map(item => ({
      id: `appointment-${item.id}`, title: item.title, date: item.appointment_date,
      path: `/dashboard/immigration?view=appointments&appointment=${encodeURIComponent(item.id)}`,
      isExpiration: false, urgent: false, source: 'Immigration', time: formatAppointmentTime(item),
      sortTime: item.appointment_time ?? '',
    })),
  ];
  const reminders = [...new Map(sources.map(item => [`${item.id}:${item.date}`, item])).values()]
    .map(reminder => ({ ...reminder, days: daysBetweenCalendarDates(reminder.date, today) }))
    .sort((a, b) => a.days - b.days || (a.sortTime ?? '').localeCompare(b.sortTime ?? '') || a.title.localeCompare(b.title));
  const needsAttention = (item: typeof reminders[number]) => item.days < 0 || (item.urgent && item.days <= reminderWindowDays);
  const authoritative = [deadlines, payments, appointments, calendar, tasks, todos, habits,
    immigrationStatuses, immigrationChecklist, immigrationUploads].every(query => query.isSuccess && !query.isFetching && !query.failureCount);
  const activeKeys = new Set(reminders.filter(item => !item.urgent && !needsAttention(item)).map(reminderKey));
  const retained = snoozes.entries.filter(entry => entry.until > snoozes.now &&
    (activeKeys.has(reminderKey(entry)) || (!authoritative && entry.date >= today && !reminders.some(item => reminderKey(item) === reminderKey(entry)))));
  useEffect(() => {
    if (!profileLoading && !profileError && retained.length !== snoozes.entries.length && !snoozes.error) snoozes.save(retained);
  });
  if (profileLoading) return <LoadingSpinner message="Loading dashboard..." size="large" />;
  if (profileError) return <ErrorMessage
    message={profileError instanceof Error ? profileError.message : 'Failed to load dashboard'}
    onRetry={() => window.location.reload()}
  />;
  const snoozed = retained.filter(entry => activeKeys.has(reminderKey(entry)));
  const showing = (item: typeof reminders[number]) => !needsAttention(item) && !snoozed.some(entry => reminderKey(entry) === reminderKey(item));
  const overdue = reminders.filter(needsAttention);
  const dueToday = reminders.filter(item => item.days === 0 && showing(item));
  const future = reminders.filter(item => item.days > 0 && showing(item));
  const nextAppointment = [...dueToday, ...future].find(item => item.id.startsWith('appointment-'));
  const otherToday = nextAppointment?.days === 0 ? dueToday.filter(item => item !== nextAppointment) : dueToday;
  const upcoming = future.filter(item => item !== nextAppointment).filter((item, index) => index === 0 || item.days <= reminderWindowDays ||
    item.isExpiration || item.id.startsWith('appointment-'));
  const snoozable = [...dueToday, ...upcoming, ...(nextAppointment && nextAppointment.days > 0 ? [nextAppointment] : [])]
    .filter(item => !item.urgent).map(({ id, title, date }) => ({ id, title, date }));
  const timelineSources = [
    { label: 'deadlines', query: deadlines }, { label: 'payments', query: payments },
    { label: 'appointments', query: appointments }, { label: 'Planner calendar', query: calendar },
    { label: 'Today’s tasks', query: tasks }, { label: 'to-dos', query: todos },
    { label: 'habit check-ins', query: habits },
    { label: 'status expirations', query: immigrationStatuses }, { label: 'document checklist', query: immigrationChecklist },
    { label: 'private case files', query: immigrationUploads },
  ];
  const renderReminder = ({ id, title, path, date, days, source, time, urgent }: typeof reminders[number]) => (
    <li key={`${id}:${date}`}>
      {days < 0 && source === 'Planner' && todos.data?.find(task => `planner-${task.id}` === id) && <input type="checkbox"
        aria-label={`Complete ${title}`} checked={false} disabled={actions.busy}
        onChange={() => {
          const task = todos.data?.find(item => `planner-${item.id}` === id);
          if (task) actions.changeTask(task, true);
        }} />}
      <Link to={path}>{title}</Link>
      <span><time dateTime={date} title={date} className={days === 0 ? 'dashboard-due-today' : undefined}>
        {days < 0 ? `${-days} ${days === -1 ? 'day' : 'days'} overdue`
          : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days <= reminderWindowDays ? `In ${days} days` : format(parseISO(date), 'MMM d, yyyy')}
      </time>{time && ` · ${time}`} · {source}{urgent && ' · Critical'}
        {nextAppointment?.id === id && ' · Next appointment'}</span>
    </li>
  );
  const renderReminderList = (items: typeof reminders) => <>
    <ul className="dashboard-card-list" role="list">{items.slice(0, visibleReminderCount).map(renderReminder)}</ul>
    {items.length > visibleReminderCount && <details>
      <summary>Show {items.length - visibleReminderCount} more</summary>
      <ul className="dashboard-card-list" role="list">{items.slice(visibleReminderCount).map(renderReminder)}</ul>
    </details>}
  </>;

  // Pillar definitions
  const pillars: {
    id: string;
    name: string;
    icon: string;
    path: string;
    currentFocus: ReactNode;
    status?: 'loading' | 'unavailable' | 'warning' | 'active';
    insight?: string;
  }[] = [
    {
      id: 'identity',
      name: 'Identity',
      icon: '🧭',
      path: '/dashboard/identity',
      currentFocus: identityStatement ? 'Values, vision, and quarterly commitments' : 'Set your quarter theme',
    },
    {
      id: 'employment',
      name: 'Employment',
      icon: '💼',
      path: '/dashboard/employment?view=goals',
      currentFocus: <LivePillarSummary summary={employmentSummary} userId={userId} />,
    },
    {
      id: 'finance',
      name: 'Finance',
      icon: '💰',
      path: financePath,
      currentFocus: balancesHidden ? 'Financial balances hidden' : netWorthFocus,
      insight: balancesHidden ? undefined : savingsInsight,
    },
    {
      id: 'immigration',
      name: 'Immigration',
      icon: '🛂',
      path: priorityDeadline?.path ?? '/dashboard/immigration',
      currentFocus: priorityDeadline ? 'Deadline or expiry on the agenda' : (deadlines.isError ? 'Manual deadlines unavailable' :
        expirationFailures.length ? 'Some expirations unavailable' :
        deadlines.isPending || expirationLoading ? 'Checking deadlines and expirations…' : 'No open manual deadlines'),
      status: deadlines.isError || expirationFailures.length ? 'unavailable' : deadlines.isPending || expirationLoading ? 'loading'
        : daysUntilDeadline !== null && daysUntilDeadline <= 30 ? 'warning' : 'active',
      insight: nextExpiration && !priorityDeadline?.isExpiration
        ? [deadlineInsight, `${nextExpiration.title} ${format(parseISO(nextExpiration.date), 'MMM d')}`].filter(Boolean).join(' · ')
        : deadlineInsight,
    },
    {
      id: 'health',
      name: 'Health',
      icon: '🧠',
      path: '/dashboard/health?view=logs',
      currentFocus: <LivePillarSummary summary={healthSummary} userId={userId} />,
    },
    {
      id: 'christian_life',
      name: 'Christian Life',
      icon: '✝️',
      path: '/dashboard/christian-life',
      currentFocus: <LivePillarSummary summary={christianLifeSummary} userId={userId} />,
    },
    {
      id: 'personal_growth',
      name: 'Personal Growth',
      icon: '📚',
      path: '/dashboard/personal',
      currentFocus: <LivePillarSummary summary={personalGrowthSummary} userId={userId} />,
    },
  ];

  const dateStrip = <header className="dashboard-quarter">
        <div className="dashboard-quarter-heading">
          <h1 id="dashboard-quarter-title" tabIndex={-1}>Home <time dateTime={today}>{format(parseISO(today), 'EEEE, MMMM d')}</time></h1>
          <div className="dashboard-quarter-progress">
            <progress aria-label="Quarter progress" max={100} value={quarter.progress} />
            <p>{formatQuarter(quarter.quarter, quarter.year)} · {quarter.daysUntilEnd === 0 ? 'Last day' : `${quarter.daysUntilEnd} ${quarter.daysUntilEnd === 1 ? 'day' : 'days'} remaining`}</p>
          </div>
        </div>
        <details>
          <summary>Year and quarter themes</summary>
          {periodStatements.isError ? <p className="dashboard-reminder-notice" role="status">Year and quarter themes unavailable.{' '}
            <button type="button" disabled={periodStatements.isFetching} onClick={() => void periodStatements.refetch()}>Retry themes</button>
          </p> : periodStatements.isPending ? <p role="status">Loading year and quarter themes…</p> :
            <div className="dashboard-period-themes">
              {([['yearly', 'Year theme'], ['quarterly', 'Quarter theme']] as const).map(([period, label]) => {
                const theme = periodStatements.data[period];
                return <section key={period} aria-labelledby={`dashboard-${period}-theme`}>
                  <Link to={`/dashboard/identity?period=${period}&date=${today}`}
                    aria-label={theme ? `Open ${label.toLowerCase()}` : `Set ${label.toLowerCase()}`}>
                    <h2 id={`dashboard-${period}-theme`}>{label}</h2>
                    <p>{theme || 'Set a theme'}</p>
                  </Link>
                </section>;
              })}
            </div>}
        </details>
      </header>;

  return (
    <div className="stewardship-dashboard">
      <div className="dashboard-reminder-stack">
        {profile && <>
          {overdue.length > 0 && <section aria-labelledby="dashboard-overdue-title">
            <details className="dashboard-reminders" open>
              <summary id="dashboard-overdue-title">Needs attention ({overdue.length})</summary>
              {renderReminderList(overdue)}
            </details>
          </section>}
        </>}
        <div className="dashboard-day-layout">
        <div>
          {dateStrip}
          <div className="dashboard-agenda">
            <TodayActions today={today} userId={userId} showFinance={showFinance} showHealth={showHealth} daily={daily} actions={actions}
              extra={<>
                {nextAppointment && renderReminderList([nextAppointment])}
                {otherToday.length > 0 && <details className="dashboard-today-reminders">
                  <summary>Other items today ({otherToday.length})</summary>{renderReminderList(otherToday)}
                </details>}
              </>} />
          </div>
        </div>
        <aside className="dashboard-day-sidebar">
        {profile && <section className="dashboard-reminders" aria-labelledby="dashboard-reminders-title">
          <div className="dashboard-upcoming-heading">
            <h2 id="dashboard-reminders-title">Upcoming{timelineSources.every(({ query }) => query.isSuccess && !query.failureCount)
              ? ` (${upcoming.length})` : upcoming.length > 0 ? ` (${upcoming.length} shown)` : ''}</h2>
            <div className="dashboard-upcoming-actions">
              {userId && snoozable.length > 0 && <ReminderSnooze reminders={snoozable}
                  save={entry => snoozes.save([...retained, entry])} />}
              <Link className="dashboard-calendar-link" to={plannerPaths.calendar}>View Calendar</Link>
            </div>
          </div>
          {!!upcoming.length && renderReminderList(upcoming)}
          {snoozed.length > 0 && <details>
            <summary>Snoozed ({snoozed.length})</summary>
            <ul className="dashboard-card-list">{snoozed.map(entry => <li key={reminderKey(entry)}>
              <strong>{entry.title}</strong>
              <span>Until <time dateTime={new Date(entry.until).toISOString()}>{format(entry.until, 'MMM d, h:mm a')}</time></span>
              <button type="button" aria-label={`Restore ${entry.title}`} className="dashboard-snooze-trigger"
                onClick={() => snoozes.save(retained.filter(item => reminderKey(item) !== reminderKey(entry)))}>Restore</button>
            </li>)}</ul>
          </details>}
          {snoozes.error && <p role="alert">Could not save reminder snoozes in this browser.</p>}
          {!upcoming.length && timelineSources.every(({ query }) => query.isSuccess && !query.failureCount) &&
            <p className="dashboard-upcoming-empty">No upcoming items.</p>}
          {timelineSources.some(({ query }) => query.isPending) && <p role="status">Checking remaining sources…</p>}
          {timelineSources.map(({ label, query }) => query.isError ? <p key={label} className="dashboard-reminder-notice" role="status">
            Could not load {label}.{query.data !== undefined && ' Showing last loaded items.'}{' '}
            <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry {label}</button>
          </p> : null)}
        </section>}
        <div className="dashboard-pinned-slot" ref={setPinnedTarget} />
        {showFinance && preferences.hideHomeBalances && <section className="dashboard-reminders dashboard-finance-privacy" aria-label="Home financial balances">
          <button type="button" className="btn-secondary" onClick={() => setRevealedOn(reveal ? undefined : locationKey)}>
            {reveal ? 'Hide balances now' : 'Reveal balances temporarily'}</button>
        </section>}
        </aside>
        </div>
      </div>

      <DashboardModules settings={moduleSettings} modules={pillars} pinnedTarget={pinnedTarget} renderTile={pillar => (
          <Link
            key={pillar.id}
            ref={pillar.id === 'finance' ? financeVisibility.ref : undefined}
            className={pillar.status ? `pillar-tile ${pillar.status}` : 'pillar-tile'}
            to={pillar.path}
          >
            <div className="pillar-header">
              <span className="pillar-icon" aria-hidden="true">{pillar.icon}</span>
              <h3 className="pillar-name">{pillar.name}</h3>
            </div>
            <div className="pillar-content">
              <p className="pillar-focus">{pillar.currentFocus}</p>
              {pillar.status && pillar.status !== 'active' && <p className="pillar-status">
                {pillar.status === 'warning' ? 'Attention needed' : pillar.status === 'unavailable' ? 'Unavailable' : 'Checking…'}
              </p>}
              {pillar.insight && <p className="pillar-insight">{pillar.insight}</p>}
            </div>
          </Link>
      )} />

      <nav className="dashboard-quick-actions" aria-labelledby="dashboard-actions-title">
        <h2 id="dashboard-actions-title">Quick actions</h2>
        <div>
          <Link to="/dashboard/quarterly-audit">Quarterly Audit</Link>
          {showFinance && <details>
            <summary>More · Finance</summary>
            <Link to={`${financePath}?view=receipts`}>Review receipts</Link>
            <Link to={`${financePath}?view=transactions&panel=import`}>Import statement</Link>
            <Link to={`${financePath}?view=payroll&panel=upload`}>Upload paystub</Link>
            <Link to="/dashboard/profile">Balance privacy settings</Link>
          </details>}
        </div>
      </nav>
      {!onboarded && !completedStarter && (Boolean(state?.gettingStarted) || daily.ready) &&
        <GettingStarted userId={userId} openOnArrival={Boolean(state?.gettingStarted)} planPath={planPath} showFinance={showFinance} />}

      <div ref={graceVisibility.ref}><section className="recent-evidence" aria-labelledby="dashboard-grace-title">
        <h2 id="dashboard-grace-title">Grace Log{historyYear === null ? '' : ` · ${historyYear}`}</h2>
        <div className="dashboard-grace-actions">
          <Link to={{ ...gracePath, hash: '#new-entry' }}>Add a Grace Log entry</Link>
          <Link to={gracePath}>View history</Link>
        </div>
        {grace.isError ? <ErrorMessage message="Could not load the Grace Log preview." onRetry={() => void grace.refetch()} />
          : grace.isPending ? <p role="status">Loading Grace Log…</p>
          : grace.data?.length ? (
          <details className="dashboard-evidence-preview">
            <summary>Show recent entries ({grace.data.length})</summary>
            <div className="evidence-list">
              {grace.data.map(evidence => (
                <div key={evidence.id} className="evidence-item">
                  <span className="evidence-pillar">{evidence.pillar}</span>
                  <strong>{evidence.title}</strong>
                  <details><summary>Read entry</summary><p>{evidence.description}</p></details>
                </div>
              ))}
            </div>
          </details>
          ) : <p>{historyYear === null ? 'No Grace Log entries yet.' : `No Grace Log entries for ${historyYear}.`}</p>}
      </section></div>
    </div>
  );
}

export default function Dashboard() {
  const userId = useAuthStore(auth => auth.user?.id);
  return <DashboardHome key={userId} userId={userId} />;
}
