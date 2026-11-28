import pool from '../config/db';
import { financialCurrencies } from './financeValidation';

export const rateSource = 'Open Exchange Rates';
export const maxLookupDates = 31;
const maxNewDates = 12;
const minimumDate = '1999-01-01';
const inFlight = new Map<string, Promise<void>>();
const unavailableUntil = new Map<string, number>();
let retryAfter = 0;

export const usableRate = (alias: string) => `(
  (${alias}.rate_date < $2::date AND ${alias}.fetched_at >= ((${alias}.rate_date + 1)::timestamp AT TIME ZONE 'UTC'))
  OR (${alias}.rate_date = $2::date AND ${alias}.fetched_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour')
)`;

const providerResponse = async (date: string, appId: string) => {
  const url = new URL(`https://openexchangerates.org/api/historical/${date}.json`);
  url.searchParams.set('app_id', appId);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) {
      if (response.status !== 404) retryAfter = Date.now() + 60_000;
      console.warn('Historical exchange rate request failed:', response.status, date);
      return;
    }
    const data = await response.json() as { base?: string; timestamp?: number; rates?: Record<string, unknown> };
    const effectiveAt = new Date(Number(data.timestamp) * 1000);
    if (data.base !== 'USD' || !Number.isFinite(effectiveAt.getTime()) || effectiveAt.toISOString().slice(0, 10) !== date || data.rates?.USD !== 1) {
      console.warn('Historical exchange rate response did not match the requested date:', date);
      return;
    }
    const rates = Object.fromEntries(financialCurrencies.flatMap(currency => {
      const value = data.rates?.[currency];
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? [[currency, value]] : [];
    }));
    return { effectiveAt, rates };
  } catch {
    retryAfter = Date.now() + 60_000;
    console.warn('Historical exchange rate provider unavailable:', date);
  }
};

async function cacheRate(date: string, appId: string) {
  const snapshot = await providerResponse(date, appId);
  if (!snapshot) {
    if (Date.now() >= retryAfter) {
      if (unavailableUntil.size >= 1024) unavailableUntil.clear();
      unavailableUntil.set(date, Date.now() + 60 * 60 * 1000);
    }
    return;
  }
  await pool.query(`INSERT INTO historical_usd_rates (rate_date, effective_at, units_per_usd) VALUES ($1, $2, $3)
    ON CONFLICT (rate_date) DO UPDATE SET effective_at = EXCLUDED.effective_at,
      units_per_usd = EXCLUDED.units_per_usd, fetched_at = CURRENT_TIMESTAMP
    WHERE historical_usd_rates.effective_at <= EXCLUDED.effective_at`,
  [date, snapshot.effectiveAt, snapshot.rates]);
}

export async function prepareRates(dates: string[], today: string) {
  const appId = process.env.OPEN_EXCHANGE_RATES_APP_ID?.trim();
  if (!appId || Date.now() < retryAfter) return;
  const candidates = [...new Set(dates)].filter(date => date >= minimumDate && date <= today);
  if (!candidates.length) return;
  const { rows } = await pool.query<{ date: string }>(
    `SELECT TO_CHAR(r.rate_date, 'YYYY-MM-DD') AS date FROM historical_usd_rates r
     WHERE r.rate_date = ANY($1::date[]) AND ${usableRate('r')}`,
    [candidates, today]
  );
  const cached = new Set(rows.map(row => row.date));
  const missing = candidates.filter(date => !cached.has(date) && Date.now() >= (unavailableUntil.get(date) ?? 0))
    .sort().reverse().slice(0, maxNewDates);
  for (let offset = 0; offset < missing.length && Date.now() >= retryAfter; offset += 4) {
    await Promise.all(missing.slice(offset, offset + 4).map(date => {
      if (inFlight.has(date)) return inFlight.get(date);
      const promise = cacheRate(date, appId).finally(() => { inFlight.delete(date); });
      inFlight.set(date, promise);
      return promise;
    }));
  }
}
