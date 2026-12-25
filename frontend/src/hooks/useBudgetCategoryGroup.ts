import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';

export const spendingGroups = [
  { key: 'needs', label: 'Needs' },
  { key: 'wants', label: 'Wants' },
  { key: 'debt', label: 'Debt' },
] as const;
export type SpendingGroup = typeof spendingGroups[number]['key'];
export const expenseGroups = [...spendingGroups, { label: 'Unclassified', key: null }] as const;
export const debtCategories = ['debt', 'debt payment', 'loan payment', 'interest'] as const;
export const categoryGroup = (key: string) => spendingGroups.find(group => group.key === key)?.key ?? null;

export function useBudgetCategoryGroup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ category, spending_group }: { category: string; spending_group: SpendingGroup | null }) =>
      api.put('/budgets/report/classification', { category, spending_group }),
    onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey: ['budget-activity'] }),
      client.invalidateQueries({ queryKey: ['budget-planner'] }),
      client.invalidateQueries({ queryKey: ['budget-category-groups'] }),
    ]),
  });
}
