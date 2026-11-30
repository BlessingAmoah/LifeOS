import { useQuery } from '@tanstack/react-query';
import api from '../services/api';

export const contributionFrequencyLabels = {
  weekly: 'Weekly', biweekly: 'Bi-weekly (every two weeks)', monthly: 'Monthly',
} as const;
export type ContributionFrequency = keyof typeof contributionFrequencyLabels;

export type PaymentReminder = {
  id: string;
  name: string;
  currency: string;
  account_type: 'credit_card' | 'loan' | 'savings' | 'investment';
  contribution_amount: string | null;
  contribution_frequency: ContributionFrequency | null;
  minimum_payment: string | null;
  payment_reminder_amount: string | null;
  payment_due_date: string;
  payment_repeats_monthly: boolean;
};

export const paymentRemindersKey = ['payment-reminders'] as const;

export function usePaymentReminders(enabled = true) {
  return useQuery({
    queryKey: paymentRemindersKey,
    queryFn: ({ signal }) => api.get<PaymentReminder[]>('/financial-accounts/payment-reminders', { signal }).then(result => result.data),
    enabled,
  });
}
