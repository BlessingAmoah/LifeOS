import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { budgetTabs } from '../utils/budgetWorkspace';

type BudgetExpenseGroup = Exclude<typeof budgetTabs[number][0], 'overview' | 'income'>;
export type SpendingGroup = BudgetExpenseGroup | `custom:${string}`;
type NamedGroup = { key: SpendingGroup; label: string };
const isExpenseGroup = (tab: typeof budgetTabs[number]): tab is Extract<typeof budgetTabs[number], readonly [BudgetExpenseGroup, string]> =>
  tab[0] !== 'overview' && tab[0] !== 'income';
const spendingGroups: NamedGroup[] = budgetTabs.filter(isExpenseGroup).map(([key, label]) => ({ key, label }));
export const unclassifiedGroup = { key: null, label: 'Unclassified' } as const;
export const debtCategories = ['debt', 'debt payment', 'loan payment', 'interest'] as const;

const catalogKey = ['budget-spending-groups'];

export function useSpendingGroups(enabled: boolean) {
  const catalog = useQuery({
    queryKey: catalogKey,
    queryFn: async ({ signal }) => (await api.get<NamedGroup[]>('/budgets/report/groups', { signal })).data,
    enabled,
  });
  return { groups: [...spendingGroups, ...(catalog.data ?? [])], catalog };
}

function useRefreshClassifications() {
  const client = useQueryClient();
  return () => Promise.all([
    client.invalidateQueries({ queryKey: ['budget-activity'] }),
    client.invalidateQueries({ queryKey: ['budget-planner'] }),
    client.invalidateQueries({ queryKey: ['budget-category-groups'] }),
  ]);
}

export function useBudgetCategoryGroup() {
  const refresh = useRefreshClassifications();
  return useMutation({
    mutationFn: ({ category, spending_group }: { category: string; spending_group: SpendingGroup | null }) =>
      api.put('/budgets/report/classification', { category, spending_group }),
    onSuccess: refresh,
  });
}

export function useCreateSpendingGroup() {
  const client = useQueryClient();
  const refresh = useRefreshClassifications();
  return useMutation({
    mutationFn: async (input: { category: string; label: string }) =>
      (await api.post<NamedGroup>('/budgets/report/groups', input)).data,
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: catalogKey }), refresh()]),
  });
}
