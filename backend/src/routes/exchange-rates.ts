import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { getBudgetSpending } from '../utils/budgetSpending';
import { isCalendarDate } from '../utils/financeValidation';
import { maxLookupDates, prepareRates, rateSource, usableRate } from '../utils/historicalUsdRates';

const router = express.Router();
router.use(authenticate);
const utcDate = () => new Date().toISOString().slice(0, 10);
const rateJoin = `LEFT JOIN historical_usd_rates r ON r.rate_date = t.transaction_date AND ${usableRate('r')}`;
const usd = `CASE WHEN t.currency = 'USD' THEN t.amount ELSE t.amount / NULLIF((r.units_per_usd ->> t.currency::text)::numeric, 0) END`;
const rateRange = `TO_CHAR(MIN(r.rate_date) FILTER (WHERE t.currency <> 'USD' AND (${usd}) IS NOT NULL), 'YYYY-MM-DD') AS first_rate_date,
  TO_CHAR(MAX(r.rate_date) FILTER (WHERE t.currency <> 'USD' AND (${usd}) IS NOT NULL), 'YYYY-MM-DD') AS last_rate_date`;
const estimates = (type: 'income' | 'expense') => `
  ROUND(SUM(${usd}) FILTER (WHERE t.type = '${type}'), 2)::text AS ${type},
  COUNT(*) FILTER (WHERE t.type = '${type}' AND (${usd}) IS NULL)::int AS ${type}_missing`;
const meta = (today: string) => ({
  source: rateSource,
  as_of: today,
  provider_configured: Boolean(process.env.OPEN_EXCHANGE_RATES_APP_ID?.trim()),
});

router.post('/lookup', body('dates').isArray({ min: 1, max: maxLookupDates }).bail().custom(
  (dates: unknown[]) => dates.every(isCalendarDate)
), async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: `Provide up to ${maxLookupDates} UTC calendar dates` });
  try {
    const today = utcDate();
    const dates: string[] = req.body.dates;
    await prepareRates(dates, today);
    const { rows } = await pool.query(
      `SELECT TO_CHAR(r.rate_date, 'YYYY-MM-DD') AS date, r.effective_at,
         (SELECT jsonb_object_agg(key, value) FROM jsonb_each_text(r.units_per_usd)) AS units_per_usd
       FROM historical_usd_rates r WHERE r.rate_date = ANY($1::date[]) AND ${usableRate('r')}
       ORDER BY r.rate_date DESC`,
      [dates, today]
    );
    return res.json({ ...meta(today), rates: rows });
  } catch (error) {
    console.error('Look up historical exchange rates error:', error);
    return res.status(500).json({ error: 'Failed to look up historical exchange rates' });
  }
});

router.get('/reports', [
  query('scope').isString().isIn(['month', 'all', 'cashflow', 'budgets']),
  query('start_date').optional().custom(isCalendarDate),
  query('end_date').optional().custom(isCalendarDate),
], async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a supported report scope and valid dates' });
  try {
    const today = utcDate();
    const monthStart = `${today.slice(0, 7)}-01`;
    const { scope, start_date, end_date } = req.query;
    if (scope === 'budgets') {
      const budgets = await getBudgetSpending(req.userId, today);
      if (!budgets.length) return res.json({ ...meta(today), budgets: [] });
      const windows = JSON.stringify(budgets.map(b => ({
        id: b.id, category: b.category, start_date: b.spending_start_date, end_date: b.spending_end_date, budget_amount: b.budget_amount,
      })));
      const windowsCte = `WITH windows AS (SELECT * FROM jsonb_to_recordset($3::jsonb) AS
        b(id uuid, category text, start_date date, end_date date, budget_amount numeric))`;
      const budgetJoin = `t.user_id = $1 AND t.type = 'expense'
        AND finance_category_alias_key('expense', t.category) = finance_category_alias_key('expense', b.category)
        AND t.allocation_kind IS NULL AND t.report_duplicate_of_id IS NULL
        AND t.transaction_date BETWEEN b.start_date AND b.end_date`;
      const dates = await pool.query<{ date: string }>(
        `${windowsCte} SELECT DISTINCT TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date
         FROM windows b JOIN transactions t ON ${budgetJoin}
         WHERE t.currency <> 'USD' AND t.transaction_date <= $2::date`,
        [req.userId, today, windows]
      );
      await prepareRates(dates.rows.map(row => row.date), today);
      const { rows } = await pool.query(
        `${windowsCte}
         SELECT b.id, b.category, TO_CHAR(b.start_date, 'YYYY-MM-DD') AS start_date, TO_CHAR(b.end_date, 'YYYY-MM-DD') AS end_date,
           CASE WHEN COUNT(t.id) = 0 THEN '0.00' ELSE ROUND(SUM(${usd}), 2)::text END AS spent,
           CASE WHEN COUNT(t.id) FILTER (WHERE (${usd}) IS NULL) = 0
             THEN ROUND(b.budget_amount - COALESCE(SUM(${usd}), 0), 2)::text END AS remaining,
           COUNT(t.id) FILTER (WHERE (${usd}) IS NULL)::int AS missing, ${rateRange}
         FROM windows b LEFT JOIN transactions t ON ${budgetJoin} ${rateJoin}
         GROUP BY b.id, b.category, b.start_date, b.end_date, b.budget_amount
         ORDER BY b.category, b.id`,
        [req.userId, today, windows]
      );
      return res.json({ ...meta(today), budgets: rows });
    }

    const monthly = scope === 'cashflow';
    const defaultMonth = scope === 'month' && start_date === undefined;
    const filter = `t.user_id = $1 AND t.type IN ('income', 'expense')
      AND t.allocation_kind IS NULL AND t.report_duplicate_of_id IS NULL
      AND ($3::date IS NULL OR t.transaction_date >= $3::date)
      AND ($4::date IS NULL OR t.transaction_date <= $4::date)
      AND (NOT $5::boolean OR t.transaction_date < $3::date + INTERVAL '1 month')`;
    const params = [req.userId, today, defaultMonth ? monthStart : start_date ?? null, end_date ?? null, defaultMonth];
    const dates = await pool.query<{ date: string }>(
      `SELECT DISTINCT TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date FROM transactions t
       WHERE ${filter} AND t.currency <> 'USD' AND t.transaction_date <= $2::date`,
      params
    );
    await prepareRates(dates.rows.map(row => row.date), today);
    const { rows } = await pool.query(
      `SELECT ${monthly ? "TO_CHAR(t.transaction_date, 'YYYY-MM') AS month, " : ''}${estimates('income')}, ${estimates('expense')},
         CASE WHEN COUNT(*) FILTER (WHERE (${usd}) IS NULL) = 0
           THEN ROUND(COALESCE(SUM(CASE WHEN t.type = 'expense' THEN -(${usd}) ELSE ${usd} END), 0), 2)::text END AS net,
         ${rateRange}
       FROM transactions t ${rateJoin} WHERE ${filter}
       ${monthly ? 'GROUP BY month ORDER BY month DESC' : ''}`,
      params
    );
    return res.json({ ...meta(today), periods: rows });
  } catch (error) {
    console.error('Get USD report estimates error:', error);
    return res.status(500).json({ error: 'Failed to calculate USD estimates' });
  }
});

export default router;
