import type { FinancePaymentSchedule } from '../hooks/useFinancePaymentSchedules';
import type { PaymentReminder } from '../hooks/usePaymentReminders';

export const financeReminderWindow = 14;
export const financeReminderTypes = { bill: 'Bill', payment: 'Payment', transfer: 'Transfer', contribution: 'Contribution' } as const;
export type FinanceReminderType = keyof typeof financeReminderTypes;
export const upcomingFinancePath = '/dashboard/finance#upcoming-finance';

type FinanceReminder = {
  id: string; title: string; date: string; kind: FinanceReminderType; path: string;
  amount: string | null; currency: string | null; minimum?: string | null;
  source: 'Accounts' | 'Bills' | 'Scheduled Payments & Transfers';
};

export function financeReminders(payments: PaymentReminder[] = [], schedules: FinancePaymentSchedule[] = []) {
  const items: FinanceReminder[] = [
    ...payments.map((payment): FinanceReminder => {
      const contribution = payment.account_type === 'savings' || payment.account_type === 'investment';
      return {
        id: `finance-${payment.id}`, date: payment.payment_due_date, title: payment.name,
        kind: contribution ? 'contribution' : 'payment', source: 'Accounts',
        path: `/dashboard/finance?reminder=${encodeURIComponent(payment.id)}`,
        amount: contribution ? payment.contribution_amount : payment.payment_reminder_amount,
        minimum: contribution ? null : payment.minimum_payment, currency: payment.currency,
      };
    }),
    ...schedules.filter(item => !item.completed_at).map((item): FinanceReminder => ({
      id: `finance-schedule-${item.id}`, date: item.due_on, title: item.label, amount: item.amount, currency: item.currency,
      kind: item.kind === 'bill' ? 'bill' : item.kind === 'scheduled_transfer' ? 'transfer' : 'payment',
      source: item.kind === 'bill' ? 'Bills' : 'Scheduled Payments & Transfers',
      path: `/dashboard/finance?view=${item.kind === 'bill' ? 'bills' : 'scheduled-payments'}&schedule=${encodeURIComponent(item.id)}`,
    })),
  ];
  return [...new Map(items.map(item => [`${item.source}:${item.id}:${item.date}`, item])).values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}
