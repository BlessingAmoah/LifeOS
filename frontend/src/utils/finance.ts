import { isAxiosError } from 'axios';
import type { QueryClient } from '@tanstack/react-query';

export const financialCurrencies = ['USD', 'GHS', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'JPY'] as const;

export function financeMoney(currency: string, value: string | null, unavailable = 'Not available') {
  if (value === null) return unavailable;
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value.startsWith('-') ? '-' : ''}${currency === 'USD' ? '$' : `${currency} `}${grouped}.${fraction.padEnd(2, '0')}`;
}

export function financeCents(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) * (value.startsWith('-') ? -1n : 1n);
}

export function financeDecimalFromCents(amount: bigint) {
  const absolute = amount < 0n ? -amount : amount;
  return `${amount < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function financeMoneyFromCents(currency: string, amount: bigint) {
  return financeMoney(currency, financeDecimalFromCents(amount));
}

export function financeAverageCents(total: bigint, entries: number) {
  const count = BigInt(entries);
  return count === 0n ? undefined : (total + (total < 0n ? -(count / 2n) : count / 2n)) / count;
}

const dependentFinanceQueries = {
  transactions: [['transactions'], ['transaction-summary'], ['financial-dashboard'], ['cash-flow'], ['budget-summary'], ['budget-planner'], ['budget-balances'], ['budget-activity'], ['usd-report'], ['statement-reconciliation'], ['live-net-worth'], ['investment-cash-activity']],
  budgets: [['budgets'], ['budget-summary'], ['financial-dashboard'], ['usd-report', 'budgets']],
  goals: [['savings-goals'], ['financial-dashboard'], ['goal-allocations']],
  allocations: [['goal-allocations']],
  accounts: [['financial-accounts'], ['financial-account'], ['goal-allocations'], ['investments'], ['live-net-worth'], ['statement-reconciliation'], ['budget-balances'], ['payment-reminders'], ['investment-cash-activity']],
  holdings: [['investments'], ['investment-summary'], ['investment-price-check'], ['live-net-worth'], ['financial-accounts'], ['financial-account']],
  insurance: [['insurance-policies'], ['live-net-worth']],
  liveNetWorth: [['live-net-worth']],
} as const;

export function refreshFinance(client: QueryClient, change: keyof typeof dependentFinanceQueries) {
  return Promise.all(dependentFinanceQueries[change].map(queryKey => client.invalidateQueries({ queryKey })));
}

export function financeErrorMessage(error: unknown): string {
  if (isAxiosError<{ error?: string; errors?: { msg: string }[] }>(error)) {
    if (error.response?.data?.errors?.length) return error.response.data.errors.map(item => item.msg).join('; ');
    if (error.response?.data?.error) return error.response.data.error;
  }
  return error instanceof Error ? error.message : 'Request failed. Please retry.';
}
