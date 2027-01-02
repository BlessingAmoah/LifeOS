import { useEffect, useRef, useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { Link } from 'react-router-dom';
import ReminderSnooze, { reminderKey, type SnoozedReminder } from './ReminderSnooze';
import { plannerPaths } from '../utils/planner';

export type DashboardReminder = Pick<SnoozedReminder, 'id' | 'date' | 'title'> & {
  path: string; urgent: boolean; source: string; kind: string; time?: string; sortTime?: string;
};

const snoozeId = (item: Pick<SnoozedReminder, 'id' | 'date'>) => `dashboard-snooze-${reminderKey(item)}`;
const visibleOtherRows = 3;

export default function DashboardReminders({ items, overdue = 0, snoozed, allowSnooze, ready, error, save, restore, next, children }: {
  items: DashboardReminder[]; overdue?: number; snoozed: SnoozedReminder[]; allowSnooze: boolean; ready: boolean; error: boolean; next?: ReactNode;
  save: (entry: SnoozedReminder) => boolean; restore: (entry: SnoozedReminder) => boolean; children: ReactNode;
}) {
  const [notice, setNotice] = useState('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusId) return;
    const target = document.getElementById(focusId);
    if (target) {
      const disclosure = target.closest('details');
      if (disclosure) disclosure.open = true;
      target.focus();
    } else {
      heading.current?.focus();
    }
    setFocusId(null);
  }, [focusId]);

  const critical = items.filter(item => item.urgent);
  const other = items.filter(item => !item.urgent);
  const saveItem = (entry: SnoozedReminder) => {
    if (!save(entry)) return false;
    setNotice(`Snoozed ${entry.title} until ${format(entry.until, 'MMM d, h:mm a')}.`);
    setFocusId('dashboard-snoozed-summary');
    return true;
  };
  const restoreItem = (entry: SnoozedReminder) => {
    if (!restore(entry)) return;
    setNotice(`Restored ${entry.title}.`);
    setFocusId(snoozeId(entry));
  };
  const renderItem = (item: DashboardReminder) => <li key={reminderKey(item)} data-critical={item.urgent || undefined}>
    <div className="dashboard-reminder-content">
      <h4><Link to={item.path}>{item.title}</Link></h4>
      <p>{item.source} · {item.kind} · <time dateTime={item.date} className="dashboard-due-today">Today</time>
        {item.time && `, ${item.time}`}</p>
      {item.urgent && <p className="dashboard-reminder-critical">Critical · stays visible</p>}
    </div>
    {!item.urgent && allowSnooze && <ReminderSnooze reminder={item} triggerId={snoozeId(item)} save={saveItem} />}
  </li>;
  const list = (rows: DashboardReminder[]) => <ul className="dashboard-card-list" role="list">{rows.map(renderItem)}</ul>;

  const clear = ready && !items.length && !overdue;
  return <section className="dashboard-reminders dashboard-today-reminders" aria-labelledby="dashboard-reminders-title"
    data-clear={clear || undefined}>
    <header>
      <div className="dashboard-upcoming-heading">
        <h2 id="dashboard-reminders-title" tabIndex={-1} ref={heading}>Needs attention</h2>
        {items.length > 0 && <span className="dashboard-reminder-count">{items.length} due today</span>}
      </div>
      {!clear && <p>Finance reminders, immigration deadlines, appointments, and expiries due today.</p>}
    </header>
    {overdue > 0 && <p className="dashboard-overdue-tasks">
      <span className="dashboard-overdue-pill">{overdue} overdue</span> Planner tasks <Link to={plannerPaths.today}>Open Today</Link>
    </p>}
    {!!critical.length && <div role="group" aria-labelledby="dashboard-reminders-priority">
      <h3 id="dashboard-reminders-priority">Critical reminders</h3>
      {list(critical)}
    </div>}
    {!!other.length && <div role="group" aria-labelledby="dashboard-reminders-other">
      <h3 id="dashboard-reminders-other">Other items today</h3>
      {list(other.slice(0, visibleOtherRows))}
      {other.length > visibleOtherRows && <details>
        <summary>Show {other.length - visibleOtherRows} more</summary>
        {list(other.slice(visibleOtherRows))}
      </details>}
    </div>}
    {clear && <p className="dashboard-all-clear">
      <strong>{snoozed.length ? 'No active reminders left today.' : 'No other items due today.'}</strong>
      {next && <span>{next}</span>}
    </p>}
    {!!snoozed.length && <details className="dashboard-reminders-snoozed">
      <summary id="dashboard-snoozed-summary">Snoozed ({snoozed.length})</summary>
      <ul className="dashboard-card-list" role="list">{snoozed.map(entry => <li key={reminderKey(entry)}>
        <div className="dashboard-reminder-content">
          <strong>{entry.title}</strong>
          <p>Until <time dateTime={new Date(entry.until).toISOString()}>{format(entry.until, 'MMM d, h:mm a')}</time> · originally due today</p>
        </div>
        <button type="button" aria-label={`Restore ${entry.title}`} className="dashboard-snooze-trigger"
          onClick={() => restoreItem(entry)}>Restore</button>
      </li>)}</ul>
    </details>}
    <p className="dashboard-reminder-feedback" role="status">{notice}</p>
    {error && <p role="alert">Could not save reminder snoozes in this browser.</p>}
    {children}
    <div><Link className="dashboard-calendar-link" to={plannerPaths.calendar}>View calendar</Link></div>
  </section>;
}
