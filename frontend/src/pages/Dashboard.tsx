import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import { useCurrentQuarter} from '../hooks/useQuarterly';
import { useLiveNetWorth } from '../hooks/useLiveNetWorth';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { financeMoney } from '../utils/finance';
import { getNetWorthDisplay } from '../utils/netWorthDisplay';
import { daysFromReportingDate, getReportingDate, reminderWindowDays, subscribeToReportingDate } from '../utils/reportingPeriod';
// import { useCurrentQuarter, useReadOnly } from '../hooks/useQuarterly';
import { formatQuarter, getQuarterProgress, isGapAnalysisWindow, getDaysUntilQuarterEnd } from '../utils/quarterly';
import './Dashboard.css';

type DashboardDeadline = {
  id: string;
  title: string;
  deadline_calendar_date: string;
  completed: boolean;
};

const immigrationDeadlinesPath = '/dashboard/immigration?view=deadlines';
const financePath = '/dashboard/finance';
const visibleReminderCount = 3;

const Dashboard = () => {
  const today = format(new Date(), 'yyyy-MM-dd');
  const planPath = `/dashboard/tasks?view=daily&date=${today}`;
  const dailyPlan = useQuery({
    queryKey: ['planner-tasks', 'daily', today],
    queryFn: ({ signal }) => api.get<{ id: string; title: string; completed_at: string | null }[]>('/planner-tasks',
      { signal, params: { period: 'daily', date: today } }).then(response => response.data),
  });
  const openToday = dailyPlan.data?.filter(task => !task.completed_at) ?? [];
  // Current quarter info
  const { data: quarterInfo, isLoading: quarterLoading } = useCurrentQuarter();

  // Profile data
  const { data: profile, isLoading: profileLoading, error: profileError } = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get('/profiles').then(res => res.data),
  });

  // Get quarterly identity statement
  const quarterlyIdentityStatement = profile?.quarterly_identity_statement || '';

  // Financial snapshot
  const { data: financialDashboard, isPending: financePending, isError: financeError } = useQuery({
    queryKey: ['financial-dashboard'],
    queryFn: () => api.get('/financial-dashboard').then(res => res.data),
    enabled: !!profile,
  });

  const [reportingDate, setReportingDate] = useState(getReportingDate);
  useEffect(() => subscribeToReportingDate(setReportingDate), []);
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
    enabled: !!profile,
  });
  const payments = usePaymentReminders(!!profile);

  // Evidence of Grace (recent)
  const { data: evidenceOfGrace } = useQuery({
    queryKey: ['evidence-of-grace', 'recent'],
    queryFn: () => api.get('/stewardship/evidence-of-grace?limit=3').then(res => res.data),
    enabled: !!profile,
  });
  const historyYear = useHistoryYear()?.year ?? null;
  const recentGraceEntries = evidenceOfGrace?.filter((entry: { year: number }) =>
    historyYear === null || entry.year === historyYear).slice(0, 3);

  if (profileLoading || quarterLoading) {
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

  const currentQuarter = quarterInfo?.quarter || 'Q1';
  const currentYear = quarterInfo?.year || new Date().getFullYear();
  const quarterProgress = getQuarterProgress();
  const daysUntilEnd = getDaysUntilQuarterEnd();
  const isGapWindow = isGapAnalysisWindow();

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

  const incompleteDeadlines = deadlines.data?.filter(deadline => !deadline.completed) ?? [];
  const nextDeadline = incompleteDeadlines.find(deadline => deadline.deadline_calendar_date >= reportingDate);
  const daysUntilDeadline = nextDeadline
    ? daysFromReportingDate(nextDeadline.deadline_calendar_date, reportingDate) : null;
  const reminders = [
    ...(payments.data ?? []).map(payment => ({
      id: `finance-${payment.id}`, title: payment.name, date: payment.payment_due_date,
      path: `${financePath}?reminder=${encodeURIComponent(payment.id)}`,
    })),
    ...incompleteDeadlines.map(deadline => ({
      id: `immigration-${deadline.id}`, title: deadline.title, date: deadline.deadline_calendar_date,
      path: `${immigrationDeadlinesPath}&deadline=${encodeURIComponent(deadline.id)}`,
    })),
  ].map(reminder => ({ ...reminder, days: daysFromReportingDate(reminder.date, reportingDate) }))
    .filter(({ days }) => days <= reminderWindowDays)
    .sort((a, b) => a.days - b.days || a.title.localeCompare(b.title));
  const overdue = reminders.filter(({ days }) => days < 0);
  const upcoming = reminders.filter(({ days }) => days >= 0);
  const renderReminder = ({ id, title, path, date, days }: typeof reminders[number]) => (
    <li key={id}>
      <Link to={path}>{title}</Link>
      <time dateTime={date} title={date} className={days === 0 ? 'dashboard-due-today' : undefined}>
        {days < 0 ? `${-days} ${days === -1 ? 'day' : 'days'} overdue`
          : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`}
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
      currentFocus: quarterlyIdentityStatement || 'Define who you are becoming',
      status: 'active',
      insight: 'Your North Star',
    },
    {
      id: 'employment',
      name: 'Employment',
      icon: '💼',
      path: '/dashboard/employment',
      color: '#f39c12',
      currentFocus: 'Vocation mastery',
      status: 'active',
      insight: 'Technical growth as compounding asset',
    },
    {
      id: 'finance',
      name: 'Finance',
      icon: '💰',
      path: financePath,
      color: '#3498db',
      currentFocus: netWorthFocus,
      status: 'active',
      insight: savingsInsight,
    },
    {
      id: 'immigration',
      name: 'Immigration',
      icon: '🛂',
      path: '/dashboard/immigration',
      color: '#e74c3c',
      currentFocus: nextDeadline?.title ?? (deadlines.isError ? 'Deadlines unavailable' :
        deadlines.isPending ? 'Loading deadlines…' : 'No upcoming deadlines'),
      status: daysUntilDeadline !== null && daysUntilDeadline <= 30 ? 'warning' : 'active',
      insight: daysUntilDeadline === 0 ? 'Due today' : daysUntilDeadline !== null ? `${daysUntilDeadline} days until deadline` :
        deadlines.isSuccess ? 'All clear' : '',
    },
    {
      id: 'health',
      name: 'Health',
      icon: '🧠',
      path: '/dashboard/health',
      color: '#27ae60',
      currentFocus: 'Capacity & sustainability',
      status: 'active',
      insight: 'Track energy trends',
    },
    {
      id: 'christian_life',
      name: 'Christian Life',
      icon: '✝️',
      path: '/dashboard/christian-life',
      color: '#16a085',
      currentFocus: 'Formation & faithfulness',
      status: 'active',
      insight: 'Spiritual rhythms',
    },
    {
      id: 'personal_growth',
      name: 'Personal Growth',
      icon: '📚',
      path: '/dashboard/personal',
      color: '#e91e63',
      currentFocus: 'Character & learning',
      status: 'active',
      insight: 'Beyond career',
    },
  ];

  return (
    <div className="stewardship-dashboard">
      {/* Header */}
      <div className="dashboard-header">
        <div className="header-left">
          <h1 className="dashboard-logo">LifeOS</h1>
        </div>
        <div className="header-center">
          {quarterlyIdentityStatement ? (
            <div className="quarterly-identity-statement">
              <p className="identity-text">{quarterlyIdentityStatement}</p>
            </div>
          ) : (
            <div className="quarterly-identity-statement empty">
              <p className="identity-text">Set your quarterly identity statement</p>
            </div>
          )}
        </div>
        <div className="header-right">
          <div className="quarter-info">
            <div className="quarter-label">{formatQuarter(currentQuarter as any, currentYear)}</div>
            <div className="progress-bar-container">
              <div className="progress-bar">
                <div 
                  className="progress-fill" 
                  style={{ width: `${quarterProgress}%` }}
                ></div>
              </div>
              <div className="progress-text">{daysUntilEnd} days remaining</div>
            </div>
          </div>
        </div>
      </div>

      <div className="dashboard-start">
        <nav className="dashboard-quick-actions" aria-labelledby="dashboard-actions-title">
          <h2 id="dashboard-actions-title">Quick actions</h2>
          <div>
            <Link to={planPath}>Plan tasks</Link>
            <Link to={`${financePath}?view=receipts`}>Review receipts</Link>
            <Link to={`${financePath}?view=transactions&panel=import`}>Import statement</Link>
            <Link to={`${financePath}?view=payroll&panel=upload`}>Upload paystub</Link>
            <Link to="/dashboard/habits">View habits</Link>
            <Link to="/dashboard/evidence-of-grace">Grace log</Link>
            {isGapWindow && <Link to="/dashboard/quarterly-audit">Start gap analysis</Link>}
          </div>
        </nav>
        <div className="dashboard-reminder-stack">
          <section className="dashboard-quick-actions" aria-labelledby="dashboard-today-title">
            <h2 id="dashboard-today-title">Today</h2>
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
          {overdue.length > 0 && <section aria-labelledby="dashboard-overdue-title">
            <details className="dashboard-reminders">
              <summary id="dashboard-overdue-title">Needs attention <span>{overdue.length}</span></summary>
              {renderReminderList(overdue)}
            </details>
          </section>}
          <section aria-labelledby="dashboard-reminders-title">
            <details className="dashboard-reminders">
              <summary id="dashboard-reminders-title">Due soon</summary>
              {upcoming.length > 0 ? renderReminderList(upcoming)
                : deadlines.isSuccess && payments.isSuccess && <p>Nothing due in the next {reminderWindowDays} days.</p>}
              {(deadlines.isPending || payments.isPending) && <p role="status">Checking reminders…</p>}
              {deadlines.isError && <p className="dashboard-reminder-notice">Deadlines unavailable.{' '}
                <button type="button" onClick={() => void deadlines.refetch()}>Retry deadlines</button>
              </p>}
              {payments.isError && <p className="dashboard-reminder-notice">Payments unavailable.{' '}
                <button type="button" onClick={() => void payments.refetch()}>Retry payments</button>
              </p>}
            </details>
          </section>
          </>}
        </div>
      </div>

      <div className="stewardship-grid">
        {pillars.map((pillar) => (
          <Link
            key={pillar.id}
            className={`pillar-tile ${pillar.status}`}
            to={pillar.path}
            style={{ borderTopColor: pillar.color }}
          >
            <div className="pillar-header">
              <span className="pillar-icon" aria-hidden="true">{pillar.icon}</span>
              <h3 className="pillar-name">{pillar.name}</h3>
            </div>
            <div className="pillar-content">
              <div className="pillar-focus">
                <strong>Current Focus:</strong>
                <p>{pillar.currentFocus}</p>
              </div>
              <div className="pillar-insight">
                <span className="insight-label">Insight:</span>
                <span className="insight-text">{pillar.insight}</span>
              </div>
            </div>
            <div className="pillar-status-indicator">
              <span className={`status-dot ${pillar.status}`}></span>
              <span className="status-text">{pillar.status === 'warning' ? 'Attention needed' : 'Active'}</span>
            </div>
          </Link>
        ))}
      </div>

      {/* Recent Evidence of Grace */}
      {recentGraceEntries && recentGraceEntries.length > 0 && (
        <div className="recent-evidence">
          <h3>Recent Evidence of Grace</h3>
          <div className="evidence-list">
            {recentGraceEntries.map((evidence: any) => (
              <div key={evidence.id} className="evidence-item">
                <span className="evidence-pillar">{evidence.pillar}</span>
                <strong>{evidence.title}</strong>
                <p>{evidence.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
