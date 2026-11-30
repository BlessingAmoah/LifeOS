import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { paymentRemindersKey, usePaymentReminders, type PaymentReminder } from '../hooks/usePaymentReminders';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

export default function UpcomingPayments({ reportingDate }: { reportingDate: string }) {
  const client = useQueryClient();
  const reminders = usePaymentReminders();
  const dismiss = useMutation({
    mutationFn: (reminder: PaymentReminder) => api.post(`/financial-accounts/${reminder.id}/payment-reminders/dismiss`, {
      payment_due_date: reminder.payment_due_date,
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: paymentRemindersKey }),
  });
  return <section className="finance-panel" aria-label="Upcoming payments">
    <h2>Upcoming payments</h2>
    <p className="finance-muted">Based on due dates you record. Manage reminders in Finance → Accounts.</p>
    {reminders.isPending ? <LoadingSpinner message="Loading payment reminders..." /> :
      reminders.isError ? <ErrorMessage message={financeErrorMessage(reminders.error)} onRetry={() => void reminders.refetch()} /> :
        reminders.data.length === 0 ? <p>No payment reminders to show.</p> :
          <ul className="finance-sources">{reminders.data.map(reminder => {
            const days = (Date.parse(reminder.payment_due_date) - Date.parse(reportingDate)) / 86_400_000;
            const status = days < 0 ? 'Due date passed — verify payment' : days === 0 ? 'Due today' :
              days <= 7 ? `Due in ${days} ${days === 1 ? 'day' : 'days'}` : null;
            return <li key={reminder.id} className="finance-source-row">
              <div>
                <strong>{reminder.name}</strong>
                <p>Due <time dateTime={reminder.payment_due_date}>{reminder.payment_due_date}</time>
                  {reminder.minimum_payment !== null && ` · Minimum payment: ${financeMoney(reminder.currency, reminder.minimum_payment)}`}</p>
                {status && <span className="finance-badge">{status}</span>}
              </div>
              <button type="button" className="btn-secondary" disabled={dismiss.isPending}
                aria-label={`Dismiss ${reminder.name} reminder for ${reminder.payment_due_date}`}
                onClick={() => dismiss.mutate(reminder)}>Dismiss</button>
            </li>;
          })}</ul>}
    {dismiss.isError && <ErrorMessage message={financeErrorMessage(dismiss.error)} onRetry={() => {
      dismiss.reset();
      void reminders.refetch();
    }} />}
    {dismiss.isSuccess && <p role="status">Reminder dismissed for this due date.</p>}
  </section>;
}
