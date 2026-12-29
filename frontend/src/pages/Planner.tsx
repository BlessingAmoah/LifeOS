import { lazy } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { isPlannerCalendarDate, plannerConversionHistoryLink, plannerHabitHistoryLink, plannerOverlapsLink, plannerPaths } from '../utils/planner';
import { reviewLink, reviewPeriod } from '../utils/plannerReview';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import MoreMenu, { MoreMenuGroup } from '../components/MoreMenu';
import { PlannerAutoOverlapNotice, useAutoOverlapScan } from '../components/PlannerAutoOverlaps';
import { PlannerHabits } from './Habits';
import PlannerAdd from './PlannerAdd';
import PlannerCalendar, { LegacyPlannerHabitHistory } from './PlannerCalendar';
import PlannerConversions from './PlannerConversions';
import PlannerOverlaps from './PlannerOverlaps';
import PlannerTaskOverview, { isTaskOverview } from './PlannerTaskOverview';
import PlannerToday from './PlannerToday';
import PlannerGoals from './PlannerGoals';
import Tasks from './Tasks';
import './Planner.css';

const PlannerReview = lazy(() => import('./PlannerReview'));
const PlannerShopping = lazy(() => import('./PlannerShopping'));
const tabs = [
  { label: 'Today', path: plannerPaths.today },
  { label: 'Tasks', path: plannerPaths.tasks },
  { label: 'Habits', path: plannerPaths.habits },
  { label: 'Calendar', path: plannerPaths.calendar },
  { label: 'Shopping', accessibleLabel: 'Shopping & supplies', path: plannerPaths.shopping },
];
const more = [
  { label: 'Weekly plan', path: plannerPaths.tasks, view: 'weekly' },
  { label: 'Monthly plan', path: plannerPaths.tasks, view: 'monthly' },
  { label: 'Quarterly plan', path: plannerPaths.tasks, view: 'quarterly' },
  { label: 'Yearly plan', path: plannerPaths.tasks, view: 'yearly' },
  { label: 'Resolutions', path: plannerPaths.tasks, view: 'resolution' },
];

export default function Planner() {
  const { pathname, search } = useLocation();
  const path = pathname.replace(/\/$/, '');
  const params = new URLSearchParams(search);
  const currentView = params.get('view');
  const conversions = path === plannerPaths.today && currentView === 'conversions';
  const overlaps = path === plannerPaths.today && currentView === 'overlaps';
  const goals = path === plannerPaths.today && currentView === 'goals';
  const habitHistory = path === plannerPaths.calendar && params.get('mode') === 'history';
  const review = path === plannerPaths.today && currentView === 'review';
  const legacyDate = currentView === null && (params.has('date') || params.has('year'));
  const secondary = more.find(item => item.path === path && item.view === currentView);
  const today = useLocalCalendarDate();
  const year = useHistoryYear()?.year;
  const date = params.get('date') ?? '';
  const reviewScope = path === plannerPaths.calendar ? 'monthly' : reviewPeriod(currentView);
  const reviewDate = isPlannerCalendarDate(date) ? date
    : year && !today.startsWith(String(year)) ? `${year}-01-01` : reviewScope === 'daily' ? undefined : today;
  const scan = useAutoOverlapScan();
  return <div className="planner">
    <header className="planner-heading">
      <h1>Planner</h1>
      <div className="planner-add-actions">
        {!review && <Link className="btn-secondary" to={reviewLink(reviewScope, reviewDate)}>Review</Link>}
        <PlannerAdd />
      </div>
    </header>
    <nav className="planner-tabs" aria-label="Planner views">
      {tabs.map(tab => <Link key={tab.path} to={tab.path} aria-label={tab.accessibleLabel}
        aria-current={path === tab.path && !secondary && !conversions && !overlaps && !goals && !review && !habitHistory ? 'page' : undefined}>
        {tab.label}
      </Link>)}
      <MoreMenu current={secondary?.label ?? (conversions ? 'Conversion history' : overlaps ? 'Review overlaps' : goals ? 'My goals' : habitHistory ? 'Habit history' : undefined)}>
        {close => <>
          <MoreMenuGroup label="Plans">
            {more.map(item =>
              <Link key={item.label} aria-current={item === secondary ? 'page' : undefined}
                to={{ pathname: item.path, search: new URLSearchParams({ view: item.view }).toString() }} onClick={close}>{item.label}</Link>)}
          </MoreMenuGroup>
          <MoreMenuGroup label="Goals">
            <Link to={`${plannerPaths.today}?view=goals`} aria-current={goals ? 'page' : undefined} onClick={close}>My goals</Link>
          </MoreMenuGroup>
          <MoreMenuGroup label="History">
            <Link to={plannerHabitHistoryLink()} aria-current={habitHistory ? 'page' : undefined} onClick={close}>Habit history</Link>
            <Link to={plannerConversionHistoryLink()} aria-current={conversions ? 'page' : undefined} onClick={close}>Conversion history</Link>
          </MoreMenuGroup>
          <MoreMenuGroup label="Cleanup">
            <Link to={plannerOverlapsLink()} aria-current={overlaps ? 'page' : undefined} onClick={close}>Review overlaps</Link>
          </MoreMenuGroup>
        </>}
      </MoreMenu>
    </nav>
    {!overlaps && path !== plannerPaths.shopping && <PlannerAutoOverlapNotice />}
    {path === plannerPaths.shopping ? <PlannerShopping />
      : path === plannerPaths.tasks ? (isTaskOverview(currentView) && !legacyDate ? <PlannerTaskOverview /> : <Tasks />)
      : path === plannerPaths.habits ? (currentView === 'calendar' ? <LegacyPlannerHabitHistory /> : <PlannerHabits />)
      : path === plannerPaths.calendar ? <PlannerCalendar /> : conversions ? <PlannerConversions /> : overlaps ? <PlannerOverlaps scan={scan} />
        : goals ? <PlannerGoals /> : review ? <PlannerReview /> : <PlannerToday />}
  </div>;
}
