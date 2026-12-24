import { useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import DetailPanel from '../components/DetailPanel';
import { plannerHabitHistoryLink, plannerPaths } from '../utils/planner';
import Habits from './Habits';
import PlannerCalendar, { LegacyPlannerHabitHistory } from './PlannerCalendar';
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
            {more.map(item =>
              <Link key={item.label} aria-current={item === secondary ? 'page' : undefined}
                to={{ pathname: item.path, search: new URLSearchParams({ view: item.view }).toString() }} onClick={dismiss}>{item.label}</Link>)}
          </div>
          <Link to={plannerHabitHistoryLink()} onClick={dismiss}>Habit history</Link>
        </div>
      </details>
    </nav>
    {path === plannerPaths.tasks ? (isTaskOverview(currentView) && !legacyDate ? <PlannerTaskOverview /> : <Tasks inPlanner />)
      : path === plannerPaths.habits ? (currentView === 'calendar' ? <LegacyPlannerHabitHistory /> : <Habits inPlanner />)
      : path === plannerPaths.calendar ? <PlannerCalendar /> : <PlannerToday />}
  </div>;
}
