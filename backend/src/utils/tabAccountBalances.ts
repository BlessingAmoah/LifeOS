import type { PoolClient } from 'pg';
import pool from '../config/db';
import { userTimeZone } from './quarterly';

export function localDate(timeZone: string | null, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Rebuilds Savings-tab and Debt-tab balances on linked accounts; manual balances are kept as the base. */
export async function refreshTabAccountBalances(userId: string | undefined, client: Pick<PoolClient, 'query'> = pool) {
  if (!userId) return;
  const today = localDate(await userTimeZone(userId));
  await client.query('SELECT refresh_tab_account_balances($1, $2::date)', [userId, today]);
}
