import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { getBudgetSpending } from '../utils/budgetSpending';
import { budgetPeriodBounds, getBudgetBalances } from '../utils/budgetBalances';
import { financialCurrencies, isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import budgetReports from './budgetReports';
import budgetWorkspace from './budgetWorkspace';
import { userTimeZone } from '../utils/quarterly';
import { localDate } from '../utils/tabAccountBalances';

const router = express.Router();
router.use('/report', budgetReports);
router.use('/workspace', budgetWorkspace);
const budgetPeriods = ['weekly', 'monthly', 'quarterly', 'yearly'];
const budgetDate = (field: 'start_date' | 'end_date') => body(field)
  .isString().isISO8601({ strict: true }).bail()
  .custom((value: string) => isCalendarDate(value.slice(0, 10))).bail()
  .customSanitizer((value: string) => value.slice(0, 10));

// Get all budgets
router.get(
  '/',
  authenticate,
  [
    query('period').optional().isString().isIn(budgetPeriods),
    query('active').optional().isBoolean(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { period, active } = req.query;

      let query = 'SELECT * FROM budgets WHERE user_id = $1';
      const params: any[] = [req.userId];
      let paramIndex = 2;

      if (period) {
        query += ` AND period = $${paramIndex}`;
        params.push(period);
        paramIndex++;
      }

      if (active === 'true') {
        const today = new Date().toISOString().split('T')[0];
        query += ` AND (end_date IS NULL OR end_date >= $${paramIndex}) AND start_date <= $${paramIndex}`;
        params.push(today);
      }

      query += ' ORDER BY start_date DESC, created_at DESC';

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (error: any) {
      console.error('Get budgets error:', error);
      res.status(500).json({ error: 'Failed to fetch budgets' });
    }
  }
);

// Get budget summary with spending
router.get('/summary', authenticate, [
  query('period').optional().isString().isIn(budgetPeriods),
], async (req: AuthRequest, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const today = new Date().toISOString().split('T')[0];
    const period = typeof req.query.period === 'string' ? req.query.period : null;
    res.json(await getBudgetSpending(req.userId, today, period));
  } catch (error: any) {
    console.error('Get budget summary error:', error);
    res.status(500).json({ error: 'Failed to fetch budget summary' });
  }
});

const plannerPeriod = (periods: string[]) => [
  query('date').custom(isCalendarDate).withMessage('Select a valid budget date.'),
  query('period').isString().isIn(periods),
  query('currency').isString().isIn(financialCurrencies),
];

const manualReviewPath = '/review/manual';
const reviewSpendingGroups = ['needs', 'wants', 'debt', 'savings', 'investments', 'family'];
const customReviewGroup = /^custom:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const allocationActivities = ['contribution', 'income', 'withdrawal', 'fee'];
const legacyInvestmentCategories = ['investment', 'ghana investment'];
const legacySavingsCategories = ['savings', 'weekly savings', 'emergency savings', 'health savings account (hsa)'];
const reviewCategoryLiterals = (categories: string[]) => categories.map(category => `'${category}'`).join(', ');
const normalizedManualEntry = `CASE WHEN entry->>'group' = 'savings' AND NOT (entry ? 'activity')
  AND (entry->>'amount')::numeric >= 0 THEN
  CASE
    WHEN LOWER(BTRIM(entry->>'category')) IN (${reviewCategoryLiterals(legacyInvestmentCategories)})
      THEN entry || '{"group":"investments","activity":"contribution"}'::jsonb
    WHEN LOWER(BTRIM(entry->>'category')) IN (${reviewCategoryLiterals(legacySavingsCategories)})
      THEN entry || '{"activity":"contribution"}'::jsonb
    ELSE entry
  END ELSE entry END`;
const manualReviewSelect = `
  SELECT (SELECT COALESCE(jsonb_agg(${normalizedManualEntry} ORDER BY position), '[]'::jsonb)
    FROM jsonb_array_elements(entries) WITH ORDINALITY AS items(entry, position)) AS entries, notes, updated_at FROM manual_financial_reviews
  WHERE user_id = $1 AND period_start = (SELECT start_date FROM bounds) AND currency = $3 AND period = $4`;
const manualReviewFields = [
  body('entries').isArray({ max: 200 }).withMessage('Use at most 200 review entries.').bail().custom(entries => {
    const categoryKeys = entries.flatMap((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null || !('type' in entry) || !('category' in entry)
        || typeof entry.type !== 'string' || typeof entry.category !== 'string') return [];
      const category = entry.category.trim().toLowerCase();
      let group = 'group' in entry ? entry.group : null;
      let activity = 'activity' in entry ? entry.activity : null;
      if (group === 'savings' && !('activity' in entry) && 'amount' in entry &&
        isDecimalAmount(entry.amount) && Number(entry.amount) >= 0) {
        if (legacyInvestmentCategories.includes(category)) { group = 'investments'; activity = 'contribution'; }
        else if (legacySavingsCategories.includes(category)) activity = 'contribution';
      }
      const section = group === 'savings' || group === 'investments' ? `${group}:${activity ?? 'legacy'}` : entry.type;
      const account = group === 'savings' && 'savings_account_id' in entry && typeof entry.savings_account_id === 'string'
        ? entry.savings_account_id.toLowerCase() : null;
      return [JSON.stringify([section, category, account])];
    });
    return new Set(categoryKeys).size === categoryKeys.length;
  }).withMessage('Combine duplicate categories within the same type of activity.'),
  body('entries.*').isObject().bail()
    .custom(entry => {
      if (!Object.keys(entry).every(key => ['type', 'category', 'amount', 'group', 'activity', 'savings_account_id'].includes(key))) return false;
      if (entry.group === 'savings' || entry.group === 'investments') {
        return entry.type === 'expense' && (entry.activity == null ? entry.group === 'savings'
          : allocationActivities.includes(entry.activity) && isDecimalAmount(entry.amount) && !entry.amount.startsWith('-'));
      }
      return entry.activity == null && (entry.type !== 'income' || entry.group === null);
    }).withMessage('Choose a valid activity type and use a nonnegative amount for Savings and Investments.')
    .custom(entry => entry.savings_account_id == null || (entry.group === 'savings' && allocationActivities.includes(entry.activity)))
    .withMessage('Only classified Savings entries can be linked to a bank account.'),
  body('entries.*.type').isIn(['income', 'expense']),
  body('entries.*.category').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('entries.*.amount').custom(isDecimalAmount),
  body('entries.*.group').custom(value => value === null || (typeof value === 'string' &&
    (reviewSpendingGroups.includes(value) || customReviewGroup.test(value)))),
  body('entries.*.savings_account_id').optional({ values: 'null' }).isUUID().withMessage('Choose a valid bank account.').bail().toLowerCase(),
  body('notes').isString().isLength({ max: 5000 }),
];

router.get(`${manualReviewPath}/tabs`, authenticate, async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query('SELECT id, label FROM manual_financial_review_tabs WHERE user_id = $1 ORDER BY lower(label), id', [req.userId]);
    return res.set('Cache-Control', 'no-store').json(rows);
  } catch {
    return res.status(500).json({ error: 'Could not load custom review tabs.' });
  }
});

router.post(`${manualReviewPath}/tabs`, authenticate, [
  body('label').isString().bail().customSanitizer(value => value.trim().replace(/\s+/g, ' '))
    .isLength({ min: 1, max: 40 }).withMessage('Enter a tab name (1–40 characters).').bail()
    .custom(value => ![...reviewSpendingGroups, 'income', 'other', 'add tab'].includes(value.toLowerCase()))
    .withMessage('Choose a name that is different from a built-in tab.'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array().map(error => ({ msg: error.msg })) });
  try {
    const { rows } = await pool.query(`INSERT INTO manual_financial_review_tabs (user_id, label)
      VALUES ($1, $2) ON CONFLICT (user_id, lower(label)) DO NOTHING RETURNING id, label`, [req.userId, req.body.label]);
    if (!rows.length) return res.status(409).json({ error: 'You already have a tab with that name.' });
    return res.status(201).json(rows[0]);
  } catch {
    return res.status(500).json({ error: 'Could not add the custom review tab.' });
  }
});

router.get(manualReviewPath, authenticate, plannerPeriod(budgetPeriods), async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  try {
    const { rows } = await pool.query(`WITH bounds AS (${budgetPeriodBounds}) ${manualReviewSelect}`,
      [req.userId, req.query.date, req.query.currency, req.query.period]);
    return res.set('Cache-Control', 'no-store').json(rows[0] ?? null);
  } catch {
    console.error('Get manual financial review failed');
    return res.status(500).json({ error: 'Could not load the manual financial review.' });
  }
});

router.get(`${manualReviewPath}/rollup`, authenticate, plannerPeriod(['monthly', 'quarterly', 'yearly']), async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  try {
    const { rows } = await pool.query(`WITH bounds AS (${budgetPeriodBounds}), reports AS (
      SELECT period_start, entries
      FROM manual_financial_reviews CROSS JOIN bounds
      WHERE user_id = $1 AND currency = $3
        AND period = CASE $4 WHEN 'monthly' THEN 'weekly' WHEN 'quarterly' THEN 'monthly' ELSE 'quarterly' END
        AND period_start >= start_date AND period_start < start_date + duration
    ), classified AS (
      SELECT ${normalizedManualEntry} AS entry
      FROM reports CROSS JOIN LATERAL jsonb_array_elements(entries) AS items(entry)
    ), totals AS (
      SELECT entry->>'type' AS type, MIN(BTRIM(entry->>'category')) AS category,
        SUM((entry->>'amount')::numeric)::text AS amount,
        CASE WHEN COUNT(DISTINCT COALESCE(entry->>'group', '')) = 1 THEN MIN(entry->>'group') END AS "group",
        COUNT(DISTINCT COALESCE(entry->>'group', '')) > 1 AS group_conflict,
        entry->>'activity' AS activity, MIN(entry->>'savings_account_id') AS savings_account_id
      FROM classified
      GROUP BY entry->>'type', LOWER(BTRIM(entry->>'category')), entry->>'activity',
        CASE WHEN entry->>'group' IN ('savings', 'investments') THEN entry->>'group' END,
        CASE WHEN entry->>'group' = 'savings' THEN entry->>'savings_account_id' END
    )
    SELECT
      (SELECT COALESCE(jsonb_agg(TO_CHAR(period_start, 'YYYY-MM-DD') ORDER BY period_start), '[]'::jsonb) FROM reports) AS source_dates,
      (SELECT COALESCE(jsonb_agg(
        CASE WHEN savings_account_id IS NULL THEN to_jsonb(totals) - 'savings_account_id' ELSE to_jsonb(totals) END
        ORDER BY type, category, "group", activity, savings_account_id), '[]'::jsonb) FROM totals) AS entries`,
    [req.userId, req.query.date, req.query.currency, req.query.period]);
    return res.set('Cache-Control', 'no-store').json(rows[0]);
  } catch {
    console.error('Roll up manual financial reviews failed');
    return res.status(500).json({ error: 'Could not load the saved reviews for this rollup.' });
  }
});

router.put(manualReviewPath, authenticate, plannerPeriod(budgetPeriods), manualReviewFields, async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array().map(error => ({ msg: error.msg })) });
  const { entries, notes } = req.body;
  try {
    const customIds = [...new Set((entries as { group: string | null }[]).flatMap(({ group }) =>
      group && customReviewGroup.test(group) ? [group.slice('custom:'.length)] : []))];
    if (customIds.length) {
      const { rows } = await pool.query('SELECT id FROM manual_financial_review_tabs WHERE user_id = $1 AND id = ANY($2::uuid[])',
        [req.userId, customIds]);
      if (rows.length !== customIds.length) return res.status(400).json({ error: 'One or more custom review tabs are unavailable.' });
    }
    const accountIds = [...new Set((entries as { savings_account_id?: string | null }[])
      .flatMap(entry => entry.savings_account_id ? [entry.savings_account_id] : []))];
    if (accountIds.length) {
      const { rows } = await pool.query(`SELECT id FROM financial_accounts
        WHERE user_id = $1 AND id = ANY($2::uuid[]) AND currency = $3 AND account_type IN ('checking', 'savings')`,
      [req.userId, accountIds, req.query.currency]);
      if (rows.length !== accountIds.length) return res.status(400).json({ error: 'Choose a checking or savings account in this review’s currency.' });
    }
    const { rows } = await pool.query(`WITH bounds AS (${budgetPeriodBounds})
      INSERT INTO manual_financial_reviews (user_id, period_start, currency, period, entries, notes)
      SELECT $1, start_date, $3, $4, $5::jsonb, $6 FROM bounds
      ON CONFLICT (user_id, period, period_start, currency) DO UPDATE
        SET entries = EXCLUDED.entries, notes = EXCLUDED.notes, updated_at = NOW()
      RETURNING entries, notes, updated_at`,
    [req.userId, req.query.date, req.query.currency, req.query.period, JSON.stringify(entries), notes]);
    return res.set('Cache-Control', 'no-store').json(rows[0]);
  } catch {
    console.error('Save manual financial review failed');
    return res.status(500).json({ error: 'Could not save the manual financial review.' });
  }
});

const recordedActivity = `FROM transactions CROSS JOIN bounds
  WHERE user_id = $1 AND currency = $3 AND type IN ('income', 'expense')
    AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
    AND transaction_date >= start_date AND transaction_date < start_date + duration`;
const spendingGroupJoin = `LEFT JOIN (
  SELECT category_key AS group_key, spending_group FROM budget_category_groups WHERE user_id = $1
) classification ON entry_type = 'expense' AND classification.group_key = category_key`;

router.put('/planner/actual', authenticate, [
  ...plannerPeriod(['weekly', 'monthly']),
  body('entry_type').isString().isIn(['income', 'expense']),
  body('category').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('amount').custom(value => value === null || (isDecimalAmount(value) && !value.startsWith('-'))),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { entry_type, category, amount } = req.body;
  const key = [req.userId, req.query.date, req.query.currency, req.query.period, entry_type, category];
  try {
    if (amount === null) {
      await pool.query(`WITH bounds AS (${budgetPeriodBounds})
        DELETE FROM budget_manual_actuals USING bounds
        WHERE user_id = $1 AND period_start = start_date AND currency = $3 AND period = $4
          AND entry_type = $5 AND category_key = LOWER(BTRIM($6))`, key);
    } else {
      const result = await pool.query(`WITH bounds AS (${budgetPeriodBounds})
        INSERT INTO budget_manual_actuals (user_id, period_start, currency, period, entry_type, category, amount)
        SELECT $1::uuid, start_date, $3::text, $4::text, $5::text, $6::text, $7::numeric FROM bounds
        WHERE NOT EXISTS (SELECT 1 ${recordedActivity}
          AND type = $5 AND LOWER(BTRIM(category)) = LOWER(BTRIM($6)))
        ON CONFLICT (user_id, period, currency, period_start, entry_type, category_key)
        DO UPDATE SET amount = EXCLUDED.amount`, [...key, amount]);
      if (!result.rowCount) return res.status(409).json({ error: 'Matching transactions now determine this actual. Review the recorded activity.' });
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error('Save budget actual error:', error);
    return res.status(500).json({ error: 'Could not save the manual actual.' });
  }
});

router.get(['/planner', '/review'], authenticate, [
  ...plannerPeriod(budgetPeriods),
  query('view').optional().custom((value, { req }) => value === 'sheet' && req.query?.period === 'yearly'
    && req.path === '/planner'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const review = req.path === '/review';
    const sheet = req.query.view === 'sheet';
    const periodFilter = `WHERE user_id = $1 AND currency = $3
      AND period = CASE WHEN $4 = 'weekly' THEN 'weekly' ELSE 'monthly' END
      AND period_start >= start_date AND period_start < start_date + duration`;
    const { rows } = await pool.query(
      `WITH bounds AS (${budgetPeriodBounds}), plan AS (
         SELECT period_start, entry_type, category, category_key, planned
         FROM budget_plans CROSS JOIN bounds
         ${periodFilter}
       ), actual AS (
         SELECT CASE WHEN $4 = 'weekly' THEN start_date
           ELSE DATE_TRUNC('month', transaction_date::timestamp)::date END AS period_start,
           type AS entry_type, MIN(BTRIM(category)) AS category,
           LOWER(BTRIM(category)) AS category_key, SUM(amount) AS actual
           ${review || sheet ? '' : `, JSON_AGG(JSON_BUILD_OBJECT(
             'id', id, 'date', TO_CHAR(transaction_date, 'YYYY-MM-DD'), 'currency', currency,
             'amount', amount::text, 'description', description,
             'source', CASE WHEN statement_import_batch_id IS NOT NULL THEN 'Statement import'
               WHEN refund_of_id IS NOT NULL THEN 'Refund' ELSE 'Recorded transaction' END
           ) ORDER BY transaction_date, id) AS records`}
         ${recordedActivity}
         GROUP BY 1, type, LOWER(BTRIM(category))
       )
       ${review ? '' : `, manual AS (
         SELECT period_start, entry_type, category, category_key, amount
         FROM budget_manual_actuals CROSS JOIN bounds ${periodFilter}
       )`}
       SELECT TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
         entry_type, category_key, COALESCE(plan.category, actual.category${review ? '' : ', manual.category'}) AS category,
         planned::text, ${review ? 'actual.actual::text'
           : `COALESCE(actual.actual, manual.amount)::text AS actual${sheet ? '' : `,
             manual.amount::text AS manual_actual, COALESCE(actual.records, '[]'::json) AS records`}`}
         ${sheet ? '' : ', classification.spending_group'}
       FROM plan FULL JOIN actual USING (period_start, entry_type, category_key)
       ${review ? '' : 'FULL JOIN manual USING (period_start, entry_type, category_key)'}
       ${sheet ? '' : spendingGroupJoin}
       ORDER BY period_start, entry_type, category_key`,
      [req.userId, req.query.date, req.query.currency, req.query.period],
    );
    res.json(rows);
  } catch (error) {
    console.error('Get budget planner error:', error);
    res.status(500).json({ error: 'Could not load the budget plan.' });
  }
});

const accountId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
router.get('/planner/targets', authenticate, plannerPeriod(budgetPeriods), async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  try {
    const { rows } = await pool.query(`WITH bounds AS (${budgetPeriodBounds})
      SELECT TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start, entry_type, category, category_key, planned::text, classification.spending_group
      FROM budget_plans CROSS JOIN bounds ${spendingGroupJoin}
      WHERE user_id = $1 AND currency = $3 AND period = $4 AND period_start = start_date
      ORDER BY entry_type, category_key`,
    [req.userId, req.query.date, req.query.currency, req.query.period]);
    return res.json(rows);
  } catch (error) {
    console.error('Get budget targets error:', error);
    return res.status(500).json({ error: 'Could not load the budget targets.' });
  }
});

router.get('/planner/balances', authenticate, [
  ...plannerPeriod(budgetPeriods),
  query('accounts').isString().bail().custom(value => value.split(',').every((id: string) => accountId.test(id)))
    .withMessage('Select one or more valid cash accounts.'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { date, currency, period, accounts } = req.query;
  if (typeof date !== 'string' || typeof currency !== 'string' || typeof period !== 'string' || typeof accounts !== 'string') {
    return res.status(400).json({ error: 'Select a valid budget period, currency, and accounts.' });
  }
  try {
    const ids = [...new Set(accounts.toLowerCase().split(','))];
    const result = await getBudgetBalances(req.userId, date, currency, period, ids, localDate(await userTimeZone(req.userId)));
    if (!result) return res.status(404).json({ error: 'One or more selected cash accounts are unavailable in this currency.' });
    return res.json(result);
  } catch (error) {
    console.error('Get budget balances error:', error);
    return res.status(500).json({ error: 'Could not load the budget balances.' });
  }
});

const nonnegativePlanAmount = (value: unknown) => isDecimalAmount(value) && !value.startsWith('-');

router.put('/planner/bulk', authenticate, [
  ...plannerPeriod(budgetPeriods),
  body('changes').isArray({ min: 1, max: 200 }).withMessage('Submit between 1 and 200 targets.'),
  body('changes.*').isObject(),
  body('changes.*.entry_type').isString().isIn(['income', 'expense']),
  body('changes.*.category').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('changes.*.planned').custom(nonnegativePlanAmount),
  body('changes.*.previous').custom(value => value === null || nonnegativePlanAmount(value)),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const changes: { entry_type: 'income' | 'expense'; category: string; planned: string; previous: string | null }[] = req.body.changes;
  const keys = new Set(changes.map(row => `${row.entry_type}:${row.category.toLowerCase()}`));
  if (keys.size !== changes.length) return res.status(400).json({ error: 'Use each category only once per income or expense section.' });

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [result] } = await client.query<{ applied: number }>(`
        WITH bounds AS (${budgetPeriodBounds}), changes AS (
          SELECT * FROM jsonb_to_recordset($5::jsonb)
            AS row(entry_type text, category text, planned numeric, previous numeric)
        ), added AS (
          INSERT INTO budget_plans (user_id, period_start, currency, period, entry_type, category, planned)
          SELECT $1, start_date, $3, $4, entry_type, category, planned FROM changes CROSS JOIN bounds
          WHERE previous IS NULL
          ORDER BY entry_type, LOWER(category)
          ON CONFLICT (user_id, period, currency, period_start, entry_type, category_key) DO NOTHING
          RETURNING 1
        ), updated AS (
          UPDATE budget_plans AS plan SET planned = changes.planned FROM changes CROSS JOIN bounds
          WHERE changes.previous IS NOT NULL AND plan.planned = changes.previous
            AND plan.user_id = $1 AND plan.period_start = start_date AND plan.currency = $3 AND plan.period = $4
            AND plan.entry_type = changes.entry_type AND plan.category_key = LOWER(BTRIM(changes.category))
          RETURNING 1
        )
        SELECT ((SELECT COUNT(*) FROM added) + (SELECT COUNT(*) FROM updated))::int AS applied`,
      [req.userId, req.query.date, req.query.currency, req.query.period, JSON.stringify(changes)]);
      if (result.applied !== changes.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'The budget changed after preview. Preview the changes again. Nothing was saved.' });
      }
      await client.query('COMMIT');
      return res.sendStatus(204);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Save bulk budget targets error:', error);
    return res.status(500).json({ error: 'Could not save the budget targets.' });
  }
});

const deletePlanSql = `WITH bounds AS (${budgetPeriodBounds})
         DELETE FROM budget_plans USING bounds WHERE user_id = $1 AND period_start = start_date AND currency = $3
         AND period = $4 AND entry_type = $5 AND category_key = LOWER(BTRIM($6))`;
const monthStart = (value: unknown) => typeof value === 'string' && isCalendarDate(value) && value.endsWith('-01');

router.put('/planner/months', authenticate, [
  query('currency').isString().isIn(financialCurrencies),
  body('entry_type').isString().isIn(['income', 'expense']),
  body('category').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('months').isArray({ min: 1, max: 12 }).bail()
    .custom((months: { month?: unknown }[]) => new Set(months.map(item => item?.month)).size === months.length),
  body('months.*.month').custom(monthStart),
  body('months.*.planned').custom(value => value === null || nonnegativePlanAmount(value)),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { entry_type, category, months } = req.body as {
    entry_type: string; category: string; months: { month: string; planned: string | null }[];
  };
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const { month, planned } of months) {
        const key = [req.userId, month, req.query.currency, 'monthly', entry_type, category];
        if (planned === null) await client.query(deletePlanSql, key);
        else await client.query(`WITH bounds AS (${budgetPeriodBounds})
          INSERT INTO budget_plans (user_id, period_start, currency, period, entry_type, category, planned)
          SELECT $1, start_date, $3, $4, $5, $6, $7 FROM bounds
          ON CONFLICT (user_id, period, currency, period_start, entry_type, category_key) DO UPDATE SET planned = EXCLUDED.planned`,
        [...key, planned]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error('Save monthly budget targets error:', error);
    return res.status(500).json({ error: 'Could not save the monthly targets. Nothing was changed.' });
  }
});

router.put('/planner', authenticate, [
  ...plannerPeriod(budgetPeriods),
  body('entry_type').isString().isIn(['income', 'expense']),
  body('category').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('planned').custom(value => value === null || nonnegativePlanAmount(value)),
  body('spending_group').optional().isIn(['needs', 'wants']).custom((_, { req }) =>
    req.body.entry_type === 'expense' && req.body.planned !== null),
  body('create_only').optional().custom(value => typeof value === 'boolean'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { entry_type, category, planned, spending_group = null, create_only = false } = req.body;
  const key = [req.userId, req.query.date, req.query.currency, req.query.period, entry_type, category];
  try {
    if (planned === null) {
      await pool.query(deletePlanSql, key);
    } else {
      const result = await pool.query(
        `WITH bounds AS (${budgetPeriodBounds}), saved AS (
           INSERT INTO budget_plans (user_id, period_start, currency, period, entry_type, category, planned)
           SELECT $1, start_date, $3, $4, $5, $6, $7 FROM bounds
           ON CONFLICT (user_id, period, currency, period_start, entry_type, category_key)
           DO UPDATE SET planned = EXCLUDED.planned WHERE NOT $8::boolean
           RETURNING user_id, category_key
         ), classified AS (
           INSERT INTO budget_category_groups (user_id, category_key, spending_group, category_label)
           SELECT user_id, category_key, $9::text, $6 FROM saved WHERE $9 IS NOT NULL
           ON CONFLICT (user_id, category_key) DO NOTHING
         ) SELECT category_key FROM saved`, [...key, planned, create_only, spending_group],
      );
      if (!result.rowCount) return res.status(409).json({ error: 'This category already has a target for this period. Use Edit target instead.' });
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error('Save budget plan error:', error);
    return res.status(500).json({ error: 'Could not save the planned amount.' });
  }
});

// Get single budget
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT * FROM budgets WHERE id = $1 AND user_id = $2',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Budget not found' });
    }
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get budget error:', error);
    res.status(500).json({ error: 'Failed to fetch budget' });
  }
});

// Create budget
router.post(
  '/',
  authenticate,
  [
    body('category').notEmpty().isString().trim(),
    body('budget_amount').isFloat({ min: 0.01 }),
    body('period').isString().isIn(budgetPeriods),
    budgetDate('start_date'),
    budgetDate('end_date').optional({ values: 'null' }),
    body('description').optional().isString(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { category, budget_amount, period, start_date, end_date, description } = req.body;
      if (end_date && end_date < start_date) {
        return res.status(400).json({ error: 'Budget end date cannot be before its start date' });
      }

      const result = await pool.query(
        `INSERT INTO budgets (user_id, category, budget_amount, period, start_date, end_date, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          req.userId,
          category,
          budget_amount,
          period,
          start_date,
          end_date || null,
          description || null,
        ]
      );

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create budget error:', error);
      res.status(500).json({ error: 'Failed to create budget' });
    }
  }
);

// Update budget
router.put(
  '/:id',
  authenticate,
  [
    body('category').optional().isString().trim(),
    body('budget_amount').optional().isFloat({ min: 0.01 }),
    body('period').optional().isString().isIn(budgetPeriods),
    budgetDate('start_date').optional(),
    budgetDate('end_date').optional({ values: 'null' }),
    body('description').optional().isString(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { category, budget_amount, period, start_date, end_date, description } = req.body;

      // Check if budget exists and belongs to user
      const checkResult = await pool.query<{ start_date: string; end_date: string | null }>(
        `SELECT TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date, TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date
         FROM budgets WHERE id = $1 AND user_id = $2`,
        [id, req.userId]
      );
      if (checkResult.rows.length === 0) {
        return res.status(404).json({ error: 'Budget not found' });
      }
      if (start_date !== undefined || end_date !== undefined) {
        const existing = checkResult.rows[0];
        const nextEndDate = end_date === undefined ? existing.end_date : end_date;
        if (nextEndDate && nextEndDate < (start_date ?? existing.start_date)) {
          return res.status(400).json({ error: 'Budget end date cannot be before its start date' });
        }
      }

      // Build update query dynamically
      const updates: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (category !== undefined) {
        updates.push(`category = $${paramIndex++}`);
        values.push(category);
      }
      if (budget_amount !== undefined) {
        updates.push(`budget_amount = $${paramIndex++}`);
        values.push(budget_amount);
      }
      if (period !== undefined) {
        updates.push(`period = $${paramIndex++}`);
        values.push(period);
      }
      if (start_date !== undefined) {
        updates.push(`start_date = $${paramIndex++}`);
        values.push(start_date);
      }
      if (end_date !== undefined) {
        updates.push(`end_date = $${paramIndex++}`);
        values.push(end_date);
      }
      if (description !== undefined) {
        updates.push(`description = $${paramIndex++}`);
        values.push(description);
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      values.push(id, req.userId);
      const result = await pool.query(
        `UPDATE budgets SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $${paramIndex++} AND user_id = $${paramIndex++}
         RETURNING *`,
        values
      );

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Update budget error:', error);
      res.status(500).json({ error: 'Failed to update budget' });
    }
  }
);

// Delete budget
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM budgets WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Budget not found' });
    }
    res.json({ message: 'Budget deleted successfully' });
  } catch (error: any) {
    console.error('Delete budget error:', error);
    res.status(500).json({ error: 'Failed to delete budget' });
  }
});

export default router;
