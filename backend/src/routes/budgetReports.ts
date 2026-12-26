import express from 'express';
import { randomUUID } from 'node:crypto';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);

const builtInGroups: Readonly<Record<string, string>> = {
  needs: 'Needs', wants: 'Wants', savings: 'Savings', investments: 'Investments', family: 'Family',
  debt: 'Debt', tithe: 'Tithe', car: 'Car Maintenance',
};
const isBuiltInGroup = (key: string) => Object.prototype.hasOwnProperty.call(builtInGroups, key);
const customGroupKey = /^custom:[0-9a-f-]{36}$/;
const reservedNames = new Set([...Object.values(builtInGroups), 'Overview', 'Income', 'Unclassified', 'Add new group']
  .map(label => label.toLowerCase()));
const categoryField = () => body('category').isString().bail().trim().isLength({ min: 1, max: 100 });
const saveClassification = `
  , updated_aliases AS (
    UPDATE budget_category_groups AS saved SET spending_group = chosen.group_key
    FROM chosen_group AS chosen
    WHERE saved.user_id = $1 AND saved.category_key <> finance_category_alias_key('expense', $2)
      AND finance_category_alias_key('expense', saved.category_key) = finance_category_alias_key('expense', $2)
  )
  INSERT INTO budget_category_groups (user_id, category_key, spending_group, category_label)
  SELECT $1, finance_category_alias_key('expense', $2), group_key, finance_category_label('expense', $2) FROM chosen_group
  ON CONFLICT (user_id, category_key) DO UPDATE SET spending_group = EXCLUDED.spending_group,
    category_label = EXCLUDED.category_label`;

router.get('/', [
  query('start_date').custom(isCalendarDate).withMessage('Choose a valid start date.'),
  query('end_date').custom(isCalendarDate).withMessage('Choose a valid end date.'),
  query('currency').isString().isIn(financialCurrencies),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { start_date: start, end_date: end, currency } = req.query;
  if (typeof start !== 'string' || typeof end !== 'string' || start > end) {
    return res.status(400).json({ error: 'Start date must be on or before end date.' });
  }
  try {
    const { rows } = await pool.query(`
      WITH activity AS (
        SELECT TO_CHAR(transaction_date, 'YYYY-MM') AS month, type,
          finance_category_alias_key(type, category) AS category_key,
          MIN(finance_category_label(type, category)) AS category, SUM(amount)::text AS amount,
          COUNT(*)::int AS transaction_count,
          COALESCE(SUM(amount) FILTER (WHERE type = 'expense' AND amount > 0), 0)::text AS purchases,
          COALESCE(-SUM(amount) FILTER (WHERE type = 'expense' AND amount < 0), 0)::text AS refunds
        FROM transactions
        WHERE user_id = $1 AND currency = $2 AND type IN ('income', 'expense')
          AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
          AND transaction_date BETWEEN $3::date AND $4::date
        GROUP BY 1, type, 3
      )
      SELECT activity.*, COALESCE(c.label, activity.category) AS category, g.spending_group,
        COALESCE(g.conflict, false) AS spending_group_conflict
      FROM activity
      LEFT JOIN finance_custom_categories c ON c.user_id = $1 AND c.kind = activity.type
        AND c.category_key = activity.category_key
      LEFT JOIN LATERAL (
        SELECT CASE WHEN COUNT(DISTINCT spending_group) = 1 THEN MIN(spending_group) END AS spending_group,
          COUNT(DISTINCT spending_group) > 1 AS conflict
        FROM budget_category_groups
        WHERE user_id = $1 AND finance_category_alias_key('expense', category_key) = activity.category_key
      ) g ON activity.type = 'expense'
      ORDER BY month, type, category_key`,
    [req.userId, currency, start, end]);
    return res.json(rows.map(({ spending_group_conflict, ...row }) =>
      spending_group_conflict ? { ...row, spending_group_conflict } : row));
  } catch (error) {
    console.error('Get budget activity error:', error);
    return res.status(500).json({ error: 'Could not load spending and cash flow.' });
  }
});

router.get('/classification', async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`SELECT g.category_key, g.spending_group,
      COALESCE(g.category_label, p.category, t.category, g.category_key) AS category
      FROM budget_category_groups g
      LEFT JOIN LATERAL (SELECT category FROM budget_plans p WHERE p.user_id = g.user_id
        AND p.entry_type = 'expense' AND p.category_key = g.category_key ORDER BY p.period_start DESC LIMIT 1) p ON true
      LEFT JOIN LATERAL (SELECT category FROM transactions t WHERE t.user_id = g.user_id
        AND t.type = 'expense' AND lower(btrim(t.category)) = g.category_key ORDER BY t.transaction_date DESC LIMIT 1) t ON true
      WHERE g.user_id = $1`, [req.userId]);
    return res.json(rows);
  } catch {
    return res.status(500).json({ error: 'Could not load spending groups.' });
  }
});

router.get('/groups', async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`SELECT group_key AS key, label FROM budget_spending_groups
      WHERE user_id = $1 ORDER BY lower(label), group_key`, [req.userId]);
    return res.json(rows);
  } catch {
    return res.status(500).json({ error: 'Could not load custom spending groups.' });
  }
});

router.post('/groups', [
  categoryField(),
  body('label').isString().bail().trim().isLength({ min: 1, max: 60 })
    .matches(/^[^\x00-\x1f\x7f]+$/u)
    .withMessage('Enter a group name of up to 60 characters.'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const label = req.body.label.replace(/\s+/gu, ' ');
  if (reservedNames.has(label.toLowerCase())) return res.status(409).json({ error: 'A spending group with that name already exists.' });
  try {
    const key = `custom:${randomUUID()}`;
    const { rowCount } = await pool.query(`WITH chosen_group AS (
      INSERT INTO budget_spending_groups (user_id, group_key, label) VALUES ($1, $3, $4)
      ON CONFLICT (user_id, lower(label)) DO NOTHING RETURNING group_key
    ) ${saveClassification}`, [req.userId, req.body.category, key, label]);
    if (!rowCount) return res.status(409).json({ error: 'A spending group with that name already exists.' });
    return res.status(201).json({ key, label });
  } catch (error) {
    console.error('Create spending group error:', error);
    return res.status(500).json({ error: 'Could not create the spending group.' });
  }
});

router.put('/classification', [
  categoryField(),
  body('spending_group').custom(value => value === null ||
    (typeof value === 'string' && (isBuiltInGroup(value) || customGroupKey.test(value)))),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { category, spending_group } = req.body;
  try {
    if (spending_group === null) {
      await pool.query(`DELETE FROM budget_category_groups WHERE user_id = $1
        AND finance_category_alias_key('expense', category_key) = finance_category_alias_key('expense', $2)`,
        [req.userId, category]);
    } else {
      const { rowCount } = await pool.query(`WITH chosen_group AS (
        SELECT $3::text AS group_key WHERE $4::boolean OR EXISTS (
          SELECT 1 FROM budget_spending_groups WHERE user_id = $1 AND group_key = $3
        )
      ) ${saveClassification}`, [req.userId, category, spending_group, isBuiltInGroup(spending_group)]);
      if (!rowCount) return res.status(404).json({ error: 'Spending group not found.' });
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error('Save budget classification error:', error);
    return res.status(500).json({ error: 'Could not save the spending group.' });
  }
});

export default router;
