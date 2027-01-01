import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';
import allocations from './savings-goal-allocations';

const router = express.Router();
const targetDate = () => body('target_date').optional({ values: 'null' }).custom(isCalendarDate);
router.use('/:id/allocations', allocations);

const progressFields = () => [
  body('linked_account_id').optional({ values: 'null' }).isUUID(),
  body('auto_progress').optional().isBoolean({ strict: true }),
  body('progress_budget_category').optional({ values: 'null' }).isString().bail().trim().isLength({ max: 100 }),
  body('progress_start_amount').optional().isFloat({ min: 0, max: 9999999999.99 }),
  body('progress_from').optional({ values: 'null' }).custom(isCalendarDate),
];
const progressKeys = ['linked_account_id', 'auto_progress', 'progress_budget_category', 'progress_start_amount', 'progress_from'] as const;

// Checks the merged goal settings; returns an error message or null.
async function progressError(userId: string | undefined, goal: Record<string, any>) {
  if (goal.linked_account_id) {
    const { rows: [account] } = await pool.query('SELECT currency FROM financial_accounts WHERE id = $1 AND user_id = $2',
      [goal.linked_account_id, userId]);
    if (!account) return 'Choose one of your accounts.';
    if (account.currency !== goal.currency) return 'Choose an account in the same currency as the goal.';
  }
  if (goal.auto_progress) {
    if (!goal.progress_from) return 'Choose the date automatic progress counts from.';
    if (!goal.linked_account_id && !goal.progress_budget_category) {
      return 'Link an account or choose a Budget savings category to update this goal automatically.';
    }
  }
  return null;
}

// A goal with a linked account or Budget savings category always updates itself; auto_progress from clients is ignored.
function withAutoProgress(saved: Record<string, any>, changes: Record<string, any>, currentAmount: unknown) {
  const goal = { ...saved, ...changes };
  const auto = !!(goal.linked_account_id || goal.progress_budget_category);
  const next: Record<string, any> = auto === !!saved.auto_progress ? { ...changes } : { ...changes, auto_progress: auto };
  if (auto && !goal.progress_from) next.progress_from = new Date().toISOString().slice(0, 10);
  if (auto && !saved.auto_progress && changes.progress_start_amount === undefined) {
    next.progress_start_amount = Number(currentAmount ?? saved.current_amount ?? 0);
  }
  return next;
}

const refresh = (userId: string | undefined) => pool.query('SELECT refresh_savings_goal_progress($1)', [userId]);
const goalColumns = `*, progress_from::text AS progress_from`;

// Budget savings categories a goal can follow
router.get('/progress-sources', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT DISTINCT ON (lower(category), currency) category, currency
      FROM budget_workspace_entries WHERE user_id = $1 AND tracker = 'savings' AND kind IN ('contribution', 'withdrawal')
        AND category IS NOT NULL AND btrim(category) <> ''
      ORDER BY lower(category), currency, category`, [req.userId]);
    res.json({ budget_categories: rows });
  } catch (error) { next(error); }
});

// Contributions that make up an automatic goal's amount, newest first
router.get('/:id/contributions', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { rows: [goal] } = await pool.query('SELECT id FROM savings_goals WHERE id = $1 AND user_id = $2',
      [req.params.id, req.userId]).catch(() => ({ rows: [] }));
    if (!goal) return res.status(404).json({ error: 'Savings goal not found' });
    const { rows } = await pool.query(`SELECT entry_on::text AS entry_on, amount::float8 AS amount, source,
        expected::float8 AS expected FROM savings_goal_contributions($1) ORDER BY entry_on DESC`, [goal.id]);
    res.json(rows);
  } catch (error) { next(error); }
});

// Get all savings goals
router.get(
  '/',
  authenticate,
  [
    query('status').optional().isIn(['active', 'completed', 'paused']),
    query('is_emergency_fund').optional().isBoolean(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { status, is_emergency_fund } = req.query;

      await refresh(req.userId);
      let query = `SELECT ${goalColumns} FROM savings_goals WHERE user_id = $1`;
      const params: any[] = [req.userId];
      let paramIndex = 2;

      if (status) {
        query += ` AND status = $${paramIndex}`;
        params.push(status);
        paramIndex++;
      }

      if (is_emergency_fund === 'true') {
        query += ` AND is_emergency_fund = true`;
      } else if (is_emergency_fund === 'false') {
        query += ` AND is_emergency_fund = false`;
      }

      query += ' ORDER BY created_at DESC';

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (error: any) {
      console.error('Get savings goals error:', error);
      res.status(500).json({ error: 'Failed to fetch savings goals' });
    }
  }
);

// Get single savings goal
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    await refresh(req.userId);
    const result = await pool.query(
      `SELECT ${goalColumns} FROM savings_goals WHERE id = $1 AND user_id = $2`,
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Savings goal not found' });
    }
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get savings goal error:', error);
    res.status(500).json({ error: 'Failed to fetch savings goal' });
  }
});

// Create savings goal
router.post(
  '/',
  authenticate,
  [
    body('name').notEmpty().isString().trim(),
    body('target_amount').isFloat({ min: 0.01 }),
    body('current_amount').optional().isFloat({ min: 0 }),
    targetDate(),
    body('currency').optional().isString().isIn(financialCurrencies),
    body('description').optional().isString(),
    body('status').optional().isIn(['active', 'completed', 'paused']),
    ...progressFields(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, target_amount, current_amount = 0, target_date, description, status = 'active', is_emergency_fund = false, currency = 'USD' } = req.body;
      const progress = withAutoProgress({ auto_progress: false }, {
        linked_account_id: req.body.linked_account_id ?? null,
        progress_budget_category: req.body.progress_budget_category || null,
        progress_start_amount: req.body.progress_start_amount, progress_from: req.body.progress_from ?? null,
      }, current_amount);
      progress.progress_start_amount ??= 0;
      progress.auto_progress ??= false;
      const invalid = await progressError(req.userId, { ...progress, currency });
      if (invalid) return res.status(400).json({ error: invalid });

      const created = await pool.query(
        `INSERT INTO savings_goals (user_id, name, target_amount, current_amount, target_date, description, status, is_emergency_fund, currency,
           linked_account_id, auto_progress, progress_budget_category, progress_start_amount, progress_from)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id`,
        [
          req.userId,
          name,
          target_amount,
          current_amount,
          target_date || null,
          description || null,
          status,
          is_emergency_fund,
          currency,
          progress.linked_account_id,
          progress.auto_progress,
          progress.progress_budget_category,
          progress.progress_start_amount,
          progress.progress_from,
        ]
      );
      await refresh(req.userId);
      const result = await pool.query(`SELECT ${goalColumns} FROM savings_goals WHERE id = $1`, [created.rows[0].id]);

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create savings goal error:', error);
      res.status(500).json({ error: 'Failed to create savings goal' });
    }
  }
);

// Update savings goal
router.put(
  '/:id',
  authenticate,
  [
    body('name').optional().isString().trim(),
    body('target_amount').optional().isFloat({ min: 0.01 }),
    body('current_amount').optional().isFloat({ min: 0 }),
    targetDate(),
    body('currency').not().exists().withMessage('Savings goal currency cannot be changed'),
    body('description').optional().isString(),
    body('status').optional().isIn(['active', 'completed', 'paused']),
    ...progressFields(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { name, target_amount, current_amount, target_date, description, status, is_emergency_fund } = req.body;

      // Check if savings goal exists and belongs to user
      const checkResult = await pool.query(
        'SELECT * FROM savings_goals WHERE id = $1 AND user_id = $2',
        [id, req.userId]
      );
      if (checkResult.rows.length === 0) {
        return res.status(404).json({ error: 'Savings goal not found' });
      }
      const progress = withAutoProgress(checkResult.rows[0], Object.fromEntries(progressKeys
        .filter((key) => key !== 'auto_progress' && req.body[key] !== undefined)
        .map((key) => [key, key === 'progress_budget_category' ? req.body[key] || null : req.body[key]])), current_amount);
      const invalid = await progressError(req.userId, { ...checkResult.rows[0], ...progress });
      if (invalid) return res.status(400).json({ error: invalid });

      // Build update query dynamically
      const updates: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (name !== undefined) {
        updates.push(`name = $${paramIndex++}`);
        values.push(name);
      }
      if (target_amount !== undefined) {
        updates.push(`target_amount = $${paramIndex++}`);
        values.push(target_amount);
      }
      if (current_amount !== undefined) {
        updates.push(`current_amount = $${paramIndex++}`);
        values.push(current_amount);
      }
      if (target_date !== undefined) {
        updates.push(`target_date = $${paramIndex++}`);
        values.push(target_date);
      }
      if (description !== undefined) {
        updates.push(`description = $${paramIndex++}`);
        values.push(description);
      }
      if (status !== undefined) {
        updates.push(`status = $${paramIndex++}`);
        values.push(status);
      }
      if (is_emergency_fund !== undefined) {
        updates.push(`is_emergency_fund = $${paramIndex++}`);
        values.push(is_emergency_fund);
      }

      for (const [key, value] of Object.entries(progress)) {
        updates.push(`${key} = $${paramIndex++}`);
        values.push(value);
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      values.push(id, req.userId);
      await pool.query(
        `UPDATE savings_goals SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $${paramIndex++} AND user_id = $${paramIndex++}`,
        values
      );
      await refresh(req.userId);
      const result = await pool.query(`SELECT ${goalColumns} FROM savings_goals WHERE id = $1`, [id]);

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Update savings goal error:', error);
      res.status(500).json({ error: 'Failed to update savings goal' });
    }
  }
);

// Delete savings goal
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM savings_goals WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Savings goal not found' });
    }
    res.json({ message: 'Savings goal deleted successfully' });
  } catch (error: any) {
    console.error('Delete savings goal error:', error);
    res.status(500).json({ error: 'Failed to delete savings goal' });
  }
});

export default router;
