import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import DashboardModules, { useDashboardModuleSettings } from '../components/DashboardModules';
import HomeDailyShortcuts from '../components/HomeDailyShortcuts';
import HomeMergeNotice from '../components/HomeMergeNotice';
import DashboardReminders, { type DashboardReminder } from '../components/DashboardReminders';
import DashboardGrace, { type GraceEntry } from '../components/DashboardGrace';
import { reminderKey, useReminderSnoozes } from '../components/ReminderSnooze';
import { formatAppointmentTime, isUpcomingAppointment, useImmigrationAppointments } from '../hooks/useImmigrationAppointments';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { plannerPaths } from '../utils/planner';
import { useDailyActivity } from '../hooks/useDailyActivity';
import { DailyProgress, DailyUndo, useDailyActivityActions } from '../components/DailyActivityFeedback';
import { readLocalWorkspace, useWorkspacePreferences, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import { useWorkspaceCapture } from '../components/WorkspaceCapture';
import { workspaceShortcuts } from '../components/WorkspaceAdd';
import { getReportingDate, subscribeToReportingDate } from '../utils/reportingPeriod';
import { formatQuarter, getCalendarQuarter } from '../utils/quarterly';
import { expirationRecordKey, getImmigrationExpirations, type ImmigrationExpiration, type TimelineDates } from '../utils/immigrationStatus';
import './Dashboard.css';

type DashboardDeadline = {
  id: string;
  title: string;
  deadline_calendar_date: string;
  completed: boolean;
  is_critical: boolean;
};
type DashboardProfile = { identityStatement?: string | null; identity_statement?: string | null };
type PeriodStatements = { yearly: string | null; quarterly: string | null };
type DashboardCareerGoal = { title: string };
type DashboardHealthLog = { logged_on: string };
type DashboardGrowthContent = { reflection_count?: number; content?: Record<string, string> };
type PillarSummary = {
  key: readonly string[];
  load: (signal: AbortSignal) => Promise<string | null>;
  loading: string;
  empty: string;
  unavailable: string;
};

const immigrationDeadlinesPath = '/dashboard/immigration?view=deadlines';
const immigrationDeadlinePath = (id: string) => `${immigrationDeadlinesPath}&deadline=${encodeURIComponent(id)}`;
const immigrationExpirationPath = ({ source, recordId }: ImmigrationExpiration) =>
  `/dashboard/immigration?${new URLSearchParams({ view: source, [expirationRecordKey[source]]: recordId })}`;
const financePath = '/dashboard/finance';
const habitsPath = `${plannerPaths.today}#planner-habits`;
const visibleDailyRows = 3;

function DailyRows({ rows }: { rows: ReactNode[] }) {
  return <>
    {rows.length > 0 && <ul className="dashboard-day-items" role="list">{rows.slice(0, visibleDailyRows)}</ul>}
    {rows.length > visibleDailyRows && <details>
      <summary>Show {rows.length - visibleDailyRows} more</summary>
      <ul className="dashboard-day-items" role="list">{rows.slice(visibleDailyRows)}</ul>
    </details>}
  </>;
}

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

const healthSummary = (today: string): PillarSummary => ({
  key: ['health', 'dashboard-latest', today],
  load: async signal => {
    const { data: [log] } = await api.get<DashboardHealthLog[]>('/health', {
      signal, params: { limit: 1 },
    });
    if (!log) return null;
    const date = log.logged_on.slice(0, 10);
    return date === today ? 'Logged today' : `No log today · Latest log: ${format(parseISO(date), 'MMM d, yyyy')}`;
  },
  loading: 'Loading health logs…',
  empty: 'No health logs yet',
  unavailable: 'Health logs unavailable',
});

function growthSummary(pillar: 'christian_life' | 'personal_growth', label: string): PillarSummary {
  return {
    key: ['growth-content', pillar, 'dashboard'],
    load: async signal => {
      const { data } = await api.get<DashboardGrowthContent>(`/stewardship/growth/${pillar}`, { signal, params: { summary: '1' } });
      const count = data.reflection_count ?? Object.values(data.content ?? {}).filter(text => text.trim()).length;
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
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: [...summary.key, userId],
    queryFn: ({ signal }) => summary.load(signal),
    enabled: visible,
  });
  return <div ref={ref} className="dashboard-live-summary">
    <p role="status">{isError ? summary.unavailable : isPending ? summary.loading : data ?? summary.empty}</p>
    {isError && <button className="btn-secondary" type="button" disabled={isFetching} onClick={event => {
      const link = event.currentTarget.closest('.pillar-tile')?.querySelector('a');
      void refetch().then(result => {
        if (result.isSuccess && document.activeElement === document.body) link?.focus();
      });
    }}>Retry</button>}
  </div>;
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

function TodayActions({ today, userId, showFinance, showHealth, daily, actions }: {
  userId: string | undefined;
  today: string; showFinance: boolean; showHealth: boolean; daily: ReturnType<typeof useDailyActivity>;
  actions: ReturnType<typeof useDailyActivityActions>;
}) {
  const taskDetails = new Map<string, string>();
  const byTitle = new Map<string, typeof daily.todayTasks>();
  for (const row of daily.todayTasks) {
    const title = row.task.title.trim().toLowerCase();
    byTitle.set(title, [...(byTitle.get(title) ?? []), row]);
  }
  for (const rows of byTitle.values()) {
    if (rows.length < 2) continue;
    const base = (row: typeof rows[number]) => row.task.repeat_rule ? `Repeats ${row.task.repeat_rule}`
      : row.period === 'daily' ? 'Daily plan' : 'To-do';
    for (const row of rows) {
      const peers = rows.filter(other => base(other) === base(row));
      let length = 6;
      while (peers.some(other => other !== row && other.task.id.slice(-length) === row.task.id.slice(-length))) length++;
      taskDetails.set(row.task.id, peers.length > 1 ? `${base(row)} · #${row.task.id.slice(-length)}` : base(row));
    }
  }
  const taskRow = ({ task, period }: typeof daily.todayTasks[number]) => {
    const detail = taskDetails.get(task.id);
    return <li key={`${period}:${task.id}`}>
      <label><input type="checkbox" checked={Boolean(task.completed_at)} disabled={actions.busy || task.repeat_ended}
        aria-label={`${task.completed_at ? 'Reopen' : 'Complete'} ${task.title}${detail ? ` · ${detail}` : ''}`}
        onChange={event => actions.changeTask(task, event.currentTarget.checked)} /></label>
      <Link to={`${plannerPaths.today}?task=${encodeURIComponent(task.id)}`}>{task.title}</Link>
      {detail && <small>{detail}</small>}
    </li>;
  };
  const habitRow = ({ habit, log, done, skipped }: typeof daily.checkIns[number]) => <li key={habit.id}>
    <label><input type="checkbox" checked={done} disabled={actions.busy || skipped}
      aria-label={`${done ? 'Reopen' : 'Complete'} ${habit.name}`}
      onChange={event => actions.changeHabit(habit, done ? log?.date ?? today : today,
        event.currentTarget.checked ? 'completed' : 'not_completed')} /></label>
    <Link to={{ pathname: plannerPaths.habits, search: `record=${habit.id}` }}>{habit.name}</Link>
    {!skipped && log?.status === 'partial' && <small>Partial</small>}
    {skipped && <button type="button" className="btn-secondary" disabled={actions.busy}
      onClick={() => actions.changeHabit(habit, log?.date ?? today, 'not_completed')}>Undo skip</button>}
  </li>;
  const openTasks = daily.todayTasks.filter(({ task }) => !task.completed_at);
  const openHabits = daily.checkIns.filter(item => !item.done && !item.skipped);
  const finishedTasks = daily.todayTasks.filter(({ task }) => task.completed_at);
  const finishedHabits = daily.checkIns.filter(item => item.done);
  const skippedHabits = daily.checkIns.filter(item => item.skipped);
  return <section className="dashboard-today" aria-labelledby="dashboard-today-title">
    <div className="dashboard-agenda">
      <div className="dashboard-today-heading">
        <h2 id="dashboard-today-title">Today</h2>
        <Link to={plannerPaths.today}>Open Planner</Link>
      </div>
      <DailyProgress daily={daily} compact />
      <DailyUndo actions={actions} />
      {(daily.todayTasks.length > 0 || daily.habitsDue > 0) && <div className="dashboard-day-groups" key={today}>
        <section aria-labelledby="home-tasks-title">
          <h3 id="home-tasks-title">Tasks{daily.tasks.isSuccess && daily.todos.isSuccess && ` · ${daily.tasksDone}/${daily.todayTasks.length}`}</h3>
          <DailyRows rows={openTasks.map(taskRow)} />
        </section>
        <section aria-labelledby="home-habits-title">
          <h3 id="home-habits-title">Habits{daily.habits.isSuccess && ` · ${daily.habitsDone}/${daily.habitsDue}`}</h3>
          <DailyRows rows={openHabits.map(habitRow)} />
        </section>
      </div>}
      <HomeMergeNotice key={userId} />
    </div>
    <div className="dashboard-quick-actions">
      <nav aria-labelledby="dashboard-actions-title">
        <h2 id="dashboard-actions-title">Quick actions</h2>
        <HomeDailyShortcuts userId={userId} showFinance={showFinance} showHealth={showHealth} />
      </nav>
      {(finishedTasks.length > 0 || finishedHabits.length > 0 || skippedHabits.length > 0) && <div className="dashboard-day-history">
        {(finishedTasks.length > 0 || finishedHabits.length > 0) && <details>
          <summary>Completed ({daily.tasksDone + daily.habitsDone})</summary>
          <ul className="dashboard-day-items" role="list">{finishedTasks.map(taskRow)}{finishedHabits.map(habitRow)}</ul>
        </details>}
        {skippedHabits.length > 0 && <details>
          <summary>Skipped ({skippedHabits.length})</summary>
          <ul className="dashboard-day-items" role="list">{skippedHabits.map(habitRow)}</ul>
        </details>}
      </div>}
      <nav className="dashboard-secondary-actions" aria-label="Additional actions">
        <Link to="/dashboard/quarterly-audit">Quarterly Audit</Link>
        {showFinance && <details>
          <summary>More · Finance</summary>
          <Link to={`${financePath}?view=receipts`}>Review receipts</Link>
          <Link to={`${financePath}?view=transactions&panel=import`}>Import statement</Link>
          <Link to={`${financePath}?view=payroll&panel=upload`}>Upload paystub</Link>
          <Link to="/dashboard/profile">Balance privacy settings</Link>
        </details>}
      </nav>
    </div>
  </section>;
}

function DashboardHome({ userId }: { userId: string | undefined }) {
  const { state, search, key: locationKey } = useLocation();
  const snoozes = useReminderSnoozes(userId);
  const moduleSettings = useDashboardModuleSettings(userId);
  const [pinnedTarget, setPinnedTarget] = useState<HTMLDivElement | null>(null);
  const financeVisibility = useDashboardVisibility<HTMLElement>();
  const graceVisibility = useDashboardVisibility();
  const showFinance = !moduleSettings.preferences.find(item => item.id === 'finance')?.hidden;
  const showHealth = !moduleSettings.preferences.find(item => item.id === 'health')?.hidden;
  const { preferences } = useWorkspacePreferences();
  const [revealedOn, setRevealedOn] = useState<string>();
  const reveal = revealedOn === locationKey;
  useEffect(() => { setRevealedOn(undefined); }, [locationKey]);
  useEffect(() => { if (!showFinance) setRevealedOn(undefined); }, [showFinance]);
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
  const { data: financialDashboard, isPending: financePending, isError: financeError, isFetching: financeFetching, refetch: refetchFinance } = useQuery({
    queryKey: ['financial-dashboard', 'dashboard', reportingDate.slice(0, 7), userId],
    queryFn: ({ signal }) => api.get('/financial-dashboard', {
      signal,
      params: { year: Number(reportingDate.slice(0, 4)), month: Number(reportingDate.slice(5, 7)) },
    }).then(res => res.data),
    enabled: !!profile && showFinance && !balancesHidden && financeVisibility.visible,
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

  const cashFlow = financialDashboard?.overview;
  const savingsRate = financialDashboard?.health_indicators?.savings_rate;
  const savingsInsight = financePending ? 'Loading savings rate…'
    : financeError || !cashFlow ? 'Savings rate unavailable'
    : cashFlow.income <= 0 ? 'No USD income recorded this month'
    : cashFlow.net_cash_flow < 0 ? 'USD spending exceeded income this month'
    : cashFlow.net_cash_flow === 0 ? 'USD income and spending broke even'
    : Number.isFinite(savingsRate) ? `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(savingsRate)}% USD savings rate`
    : 'Savings rate unavailable';

  const nextDeadline = (deadlines.data ?? []).filter(item => !item.completed && item.deadline_calendar_date >= today)
    .sort((a, b) => a.deadline_calendar_date.localeCompare(b.deadline_calendar_date) || Number(b.is_critical) - Number(a.is_critical))[0];
  const daysToDeadline = nextDeadline ? differenceInCalendarDays(parseISO(nextDeadline.deadline_calendar_date), parseISO(today)) : null;

  const upcomingExpirations = getImmigrationExpirations(immigrationStatuses.data ?? [],
    immigrationChecklist.data ?? [], immigrationUploads.data ?? [], today);
  const expirations = upcomingExpirations.filter(item => item.date === today).map(expiration => ({
    id: expiration.id, title: expiration.title, date: expiration.date, urgent: false,
    path: immigrationExpirationPath(expiration), kind: expiration.source === 'status' ? 'Status expiry' : 'Document expiry',
  }));
  const sources: DashboardReminder[] = [
    ...(payments.data ?? []).filter(payment => payment.payment_due_date === today).map(payment => ({
      id: `finance-${payment.id}`, title: payment.name, date: payment.payment_due_date, urgent: false, source: 'Finance', kind: 'Payment reminder',
      path: `${financePath}?reminder=${encodeURIComponent(payment.id)}`,
    })),
    ...(deadlines.data ?? []).filter(item => !item.completed && item.deadline_calendar_date === today).map(item => ({
      id: `immigration-${item.id}`, title: item.title, date: item.deadline_calendar_date,
      path: immigrationDeadlinePath(item.id), urgent: item.is_critical, source: 'Immigration', kind: 'Deadline',
    })),
    ...expirations.map(item => ({ ...item, source: 'Immigration' })),
    ...(appointments.data ?? []).filter(item => item.appointment_date === today && isUpcomingAppointment(item, today)).map(item => ({
      id: `appointment-${item.id}`, title: item.title, date: item.appointment_date,
      path: `/dashboard/immigration?view=appointments&appointment=${encodeURIComponent(item.id)}`,
      urgent: false, source: 'Immigration', kind: 'Appointment', time: formatAppointmentTime(item),
      sortTime: item.appointment_time ?? '',
    })),
  ];
  const reminders = [...new Map(sources.map(item => [reminderKey(item), item])).values()]
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.sortTime ?? '').localeCompare(b.sortTime ?? '') || a.title.localeCompare(b.title));
  const reminderSources = [
    { label: 'deadlines', query: deadlines }, { label: 'payments', query: payments }, { label: 'appointments', query: appointments },
    { label: 'status expirations', query: immigrationStatuses }, { label: 'document checklist', query: immigrationChecklist },
    { label: 'private case files', query: immigrationUploads },
  ];
  const authoritative = reminderSources.every(({ query }) => query.isSuccess && !query.isFetching && !query.failureCount);
  const activeKeys = new Set(reminders.filter(item => !item.urgent).map(reminderKey));
  const todayKeys = new Set(reminders.map(reminderKey));
  const retained = snoozes.entries.filter(entry => entry.until > snoozes.now &&
    (entry.date > today || activeKeys.has(reminderKey(entry)) || (entry.date === today && !authoritative && !todayKeys.has(reminderKey(entry)))));
  useEffect(() => {
    if (!profileLoading && !profileError && retained.length !== snoozes.entries.length && !snoozes.error) snoozes.save(retained);
  });
  if (profileLoading) return <LoadingSpinner message="Loading dashboard..." size="large" />;
  if (profileError) return <ErrorMessage
    message={profileError instanceof Error ? profileError.message : 'Failed to load dashboard'}
    onRetry={() => window.location.reload()}
  />;
  const snoozed = retained.filter(entry => activeKeys.has(reminderKey(entry)));
  const snoozedKeys = new Set(snoozed.map(reminderKey));
  const dueToday = reminders.filter(item => !snoozedKeys.has(reminderKey(item)));
  const timelineSources = [
    ...reminderSources,
    { label: 'Today’s tasks', query: tasks }, { label: 'to-dos', query: todos },
    { label: 'habit check-ins', query: habits },
  ];

  // Pillar definitions
  const pillars: {
    id: string;
    name: string;
    icon: string;
    path: string;
    action: string;
    summary: ReactNode;
    controls?: ReactNode;
  }[] = [
    {
      id: 'identity',
      name: 'Identity',
      icon: 'ID',
      path: '/dashboard/identity',
      action: 'Open Identity',
      summary: <p>{identityStatement ? 'Current identity saved' : 'Set your quarter theme'}</p>,
    },
    {
      id: 'employment',
      name: 'Employment',
      icon: 'EM',
      path: '/dashboard/employment?view=goals',
      action: 'View career goals',
      summary: <LivePillarSummary summary={employmentSummary} userId={userId} />,
    },
    {
      id: 'finance',
      name: 'Finance',
      icon: 'FI',
      path: financePath,
      action: 'Open Finance',
      summary: <p role="status">{balancesHidden ? 'Financial balances hidden' : savingsInsight}</p>,
      controls: <>
        {preferences.hideHomeBalances && <button className="btn-secondary" type="button" onClick={() => setRevealedOn(reveal ? undefined : locationKey)}>
          {reveal ? 'Hide balances now' : 'Reveal balances temporarily'}</button>}
        {!balancesHidden && financeError && <button className="btn-secondary" type="button" disabled={financeFetching}
          onClick={() => void refetchFinance()}>Retry</button>}
      </>,
    },
    {
      id: 'immigration',
      name: 'Immigration',
      icon: 'IM',
      path: immigrationDeadlinesPath,
      action: 'View deadlines',
      summary: <p role="status">{deadlines.isError ? 'Deadlines unavailable' : deadlines.isPending ? 'Loading deadlines…'
        : nextDeadline ? `${nextDeadline.title} · ${daysToDeadline === 0 ? 'Due today' : `In ${daysToDeadline} ${daysToDeadline === 1 ? 'day' : 'days'}`}`
          : 'No upcoming deadlines'}</p>,
      controls: deadlines.isError && <button className="btn-secondary" type="button" disabled={deadlines.isFetching}
        onClick={() => void deadlines.refetch()}>Retry</button>,
    },
    {
      id: 'health',
      name: 'Health',
      icon: 'HE',
      path: workspaceShortcuts.health.to,
      action: 'Health check-in',
      summary: <LivePillarSummary summary={healthSummary(today)} userId={userId} />,
    },
    {
      id: 'christian_life',
      name: 'Christian Life',
      icon: 'CL',
      path: '/dashboard/christian-life',
      action: 'Open Christian Life',
      summary: <LivePillarSummary summary={christianLifeSummary} userId={userId} />,
    },
    {
      id: 'personal_growth',
      name: 'Personal Growth',
      icon: 'PG',
      path: '/dashboard/personal',
      action: 'Open Personal Growth',
      summary: <LivePillarSummary summary={personalGrowthSummary} userId={userId} />,
    },
  ];

  const themes = <section className="dashboard-focus" aria-label="Themes and quarter progress">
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
    <div className="dashboard-quarter-progress">
      <div>
        <span>{formatQuarter(quarter.quarter, quarter.year)} · {quarter.daysUntilEnd === 0 ? 'Last day' : `${quarter.daysUntilEnd} ${quarter.daysUntilEnd === 1 ? 'day' : 'days'} remaining`}</span>
        <strong>{quarter.progress}%</strong>
      </div>
      <progress aria-label="Quarter progress" max={100} value={quarter.progress} />
    </div>
  </section>;

  return (
    <div className="stewardship-dashboard">
      <header className="dashboard-quarter">
        <h1 id="dashboard-quarter-title" tabIndex={-1}>Home <time className="dashboard-eyebrow" dateTime={today}>{format(parseISO(today), 'EEEE, MMMM d')}</time></h1>
        <p>See what needs your attention today.</p>
      </header>
      {themes}
      <div className="dashboard-day-layout">
        <div className="dashboard-day-main">
          <TodayActions today={today} userId={userId} showFinance={showFinance} showHealth={showHealth} daily={daily} actions={actions} />
        </div>
        <aside className="dashboard-day-sidebar">
        {profile && <DashboardReminders key={today} items={dueToday} snoozed={snoozed} allowSnooze={!!userId}
          error={snoozes.error} ready={reminderSources.every(({ query }) => query.isSuccess && !query.failureCount)}
          save={entry => snoozes.save([...retained, entry])}
          restore={entry => snoozes.save(retained.filter(item => reminderKey(item) !== reminderKey(entry)))}>
          {timelineSources.some(({ query }) => query.isPending) && <p role="status">Checking remaining sources…</p>}
          {timelineSources.map(({ label, query }) => query.isError ? <p key={label} className="dashboard-reminder-notice" role="status">
            Could not load {label}.{query.data !== undefined && ' Showing last loaded items.'}{' '}
            <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry {label}</button>
          </p> : null)}
        </DashboardReminders>}
        </aside>
        <div className="dashboard-pinned-slot" ref={setPinnedTarget} />
      </div>

      <DashboardModules settings={moduleSettings} modules={pillars} pinnedTarget={pinnedTarget} renderTile={pillar => (
          <article className="pillar-tile" ref={pillar.id === 'finance' ? financeVisibility.ref : undefined}>
            <div className="pillar-content">
              <div className="pillar-header">
                <span className="pillar-icon" aria-hidden="true">{pillar.icon}</span>
                <h3 className="pillar-name">{pillar.name}</h3>
              </div>
              {pillar.summary}
            </div>
            <div className="pillar-actions"><Link to={pillar.path}>{pillar.action}</Link>{pillar.controls}</div>
          </article>
      )} />

      {!onboarded && !completedStarter && (Boolean(state?.gettingStarted) || daily.ready) &&
        <GettingStarted userId={userId} openOnArrival={Boolean(state?.gettingStarted)} planPath={planPath} showFinance={showFinance} />}

      <div ref={graceVisibility.ref}><DashboardGrace key={userId} entries={grace} year={historyYear} userId={userId} path={gracePath} /></div>
    </div>
  );
}

export default function Dashboard() {
  const userId = useAuthStore(auth => auth.user?.id);
  return <DashboardHome key={userId} userId={userId} />;
}
