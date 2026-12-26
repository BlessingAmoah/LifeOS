import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import { budgetCategories, type FinanceCategoryKind } from '../data/budgetCategories';
import api from '../services/api';

type Category = { kind: FinanceCategoryKind; label: string; custom: boolean };
const defaults: Record<FinanceCategoryKind, string[]> = {
  ...budgetCategories,
  savings: ['Emergency Fund', 'Apartment Fund', 'Annual Vacation', 'Car Fund', 'Credit Card', 'Entertainment Fund',
    'Weekly Savings', 'Rent Fund', 'Land Fund', 'Health Savings Account (HSA)'],
  investment: ['S&P 500', '401(k)', '10-year', 'VTI', 'Bond', 'Life insurance', 'ESPP', 'onepay'],
};

function useCatalogKey() {
  const owner = useAuthStore(state => state.user?.id);
  return ['finance-category-catalog', owner] as const;
}

export function useFinanceCategories(enabled = true) {
  const catalog = useQuery({
    queryKey: useCatalogKey(), enabled,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<Category[]>('/finance-categories', { signal });
      if (!Array.isArray(data)) throw new Error('Could not load the Finance category catalog.');
      return data;
    },
  });
  const categories = (kind: FinanceCategoryKind): Category[] => {
    const rows = catalog.data?.filter(row => row.kind === kind) ?? [];
    return rows.some(row => !row.custom) ? rows
      : [...defaults[kind].map(label => ({ kind, label, custom: false })), ...rows];
  };
  return { catalog, categories, labels: (kind: FinanceCategoryKind) => categories(kind).map(row => row.label) };
}

export function useAddFinanceCategory(onAdded?: (label: string) => void) {
  const client = useQueryClient();
  const key = useCatalogKey();
  return useMutation({
    mutationFn: async ({ kind, label }: { kind: FinanceCategoryKind; label: string }) =>
      (await api.post<Category>('/finance-categories', { kind, label })).data,
    onSuccess: row => {
      client.setQueryData<Category[]>(key, previous => [
        ...(previous ?? Object.entries(defaults).flatMap(([kind, labels]) =>
          labels.map(label => ({ kind: kind as FinanceCategoryKind, label, custom: false })))),
        row,
      ]);
      void client.invalidateQueries({ queryKey: key });
      onAdded?.(row.label);
    },
  });
}
