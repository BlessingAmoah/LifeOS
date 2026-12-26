import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import type { FinanceCategoryKind } from '../data/budgetCategories';
import api from '../services/api';

export type FinancePaymentSchedule = {
  id: string;
  kind: 'bill' | 'scheduled_payment' | 'scheduled_transfer';
  label: string;
  category_kind: Exclude<FinanceCategoryKind, 'income'> | null;
  category: string | null;
  amount: string | null;
  currency: string | null;
  due_on: string;
  frequency: 'once' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
  last_completed_on: string | null;
  completed_at: string | null;
};

export const financeSchedulesKey = (owner: string | undefined) => ['finance-payment-schedules', owner] as const;

export function useFinancePaymentSchedules(enabled = true) {
  const owner = useAuthStore(state => state.user?.id);
  return useQuery({
    queryKey: financeSchedulesKey(owner),
    enabled,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<FinancePaymentSchedule[]>('/finance-receipts/schedules', { signal });
      if (!Array.isArray(data)) throw new Error('Could not load the schedules.');
      return data;
    },
  });
}
