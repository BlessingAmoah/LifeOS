import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { categoryKey } from '../utils/budgetWorkspace';
import { budgetCategories } from '../data/budgetCategories';
import { useFinanceCategories } from './useFinanceCategories';

type EntryType = keyof typeof budgetCategories;
type Rename = { entry_type: EntryType; original_key: string; category: string; category_key: string };

export function useBudgetCategoryNames(enabled = true) {
  const { labels } = useFinanceCategories(enabled);
  const { data } = useQuery({
    queryKey: ['budget-workspace', 'category-renames'], enabled,
    queryFn: async ({ signal }) => (await api.get<Rename[]>('/budgets/workspace/category-renames', { signal })).data,
  });
  const renames = Array.isArray(data) ? data : [];
  const current = (type: EntryType, category: string) =>
    renames.find(row => row.entry_type === type && row.original_key === categoryKey(category))?.category ?? category;
  const original = (type: EntryType, key: string) =>
    renames.find(row => row.entry_type === type && row.category_key === key)?.original_key ?? key;
  const label = (type: EntryType, key: string) =>
    renames.find(row => row.entry_type === type && row.category_key === key)?.category ?? key;
  const presets = (type: EntryType) => [...new Set(labels(type).map(category => current(type, category)))];
  return { current, original, label, presets, catalogLabels: labels };
}
