import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import { receiptKindSql } from '../utils/receiptRouting';
import { loadTransactionCategoryMatcher, uncategorizedSql, type CategoryTitle } from '../utils/transactionCategoryMatching';
import { userTimeZone } from '../utils/quarterly';
import { localDate } from '../utils/tabAccountBalances';

const router = express.Router();
const transactionTypes = ['income', 'expense', 'transfer'];
const categoryKind = 'COALESCE(allocation_kind, type)';
const categoryKey = `finance_category_alias_key(${categoryKind}, category)`;
const categoryLabel = (alias: string) => `COALESCE((
  SELECT c.label FROM finance_custom_categories c WHERE c.user_id = ${alias}.user_id
    AND c.kind = COALESCE(${alias}.allocation_kind, ${alias}.type)
    AND c.category_key = finance_category_alias_key(c.kind, ${alias}.category)
), finance_category_label(COALESCE(${alias}.allocation_kind, ${alias}.type), ${alias}.category))`;

// Get all transactions
router.get(
  '/',
  authenticate,
  [
    query('type').optional().isIn([...transactionTypes, 'savings', 'investment']),
    query('scope').optional().isIn(['report']),
    query('category').optional().isString(),
    query('category_key').optional().isString().bail().isLength({ max: 100 }),
    query('currency').optional().isString().isIn(financialCurrencies),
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

      const { type, category, category_key, currency, account, account_id, search, view, scope, is_recurring, start_date, end_date, limit = 100, offset = 0 } = req.query;
      if (view && typeof start_date === 'string' && typeof end_date === 'string' && start_date > end_date) {
        return res.status(400).json({ error: 'Start date must be on or before end date.' });
      }

      const params: unknown[] = [req.userId];
      const bind = (value: unknown) => `$${params.push(value)}`;
      const filters = ['user_id = $1'];
      if (type) filters.push(`${categoryKind} = ${bind(type)}`);
      if (scope === 'report') filters.push("type IN ('income', 'expense') AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL");
      if (category) filters.push(`${categoryKey} = finance_category_alias_key(${categoryKind}, ${bind(category)})`);
      if (typeof category_key === 'string') filters.push(`${categoryKey} = finance_category_alias_key(${categoryKind}, ${bind(category_key)})`);
      if (currency) filters.push(`currency = ${bind(currency)}`);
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
          SELECT t.*, ${dateSelect}, ${categoryLabel('t')} AS category, stats.matching_total, metadata.categories, metadata.category_entries,
            EXISTS (SELECT 1 FROM transactions r WHERE r.user_id = t.user_id AND r.refund_of_id = t.id) AS has_refunds
          FROM (SELECT count(*) AS matching_total FROM transactions WHERE ${where}) stats
          CROSS JOIN (
            ${scope === 'report' ? "SELECT ARRAY[]::text[] AS categories, '[]'::json AS category_entries" : `
              SELECT COALESCE(array_agg(DISTINCT label ORDER BY label), ARRAY[]::text[]) AS categories,
                COALESCE(json_agg(json_build_object('kind', kind, 'label', label) ORDER BY label, kind), '[]'::json) AS category_entries
              FROM (
                SELECT ${categoryKind} AS kind, MIN(${categoryLabel('saved')}) AS label FROM transactions saved
                WHERE user_id = $1 GROUP BY ${categoryKind}, ${categoryKey}
              ) labels`}
          ) metadata
          LEFT JOIN LATERAL (
            SELECT * FROM transactions WHERE ${where} ORDER BY ${order} ${pagination}
          ) t ON true
          ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC`, params);
        const { matching_total, categories, category_entries } = result.rows[0];
        const rows = result.rows.filter(row => row.id !== null).map(({ matching_total, categories, category_entries, ...row }) => row);
        return res.json({ rows, total: Number(matching_total), categories, category_entries });
      }
      const result = await pool.query(`
        SELECT t.*, ${dateSelect}${view === 'export' ? `, ${categoryLabel('t')} AS category` : ''} FROM transactions t WHERE ${where}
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
  query('start_date').optional().isISO8601({ strict: true }),
  query('end_date').optional().isISO8601({ strict: true }),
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
        AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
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

router.get('/category-review', authenticate, async (req: AuthRequest, res) => {
  try {
    const [matcher, { rows }] = await Promise.all([
      loadTransactionCategoryMatcher(pool, req.userId),
      pool.query<CategoryTitle & { id: string; type: string; amount: string; transaction_date: string; account_name: string | null }>(`
        SELECT t.id, t.type, t.description, t.amount::text, t.currency, COALESCE(t.allocation_kind, t.type) AS kind,
          TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS transaction_date, t.financial_account_id AS account_id,
          COALESCE(a.name, t.account) AS account_name
        FROM transactions t LEFT JOIN financial_accounts a ON a.id = t.financial_account_id AND a.user_id = t.user_id
        WHERE t.user_id = $1 AND ${uncategorizedSql('t.category')}
        ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC`, [req.userId]),
    ]);
    return res.json(rows.map(row => ({ ...row, ...matcher(row) })));
  } catch (error) {
    console.error('Load transaction category review failed:', error instanceof Error ? error.name : 'Unknown error');
    return res.status(500).json({ error: 'Could not review uncategorized transactions.' });
  }
});

const categoryReviewBatch = [
  body('rows').isArray({ min: 1, max: 100 }),
  body('rows.*.id').isString().bail().isUUID().toLowerCase(),
  body('rows.*.category').isString().bail().trim().isLength({ min: 1, max: 100 })
    .custom(value => !/\0/.test(value) && value.replace(/\s+/g, ' ').trim().toLowerCase() !== 'uncategorized'),
];
const validCategoryBatch = (req: AuthRequest) =>
  validationResult(req).isEmpty() && new Set(req.body.rows.map((row: { id: string }) => row.id)).size === req.body.rows.length;

router.post('/category-review/apply', authenticate, categoryReviewBatch, async (req: AuthRequest, res) => {
  if (!validCategoryBatch(req)) return res.status(400).json({ error: 'Choose valid transactions and categories.' });
  try {
    const { rows } = await pool.query(`
      WITH choices AS (
        SELECT id, category FROM jsonb_to_recordset($2::jsonb) AS input(id uuid, category text)
      ), previous AS (
        SELECT t.id, t.category, c.category AS choice
        FROM transactions t JOIN choices c ON c.id = t.id
        WHERE t.user_id = $1 AND ${uncategorizedSql('t.category')}
        ORDER BY t.id FOR UPDATE OF t
      )
      UPDATE transactions t SET category = finance_category_label(COALESCE(t.allocation_kind, t.type), p.choice)
      FROM previous p WHERE t.user_id = $1 AND t.id = p.id
      RETURNING t.id, t.category, p.category AS previous_category, t.updated_at::text AS version`,
    [req.userId, JSON.stringify(req.body.rows)]);
    return res.json(rows);
  } catch (error) {
    console.error('Apply transaction category review failed:', error instanceof Error ? error.name : 'Unknown error');
    return res.status(500).json({ error: 'Could not apply the selected transaction categories.' });
  }
});

router.post('/category-review/undo', authenticate, [
  ...categoryReviewBatch,
  body('rows.*.previous_category').isString().bail().isLength({ max: 100 })
    .custom(value => !/\0/.test(value) && ['', 'uncategorized'].includes(value.trim().toLowerCase())),
  body('rows.*.version').isString().bail().isLength({ min: 1, max: 64 }),
], async (req: AuthRequest, res) => {
  if (!validCategoryBatch(req)) return res.status(400).json({ error: 'Choose a valid category update to undo.' });
  try {
    const { rows } = await pool.query<{ id: string }>(`
      UPDATE transactions t SET category = u.previous_category
      FROM jsonb_to_recordset($2::jsonb) AS u(id uuid, category text, previous_category text, version text)
      WHERE t.user_id = $1 AND t.id = u.id AND t.category = u.category AND t.updated_at::text = u.version
        AND ${uncategorizedSql('u.previous_category')}
      RETURNING t.id`, [req.userId, JSON.stringify(req.body.rows)]);
    return res.json(rows);
  } catch (error) {
    console.error('Undo transaction category review failed:', error instanceof Error ? error.name : 'Unknown error');
    return res.status(500).json({ error: 'Could not undo the last category update.' });
  }
});

// Get single transaction
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT t.*, ${categoryLabel('t')} AS category,
        EXISTS (SELECT 1 FROM transactions r WHERE r.user_id=t.user_id AND r.refund_of_id=t.id) AS has_refunds
       FROM transactions t WHERE t.id = $1 AND t.user_id = $2`,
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
  'is_recurring', 'frequency', 'account', 'financial_account_id', 'destination_account_id', 'currency', 'allocation_kind',
] as const;
type TransactionField = typeof transactionFields[number];
type TransactionData = Partial<Record<TransactionField, string | number | boolean | string[] | null>>;
type StoredTransaction = TransactionData & { refund_of_id: string | null };

const transactionValidators = [
  body('allocation_kind').optional({ values: 'null' }).isIn(['savings', 'investment']),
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
    const captureId = id ? undefined : req.body.capture_id;
    if (captureId) {
      if ((input.type !== 'expense' && input.type !== 'income') || req.body.receipt_draft_id)
        return await reject(400, 'Capture IDs apply only to standalone income and expenses.');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`expense-capture:${captureId}`]);
      const { rows: [prior] } = await client.query('SELECT * FROM transactions WHERE id = $1 AND user_id = $2', [captureId, userId]);
      if (prior) {
        await client.query('COMMIT');
        return res.status(200).json(prior);
      }
    }

    let existing: StoredTransaction | undefined;
    if (id) {
      const { rows } = await client.query<StoredTransaction>(
        `SELECT transactions.*, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date
         FROM transactions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [id, userId]
      );
      existing = rows[0];
      if (!existing) return await reject(404, 'Transaction not found');
      if (existing.refund_of_id) return await reject(409, 'Remove and re-record this refund to correct it.');
      const linked = await client.query('SELECT 1 FROM transactions WHERE user_id = $1 AND refund_of_id = $2 LIMIT 1', [userId, id]);
      if (linked.rowCount) return await reject(409, 'Remove linked refunds before editing the original purchase.');
      const duplicate = await client.query(`SELECT 1 FROM transactions WHERE user_id = $1
        AND (report_duplicate_of_id = $2 OR (id = $2 AND report_duplicate_of_id IS NOT NULL)) LIMIT 1`, [userId, id]);
      if (duplicate.rowCount) return await reject(409, 'Undo the reporting exclusion before editing either transaction.');
    }

    const data = { ...existing, ...input };
    const receiptDraftId = id ? undefined : req.body.receipt_draft_id;
    let draftCurrency: string | null = null;
    if (receiptDraftId) {
      if (data.type !== 'expense' || !data.transaction_date) return await reject(400, 'Confirm the expense type and purchase date.');
      const { rows: [draft] } = await client.query<{ currency: string | null; amount: string | null; receipt_date: string | null }>(`
        SELECT currency, amount, receipt_date::text FROM finance_receipt_drafts WHERE id = $1 AND user_id = $2
          AND transaction_id IS NULL AND archived_at IS NULL AND reminder_added_at IS NULL
          AND (${receiptKindSql()} = 'expense' OR (review_kind IS NULL AND gmail_kind IS NULL)) FOR UPDATE`, [receiptDraftId, userId]);
      if (!draft) return await reject(409, 'This receipt is not available to create a new expense.');
      if (req.body.keep_receipt_separate !== true && draft.amount && draft.currency && draft.receipt_date) {
        const match = await client.query(`SELECT 1 FROM transactions WHERE user_id = $1 AND type = 'expense'
          AND refund_of_id IS NULL AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
          AND amount = $2 AND currency = $3 AND transaction_date = $4 LIMIT 1`,
        [userId, draft.amount, draft.currency, draft.receipt_date]);
        if (match.rowCount) return await reject(409, 'Review the matching expense and choose whether to link it or keep the receipt separate.');
      }
      draftCurrency = draft.currency;
    }
    const transfer = data.type === 'transfer';
    if (data.allocation_kind && (data.type !== 'expense' || receiptDraftId)) {
      return await reject(400, 'Allocations must be standalone outflows.');
    }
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
    if (draftCurrency && draftCurrency !== currency) return await reject(400, 'Choose an account in the receipt currency.');

    const values = [
      data.type, data.amount, transfer ? 'Transfer' : data.category, data.description || null,
      data.transaction_date ?? localDate(await userTimeZone(userId)), transfer ? null : data.payment_method || null,
      data.tags ?? [], transfer ? false : data.is_recurring ?? false,
      transfer ? null : data.frequency || null, transfer ? null : data.account || null,
      source ?? null, destination ?? null, currency, data.allocation_kind ?? null,
    ];
    const placeholders = transactionFields.map((field, index) => `$${index + 1}${field === 'type' ? '::text' : ''}`);
    const result = id
      ? await client.query(
        `UPDATE transactions SET ${transactionFields.map((column, i) =>
          `${column} = ${column === 'category' ? 'finance_category_label(COALESCE($14, $1::text), $3)' : placeholders[i]}`).join(', ')},
         updated_at = CURRENT_TIMESTAMP WHERE id = $15 AND user_id = $16 RETURNING *`,
        [...values, id, userId]
      )
      : await client.query(
        `INSERT INTO transactions (${transactionFields.join(', ')}, user_id, id)
         VALUES (${placeholders.map((value, index) => index === 2 ? 'finance_category_label(COALESCE($14, $1::text), $3)' : value).join(', ')},
           $15, COALESCE($16::uuid, gen_random_uuid())) ON CONFLICT (id) DO NOTHING RETURNING *`,
        [...values, userId, captureId ?? null]
      );
    if (!result.rowCount) return await reject(409, 'This capture could not be saved. Close the form and try again.');
    if (receiptDraftId) {
      await client.query(`UPDATE finance_receipt_drafts SET transaction_id = $3, amount = $4, receipt_date = $5, currency = $6
        WHERE id = $1 AND user_id = $2`, [receiptDraftId, userId, result.rows[0].id, data.amount, data.transaction_date, currency]);
    }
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
  body('receipt_draft_id').optional().isUUID(),
  body('keep_receipt_separate').optional().custom(value => typeof value === 'boolean'),
  body('capture_id').optional().isUUID().toLowerCase(),
  transactionAmount(),
  ...transactionValidators,
], saveTransaction);

router.put('/:id', authenticate, [
  param('id').isUUID(),
  body('type').optional().isString().isIn(transactionTypes),
  transactionAmount().optional(),
  ...transactionValidators,
], saveTransaction);

const duplicateMatch = `
  d.user_id = $1 AND k.user_id = d.user_id AND d.id = $2 AND d.id <> k.id
  AND d.type = k.type AND d.type IN ('income', 'expense')
  AND d.allocation_kind IS NULL AND k.allocation_kind IS NULL
  AND d.amount = k.amount AND d.amount > 0 AND d.currency = k.currency
  AND d.transaction_date = k.transaction_date
  AND d.financial_account_id IS NOT DISTINCT FROM k.financial_account_id
  AND (d.financial_account_id IS NOT NULL OR (d.account IS NOT NULL AND d.account = k.account))
  AND d.refund_of_id IS NULL AND k.refund_of_id IS NULL
  AND d.report_duplicate_of_id IS NULL AND k.report_duplicate_of_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM transactions r WHERE r.user_id = d.user_id
    AND (r.refund_of_id = d.id OR r.report_duplicate_of_id = d.id))
  AND NOT (
    EXISTS (SELECT 1 FROM statement_bank_ids WHERE user_id = d.user_id AND transaction_id = d.id)
    AND EXISTS (SELECT 1 FROM statement_bank_ids WHERE user_id = k.user_id AND transaction_id = k.id)
  )`;

router.get('/:id/report-duplicates', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.sendStatus(400);
  try {
    const { rows } = await pool.query(`
      SELECT k.id, k.description, finance_category_label(k.type, k.category) AS category,
        k.amount::text, k.currency, k.transaction_date::text,
        EXISTS (SELECT 1 FROM statement_bank_ids WHERE user_id = k.user_id AND transaction_id = k.id) AS bank_identified
      FROM transactions d JOIN transactions k ON ${duplicateMatch}
      ORDER BY bank_identified DESC, k.created_at, k.id LIMIT 50`, [req.userId, req.params.id]);
    return res.set('Cache-Control', 'no-store').json(rows);
  } catch {
    return res.status(500).json({ error: 'Could not check for matching transactions.' });
  }
});

router.put('/:id/report-duplicate', authenticate, [
  param('id').isUUID(),
  body('keep_id').isString().bail().isUUID(),
  body('source_checked').custom(value => value === true),
], async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Confirm that your source shows just one transaction.' });
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const keys = [req.userId, req.params.id, req.body.keep_id];
    await client.query(`SELECT id FROM transactions WHERE user_id = $1 AND id IN ($2, $3) ORDER BY id FOR UPDATE`, keys);
    const { rowCount } = await client.query(`UPDATE transactions d SET report_duplicate_of_id = k.id
      FROM transactions k WHERE ${duplicateMatch} AND k.id = $3`, keys);
    await client.query('COMMIT');
    return rowCount ? res.sendStatus(204) : res.status(409).json({ error: 'These transactions are no longer eligible for exclusion.' });
  } catch {
    await client?.query('ROLLBACK').catch(() => undefined);
    return res.status(500).json({ error: 'Could not save the reporting exclusion.' });
  } finally {
    client?.release();
  }
});

router.delete('/:id/report-duplicate', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.sendStatus(400);
  try {
    const { rowCount } = await pool.query(`UPDATE transactions SET report_duplicate_of_id = NULL
      WHERE user_id = $1 AND id = $2 AND report_duplicate_of_id IS NOT NULL`, [req.userId, req.params.id]);
    return res.sendStatus(rowCount ? 204 : 404);
  } catch {
    return res.status(500).json({ error: 'Could not restore the transaction to reports.' });
  }
});

router.get('/:id/refunds', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid purchase ID.' });
  try {
    const { rows } = await pool.query(`
      SELECT t.*, TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS transaction_date,
        CASE WHEN t.id = $2 THEN (t.amount + COALESCE((
          SELECT SUM(r.amount) FROM transactions r WHERE r.user_id = $1 AND r.refund_of_id = $2
        ), 0))::text END AS remaining_refundable
      FROM transactions t WHERE t.user_id = $1 AND t.type = 'expense'
        AND t.allocation_kind IS NULL AND t.report_duplicate_of_id IS NULL
        AND ((t.id = $2 AND t.refund_of_id IS NULL) OR t.refund_of_id = $2)
      ORDER BY t.transaction_date DESC, t.id DESC`,
    [req.userId, req.params.id]);
    const purchase = rows.find(row => row.refund_of_id === null);
    if (!purchase) return res.status(404).json({ error: 'Expense not found.' });
    const { remaining_refundable, ...original } = purchase;
    const refunds = rows.filter(row => row.refund_of_id !== null).map(({ remaining_refundable, ...row }) => row);
    return res.json({ purchase: original, refunds, remaining_refundable });
  } catch (error) {
    console.error('Get expense refunds failed:', error);
    return res.status(500).json({ error: 'Could not load expense refunds.' });
  }
});

router.post('/:id/refunds', authenticate, [
  param('id').isUUID(),
  body('amount').custom(value => isDecimalAmount(value) && Number(value) > 0 && value.split('.')[0].length <= 10)
    .withMessage('Enter a positive refund amount with at most two decimal places.'),
  body('transaction_date').custom(async (value, { req }) => {
    if (!isCalendarDate(value) || value > localDate(await userTimeZone((req as AuthRequest).userId))) throw new Error('future');
  })
    .withMessage('Enter a valid posting date that is not in the future.'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const keys = [req.userId, req.params.id];
    const { rows: [purchase] } = await client.query<{ date: string }>(`
      SELECT TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date FROM transactions
      WHERE user_id = $1 AND id = $2 AND type = 'expense' AND refund_of_id IS NULL
        AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL FOR UPDATE`, keys);
    if (!purchase || req.body.transaction_date < purchase.date) {
      await client.query('ROLLBACK');
      return purchase ? res.status(400).json({ error: 'The refund date cannot be before the purchase date.' })
        : res.status(404).json({ error: 'Expense not found.' });
    }
    const result = await client.query(`
      INSERT INTO transactions (user_id, type, amount, category, description, transaction_date,
        account, financial_account_id, currency, refund_of_id)
      SELECT p.user_id, 'expense', -$3::numeric, p.category, p.description, $4::date,
        p.account, p.financial_account_id, p.currency, p.id
      FROM transactions p WHERE p.user_id = $1 AND p.id = $2 AND $3::numeric <= p.amount + COALESCE((
        SELECT SUM(r.amount) FROM transactions r WHERE r.user_id = $1 AND r.refund_of_id = $2
      ), 0) RETURNING id`, [...keys, req.body.amount, req.body.transaction_date]);
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'The refund exceeds the remaining refundable amount.' });
    }
    await client.query('COMMIT');
    return res.status(201).json(result.rows[0]);
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (rollbackError) { console.error('Refund rollback failed:', rollbackError); }
    }
    console.error('Record expense refund failed:', error);
    return res.status(500).json({ error: 'Could not record the refund.' });
  } finally {
    client?.release();
  }
});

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
    if (error?.code === '23503' && error.constraint === 'transactions_refund_purchase_fk') {
      return res.status(409).json({ error: 'Remove linked refunds before deleting the original purchase.' });
    }
    console.error('Delete transaction error:', error);
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
});

export default router;
