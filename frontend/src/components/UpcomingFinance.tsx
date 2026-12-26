import { useCallback, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useFinancePaymentSchedules } from '../hooks/useFinancePaymentSchedules';
import { usePaymentReminders } from '../hooks/usePaymentReminders';
import { financeMoney } from '../utils/finance';
import { financeReminderTypes, financeReminderWindow, financeReminders, type FinanceReminderType } from '../utils/financeReminders';
import { daysFromReportingDate } from '../utils/reportingPeriod';
import ErrorMessage from './ErrorMessage';
import { useReceiptLayout } from './FinanceReceiptSchedules';

const firstRows = 3;

export default function UpcomingFinance({ today }: { today: string }) {
  const payments = usePaymentReminders();
  const schedules = useFinancePaymentSchedules();
  const { grid, setGrid } = useReceiptLayout();
  const [kind, setKind] = useState<FinanceReminderType | 'all'>('all');
  const { hash } = useLocation();
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => {
    if (hash === '#upcoming-finance') heading?.focus();
  }, [hash]);
  const withinWindow = financeReminders(payments.data, schedules.data)
    .map(item => ({ ...item, days: daysFromReportingDate(item.date, today) }))
    .filter(item => item.days <= financeReminderWindow);
  const visible = withinWindow.filter(item => kind === 'all' || item.kind === kind);
  const pending = payments.isPending || schedules.isPending;
  const failed = payments.isError || schedules.isError;
  const list = (items: typeof visible) => <ul role="list" className={`receipt-draft-list receipt-schedule-list${grid ? ' receipt-layout-grid' : ''}`}>
    {items.map(item => <li key={`${item.source}:${item.id}:${item.date}`} className="receipt-schedule-card">
      <div>
        <div className="finance-payment-title">
          <strong>{item.title}</strong>
          <span className="finance-badge" data-attention={item.days <= 0 || undefined}>
            {item.days < 0 ? 'Overdue · verify' : item.days === 0 ? 'Due today' : `In ${item.days} ${item.days === 1 ? 'day' : 'days'}`}
          </span>
        </div>
        <p>{financeReminderTypes[item.kind]} · <time dateTime={item.date}>{item.date}</time> · {item.source}
          {item.currency && item.amount && ` · ${financeMoney(item.currency, item.amount)}`}
          {item.currency && item.minimum && ` · Minimum: ${financeMoney(item.currency, item.minimum)}`}</p>
      </div>
      <Link className="btn-secondary" to={item.path} aria-label={`Open ${item.title}, ${item.date}, in ${item.source}`}>Open details</Link>
    </li>)}
  </ul>;
  const group = (id: string, label: string, items: typeof visible) => <section className="finance-reminder-group" aria-labelledby={id}>
    <h4 id={id}>{label}</h4>
    {list(items.slice(0, firstRows))}
    {items.length > firstRows && <details key={kind}><summary>Show {items.length - firstRows} more {label.toLowerCase()} items</summary>
      {list(items.slice(firstRows))}
    </details>}
  </section>;
  const attention = visible.filter(item => item.days <= 0);
  const upcoming = visible.filter(item => item.days > 0);
  return <section aria-labelledby="upcoming-finance">
    <div className="finance-panel-heading">
      <h3 id="upcoming-finance" ref={focusHeading} tabIndex={-1}>Upcoming &amp; overdue</h3>
      {(withinWindow.length > 0 || kind !== 'all') && <div className="finance-actions">
        <label>Reminder type <select value={kind} onChange={event => setKind(event.target.value as FinanceReminderType | 'all')}>
          <option value="all">All types</option>
          {Object.entries(financeReminderTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className="finance-receipt-groups" role="group" aria-label="Upcoming Finance layout">
          <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>List</button>
          <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>Grid</button>
        </div>
      </div>}
    </div>
    {payments.isError && <ErrorMessage message="Could not check account reminders." onRetry={() => void payments.refetch()} />}
    {schedules.isError && <ErrorMessage message="Could not check bills and scheduled payments." onRetry={() => void schedules.refetch()} />}
    {pending && <p role="status">Checking upcoming reminders...</p>}
    {attention.length > 0 && group('finance-reminders-attention', 'Needs attention', attention)}
    {upcoming.length > 0 && group('finance-reminders-soon', `Next ${financeReminderWindow} days`, upcoming)}
    {!pending && !failed && !visible.length && <p className="finance-overview-empty" role="status">
      {kind === 'all' ? 'No upcoming or overdue Finance reminders.' : 'No reminders of this type in this view.'}
    </p>}
  </section>;
}
