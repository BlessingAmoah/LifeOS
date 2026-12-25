import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);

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
          LOWER(BTRIM(category)) AS category_key, MIN(BTRIM(category)) AS category, SUM(amount)::text AS amount
        FROM transactions
        WHERE user_id = $1 AND currency = $2 AND type IN ('income', 'expense')
          AND transaction_date BETWEEN $3::date AND $4::date
        GROUP BY 1, type, LOWER(BTRIM(category))
      )
      SELECT activity.*, g.spending_group
      FROM activity LEFT JOIN budget_category_groups g
        ON activity.type = 'expense' AND g.user_id = $1 AND g.category_key = activity.category_key
      ORDER BY month, type, category_key`,
    [req.userId, currency, start, end]);
    return res.json(rows);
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

router.put('/classification', [
  body('category').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('spending_group').custom(value => value === null || value === 'needs' || value === 'wants' || value === 'debt'),
], async (req: AuthRequest, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { category, spending_group } = req.body;
  try {
    if (spending_group === null) {
      await pool.query('DELETE FROM budget_category_groups WHERE user_id = $1 AND category_key = LOWER(BTRIM($2))',
        [req.userId, category]);
    } else {
      await pool.query(`INSERT INTO budget_category_groups (user_id, category_key, spending_group, category_label)
        VALUES ($1, LOWER(BTRIM($2)), $3, $2)
        ON CONFLICT (user_id, category_key) DO UPDATE SET spending_group = EXCLUDED.spending_group,
          category_label = EXCLUDED.category_label`,
      [req.userId, category, spending_group]);
    }
    return res.sendStatus(204);
  } catch (error) {
    console.error('Save budget classification error:', error);
    return res.status(500).json({ error: 'Could not save the spending group.' });
  }
});

export default router;
