import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { contributionFrequencyLabels, paymentRemindersKey, usePaymentReminders, type PaymentReminder } from '../hooks/usePaymentReminders';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import { daysFromReportingDate, reminderWindowDays } from '../utils/reportingPeriod';
import CardActions from './CardActions';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

export default function UpcomingPayments({ reportingDate, highlightedId, focused = false }: {
  reportingDate: string; highlightedId?: string | null; focused?: boolean;
}) {
  const client = useQueryClient();
  const reminders = usePaymentReminders();
  const focusHighlighted = useCallback((element: HTMLLIElement | null) => element?.focus(), []);
  const visibleReminders = (reminders.data ?? []).map(reminder => ({
    reminder,
    days: daysFromReportingDate(reminder.payment_due_date, reportingDate),
  })).filter(({ reminder, days }) => focused ? reminder.id === highlightedId : days <= reminderWindowDays)
    .sort((a, b) => a.days - b.days || a.reminder.name.localeCompare(b.reminder.name));
  const highlighted = visibleReminders.find(({ reminder }) => reminder.id === highlightedId);
  const top = visibleReminders.slice(0, 3);
  if (highlighted && !top.includes(highlighted)) top.splice(2, 1, highlighted);
  const remaining = visibleReminders.filter(item => !top.includes(item));
  const updateReminder = useMutation({
    mutationFn: ({ reminder, action }: { reminder: PaymentReminder; action: 'dismiss' | 'mark-paid' | 'mark-contributed' }) =>
      api.post(`/financial-accounts/${reminder.id}/payment-reminders/${action}`, {
        payment_due_date: reminder.payment_due_date,
      }),
    onSuccess: async (_, { reminder, action }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: paymentRemindersKey }),
        ...(action !== 'dismiss' ? [client.invalidateQueries({ queryKey: ['financial-account', reminder.id] })] : []),
        ...(action !== 'dismiss' ? [client.invalidateQueries({ queryKey: ['financial-accounts'] })] : []),
      ]);
    },
  });
  const renderReminders = (items: typeof visibleReminders) =>
    <ul className="finance-sources finance-tile-grid">{items.map(({ reminder, days }) => {
            const contribution = reminder.account_type === 'savings' || reminder.account_type === 'investment';
            const status = days < 0 ? (contribution ? 'Due date passed — verify contribution' : 'Due date passed — verify payment') : days === 0 ? 'Due today' :
              `Due in ${days} ${days === 1 ? 'day' : 'days'}`;
            const highlighted = reminder.id === highlightedId;
            return <li key={reminder.id} className="finance-source-row" data-highlighted={highlighted || undefined}
              tabIndex={highlighted ? -1 : undefined} ref={highlighted ? focusHighlighted : undefined}>
              <div>
                <div className="finance-payment-title">
                  <strong>{reminder.name}</strong>
                  <span className="finance-badge">{status}</span>
                </div>
                <p>Due <time dateTime={reminder.payment_due_date}>{reminder.payment_due_date}</time>
                  {reminder.minimum_payment !== null && ` · Minimum payment: ${financeMoney(reminder.currency, reminder.minimum_payment)}`}</p>
                {reminder.payment_reminder_amount && <p>Scheduled amount: {financeMoney(reminder.currency, reminder.payment_reminder_amount)}</p>}
                {contribution && reminder.contribution_frequency && <p>
                  Contribution: {financeMoney(reminder.currency, reminder.contribution_amount)} · {contributionFrequencyLabels[reminder.contribution_frequency]}
                </p>}
                {reminder.payment_repeats_monthly && <p>Repeats monthly</p>}
              </div>
              <div className="finance-actions">
                {contribution && days <= 0 && <button type="button" className="btn-primary" disabled={updateReminder.isPending}
                  aria-label={`Mark as contributed: ${reminder.name}, due ${reminder.payment_due_date}`}
                  onClick={() => updateReminder.mutate({ reminder, action: 'mark-contributed' })}>Mark as contributed</button>}
                {!contribution && (days < 0 || (days === 0 && reminder.payment_repeats_monthly)) && <button type="button" className="btn-primary" disabled={updateReminder.isPending}
                  aria-label={`Mark as paid: ${reminder.name}, due ${reminder.payment_due_date}`}
                  onClick={() => updateReminder.mutate({ reminder, action: 'mark-paid' })}>Mark as paid</button>}
                {!contribution && !reminder.payment_repeats_monthly && <CardActions name={reminder.name}>{close =>
                  <button type="button" className="btn-secondary" disabled={updateReminder.isPending}
                    aria-label={`Dismiss ${reminder.name} reminder for ${reminder.payment_due_date}`}
                    onClick={() => { close(); updateReminder.mutate({ reminder, action: 'dismiss' }); }}>Dismiss</button>}</CardActions>}
              </div>
            </li>;
          })}</ul>;
  if (!focused && reminders.isSuccess && top.length === 0 && updateReminder.isIdle) {
    return <p className="finance-overview-empty" role="status">No upcoming payments to review.</p>;
  }
  return <section className="finance-overview-payments" aria-label="Upcoming payments">
    {reminders.isPending ? <LoadingSpinner message="Loading payment reminders..." /> :
      reminders.isError ? <ErrorMessage message={financeErrorMessage(reminders.error)} onRetry={() => void reminders.refetch()} /> :
        focused ? top.length ? renderReminders(top) : <p role="status">This account reminder is no longer available.</p> :
        top.length === 0 ? <p>No upcoming payments to review.</p> : <details open={highlighted ? true : undefined}>
          <summary>
            <span><strong>Upcoming payments</strong>
              <small>{visibleReminders[0].reminder.name} · Due {visibleReminders[0].reminder.payment_due_date}
                {visibleReminders.length > 1 && ` · +${visibleReminders.length - 1} more`}</small>
            </span>
            <span className="finance-overview-payment-open">Reminders</span>
          </summary>
          <p className="finance-muted">Next {reminderWindowDays} days and past dates to verify.</p>
          {renderReminders(top)}
          {remaining.length > 0 && <details>
            <summary>Show more payments</summary>
            {renderReminders(remaining)}
          </details>}
        </details>}
    {updateReminder.isError && <ErrorMessage message={financeErrorMessage(updateReminder.error)} onRetry={() => {
      updateReminder.reset();
      void reminders.refetch();
    }} />}
    {updateReminder.isSuccess && <p role="status">{updateReminder.variables.action === 'mark-paid'
      ? updateReminder.variables.reminder.payment_repeats_monthly
        ? 'Marked as paid. The next monthly reminder was scheduled; no transaction or balance was changed.'
        : 'Marked as paid for this due date. No transaction or balance was changed.'
      : updateReminder.variables.action === 'mark-contributed' ? 'Contribution confirmed. The next reminder was scheduled; no transaction or balance was changed.'
        : 'Reminder dismissed for this due date.'}</p>}
  </section>;
}
