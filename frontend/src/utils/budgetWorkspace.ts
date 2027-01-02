import { financeCents } from './finance';
import type { SpendingGroup } from '../hooks/useBudgetCategoryGroup';

export const workspacePeriods = ['monthly', 'quarterly', 'yearly'] as const;
// Older tracker targets may still be stored as weekly.
export type WorkspacePeriod = 'weekly' | typeof workspacePeriods[number];
export const budgetTabs = [
  ['overview', 'Overview'], ['income', 'Income'], ['needs', 'Needs'], ['wants', 'Wants'], ['savings', 'Savings'], ['investments', 'Investments'],
  ['family', 'Family'], ['debt', 'Debt'], ['tithe', 'Tithe'], ['car', 'Car maintenance'],
] as const;
export const needsCategories = [
  'Housing & Utilities', 'Insurance', 'Transportation', 'Groceries & Food Essentials', 'Grooming & Hygiene Essentials',
  'Cleaning Supplies', 'Household Essentials', 'Faith-Based Giving', 'Debt payments', 'Health & Medication',
];
export const wantsCategories = ['Dining & Entertainment', 'Shopping', 'Personal care', 'Travel', 'Miscellaneous', 'Fees & Charges'];
export const categoryKey = (label: string) => label.trim().toLowerCase();
export type PlanLine = {
  entry_type: 'income' | 'expense'; category: string; category_key: string;
  planned?: string | null; actual?: string | null; spending_group?: SpendingGroup | null;
  records?: { id: string; date: string; description: string | null; amount: string }[];
};
export type SavedBudgetView = { id: string; name: string; categories: string[] };
export type Tracker = 'savings' | 'investments' | 'debt' | 'tithe';
export type TrackerRow = { category: string; account: string; financial_account_id?: string | null; financial_account_name?: string | null };
export type Entry = {
  id: string; kind: 'contribution' | 'withdrawal' | 'payment' | 'target'; date: string; currency: string;
  category: string; account: string; amount: string; balance: string | null; period: WorkspacePeriod | null; paid: boolean;
};
export const rowKey = (row: Pick<PlanLine, 'entry_type' | 'category_key'>) => `${row.entry_type}:${row.category_key}`;
export const trackerRowKey = (row: TrackerRow) => {
  const category = categoryKey(row.category);
  return `${category.length}:${category}:${categoryKey(row.account)}`;
};

export function workspaceBounds(date: string, period: WorkspacePeriod) {
  const start = new Date(`${date}T00:00:00Z`);
  if (period === 'weekly') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  else {
    start.setUTCDate(1);
    if (period === 'quarterly') start.setUTCMonth(Math.floor(start.getUTCMonth() / 3) * 3);
    if (period === 'yearly') start.setUTCMonth(0);
  }
  const end = new Date(start);
  if (period === 'weekly') end.setUTCDate(end.getUTCDate() + 6);
  else end.setUTCMonth(end.getUTCMonth() + (period === 'monthly' ? 1 : period === 'quarterly' ? 3 : 12), 0);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export const isLongWorkspacePeriod = (period: WorkspacePeriod) => period === 'quarterly' || period === 'yearly';
export function workspaceMonths(date: string, period: WorkspacePeriod) {
  const { from } = workspaceBounds(date, period);
  const year = Number(from.slice(0, 4));
  const first = Number(from.slice(5, 7));
  return Array.from({ length: period === 'yearly' ? 12 : period === 'quarterly' ? 3 : 1 },
    (_, index) => `${year}-${String(first + index).padStart(2, '0')}-01`);
}

export function groupedContributions(entries: Entry[], names: TrackerRow[] = []) {
  const empty = (item: TrackerRow, key: string) => ({
    key, category: item.category, account: item.account, months: Array<bigint | undefined>(12).fill(undefined), total: undefined as bigint | undefined,
  });
  const rows = new Map(names.map(name => [trackerRowKey(name), empty(name, trackerRowKey(name))]));
  for (const entry of entries) {
    if (entry.kind !== 'contribution') continue;
    const key = trackerRowKey(entry);
    const row = rows.get(key) ?? empty(entry, key);
    const month = Number(entry.date.slice(5, 7)) - 1;
    const amount = financeCents(entry.amount);
    row.months[month] = (row.months[month] ?? 0n) + amount;
    row.total = (row.total ?? 0n) + amount;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => a.category.localeCompare(b.category) || a.account.localeCompare(b.account));
}
