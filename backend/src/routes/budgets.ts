import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { getBudgetSpending } from '../utils/budgetSpending';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
const budgetDate = (field: 'start_date' | 'end_date') => body(field)
  .isString().isISO8601({ strict: true }).bail()
  .custom((value: string) => isCalendarDate(value.slice(0, 10))).bail()
  .customSanitizer((value: string) => value.slice(0, 10));

// Get all budgets
router.get(
  '/',
  authenticate,
  [
    query('period').optional().isIn(['weekly', 'monthly', 'yearly']),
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
        params.push(today, today);
        paramIndex += 2;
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
  query('period').optional().isString().isIn(['weekly', 'monthly', 'yearly']),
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
    body('period').isIn(['weekly', 'monthly', 'yearly']),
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
    body('period').optional().isIn(['weekly', 'monthly', 'yearly']),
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
