import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
const transactionTypes = ['income', 'expense', 'transfer'];

// Get all transactions
router.get(
  '/',
  authenticate,
  [
    query('type').optional().isIn(transactionTypes),
    query('category').optional().isString(),
    query('account').optional().isIn(['checking', 'savings', 'credit_card', 'cash', 'other']),
    query('account_id').optional().isString().bail().isUUID(),
    query('search').optional().isString().bail().trim().isLength({ max: 200 }),
    query('view').optional().isString().bail().isIn(['page', 'export']),
    query('is_recurring').optional().isBoolean(),
    ...['start_date', 'end_date'].map(field => query(field).optional().isString().bail()
      .custom((value, { req }) => !req.query?.view || isCalendarDate(value)).bail().isISO8601()),
    query('limit').optional().isInt({ min: 1, max: 1000 }),
    query('offset').optional().isInt({ min: 0 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { type, category, account, account_id, search, view, is_recurring, start_date, end_date, limit = 100, offset = 0 } = req.query;
      if (view && typeof start_date === 'string' && typeof end_date === 'string' && start_date > end_date) {
        return res.status(400).json({ error: 'Start date must be on or before end date.' });
      }

      const params: unknown[] = [req.userId];
      const bind = (value: unknown) => `$${params.push(value)}`;
      const filters = ['user_id = $1'];
      if (type) filters.push(`type = ${bind(type)}`);
      if (category) filters.push(`category = ${bind(category)}`);
      if (account) filters.push(`account = ${bind(account)}`);
      if (account_id) {
        const id = bind(account_id);
        filters.push(`(financial_account_id = ${id} OR destination_account_id = ${id})`);
      }
      if (search) filters.push(`strpos(lower(description), lower(${bind(search)})) > 0`);

      if (is_recurring === 'true') {
        filters.push('is_recurring = true');
      } else if (is_recurring === 'false') {
        filters.push('is_recurring = false');
      }

      if (typeof start_date === 'string') filters.push(`transaction_date >= ${bind(view ? start_date : new Date(start_date))}`);
      if (typeof end_date === 'string') filters.push(`transaction_date <= ${bind(view ? end_date : new Date(end_date))}`);

      const where = filters.join(' AND ');
      const order = 'transaction_date DESC, created_at DESC, id DESC';
      const pagination = view === 'export' ? '' : `LIMIT ${bind(limit)} OFFSET ${bind(offset)}`;
      const dateSelect = "TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS transaction_date";
      if (view === 'page') {
        const result = await pool.query(`
          SELECT t.*, ${dateSelect}, metadata.matching_total, metadata.categories
          FROM (
            SELECT (SELECT count(*) FROM transactions WHERE ${where}) AS matching_total,
              ARRAY(SELECT DISTINCT category FROM transactions WHERE user_id = $1 ORDER BY category) AS categories
          ) metadata
          LEFT JOIN LATERAL (
            SELECT * FROM transactions WHERE ${where} ORDER BY ${order} ${pagination}
          ) t ON true
          ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC`, params);
        const { matching_total, categories } = result.rows[0];
        const rows = result.rows.filter(row => row.id !== null).map(({ matching_total, categories, ...row }) => row);
        return res.json({ rows, total: Number(matching_total), categories });
      }
      const result = await pool.query(`
        SELECT t.*, ${dateSelect} FROM transactions t WHERE ${where}
        ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC ${pagination}`, params);
      return res.json(result.rows);
    } catch (error: any) {
      console.error('Get transactions error:', error);
      res.status(500).json({ error: 'Failed to fetch transactions' });
    }
  }
);

// Get transaction summary (income, expenses, net)
router.get('/summary', authenticate, [
  query('start_date').optional().isISO8601().toDate(),
  query('end_date').optional().isISO8601().toDate(),
], async (req: AuthRequest, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { start_date, end_date } = req.query;

    let query = `
      SELECT 
        type,
        COALESCE(SUM(amount), 0) as total,
        COUNT(*) as count
      FROM transactions
      WHERE user_id = $1 AND type IN ('income', 'expense') AND currency = 'USD'
    `;
    const params: any[] = [req.userId];
    let paramIndex = 2;

    if (start_date) {
      query += ` AND transaction_date >= $${paramIndex}`;
      params.push(start_date);
      paramIndex++;
    }

    if (end_date) {
      query += ` AND transaction_date <= $${paramIndex}`;
      params.push(end_date);
      paramIndex++;
    }

    query += ' GROUP BY type';

    const result = await pool.query(query, params);
    
    const income = result.rows.find((r: any) => r.type === 'income') || { total: '0', count: '0' };
    const expense = result.rows.find((r: any) => r.type === 'expense') || { total: '0', count: '0' };
    const net = parseFloat(income.total) - parseFloat(expense.total);

    res.json({
      income: parseFloat(income.total),
      expense: parseFloat(expense.total),
      net,
      income_count: parseInt(income.count, 10),
      expense_count: parseInt(expense.count, 10),
    });
  } catch (error: any) {
    console.error('Get transaction summary error:', error);
    res.status(500).json({ error: 'Failed to fetch transaction summary' });
  }
});

// Get single transaction
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT * FROM transactions WHERE id = $1 AND user_id = $2',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Transaction not found' });
    }
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get transaction error:', error);
    res.status(500).json({ error: 'Failed to fetch transaction' });
  }
});

const transactionFields = [
  'type', 'amount', 'category', 'description', 'transaction_date', 'payment_method', 'tags',
  'is_recurring', 'frequency', 'account', 'financial_account_id', 'destination_account_id', 'currency',
] as const;
type TransactionField = typeof transactionFields[number];
type TransactionData = Partial<Record<TransactionField, string | number | boolean | string[] | null>>;

const transactionValidators = [
  body('category').optional().isString().trim().isLength({ max: 100 }),
  body('description').optional().isString(),
  body('transaction_date').optional().isString().isISO8601({ strict: true }).bail()
    .custom((value: string) => isCalendarDate(value.slice(0, 10)))
    .bail().customSanitizer((value: string) => value.slice(0, 10)),
  body('payment_method').optional().isString().isLength({ max: 50 }),
  body('tags').optional().isArray(),
  body('tags.*').isString(),
  body('is_recurring').optional().custom(value => typeof value === 'boolean' || typeof value === 'string').bail().isBoolean().toBoolean(),
  body('frequency').optional({ values: 'null' }).isString().isIn(['', 'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly']),
  body('account').optional({ values: 'null' }).isString().isIn(['', 'checking', 'savings', 'credit_card', 'cash', 'other']),
  body(['financial_account_id', 'destination_account_id']).optional({ values: 'null' }).isString().bail().isUUID().toLowerCase(),
];
const transactionAmount = () => body('amount')
  .custom(value => typeof value === 'string' || typeof value === 'number').bail()
  .isFloat({ min: 0.01, max: 9999999999.99 });

const saveTransaction = async (req: AuthRequest, res: express.Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: 'Check the transaction fields and try again', errors: errors.array() });
  const input: TransactionData = {};
  for (const field of transactionFields) {
    if (field !== 'currency' && req.body[field] !== undefined) input[field] = req.body[field];
  }
  if (Object.keys(input).length === 0) return res.status(400).json({ error: 'No fields to update' });

  const id = req.params.id;
  const userId = req.userId;
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const reject = async (status: number, error: string) => {
      await client?.query('ROLLBACK');
      return res.status(status).json({ error });
    };

    let existing: TransactionData | undefined;
    if (id) {
      const { rows } = await client.query<TransactionData>(
        `SELECT transactions.*, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date
         FROM transactions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [id, userId]
      );
      existing = rows[0];
      if (!existing) return await reject(404, 'Transaction not found');
    }

    const data = { ...existing, ...input };
    const transfer = data.type === 'transfer';
    const source = data.financial_account_id;
    const destination = transfer ? data.destination_account_id : input.destination_account_id;
    if (transfer && (!source || !destination || source === destination)) {
      return await reject(400, 'Choose two different accounts for the transfer');
    }
    if (!transfer && (destination || !data.category || (existing?.type === 'transfer' && !input.category))) {
      return await reject(400, destination ? 'Only transfers can have a destination account' : 'Enter a category');
    }
    if (source && !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(String(data.amount))) {
      return await reject(400, 'Enter an amount with at most 10 whole digits and 2 decimal places');
    }

    let currency = 'USD';
    if (source) {
      const { rows } = await client.query<{ id: string; currency: string; is_archived: boolean }>(
        `SELECT id, currency, is_archived FROM financial_accounts
         WHERE user_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR SHARE`,
        [userId, destination ? [source, destination] : [source]]
      );
      const from = rows.find(account => account.id === source);
      const to = destination ? rows.find(account => account.id === destination) : undefined;
      if (!from || (from.is_archived && existing?.financial_account_id !== source)
        || (destination && (!to || (to.is_archived && existing?.destination_account_id !== destination)))) {
        return await reject(400, 'Choose accounts you own that are not archived');
      }
      if (to && from.currency !== to.currency) return await reject(400, 'Transfer accounts must use the same currency');
      currency = from.currency;
    }
    if (existing && existing.currency !== currency) {
      return await reject(400, 'An existing transaction cannot be switched to another currency');
    }

    const values = [
      data.type, data.amount, transfer ? 'Transfer' : data.category, data.description || null,
      data.transaction_date ?? new Date().toISOString().slice(0, 10), transfer ? null : data.payment_method || null,
      data.tags ?? [], transfer ? false : data.is_recurring ?? false,
      transfer ? null : data.frequency || null, transfer ? null : data.account || null,
      source ?? null, destination ?? null, currency,
    ];
    const placeholders = transactionFields.map((_, index) => `$${index + 1}`);
    const result = id
      ? await client.query(
        `UPDATE transactions SET ${transactionFields.map((column, i) => `${column} = ${placeholders[i]}`).join(', ')},
         updated_at = CURRENT_TIMESTAMP WHERE id = $14 AND user_id = $15 RETURNING *`,
        [...values, id, userId]
      )
      : await client.query(
        `INSERT INTO transactions (${transactionFields.join(', ')}, user_id) VALUES (${placeholders.join(', ')}, $14) RETURNING *`,
        [...values, userId]
      );
    await client.query('COMMIT');
    return res.status(id ? 200 : 201).json(result.rows[0]);
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Transaction rollback failed:', rollbackError); }
    }
    console.error('Save transaction error:', error);
    return res.status(500).json({ error: 'Failed to save transaction' });
  } finally {
    client?.release();
  }
};

router.post('/', authenticate, [
  body('type').isString().isIn(transactionTypes),
  transactionAmount(),
  ...transactionValidators,
], saveTransaction);

router.put('/:id', authenticate, [
  param('id').isUUID(),
  body('type').optional().isString().isIn(transactionTypes),
  transactionAmount().optional(),
  ...transactionValidators,
], saveTransaction);

// Delete transaction
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM transactions WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Transaction not found' });
    }
    res.json({ message: 'Transaction deleted successfully' });
  } catch (error: any) {
    console.error('Delete transaction error:', error);
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
});

export default router;
