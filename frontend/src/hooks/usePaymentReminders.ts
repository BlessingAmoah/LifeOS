import { useQuery } from '@tanstack/react-query';
import api from '../services/api';

export type PaymentReminder = {
  id: string;
  name: string;
  currency: string;
  minimum_payment: string | null;
  payment_due_date: string;
};

export const paymentRemindersKey = ['payment-reminders'] as const;

export function usePaymentReminders(enabled = true) {
  return useQuery({
    queryKey: paymentRemindersKey,
    queryFn: ({ signal }) => api.get<PaymentReminder[]>('/financial-accounts/payment-reminders', { signal }).then(result => result.data),
    enabled,
  });
}
