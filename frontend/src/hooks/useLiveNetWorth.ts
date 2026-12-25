import { useQuery } from '@tanstack/react-query';
import api from '../services/api';

export const liveNetWorthPath = '/net-worth/live';
export type NetWorthSource = 'balance' | 'holdings' | 'cash_and_holdings';

export interface CurrencyTotal {
  currency: string;
  assets: string | null;
  liabilities: string | null;
  net: string | null;
  missing: number;
  review: number;
  stale: number;
  estimated?: number;
}

export interface NetWorthLine {
  id: string;
  name: string;
  currency: string;
  kind: 'account' | 'holding' | 'insurance';
  account_type?: 'checking' | 'savings' | 'cash' | 'investment' | 'credit_card' | 'loan' | null;
  value: string | null;
  value_date: string | null;
  status: 'included' | 'covered' | 'archived' | 'review';
  source: 'balance' | 'estimated_balance' | 'amount_owed' | 'holdings' | 'brokerage_cash' | 'market_close' | 'manual_price' |
    'missing_price' | 'insurance_cash_value';
  stale: boolean;
  account_mode: NetWorthSource | null;
  account_choice: NetWorthSource | null;
  unlinked: boolean;
  standalone: boolean | null;
}

export interface LiveNetWorthReport {
  as_of: string;
  currencies: CurrencyTotal[];
  lines: NetWorthLine[];
}

export function useLiveNetWorth(reportingDate: string, enabled = true, accountKey?: string) {
  return useQuery<LiveNetWorthReport>({
    queryKey: accountKey ? ['live-net-worth', reportingDate, accountKey] : ['live-net-worth', reportingDate],
    queryFn: ({ signal }) => api.get(liveNetWorthPath, { signal }).then(response => response.data),
    refetchInterval: 5 * 60 * 1000,
    enabled,
  });
}
