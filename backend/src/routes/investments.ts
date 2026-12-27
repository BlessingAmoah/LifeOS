import express, { RequestHandler } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { adjustedUsPriceChanges, massiveKey } from '../jobs/usMarketPrices';
import { financialCurrencies, isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import {
  effectiveInvestmentPricing as effectivePricing, investmentMarketDate as marketDate,
  investmentMarketValue as marketValue, staleInvestmentQuote as staleQuote, staleInvestmentValue as stale,
} from '../utils/investmentPricing';

const router = express.Router();
const types = ['stock', 'bond', 'mutual_fund', 'etf', 'crypto', 'real_estate', 'other'];
const fields = ['name', 'type', 'symbol', 'quantity', 'purchase_price', 'current_price', 'purchase_date', 'valuation_date', 'notes', 'financial_account_id', 'automatic_pricing'] as const;
const utcDate = () => new Date().toISOString().slice(0, 10);
const price = (min: number) => (value: unknown) => {
  const amount = typeof value === 'number' ? String(value) : value;
  return isDecimalAmount(amount) && Number(amount) >= min && Number(amount) < 10 ** 10;
};
const metadata = [
  body().custom(value => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => fields.some(field => field === key))).withMessage('Unsupported investment fields'),
  body('name').optional().isString().bail().trim().isLength({ min: 1, max: 255 }).withMessage('Enter a valid holding name'),
  body('type').optional().isString().bail().isIn(types),
  body('symbol').optional({ nullable: true }).isString().bail().isLength({ max: 50 }),
  body('quantity').optional().custom(value =>
    (typeof value === 'number' || typeof value === 'string') &&
    /^(?:0|[1-9]\d{0,7})(?:\.\d{1,4})?$/.test(String(value)) && Number(value) > 0
  ).withMessage('Enter a positive quantity with up to four decimal places'),
  body('purchase_price').optional({ nullable: true }).custom(price(0.01)).withMessage('Enter a positive purchase price or leave it blank'),
  body('current_price').optional({ nullable: true }).custom(price(0)).withMessage('Enter a nonnegative valuation price or leave it blank'),
  body('purchase_date').optional().custom(isCalendarDate).withMessage('Enter a valid purchase date'),
  body('valuation_date').optional({ nullable: true }).custom(value => isCalendarDate(value) && value <= utcDate())
    .withMessage('Enter a valid valuation date no later than today (UTC)'),
  body('notes').optional({ nullable: true }).isString(),
  body('financial_account_id').optional({ nullable: true }).isString().bail().isUUID(),
  body('automatic_pricing').optional().custom(value => typeof value === 'boolean').withMessage('Automatic pricing must be on or off'),
];
const validate: RequestHandler = (req, res, next) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    res.status(400).json({ errors: result.array() });
    return;
  }
  next();
};

const costBasis = 'i.quantity * i.purchase_price';
const gainLoss = `(${marketValue}) - (${costBasis})`;
const dates = `TO_CHAR(i.purchase_date, 'YYYY-MM-DD') AS purchase_date, TO_CHAR(i.valuation_date, 'YYYY-MM-DD') AS valuation_date`;
const holdings = (extra = '') => `SELECT i.*, ${dates}${extra}, a.name AS account_name, a.is_archived AS account_archived,
  q.close::text AS automatic_price, TO_CHAR(q.session_date, 'YYYY-MM-DD') AS automatic_price_date,
  (${staleQuote}) IS TRUE AS automatic_price_stale,
  EXISTS (SELECT 1 FROM us_market_closes WHERE symbol = i.symbol AND session_date = market.latest AND close IS NULL)
    AS automatic_price_missing,
  ROUND(${marketValue}, 2)::text AS market_value, ROUND(${costBasis}, 2)::text AS cost_basis,
  ROUND(${gainLoss}, 2)::text AS gain_loss, (${stale}) IS TRUE AS valuation_stale
  FROM investments i LEFT JOIN financial_accounts a ON i.financial_account_id = a.id AND i.user_id = a.user_id
  ${effectivePricing}`;
const holdingOrders = {
  account: 'LOWER(p.account_name) NULLS LAST, p.financial_account_id NULLS LAST',
  price_review: 'p.price_priority, LOWER(p.account_name) NULLS LAST, p.financial_account_id NULLS LAST',
  market_value: 'p.currency, p.market_value::numeric DESC NULLS LAST',
  gain_loss: 'p.currency, p.gain_loss::numeric DESC NULLS LAST',
  largest_loss: 'p.currency, p.gain_loss::numeric ASC NULLS LAST',
} as const;
const isHoldingOrder = (value: string): value is keyof typeof holdingOrders =>
  Object.prototype.hasOwnProperty.call(holdingOrders, value);

router.use(authenticate);
router.get('/', [
  query('type').optional().isString().bail().isIn(types),
  query('limit').optional().isInt({ min: 1, max: 1000 }),
  query('offset').optional().isInt({ min: 0 }),
], validate, async (req: AuthRequest, res) => {
  try {
    const { type = null, limit = 100, offset = 0 } = req.query;
    const result = await pool.query(`${holdings()} WHERE i.user_id = $1 AND ($3::text IS NULL OR i.type = $3)
      ORDER BY i.purchase_date DESC, i.created_at DESC, i.id LIMIT $4 OFFSET $5`, [req.userId, marketDate(), type, limit, offset]);
    res.json(result.rows);
  } catch (error) {
    console.error('Get investments error:', error);
    res.status(500).json({ error: 'Failed to fetch investments' });
  }
});

router.get('/page', [
  query('type').optional().isString().bail().isIn(types),
  query('currency').optional().isString().bail().isIn(financialCurrencies),
  query('account').optional().isString().bail().custom(value =>
    value === 'unlinked' || /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)),
  query('sort').optional().isString().bail().custom(isHoldingOrder),
  query('price_status').optional().isString().bail().isIn(['needs_review']),
  query('limit').optional().isString().bail().isInt({ min: 1, max: 100 }),
  query('offset').optional().isString().bail().isInt({ min: 0, max: 2147483647 }),
], validate, async (req: AuthRequest, res) => {
  try {
    const { type = null, account = null, currency = null, sort = 'account', limit = 25, offset = 0, price_status = null } = req.query;
    const order = `${price_status === 'needs_review' && sort !== 'price_review' ? 'p.price_priority, ' : ''}${typeof sort === 'string' && isHoldingOrder(sort) ? holdingOrders[sort] : holdingOrders.account},
      p.purchase_order DESC, p.created_at DESC, p.id`;
    const { rows } = await pool.query(`WITH portfolio AS (
      SELECT id, financial_account_id FROM investments WHERE user_id = $1 AND ($3::text IS NULL OR type = $3)
        AND ($7::text IS NULL OR currency = $7)
    ), scoped AS (
      SELECT id FROM portfolio WHERE $6::text IS NULL
        OR ($6 = 'unlinked' AND financial_account_id IS NULL)
        OR financial_account_id = NULLIF($6, 'unlinked')::uuid
    ), priced AS (
      ${holdings(`, i.purchase_date AS purchase_order,
        CASE WHEN valuation.price IS NULL THEN 0 WHEN ${stale} THEN 1 ELSE 2 END AS price_priority`)}
      WHERE i.user_id = $1 AND i.id IN (SELECT id FROM scoped)
    ), choices AS (
      SELECT DISTINCT COALESCE(a.id::text, 'unlinked') AS id, a.name, a.currency, a.is_archived
      FROM portfolio p LEFT JOIN financial_accounts a ON a.id = p.financial_account_id AND a.user_id = $1
    )
    SELECT page.*, stats.total, stats.all_total, stats.review_total, bounds.page_offset, options.accounts
    FROM (SELECT COUNT(*) FILTER (WHERE $8::text IS NULL OR price_priority < 2)::int AS total,
      COUNT(*)::int AS all_total, COUNT(*) FILTER (WHERE price_priority < 2)::int AS review_total FROM priced) stats
    CROSS JOIN LATERAL (SELECT LEAST($5::int, GREATEST(stats.total - 1, 0) / $4::int * $4::int) AS page_offset) bounds
    CROSS JOIN (SELECT COALESCE(json_agg(choices ORDER BY LOWER(name), id), '[]'::json) AS accounts FROM choices) options
    LEFT JOIN LATERAL (
      SELECT p.*, ROW_NUMBER() OVER (ORDER BY ${order}) AS position
      FROM priced p WHERE $8::text IS NULL OR p.price_priority < 2
      ORDER BY position LIMIT $4 OFFSET bounds.page_offset
    ) page ON TRUE
    ORDER BY page.position`, [req.userId, marketDate(), type, limit, offset, account, currency, price_status]);
    const { total, all_total, review_total, page_offset, accounts } = rows[0];
    res.json({
      total, all_total, review_total, offset: page_offset, accounts,
      holdings: rows.flatMap(({ id, total, all_total, review_total, page_offset, accounts, position, purchase_order, price_priority, ...holding }) =>
        id === null ? [] : [{ id, ...holding }]),
    });
  } catch (error) {
    console.error('Get investment page error:', error);
    res.status(500).json({ error: 'Failed to fetch investment holdings' });
  }
});

router.get('/summary', async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`SELECT i.currency, COUNT(*)::int AS total_investments,
      ROUND(SUM(${marketValue}), 2)::text AS market_value, ROUND(SUM(${costBasis}), 2)::text AS cost_basis,
      CASE WHEN COUNT(${gainLoss}) = COUNT(*) THEN ROUND(SUM(${gainLoss}), 2)::text END AS gain_loss,
      ROUND(SUM(${gainLoss}), 2)::text AS known_gain_loss,
      COUNT(*) FILTER (WHERE valuation.price IS NULL)::int AS missing_valuations,
      COUNT(*) FILTER (WHERE i.purchase_price IS NULL)::int AS missing_cost_basis,
      COUNT(*) FILTER (WHERE ${stale})::int AS stale_valuations,
      COUNT(*) FILTER (WHERE i.automatic_pricing AND q.close IS NULL AND valuation.price IS NOT NULL)::int AS manual_fallbacks
      FROM investments i ${effectivePricing}
      WHERE i.user_id = $1 GROUP BY i.currency ORDER BY i.currency`, [req.userId, marketDate()]);
    res.json(result.rows);
  } catch (error) {
    console.error('Get investment summary error:', error);
    res.status(500).json({ error: 'Failed to fetch investment summary' });
  }
});

router.get('/cash-activity', [
  query('start_date').optional().custom(isCalendarDate),
  query('end_date').optional().custom(isCalendarDate),
  query('currency').optional().isString().bail().isIn(financialCurrencies),
], validate, async (req: AuthRequest, res) => {
  const endDate = typeof req.query.end_date === 'string' ? req.query.end_date : utcDate();
  const startDate = typeof req.query.start_date === 'string' ? req.query.start_date : `${endDate.slice(0, 4)}-01-01`;
  if (startDate > endDate) return res.status(400).json({ error: 'Start date must be on or before end date.' });
  const currency = req.query.currency ?? null;
  try {
    const { rows } = await pool.query(`WITH activity AS (
      SELECT t.currency, t.amount, CASE
        WHEN t.allocation_kind = 'investment' THEN 'contribution'
        WHEN t.type = 'transfer' AND source.account_type <> 'investment' AND destination.account_type = 'investment'
          THEN 'contribution'
        WHEN t.type = 'transfer' AND source.account_type = 'investment' AND destination.account_type <> 'investment'
          THEN 'withdrawal'
        WHEN t.type = 'income' AND source.account_type = 'investment'
          AND LOWER(BTRIM(t.category)) IN ('dividend', 'dividends') THEN 'dividend'
      END AS kind
      FROM transactions t
      LEFT JOIN financial_accounts source ON source.id = t.financial_account_id AND source.user_id = t.user_id AND source.currency = t.currency
      LEFT JOIN financial_accounts destination ON destination.id = t.destination_account_id
        AND destination.user_id = t.user_id AND destination.currency = t.currency
      WHERE t.user_id = $1 AND t.transaction_date BETWEEN $2::date AND $3::date
        AND (t.allocation_kind = 'investment' OR t.type IN ('income', 'transfer'))
        AND t.report_duplicate_of_id IS NULL
        AND ($4::text IS NULL OR t.currency = $4)
    ), flows AS (
      SELECT currency,
        ROUND(SUM(amount) FILTER (WHERE kind = 'contribution'), 2)::text AS contributions,
        ROUND(SUM(amount) FILTER (WHERE kind = 'withdrawal'), 2)::text AS withdrawals,
        ROUND(SUM(amount) FILTER (WHERE kind = 'dividend'), 2)::text AS dividends
      FROM activity WHERE kind IS NOT NULL GROUP BY currency
    ), brokerage_cash AS (
      SELECT a.id, a.name, a.currency, ROUND(b.balance, 2)::text AS balance,
        TO_CHAR(b.balance_as_of, 'YYYY-MM-DD') AS balance_date
      FROM financial_accounts a
      LEFT JOIN LATERAL (
        SELECT balance, balance_as_of FROM financial_account_balances
        WHERE account_id = a.id AND balance_as_of <= $3::date
        ORDER BY balance_as_of DESC, id DESC LIMIT 1
      ) b ON TRUE
      WHERE a.user_id = $1 AND a.account_type = 'investment' AND a.net_worth_source = 'cash_and_holdings'
        AND NOT a.is_archived AND ($4::text IS NULL OR a.currency = $4)
    )
    SELECT COALESCE((SELECT json_agg(flows ORDER BY currency) FROM flows), '[]'::json) AS flows,
      COALESCE((SELECT json_agg(brokerage_cash ORDER BY currency, name, id) FROM brokerage_cash), '[]'::json) AS brokerage_cash`,
    [req.userId, startDate, endDate, currency]);
    res.set('Cache-Control', 'no-store').json({ start_date: startDate, end_date: endDate, ...rows[0] });
  } catch (error) {
    console.error('Get investment cash activity error:', error);
    res.status(500).json({ error: 'Could not load investment cash activity.' });
  }
});

router.get('/price-check', async (req: AuthRequest, res) => {
  try {
    const now = new Date();
    const result = await pool.query(`WITH session AS (
      SELECT COALESCE(s.session_date, j.session_date) AS price_date, s.status AS market_status,
        COALESCE(j.started_at, s.attempted_at) AS started_at,
        CASE WHEN j.status = 'checking' AND j.started_at <= $3::timestamptz - INTERVAL '2 minutes'
          THEN 'interrupted' ELSE COALESCE(j.status, 'finished') END AS status
      FROM us_market_sessions s FULL JOIN us_market_price_checks j USING (session_date)
      WHERE COALESCE(s.session_date, j.session_date) <= $2::date
        AND s.status IS DISTINCT FROM 'closed' AND COALESCE(j.started_at, s.attempted_at) IS NOT NULL
      ORDER BY COALESCE(j.status = 'checking' AND j.started_at > $3::timestamptz - INTERVAL '2 minutes', FALSE) DESC,
        price_date DESC LIMIT 1
    ), owned AS (
      SELECT symbol, BOOL_OR(valuation_date IS NOT NULL AND current_price IS NOT NULL) AS has_manual_price
      FROM investments WHERE user_id = $1 AND automatic_pricing GROUP BY symbol
    )
    SELECT TO_CHAR(session.price_date, 'YYYY-MM-DD') AS price_date, session.started_at, session.status,
      json_agg(json_build_object(
        'symbol', owned.symbol, 'close', c.close::text,
        'status', CASE WHEN c.close IS NOT NULL THEN 'updated'
          WHEN session.status = 'checking' THEN 'checking'
          WHEN session.status IN ('provider_error', 'interrupted') THEN 'unavailable'
          WHEN c.symbol IS NOT NULL THEN 'not_found' ELSE 'awaiting' END,
        'older_close_date', TO_CHAR(previous.session_date, 'YYYY-MM-DD'),
        'has_manual_price', owned.has_manual_price
      ) ORDER BY owned.symbol) AS tickers
    FROM session CROSS JOIN owned
    LEFT JOIN us_market_closes c ON c.session_date = session.price_date AND c.symbol = owned.symbol
    LEFT JOIN LATERAL (
      SELECT MAX(session_date) AS session_date FROM us_market_closes
      WHERE symbol = owned.symbol AND close IS NOT NULL AND session_date < session.price_date
    ) previous ON TRUE
    GROUP BY session.price_date, session.started_at, session.status`,
    [req.userId, marketDate(now), now]);
    res.set('Cache-Control', 'no-store').json(result.rows[0] ?? null);
  } catch (error) {
    console.error('Get investment price check error:', error);
    res.status(500).json({ error: 'Failed to load investment price check' });
  }
});

router.get('/:id/price-history', param('id').isUUID(), validate, async (req: AuthRequest, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query<{ symbol: string | null; automatic_pricing: boolean }>(
      'SELECT symbol, automatic_pricing FROM investments WHERE id = $1 AND user_id = $2', [id, req.userId],
    );
    if (!rows.length) return res.status(404).json({ error: 'Holding not found.' });
    const { automatic_pricing, symbol } = rows[0];
    if (!automatic_pricing || !symbol) return res.status(422).json({ error: 'Price history requires automatic pricing for a U.S. stock or ETF.' });
    const key = massiveKey();
    if (!key) return res.status(503).json({ error: 'Adjusted price history is not configured.' });
    res.set('Cache-Control', 'no-store').json(await adjustedUsPriceChanges(symbol, key));
  } catch (error) {
    console.error('Get adjusted investment price history error:', error);
    res.status(503).json({ error: 'Could not load split-adjusted price history.' });
  }
});

router.get('/:id', param('id').isUUID(), validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`${holdings()} WHERE i.user_id = $1 AND i.id = $3`, [req.userId, marketDate(), req.params.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Investment not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Get investment error:', error);
    res.status(500).json({ error: 'Failed to fetch investment' });
  }
});

async function save(req: AuthRequest, res: express.Response) {
  const { id } = req.params;
  const changes = req.body as Partial<Record<Exclude<typeof fields[number], 'automatic_pricing'>, string | number | null> & {
    automatic_pricing: boolean;
  }>;
  const creating = id === undefined;
  if (creating && (changes.name === undefined || changes.type === undefined || changes.quantity === undefined || changes.purchase_date === undefined)) {
    return res.status(400).json({ error: 'Name, type, quantity and purchase date are required' });
  }
  if (!Object.keys(changes).length) return res.status(400).json({ error: 'No fields to update' });

  let client: PoolClient | undefined;
  try {
    const connection = await pool.connect();
    client = connection;
    await client.query('BEGIN');
    const reject = async (status: number, error: string) => {
      await connection.query('ROLLBACK');
      return res.status(status).json({ error });
    };
    const previous = creating ? undefined : (await client.query<{
      financial_account_id: string | null; currency: string; current_price: string | null; valuation_date: string | null;
    }>(`SELECT financial_account_id, currency, current_price, TO_CHAR(valuation_date, 'YYYY-MM-DD') AS valuation_date
        FROM investments WHERE id = $1 AND user_id = $2 FOR UPDATE`, [id, req.userId])).rows[0];
    if (!creating && !previous) return await reject(404, 'Investment not found');

    const accountId = typeof changes.financial_account_id === 'string' ? changes.financial_account_id.toLowerCase() : changes.financial_account_id;
    if (accountId !== undefined) changes.financial_account_id = accountId;
    let currency = previous?.currency ?? 'USD';
    if (accountId && accountId !== previous?.financial_account_id) {
      const { rows } = await client.query<{ currency: string }>(`SELECT currency FROM financial_accounts
        WHERE id = $1 AND user_id = $2 AND account_type = 'investment' AND NOT is_archived FOR SHARE`, [accountId, req.userId]);
      if (!rows.length) return await reject(400, 'Choose an active investment account you own');
      if (previous && rows[0].currency !== currency) return await reject(400, 'The investment account must use the holding’s existing currency');
      currency = rows[0].currency;
    }

    const currentPrice = changes.current_price === undefined ? previous?.current_price ?? null : changes.current_price;
    if (changes.current_price === null && changes.valuation_date === undefined) changes.valuation_date = null;
    const valuationDate = changes.valuation_date === undefined ? previous?.valuation_date ?? null : changes.valuation_date;
    const priceChanged = currentPrice !== null && (previous?.current_price == null || Number(currentPrice) !== Number(previous.current_price));
    if (currentPrice === null && valuationDate !== null) return await reject(400, 'Enter a valuation price for the selected date');
    if ((priceChanged && changes.valuation_date == null) ||
        (currentPrice !== null && previous?.valuation_date && valuationDate === null)) {
      return await reject(400, 'Enter the valuation date when adding or changing the price');
    }

    const responseFields = `*, TO_CHAR(purchase_date, 'YYYY-MM-DD') AS purchase_date, TO_CHAR(valuation_date, 'YYYY-MM-DD') AS valuation_date`;
    const entries = fields.filter(field => changes[field] !== undefined);
    const values = entries.map(field => changes[field] === '' ? null : changes[field]);
    const placeholders = entries.map((_, index) => `$${index + 3}`);
    const result = creating
      ? await client.query(`INSERT INTO investments (user_id, currency, ${entries.join(', ')})
          VALUES ($1, $2, ${placeholders.join(', ')}) RETURNING ${responseFields}`, [req.userId, currency, ...values])
      : await client.query(`UPDATE investments SET ${entries.map((field, index) => `${field} = ${placeholders[index]}`).join(', ')},
          updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND user_id = $2 RETURNING ${responseFields}`, [id, req.userId, ...values]);
    await client.query('COMMIT');
    res.status(creating ? 201 : 200).json(result.rows[0]);
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Investment rollback failed:', rollbackError); }
    }
    console.error('Save investment error:', error);
    res.status(500).json({ error: 'Failed to save investment' });
  } finally {
    client?.release();
  }
}

router.post('/', metadata, validate, save);
router.put('/:id', param('id').isUUID(), metadata, validate, save);

router.delete('/:id', param('id').isUUID(), validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query('DELETE FROM investments WHERE id = $1 AND user_id = $2 RETURNING id', [req.params.id, req.userId]);
    if (!result.rows.length) return res.status(404).json({ error: 'Investment not found' });
    res.json({ message: 'Investment deleted successfully' });
  } catch (error) {
    console.error('Delete investment error:', error);
    res.status(500).json({ error: 'Failed to delete investment' });
  }
});

export default router;
