import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import DashboardModules from '../components/DashboardModules';
import { isUpcomingAppointment, useImmigrationAppointments } from '../components/ImmigrationAppointments';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { useLiveNetWorth } from '../hooks/useLiveNetWorth';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { financeMoney } from '../utils/finance';
import { getNetWorthDisplay } from '../utils/netWorthDisplay';
import { daysBetweenCalendarDates, getReportingDate, reminderWindowDays, subscribeToReportingDate } from '../utils/reportingPeriod';
import { formatQuarter, getCalendarQuarter } from '../utils/quarterly';
import './Dashboard.css';

type DashboardDeadline = {
  id: string;
  title: string;
  deadline_calendar_date: string;
  completed: boolean;
};
type GraceEntry = { id: string; pillar: string; title: string; description: string };
type DashboardProfile = { identityStatement?: string | null; identity_statement?: string | null };

const immigrationDeadlinesPath = '/dashboard/immigration?view=deadlines';
const immigrationDeadlinePath = (id: string) => `${immigrationDeadlinesPath}&deadline=${encodeURIComponent(id)}`;
const financePath = '/dashboard/finance';
const visibleReminderCount = 3;

const Dashboard = () => {
  const { state, search } = useLocation();
  const userId = useAuthStore(auth => auth.user?.id);
  const [gettingStarted, setGettingStarted] = useState(Boolean(state?.gettingStarted));
  const gettingStartedToggle = useRef<HTMLElement>(null);
  const today = useLocalCalendarDate();
  const planPath = `/dashboard/tasks?view=daily&date=${today}`;
  const dailyPlan = useQuery({
    queryKey: ['planner-tasks', 'daily', today],
    queryFn: ({ signal }) => api.get<{ id: string; title: string; completed_at: string | null }[]>('/planner-tasks',
      { signal, params: { period: 'daily', date: today } }).then(response => response.data),
  });
  const openToday = dailyPlan.data?.filter(task => !task.completed_at) ?? [];
  // Profile data
  const { data: profile, isLoading: profileLoading, error: profileError } = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<DashboardProfile>('/profiles').then(res => res.data),
  });

  // Get quarterly identity statement
  const identityStatement = profile?.identityStatement ?? profile?.identity_statement ?? '';
  const [reportingDate, setReportingDate] = useState(getReportingDate);
  useEffect(() => subscribeToReportingDate(setReportingDate), []);

  // Financial snapshot
  const { data: financialDashboard, isPending: financePending, isError: financeError } = useQuery({
    queryKey: ['financial-dashboard', 'dashboard', reportingDate.slice(0, 7)],
    queryFn: () => api.get('/financial-dashboard', {
      params: { year: Number(reportingDate.slice(0, 4)), month: Number(reportingDate.slice(5, 7)) },
    }).then(res => res.data),
    enabled: !!profile,
  });

  const liveNetWorth = useLiveNetWorth(reportingDate, !!profile);
  const liveTotals = liveNetWorth.data?.currencies;
  const { data: manualSnapshot, isPending: manualPending, isError: manualError } = useQuery({
    queryKey: ['latest-net-worth'],
    queryFn: () => api.get('/net-worth/latest').then(res => res.data),
    enabled: !!profile && !liveNetWorth.isError && liveTotals?.length === 0,
  });

  const deadlines = useQuery({
    queryKey: ['deadlines-reminders', 'incomplete'],
    queryFn: ({ signal }) => api.get<DashboardDeadline[]>('/deadlines-reminders?completed=false', { signal }).then(res => res.data),
  });
  const payments = usePaymentReminders(!!profile);
  const appointments = useImmigrationAppointments(true);

  // Evidence of Grace (recent)
  const historyYear = useHistoryYear()?.year ?? null;
  const graceSearch = new URLSearchParams(search);
  for (const key of [...graceSearch.keys()]) if (key !== 'year' && key !== 'previous') graceSearch.delete(key);
  const gracePath = { pathname: '/dashboard/evidence-of-grace', search: graceSearch.toString() };
  const grace = useQuery({
    queryKey: ['evidence-of-grace', 'dashboard-recent', historyYear],
    queryFn: ({ signal }) => api.get<GraceEntry[]>('/stewardship/evidence-of-grace', {
      signal, params: { year: historyYear ?? undefined, limit: 3 },
    }).then(res => res.data),
    enabled: !!profile,
  });

  if (profileLoading) {
    return <LoadingSpinner message="Loading dashboard..." size="large" />;
  }

  if (profileError) {
    return (
      <ErrorMessage
        message={profileError instanceof Error ? profileError.message : 'Failed to load dashboard'}
        onRetry={() => window.location.reload()}
      />
    );
  }

  const quarter = getCalendarQuarter(today);

  // Calculate financial metrics
  let netWorthFocus = 'Live net worth: Loading…';
  if (liveNetWorth.isError) {
    netWorthFocus = 'Live net worth: Unavailable';
  } else if (liveTotals?.length) {
    const amounts = liveTotals.map(({ currency, net, missing, review, stale, estimated }) => {
      const amount = financeMoney(currency, net, `${currency} awaiting values`);
      return `${amount}${net !== null && (missing || review) ? ' (partial)' : net !== null && stale ? ' (outdated)' : ''}${estimated ? ' (includes estimates)' : ''}`;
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
  const priorityDeadline = [...incompleteDeadlines].sort((a, b) =>
    a.deadline_calendar_date.localeCompare(b.deadline_calendar_date) || a.title.localeCompare(b.title))[0];
  const daysUntilDeadline = priorityDeadline
    ? daysBetweenCalendarDates(priorityDeadline.deadline_calendar_date, today) : null;
  const reminders = [
    ...(payments.data ?? []).map(payment => ({
      id: `finance-${payment.id}`, title: payment.name, date: payment.payment_due_date,
      path: `${financePath}?reminder=${encodeURIComponent(payment.id)}`,
    })),
    ...incompleteDeadlines.map(deadline => ({
      id: `immigration-${deadline.id}`, title: deadline.title, date: deadline.deadline_calendar_date,
      path: immigrationDeadlinePath(deadline.id),
    })),
  ].map(reminder => ({ ...reminder, days: daysBetweenCalendarDates(reminder.date, today) }))
    .sort((a, b) => a.days - b.days || a.title.localeCompare(b.title));
  const overdue = reminders.filter(({ days }) => days < 0);
  const upcoming = reminders.filter(({ days }) => days >= 0 && days <= reminderWindowDays);
  const nextReminder = reminders.find(({ days }) => days >= 0);
  const nextCommitment = [
    ...(nextReminder ? [nextReminder] : []),
    ...(appointments.data ?? []).filter(item => isUpcomingAppointment(item, today)).map(item => ({
      id: `appointment-${item.id}`, title: item.title, date: item.appointment_date,
      path: `/dashboard/immigration?view=appointments&appointment=${encodeURIComponent(item.id)}`,
      days: daysBetweenCalendarDates(item.appointment_date, today),
    })),
  ].sort((a, b) => a.days - b.days || a.title.localeCompare(b.title))[0];
  const renderReminder = ({ id, title, path, date, days }: typeof reminders[number]) => (
    <li key={id}>
      <Link to={path}>{title}</Link>
      <time dateTime={date} title={date} className={days === 0 ? 'dashboard-due-today' : undefined}>
        {days < 0 ? `${-days} ${days === -1 ? 'day' : 'days'} overdue`
          : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days <= reminderWindowDays ? `In ${days} days` : format(parseISO(date), 'MMM d, yyyy')}
      </time>
    </li>
  );
  const renderReminderList = (items: typeof reminders) => <>
    <ul className="dashboard-card-list" role="list">{items.slice(0, visibleReminderCount).map(renderReminder)}</ul>
    {items.length > visibleReminderCount && <details>
      <summary>{items.length - visibleReminderCount} more</summary>
      <ul className="dashboard-card-list" role="list">{items.slice(visibleReminderCount).map(renderReminder)}</ul>
    </details>}
  </>;

  // Pillar definitions
  const pillars = [
    {
      id: 'identity',
      name: 'Identity',
      icon: '🧭',
      path: '/dashboard/identity',
      color: '#9b59b6',
      currentFocus: identityStatement || 'Identity statement not set up',
    },
    {
      id: 'employment',
      name: 'Employment',
      icon: '💼',
      path: '/dashboard/employment',
      color: '#f39c12',
      currentFocus: 'Career focus and applications',
    },
    {
      id: 'finance',
      name: 'Finance',
      icon: '💰',
      path: financePath,
      color: '#3498db',
      currentFocus: netWorthFocus,
      insight: savingsInsight,
    },
    {
      id: 'immigration',
      name: 'Immigration',
      icon: '🛂',
      path: priorityDeadline ? immigrationDeadlinePath(priorityDeadline.id) : '/dashboard/immigration',
      color: 'var(--negative)',
      currentFocus: priorityDeadline?.title ?? (deadlines.isError ? 'Manual deadlines unavailable' :
        deadlines.isPending ? 'Loading manual deadlines…' : 'No open manual deadlines'),
      status: deadlines.isError ? 'unavailable' : deadlines.isPending ? 'loading'
        : daysUntilDeadline !== null && daysUntilDeadline <= 30 ? 'warning' : 'active',
      insight: daysUntilDeadline === null ? 'Check Immigration for appointments and status expirations'
        : daysUntilDeadline < 0 ? 'Manual deadline overdue'
        : daysUntilDeadline === 0 ? 'Manual deadline due today' : `Manual deadline in ${daysUntilDeadline} days`,
    },
    {
      id: 'health',
      name: 'Health',
      icon: '🧠',
      path: '/dashboard/health',
      color: '#27ae60',
      currentFocus: 'Health logs and trends',
    },
    {
      id: 'christian_life',
      name: 'Christian Life',
      icon: '✝️',
      path: '/dashboard/christian-life',
      color: '#16a085',
      currentFocus: 'Spiritual practices and reflections',
    },
    {
      id: 'personal_growth',
      name: 'Personal Growth',
      icon: '📚',
      path: '/dashboard/personal',
      color: '#e91e63',
      currentFocus: 'Learning and personal goals',
    },
  ];

  return (
    <div className="stewardship-dashboard">
      <div className="dashboard-start">
        <div className="dashboard-reminder-stack">
          <section className="dashboard-quick-actions" aria-labelledby="dashboard-today-title">
            <h1 id="dashboard-today-title">Today</h1>
            <time dateTime={today}>{format(parseISO(today), 'EEEE, MMMM d')}</time>
            {dailyPlan.isPending ? <p role="status">Loading today’s plan…</p>
              : dailyPlan.isError ? <ErrorMessage message="Could not load today’s plan." onRetry={() => void dailyPlan.refetch()} />
              : openToday.length ? <>
                <ul>{openToday.slice(0, 3).map(task => <li key={task.id}>
                  <Link to={`${planPath}&task=${task.id}`}>{task.title}</Link>
                </li>)}</ul>
                {openToday.length > 3 && <p>{openToday.length - 3} more open</p>}
              </> : <p>No open tasks today.</p>}
            <Link to={planPath}>Open today’s plan</Link>
          </section>
          {profile && <>
          {deadlines.isError && <p className="dashboard-reminder-notice">Manual deadlines could not be refreshed.
            {deadlines.dataUpdatedAt > 0 && ` Last checked ${new Date(deadlines.dataUpdatedAt).toLocaleString()}.`}{' '}
            <button type="button" disabled={deadlines.isFetching} onClick={() => void deadlines.refetch()}>
              {deadlines.isFetching ? 'Retrying deadlines…' : 'Retry deadlines'}
            </button>
          </p>}
          {overdue.length > 0 && <section aria-labelledby="dashboard-overdue-title">
            <details className="dashboard-reminders" open>
              <summary id="dashboard-overdue-title">Needs attention <span>{overdue.length}</span></summary>
              {renderReminderList(overdue)}
            </details>
          </section>}
          {(nextCommitment || appointments.isError) && <section className="dashboard-reminders" aria-labelledby="dashboard-next-title">
            <h2 id="dashboard-next-title">Next commitment</h2>
            {nextCommitment && <ul className="dashboard-card-list" role="list">{renderReminder(nextCommitment)}</ul>}
            {appointments.isError && <p className="dashboard-reminder-notice">Appointments unavailable.{' '}
              <button type="button" onClick={() => void appointments.refetch()}>Retry appointments</button>
            </p>}
          </section>}
          <section aria-labelledby="dashboard-reminders-title">
            <details className="dashboard-reminders">
              <summary id="dashboard-reminders-title">Due soon</summary>
              {upcoming.length > 0 ? renderReminderList(upcoming)
                : deadlines.isSuccess && payments.isSuccess && <p>No payments or manual deadlines due in the next {reminderWindowDays} days.</p>}
              {(deadlines.isPending || payments.isPending) && <p role="status">Checking reminders…</p>}
              {payments.isError && <p className="dashboard-reminder-notice">Payments unavailable.{' '}
                <button type="button" onClick={() => void payments.refetch()}>Retry payments</button>
              </p>}
            </details>
          </section>
          </>}
        </div>
        <div className="dashboard-reminder-stack">
          <details className="dashboard-getting-started" open={gettingStarted}
            onToggle={event => setGettingStarted(event.currentTarget.open)}>
            <summary ref={gettingStartedToggle}>Getting started</summary>
            <p>Pick one thing to try. Everything else can wait.</p>
            <div className="dashboard-getting-started-actions">
              <Link to={planPath} className="btn-primary">Add a task</Link>
              <Link to="/dashboard/habits" className="btn-secondary">Track a habit</Link>
              <Link to={`${financePath}?view=transactions`} className="btn-secondary">Log an expense</Link>
              <button type="button" className="btn-secondary" onClick={() => {
                setGettingStarted(false);
                gettingStartedToggle.current?.focus();
              }}>Skip for now</button>
            </div>
          </details>
          <nav className="dashboard-quick-actions" aria-labelledby="dashboard-actions-title">
            <h2 id="dashboard-actions-title">Quick actions</h2>
            <div>
              <Link to={planPath}>Plan tasks</Link>
              <Link to="/dashboard/habits">View habits</Link>
              <Link to={gracePath}>Grace log</Link>
              <Link to="/dashboard/quarterly-audit">Quarterly Audit</Link>
              <details>
                <summary>More · Finance</summary>
                <Link to={`${financePath}?view=receipts`}>Review receipts</Link>
                <Link to={`${financePath}?view=transactions&panel=import`}>Import statement</Link>
                <Link to={`${financePath}?view=payroll&panel=upload`}>Upload paystub</Link>
              </details>
            </div>
          </nav>
          <section className="dashboard-quick-actions dashboard-quarter" aria-labelledby="dashboard-quarter-title">
            <h2 id="dashboard-quarter-title">{formatQuarter(quarter.quarter, quarter.year)}</h2>
            <progress aria-label="Quarter progress" max={100} value={quarter.progress} />
            <p>{quarter.daysUntilEnd === 0 ? 'Last day of the quarter' : `${quarter.daysUntilEnd} ${quarter.daysUntilEnd === 1 ? 'day' : 'days'} remaining`}</p>
            <Link to="/dashboard/identity" state={{ editStatement: true }}>
              {identityStatement ? 'Edit your identity statement' : 'Set your quarterly identity statement'}
            </Link>
          </section>
        </div>
      </div>

      <DashboardModules key={userId} userId={userId} modules={pillars} renderTile={pillar => (
          <Link
            key={pillar.id}
            className={pillar.status ? `pillar-tile ${pillar.status}` : 'pillar-tile'}
            to={pillar.path}
            style={{ borderTopColor: pillar.color }}
          >
            <div className="pillar-header">
              <span className="pillar-icon" aria-hidden="true">{pillar.icon}</span>
              <h3 className="pillar-name">{pillar.name}</h3>
            </div>
            <div className="pillar-content">
              <div className="pillar-focus">
                <p>{pillar.currentFocus}</p>
              </div>
              {pillar.insight && <div className="pillar-insight">
                <span className="insight-text">{pillar.insight}</span>
              </div>}
            </div>
            {pillar.status && pillar.status !== 'active' && <div className="pillar-status-indicator">
              <span className={`status-dot ${pillar.status}`}></span>
              <span className="status-text">{pillar.status === 'warning' ? 'Attention needed'
                : pillar.status === 'unavailable' ? 'Unavailable' : 'Checking…'}</span>
            </div>}
          </Link>
      )} />

      <section className="recent-evidence" aria-labelledby="dashboard-grace-title">
        <h2 id="dashboard-grace-title">Recent Grace Log{historyYear === null ? '' : ` · ${historyYear}`}</h2>
        {grace.isError ? <ErrorMessage message="Could not load the Grace Log preview." onRetry={() => void grace.refetch()} />
          : grace.isPending ? <p role="status">Loading Grace Log…</p>
          : grace.data?.length ? (
          <div className="evidence-list">
            {grace.data.map(evidence => (
              <div key={evidence.id} className="evidence-item">
                <span className="evidence-pillar">{evidence.pillar}</span>
                <strong>{evidence.title}</strong>
                <details><summary>Read entry</summary><p>{evidence.description}</p></details>
              </div>
            ))}
          </div>
          ) : <p>{historyYear === null ? 'No Grace Log entries yet.' : `No Grace Log entries for ${historyYear}.`}</p>}
      </section>
    </div>
  );
};

export default Dashboard;
