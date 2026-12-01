import pool from '../config/db';

const exchangeClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});
const pollInterval = 30 * 60 * 1000;
const dayMs = 86_400_000;
let calendarCheckedOn: string | undefined;

const toDate = (date: Date) => date.toISOString().slice(0, 10);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
export const massiveKey = () => process.env.MASSIVE_API_KEY?.trim() || process.env.APPSETTING_MASSIVE_API_KEY?.trim();
export const usTicker = /^[A-Z][A-Z0-9]{0,14}([.-][A-Z0-9]{1,5})?$/;

export function marketRefreshWindow(now: Date) {
  const parts = exchangeClock.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value;
  const marketDate = `${get('year')}-${get('month')}-${get('day')}`;
  const dayStart = Date.parse(`${marketDate}T00:00:00Z`);
  const candidates: string[] = [];
  for (let offset = Number(get('hour')) >= 20 ? 0 : 1; offset <= 7; offset++) {
    const date = new Date(dayStart - offset * dayMs);
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) candidates.push(toDate(date));
  }
  return { marketDate, candidates };
}

async function massive(path: string, key: string): Promise<unknown> {
  const response = await fetch(`https://api.massive.com${path}`, {
    headers: { Authorization: `Bearer ${key}` },
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Massive returned HTTP ${response.status}`);
  return response.json();
}

function closedSessions(payload: unknown): string[] {
  if (!Array.isArray(payload)) throw new Error('Massive returned an invalid market calendar');
  const exchanges = new Map<string, Set<string>>();
  for (const row of payload) {
    if (!record(row) || row.status !== 'closed' || typeof row.date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || (row.exchange !== 'NYSE' && row.exchange !== 'NASDAQ')) continue;
    const closed = exchanges.get(row.date) ?? new Set<string>();
    closed.add(row.exchange);
    exchanges.set(row.date, closed);
  }
  return [...exchanges].filter(([, closed]) => closed.size === 2).map(([date]) => date);
}

function closingPrices(payload: unknown) {
  if (!record(payload) || (payload.status !== 'OK' && payload.status !== 'DELAYED')) {
    throw new Error('Massive returned an invalid daily summary');
  }
  if (payload.resultsCount === 0 && payload.results === undefined) return new Map<string, number>();
  if (!Array.isArray(payload.results)) throw new Error('Massive daily summary is missing results');
  const prices = new Map<string, number>();
  for (const row of payload.results) {
    if (record(row) && typeof row.T === 'string' && typeof row.c === 'number' && row.c > 0 && row.c < 10 ** 10) {
      prices.set(row.T, row.c);
    }
  }
  if (!prices.size && payload.results.length) throw new Error('Massive daily summary did not contain valid closing prices');
  return prices;
}

export async function syncUsMarketPrices(now = new Date()) {
  const key = massiveKey();
  if (!key) return;
  const { marketDate, candidates } = marketRefreshWindow(now);
  const connection = await pool.connect();
  let calendarRefreshed = false;
  try {
    await connection.query('BEGIN');
    const lock = await connection.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_xact_lock(hashtext('lifeos-us-market-prices')) AS acquired`
    );
    if (!lock.rows[0].acquired) {
      await connection.query('ROLLBACK');
      return;
    }
    const holdings = await connection.query<{ symbol: string }>('SELECT DISTINCT symbol FROM investments WHERE automatic_pricing');
    if (holdings.rows.length) {
      if (calendarCheckedOn !== marketDate) {
        let closed: string[] | undefined;
        try {
          closed = closedSessions(await massive('/v1/marketstatus/upcoming', key));
        } catch (error) {
          console.warn('US market calendar refresh failed:', error instanceof Error ? error.message : 'Unknown error');
        }
        if (closed) {
          await connection.query(`INSERT INTO us_market_sessions (session_date, status)
            SELECT d, 'closed' FROM unnest($1::date[]) AS d
            ON CONFLICT (session_date) DO UPDATE SET status = 'closed' WHERE us_market_sessions.status = 'pending'`, [closed]);
          calendarRefreshed = true;
        }
      }

      const symbols = holdings.rows.map(row => row.symbol);
      const work = await connection.query<{ date: string; symbols: string[] }>(`
        SELECT TO_CHAR(d.session_date, 'YYYY-MM-DD') AS date, array_agg(s.symbol ORDER BY s.symbol) AS symbols
        FROM unnest($1::date[]) AS d(session_date) CROSS JOIN unnest($2::text[]) AS s(symbol)
        LEFT JOIN us_market_sessions m USING (session_date)
        LEFT JOIN us_market_closes c ON c.session_date = d.session_date AND c.symbol = s.symbol
        WHERE m.status IS DISTINCT FROM 'closed'
          AND (c.symbol IS NULL OR (c.close IS NULL AND d.session_date >= $4::date - 2))
          AND (m.attempted_at IS NULL OR m.attempted_at <= $3::timestamptz - INTERVAL '30 minutes')
        GROUP BY d.session_date ORDER BY d.session_date DESC LIMIT 3`, [candidates, symbols, now, marketDate]);

      for (const session of work.rows) {
        await pool.query(`INSERT INTO us_market_price_checks (session_date, started_at, status) VALUES ($1, $2, 'checking')
          ON CONFLICT (session_date) DO UPDATE SET started_at = EXCLUDED.started_at, status = EXCLUDED.status`,
        [session.date, now]);
        await connection.query(`INSERT INTO us_market_sessions (session_date, status, attempted_at) VALUES ($1, 'pending', $2)
          ON CONFLICT (session_date) DO UPDATE SET attempted_at = EXCLUDED.attempted_at`, [session.date, now]);
        let prices: Map<string, number>;
        try {
          prices = closingPrices(await massive(
            `/v2/aggs/grouped/locale/us/market/stocks/${session.date}?adjusted=false&include_otc=false`, key
          ));
        } catch (error) {
          console.warn('US market close refresh failed:', error instanceof Error ? error.message : 'Unknown error');
          await connection.query(`UPDATE us_market_price_checks SET status = 'provider_error' WHERE session_date = $1`, [session.date]);
          break;
        }
        await connection.query(`UPDATE us_market_price_checks SET status = 'finished' WHERE session_date = $1`, [session.date]);
        if (!prices.size) continue;
        await connection.query(`UPDATE us_market_sessions SET status = 'published' WHERE session_date = $1`, [session.date]);
        await connection.query(`INSERT INTO us_market_closes (symbol, session_date, close)
          SELECT symbol, $1, close FROM unnest($2::text[], $3::numeric[]) AS q(symbol, close)
          ON CONFLICT (symbol, session_date) DO UPDATE SET close = EXCLUDED.close
          WHERE us_market_closes.close IS NULL AND EXCLUDED.close IS NOT NULL`, [
          session.date, session.symbols, session.symbols.map(symbol => prices.get(symbol) ?? null),
        ]);
      }
    }
    await connection.query('COMMIT');
    if (calendarRefreshed) calendarCheckedOn = marketDate;
  } catch (error) {
    try { await connection.query('ROLLBACK'); } catch (rollbackError) { console.error('US market rollback failed:', rollbackError); }
    throw error;
  } finally {
    connection.release();
  }
}

export function startUsMarketPricesJob() {
  if (!massiveKey()) return;
  const run = () => { void syncUsMarketPrices().catch(error => console.error('US market price update failed:', error)); };
  run();
  setInterval(run, pollInterval).unref();
}
