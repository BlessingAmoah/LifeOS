import express, { type NextFunction, type Response } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import { budgetPeriodBounds } from '../utils/budgetBalances';
import { BudgetRowConflict, deleteSharedCategory, deleteTrackerRow, renameSharedCategory, renameTrackerRow, reusableRowScopes,
  sharedCategoryUsage, trackerRowUsage } from '../utils/budgetRowRename';
import { localDate, refreshTabAccountBalances } from '../utils/tabAccountBalances';
import { userTimeZone } from '../utils/quarterly';

const router = express.Router();
router.use(authenticate);
const scopes = ['planner', 'income', 'needs', 'wants', 'savings', 'investments', 'family', 'debt', 'tithe', 'car'];
const trackers = ['savings', 'investments', 'debt', 'tithe'];
const periods = ['weekly', 'monthly', 'quarterly', 'yearly'];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const validate = (req: AuthRequest, res: Response, next: NextFunction) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};
const text = (field: string, min: number, max: number) => body(field).isString().bail().trim().isLength({ min, max });
const amount = (value: unknown) => isDecimalAmount(value) && !value.startsWith('-') && value.split('.')[0].length <= 10;
const handler = (work: (req: AuthRequest, res: Response) => Promise<unknown>) =>
  async (req: AuthRequest, res: Response) => {
    try { await work(req, res); }
    catch (error) {
      if (error instanceof BudgetRowConflict) {
        res.status(409).json({ error: error.message });
      } else if ((error as { code?: string }).code === '23505') {
        res.status(409).json({ error: 'That name or target already exists.' });
      } else {
        console.error('Budget workspace request failed', (error as { code?: string }).code);
        res.status(500).json({ error: 'Could not update or load the Budget workspace.' });
      }
    }
  };

router.get('/views', handler(async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, categories FROM budget_workspace_views WHERE user_id = $1 ORDER BY lower(name), id', [req.userId]);
  res.json(rows);
}));
const viewFields = [
  text('name', 1, 60), body('categories').isArray({ min: 1, max: 50 }),
  body('categories.*').isString().bail().trim().isLength({ min: 1, max: 110 }).matches(/^(income|expense):\S/),
];
const categories = (req: AuthRequest) => [...new Set<string>(req.body.categories.map((value: string) => value.toLowerCase()))];
router.post('/views', viewFields, validate, handler(async (req, res) => {
  const { rows: [row] } = await pool.query(`INSERT INTO budget_workspace_views (user_id, name, categories)
    VALUES ($1, $2, $3) RETURNING id, name, categories`, [req.userId, req.body.name, categories(req)]);
  res.status(201).json(row);
}));
router.put('/views/:id', param('id').isUUID(), viewFields, validate, handler(async (req, res) => {
  const { rows: [row] } = await pool.query(`UPDATE budget_workspace_views SET name = $3, categories = $4
    WHERE user_id = $1 AND id = $2 RETURNING id, name, categories`, [req.userId, req.params.id, req.body.name, categories(req)]);
  if (!row) return res.sendStatus(404);
  res.json(row);
}));
router.delete('/views/:id', param('id').isUUID(), validate, handler(async (req, res) => {
  const result = await pool.query(`WITH removed AS (DELETE FROM budget_workspace_views WHERE user_id = $1 AND id = $2 RETURNING id),
    cleared AS (DELETE FROM budget_workspace_columns WHERE user_id = $1 AND scope IN (SELECT id::text FROM removed)),
    unhidden AS (DELETE FROM budget_workspace_hidden_rows WHERE user_id = $1 AND scope IN (SELECT id::text FROM removed))
    SELECT id FROM removed`, [req.userId, req.params.id]);
  res.sendStatus(result.rowCount ? 204 : 404);
}));

const validScope = param('scope').custom(value => scopes.includes(value) || uuid.test(value));
const categoryScopes = ['income', 'needs', 'wants'];
const visibleRowScope = param('scope').custom(value => categoryScopes.includes(value) || reusableRowScopes.includes(value) || uuid.test(value));
router.get('/hidden-rows/:scope', visibleRowScope, validate, handler(async (req, res) => {
  const { rows } = await pool.query(`SELECT row_key, label FROM budget_workspace_hidden_rows
    WHERE user_id = $1 AND scope = $2 ORDER BY lower(label), row_key`, [req.userId, req.params.scope]);
  res.json(rows);
}));
router.put('/hidden-rows/:scope', visibleRowScope, text('row_key', 1, 240), text('label', 1, 210),
  body('hidden').isBoolean({ strict: true }), validate, handler(async (req, res) => {
    const scope = String(req.params.scope);
    const { row_key, label, hidden } = req.body;
    if (hidden) {
      const result = await pool.query(`INSERT INTO budget_workspace_hidden_rows (user_id, scope, row_key, label)
        SELECT $1, $2, $3, $4 WHERE $5 OR EXISTS (SELECT 1 FROM budget_workspace_views WHERE user_id = $1 AND id::text = $2)
        ON CONFLICT (user_id, scope, row_key) DO UPDATE SET label = EXCLUDED.label`,
      [req.userId, scope, row_key, label, !uuid.test(scope)]);
      if (!result.rowCount) return res.sendStatus(404);
    } else {
      await pool.query('DELETE FROM budget_workspace_hidden_rows WHERE user_id = $1 AND scope = $2 AND row_key = $3',
        [req.userId, scope, row_key]);
    }
    res.sendStatus(204);
  }));
router.get('/category-renames', handler(async (req, res) => {
  const { rows } = await pool.query(`SELECT entry_type, original_key, category, category_key FROM budget_category_renames
    WHERE user_id = $1 ORDER BY entry_type, original_key`, [req.userId]);
  res.json(rows);
}));
router.put('/row-name', body('kind').isIn(['income', 'expense', ...reusableRowScopes]),
  text('category', 1, 100), text('name', 1, 100),
  body('account').if(body('kind').isIn(reusableRowScopes)).isString().bail().trim().isLength({ max: 100 }),
  body('new_account').optional().isString().bail().trim().isLength({ max: 100 })
    .custom((_, { req }) => req.body.kind === 'savings' || req.body.kind === 'investments'), validate,
  handler(async (req, res) => {
    const user = req.userId!;
    const { kind, category, account, name, new_account: newAccount } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`budget-row-rename:${user}`]);
      let exists = true;
      if (kind === 'income' || kind === 'expense') await renameSharedCategory(client, user, kind, category, name);
      else exists = await renameTrackerRow(client, user, kind, category, account, name, newAccount);
      await client.query('COMMIT');
      res.sendStatus(exists ? 204 : 404);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }));

router.get('/columns/:scope', validScope, validate, handler(async (req, res) => {
  const { rows } = await pool.query(`SELECT c.id, c.name,
    COALESCE(jsonb_object_agg(v.row_key, v.value) FILTER (WHERE v.row_key IS NOT NULL), '{}'::jsonb) AS values
    FROM budget_workspace_columns c LEFT JOIN budget_workspace_cells v ON v.column_id = c.id
    WHERE c.user_id = $1 AND c.scope = $2 GROUP BY c.id, c.name ORDER BY lower(c.name), c.id`, [req.userId, req.params.scope]);
  res.json(rows);
}));
router.post('/columns/:scope', validScope, text('name', 1, 40), validate, handler(async (req, res) => {
  const { rows: [row] } = await pool.query(`INSERT INTO budget_workspace_columns (user_id, scope, name)
    SELECT $1, $2, $3 WHERE $4 OR EXISTS (SELECT 1 FROM budget_workspace_views WHERE user_id = $1 AND id::text = $2)
    RETURNING id, name`, [req.userId, req.params.scope, req.body.name, scopes.includes(String(req.params.scope))]);
  if (!row) return res.sendStatus(404);
  res.status(201).json({ ...row, values: {} });
}));
router.put('/cells/:id', param('id').isUUID(), text('row_key', 1, 240), text('value', 0, 300), validate, handler(async (req, res) => {
  const { row_key, value } = req.body;
  const result = await pool.query(`WITH owned AS (SELECT id FROM budget_workspace_columns WHERE id = $2 AND user_id = $1),
    cleared AS (DELETE FROM budget_workspace_cells WHERE column_id IN (SELECT id FROM owned) AND row_key = $3 AND $4 = ''),
    saved AS (INSERT INTO budget_workspace_cells (column_id, row_key, value)
      SELECT id, $3, $4 FROM owned WHERE $4 <> '' ON CONFLICT (column_id, row_key) DO UPDATE SET value = EXCLUDED.value)
    SELECT id FROM owned`, [req.userId, req.params.id, row_key, value]);
  res.sendStatus(result.rowCount ? 204 : 404);
}));
router.delete('/columns/:id', param('id').isUUID(), validate, handler(async (req, res) => {
  const result = await pool.query('DELETE FROM budget_workspace_columns WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
  res.sendStatus(result.rowCount ? 204 : 404);
}));

const trackerParam = param('tracker').isIn(trackers);
const reusableTracker = param('tracker').isIn(['savings', 'investments', 'debt']);
router.get('/rows/:tracker', reusableTracker, validate, handler(async (req, res) => {
  if (req.params.tracker !== 'investments') await refreshTabAccountBalances(req.userId);
  const { rows } = await pool.query(`SELECT DISTINCT ON (lower(r.category), lower(r.account)) r.category, r.account,
      a.id AS financial_account_id, a.name AS financial_account_name
    FROM budget_workspace_rows r
    LEFT JOIN financial_accounts a ON a.id = r.financial_account_id AND a.user_id = r.user_id
    WHERE r.user_id = $1 AND r.tracker = $2
    ORDER BY lower(r.category), lower(r.account), a.id NULLS LAST`, [req.userId, req.params.tracker]);
  res.json(rows);
}));
const linkableTypes: Record<string, string[]> = { savings: ['savings'], debt: ['loan', 'credit_card'] };
router.put('/rows/:tracker/account', param('tracker').isIn(Object.keys(linkableTypes)), text('category', 1, 100),
  body('account').isString().bail().trim().isLength({ max: 100 }),
  body('financial_account_id').custom(value => value === null || (typeof value === 'string' && uuid.test(value))),
  body('create').optional().isBoolean({ strict: true }), validate,
  handler(async (req, res) => {
    const tracker = String(req.params.tracker);
    const { category, account, financial_account_id: accountId, create } = req.body;
    const rowAccount = tracker === 'debt' ? category : account;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (accountId) {
        const { rowCount } = await client.query(`UPDATE financial_accounts SET manual_balance = false
          WHERE id = $1 AND user_id = $2 AND NOT is_archived AND account_type = ANY($3::text[])
          AND (account_type <> 'savings' OR NOT is_retirement)`, [accountId, req.userId, linkableTypes[tracker]]);
        if (!rowCount) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Choose an active matching account.' });
        }
      }
      if (create) {
        await client.query(`INSERT INTO budget_workspace_rows (user_id, tracker, category, account)
          VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [req.userId, tracker, category, rowAccount]);
      }
      const result = await client.query(`UPDATE budget_workspace_rows SET financial_account_id = $5, account_link_chosen = true
        WHERE user_id = $1 AND tracker = $2 AND lower(category) = lower($3) AND lower(account) = lower($4)`,
      [req.userId, tracker, category, rowAccount, accountId]);
      if (!result.rowCount) {
        await client.query('ROLLBACK');
        return res.sendStatus(404);
      }
      await refreshTabAccountBalances(req.userId, client);
      await client.query('COMMIT');
      res.sendStatus(204);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }));
const rowIdentity = [text('category', 1, 100), body('account').isString().bail().trim().isLength({ max: 100 })];
router.post('/rows/:tracker/usage', reusableTracker, ...rowIdentity, validate, handler(async (req, res) => {
  res.json(await trackerRowUsage(pool, req.userId!, String(req.params.tracker), req.body.category, req.body.account));
}));
router.delete('/rows/:tracker', reusableTracker, ...rowIdentity, validate, handler(async (req, res) => {
  const tracker = String(req.params.tracker);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const removed = await deleteTrackerRow(client, req.userId!, tracker, req.body.category, req.body.account);
    if (removed && tracker !== 'investments') await refreshTabAccountBalances(req.userId, client);
    await client.query('COMMIT');
    res.sendStatus(removed ? 204 : 404);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));
const categoryIdentity = [body('kind').isIn(['income', 'expense']), text('category', 1, 100)];
router.post('/categories/usage', ...categoryIdentity, validate, handler(async (req, res) => {
  res.json(await sharedCategoryUsage(pool, req.userId!, req.body.kind, req.body.category));
}));
router.delete('/categories', ...categoryIdentity, validate, handler(async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`budget-row-rename:${req.userId}`]);
    const removed = await deleteSharedCategory(client, req.userId!, req.body.kind, req.body.category);
    await client.query('COMMIT');
    res.sendStatus(removed ? 204 : 404);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));
router.get('/debt-balances', query('currency').isIn(financialCurrencies), query('as_of').custom(isCalendarDate), validate,
  handler(async (req, res) => {
    const today = localDate(await userTimeZone(req.userId));
    const asOf = String(req.query.as_of) < today ? String(req.query.as_of) : today;
    const { rows } = await pool.query(`SELECT DISTINCT ON (lower(e.category)) e.category, e.balance::text AS balance,
        e.entry_on::text AS date
      FROM budget_workspace_entries e
      WHERE e.user_id = $1 AND e.tracker = 'debt' AND e.currency = $2 AND e.balance IS NOT NULL AND e.entry_on <= $3::date
      ORDER BY lower(e.category), e.entry_on DESC, e.id DESC`, [req.userId, req.query.currency, asOf]);
    res.set('Cache-Control', 'no-store').json(rows);
  }));
router.post('/rows/:tracker', reusableTracker, body('rows').isArray({ min: 1, max: 100 }),
  text('rows.*.category', 1, 100), text('rows.*.account', 0, 100), validate, handler(async (req, res) => {
    const names = req.body.rows.map(({ category, account }: { category: string; account: string }) =>
      req.params.tracker === 'debt' ? { category, account: category } : { category, account });
    await pool.query(`INSERT INTO budget_workspace_rows (user_id, tracker, category, account)
      SELECT $1, $2, category, account FROM jsonb_to_recordset($3::jsonb) AS row(category text, account text)
      ON CONFLICT DO NOTHING`, [req.userId, req.params.tracker, JSON.stringify(names)]);
    res.sendStatus(204);
  }));
const fields = `id, tracker, kind, period, entry_on::text AS date, currency, category, account, amount::text, balance::text, paid`;
router.get('/entries/:tracker', trackerParam, query('currency').isIn(financialCurrencies),
  query('from').custom(isCalendarDate), query('to').custom(isCalendarDate).custom((to, { req }) =>
    typeof req.query?.from === 'string' && to >= req.query.from
      && Date.parse(to) - Date.parse(req.query.from) <= 366 * 86400000), validate, handler(async (req, res) => {
    const { rows } = await pool.query(`SELECT ${fields} FROM budget_workspace_entries
      WHERE user_id = $1 AND tracker = $2 AND currency = $3 AND entry_on BETWEEN $4 AND $5
      ORDER BY entry_on, category, id`, [req.userId, req.params.tracker, req.query.currency, req.query.from, req.query.to]);
    res.json(rows);
  }));
const entryFields = [
  body('date').custom(isCalendarDate), body('currency').isIn(financialCurrencies),
  text('category', 1, 100), text('account', 0, 100), body('amount').custom(amount),
  body('kind').isIn(['target', 'contribution', 'withdrawal', 'payment']).bail().custom((kind, { req }) =>
    (req.params?.tracker === 'savings' || req.params?.tracker === 'investments') ? kind !== 'payment' : kind === 'payment'),
  body('period').custom((period, { req }) => req.body.kind === 'target' ? periods.includes(period) : period === null),
  body('balance').custom((balance, { req }) => balance === null || (req.params?.tracker === 'debt' && amount(balance))),
  body('paid').custom((paid, { req }) => paid === true || (paid === false && req.params?.tracker === 'tithe')),
  body('account').custom((account, { req }) => req.params?.tracker !== 'debt' || Boolean(account)),
];
const saveEntry = handler(async (req, res) => {
  const { date, currency, period, kind, category, account, amount: value, balance, paid, capture_id } = req.body;
  const args = [req.userId, date, currency, period, req.params.tracker, kind, category, account, value, balance, paid];
  const entryDate = 'CASE WHEN $4::text IS NULL THEN $2::date ELSE (SELECT start_date FROM bounds) END';
  const save = req.params.id ? `UPDATE budget_workspace_entries SET
      entry_on = ${entryDate}, currency = $3, period = $4, kind = $6, category = $7, account = $8, amount = $9, balance = $10, paid = $11
      WHERE user_id = $1 AND tracker = $5 AND id = $12 RETURNING *` : `INSERT INTO budget_workspace_entries
      (user_id, entry_on, currency, period, tracker, kind, category, account, amount, balance, paid, id)
      VALUES ($1, ${entryDate}, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12::uuid, gen_random_uuid()))
      ON CONFLICT (id) DO NOTHING RETURNING *`;
  const { rows: [saved] } = await pool.query(`WITH bounds AS (${budgetPeriodBounds}), saved AS (${save}), named AS (
      INSERT INTO budget_workspace_rows (user_id, tracker, category, account)
      SELECT user_id, tracker, category, account FROM saved WHERE tracker IN ('savings', 'investments', 'debt')
      ON CONFLICT DO NOTHING
    ) SELECT ${fields} FROM saved`, [...args, req.params.id ?? capture_id ?? null]);
  const row = saved ?? (capture_id && !req.params.id ? (await pool.query(
    `SELECT ${fields} FROM budget_workspace_entries WHERE user_id = $1 AND tracker = $2 AND id = $3`,
    [req.userId, req.params.tracker, capture_id],
  )).rows[0] : undefined);
  if (!row) return res.sendStatus(404);
  if (req.params.tracker === 'savings' || req.params.tracker === 'debt') await refreshTabAccountBalances(req.userId);
  res.status(req.params.id || !saved ? 200 : 201).json(row);
});
router.put('/targets/:tracker', param('tracker').isIn(['savings', 'investments']), body('currency').isIn(financialCurrencies),
  text('category', 1, 100), text('account', 0, 100),
  body('months').isArray({ min: 1, max: 12 }).bail()
    .custom((months: { month?: unknown }[]) => new Set(months.map(item => item?.month)).size === months.length),
  body('months.*.month').custom(value => typeof value === 'string' && isCalendarDate(value) && value.endsWith('-01')),
  body('months.*.amount').custom(value => value === null || amount(value)), validate, handler(async (req, res) => {
    const { currency, category, account, months } = req.body as {
      currency: string; category: string; account: string; months: { month: string; amount: string | null }[];
    };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const { month, amount: planned } of months) {
        const match = [req.userId, req.params.tracker, currency, category, account, month];
        const { rows } = await client.query<{ id: string }>(`SELECT id FROM budget_workspace_entries
          WHERE user_id = $1 AND tracker = $2 AND currency = $3 AND lower(btrim(category)) = lower(btrim($4))
            AND lower(btrim(account)) = lower(btrim($5)) AND kind = 'target' AND period = 'monthly' AND entry_on = $6::date
          ORDER BY id FOR UPDATE`, match);
        const [keep, ...extra] = planned === null ? [undefined, ...rows] : rows;
        if (extra.length) await client.query(`WITH removed AS (
            DELETE FROM budget_workspace_entries WHERE user_id = $1 AND id = ANY($2::uuid[]) RETURNING id
          ) DELETE FROM budget_workspace_cells v USING budget_workspace_columns c, removed
          WHERE c.id = v.column_id AND c.user_id = $1 AND c.scope = $3 AND v.row_key = removed.id::text`,
        [req.userId, extra.map(row => row.id), req.params.tracker]);
        if (planned === null) continue;
        if (keep) await client.query('UPDATE budget_workspace_entries SET amount = $3 WHERE user_id = $1 AND id = $2',
          [req.userId, keep.id, planned]);
        else await client.query(`INSERT INTO budget_workspace_entries
            (user_id, entry_on, currency, period, tracker, kind, category, account, amount, balance, paid)
          VALUES ($1, $6::date, $3, 'monthly', $2, 'target', $4, $5, $7, NULL, true)`, [...match, planned]);
      }
      if (months.some(item => item.amount !== null)) await client.query(`INSERT INTO budget_workspace_rows
        (user_id, tracker, category, account) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [req.userId, req.params.tracker, category, account]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    if (req.params.tracker === 'savings') await refreshTabAccountBalances(req.userId);
    res.sendStatus(204);
  }));
router.post('/entries/:tracker', trackerParam, body('capture_id').optional().isUUID(), entryFields, validate, saveEntry);
router.put('/entries/:tracker/:id', trackerParam, param('id').isUUID(), entryFields, validate, saveEntry);
router.delete('/entries/:tracker/:id', trackerParam, param('id').isUUID(), validate, handler(async (req, res) => {
  const result = await pool.query(`WITH removed AS (
    DELETE FROM budget_workspace_entries WHERE user_id = $1 AND tracker = $2 AND id = $3 RETURNING id
  ), cleared AS (
    DELETE FROM budget_workspace_cells v USING budget_workspace_columns c, removed
    WHERE c.id = v.column_id AND c.user_id = $1 AND c.scope = $2 AND v.row_key = removed.id::text
  ) SELECT id FROM removed`, [req.userId, req.params.tracker, req.params.id]);
  if (result.rowCount && (req.params.tracker === 'savings' || req.params.tracker === 'debt')) await refreshTabAccountBalances(req.userId);
  res.sendStatus(result.rowCount ? 204 : 404);
}));

export default router;
