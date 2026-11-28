import express, { RequestHandler } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import { marketRefreshWindow, massiveKey, usTicker } from '../jobs/usMarketPrices';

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

const marketValue = 'i.quantity * valuation.price';
const costBasis = 'i.quantity * i.purchase_price';
const gainLoss = `(${marketValue}) - (${costBasis})`;
const dates = `TO_CHAR(i.purchase_date, 'YYYY-MM-DD') AS purchase_date, TO_CHAR(i.valuation_date, 'YYYY-MM-DD') AS valuation_date`;
const staleQuote = `(q.session_date < market.latest OR q.session_date < $2::date - 7)`;
const marketDate = () => marketRefreshWindow(new Date()).marketDate;
const stale = `CASE WHEN q.close IS NOT NULL THEN ${staleQuote}
  ELSE i.valuation_date < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - 30 END`;
const effectivePricing = `
  CROSS JOIN (SELECT MAX(session_date) AS latest FROM us_market_sessions WHERE status <> 'closed') market
  LEFT JOIN LATERAL (
    SELECT c.close, c.session_date FROM us_market_closes c
    WHERE i.automatic_pricing AND c.symbol = i.symbol AND c.close IS NOT NULL
    ORDER BY c.session_date DESC LIMIT 1
  ) q ON TRUE
  CROSS JOIN LATERAL (
    SELECT COALESCE(q.close, CASE WHEN i.valuation_date IS NOT NULL THEN i.current_price END) AS price
  ) valuation`;
const holdings = `SELECT i.*, ${dates}, a.name AS account_name, a.is_archived AS account_archived,
  q.close::text AS automatic_price, TO_CHAR(q.session_date, 'YYYY-MM-DD') AS automatic_price_date,
  (${staleQuote}) IS TRUE AS automatic_price_stale,
  ROUND(${marketValue}, 2)::text AS market_value, ROUND(${costBasis}, 2)::text AS cost_basis,
  ROUND(${gainLoss}, 2)::text AS gain_loss, (${stale}) IS TRUE AS valuation_stale
  FROM investments i LEFT JOIN financial_accounts a ON i.financial_account_id = a.id AND i.user_id = a.user_id
  ${effectivePricing}`;

router.use(authenticate);
router.get('/', [
  query('type').optional().isString().bail().isIn(types),
  query('limit').optional().isInt({ min: 1, max: 1000 }),
  query('offset').optional().isInt({ min: 0 }),
], validate, async (req: AuthRequest, res) => {
  try {
    const { type = null, limit = 100, offset = 0 } = req.query;
    const result = await pool.query(`${holdings} WHERE i.user_id = $1 AND ($3::text IS NULL OR i.type = $3)
      ORDER BY i.purchase_date DESC, i.created_at DESC, i.id LIMIT $4 OFFSET $5`, [req.userId, marketDate(), type, limit, offset]);
    res.json(result.rows);
  } catch (error) {
    console.error('Get investments error:', error);
    res.status(500).json({ error: 'Failed to fetch investments' });
  }
});

router.get('/summary', async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`SELECT i.currency, COUNT(*)::int AS total_investments,
      ROUND(SUM(${marketValue}), 2)::text AS market_value, ROUND(SUM(${costBasis}), 2)::text AS cost_basis,
      CASE WHEN COUNT(${gainLoss}) = COUNT(*) THEN ROUND(SUM(${gainLoss}), 2)::text END AS gain_loss,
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

router.get('/:id', param('id').isUUID(), validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`${holdings} WHERE i.user_id = $1 AND i.id = $3`, [req.userId, marketDate(), req.params.id]);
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
      type: string; symbol: string | null; automatic_pricing: boolean;
    }>(`SELECT financial_account_id, currency, current_price, type, symbol, automatic_pricing, TO_CHAR(valuation_date, 'YYYY-MM-DD') AS valuation_date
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

    if (changes.automatic_pricing ?? previous?.automatic_pricing) {
      const type = changes.type ?? previous?.type;
      const enteredSymbol = changes.symbol === undefined ? previous?.symbol : changes.symbol;
      const symbol = typeof enteredSymbol === 'string' ? enteredSymbol.trim().toUpperCase() : '';
      if (currency !== 'USD' || (type !== 'stock' && type !== 'etf') || !usTicker.test(symbol)) {
        return await reject(400, 'Automatic prices require a U.S.-listed stock or ETF ticker and a USD holding');
      }
      if (!previous?.automatic_pricing && !massiveKey()) return await reject(503, 'Automatic price provider is not configured');
      changes.symbol = symbol;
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
