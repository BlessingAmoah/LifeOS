import { isAxiosError } from 'axios';
import type { QueryClient } from '@tanstack/react-query';

export const financialCurrencies = ['USD', 'GHS', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'JPY'] as const;

export function financeMoney(currency: string, value: string | null, unavailable = 'Not available') {
  if (value === null) return unavailable;
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value.startsWith('-') ? '-' : ''}${currency === 'USD' ? '$' : `${currency} `}${grouped}.${fraction.padEnd(2, '0')}`;
}

const dependentFinanceQueries = {
  transactions: [['transactions'], ['transaction-summary'], ['financial-dashboard'], ['cash-flow'], ['budget-summary'], ['usd-report'], ['statement-reconciliation'], ['live-net-worth']],
  budgets: [['budgets'], ['budget-summary'], ['financial-dashboard'], ['usd-report', 'budgets']],
  goals: [['savings-goals'], ['financial-dashboard'], ['goal-allocations']],
  allocations: [['goal-allocations']],
  accounts: [['financial-accounts'], ['financial-account'], ['goal-allocations'], ['investments'], ['live-net-worth'], ['statement-reconciliation'], ['payment-reminders']],
  holdings: [['investments'], ['investment-summary'], ['live-net-worth']],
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
