import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { goalDate, healthGoalDate, healthGoalPeriods, healthMetricValue, periodStart } from '../utils/healthGoalPeriods';

const router = express.Router();
const periods = ['one_time', ...healthGoalPeriods];
const metricUnits = {
  steps: 'steps', gym: 'days', walked: 'days', mobility: 'days', weight: 'days',
  active_energy_kcal: 'kcal', exercise_minutes: 'min', stand_hours: 'h', sleep_hours: 'h', healthy_meals_rating: 'days',
} as const;
const durationValidation = body('minimum_minutes').optional({ values: 'null' })
  .custom(value => Number.isInteger(value) && value >= 1 && value <= 1440);
const mealsValidation = body('minimum_meals_rating').optional({ values: 'null' })
  .custom(value => Number.isInteger(value) && value >= 1 && value <= 5);
const directionValidation = [
  body('lower_is_better').optional().isBoolean({ strict: true }),
  body('start_value').optional({ values: 'null' }).isFloat({ min: 0, max: 99999999.99 }),
];
const directionError = 'Only one-time goals without a linked metric can aim for a lower value.';
const goalFields = `g.id, g.user_id, g.title, g.description, g.target_value, g.unit, g.status, g.period, g.metric,
  g.minimum_minutes, g.minimum_meals_rating, g.lower_is_better, g.start_value, g.created_at, g.updated_at, CASE WHEN g.period = 'one_time' THEN g.target_date END AS target_date,
  CASE WHEN g.metric IS NOT NULL THEN activity.current_value
       WHEN g.period = 'one_time' THEN g.current_value ELSE p.current_value END AS current_value`;
const joinProgress = (date: string) => `LEFT JOIN health_goal_period_progress p
  ON p.goal_id = g.id AND p.period = g.period AND p.period_start = ${periodStart('g.period', date)}
  LEFT JOIN LATERAL (
    SELECT ${healthMetricValue} AS current_value
    FROM health_logs log
    WHERE g.metric IS NOT NULL AND log.user_id = g.user_id
      AND log.logged_on BETWEEN ${periodStart('g.period', date)} AND ${date}::date
  ) activity ON g.metric IS NOT NULL`;

// Get all health goals
router.get(
  '/',
  authenticate,
  [
    healthGoalDate,
    query('status').optional().isIn(['active', 'completed', 'paused']),
    query('limit').optional().isInt({ min: 1, max: 100 }),
    query('offset').optional().isInt({ min: 0 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { status, limit = 50, offset = 0 } = req.query;

      let query = `SELECT ${goalFields} FROM health_goals g ${joinProgress('$2')} WHERE g.user_id = $1`;
      const params = [req.userId, goalDate(req.query.date)];
      let paramIndex = 3;

      if (typeof status === 'string') {
        query += ` AND g.status = $${paramIndex}`;
        params.push(status);
        paramIndex++;
      }

      query += ` ORDER BY g.created_at DESC, g.id LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
      params.push(String(limit), String(offset));

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (error: any) {
      console.error('Get health goals error:', error);
      res.status(500).json({ error: 'Failed to fetch health goals' });
    }
  }
);

// Get single health goal
router.get('/:id', authenticate, [healthGoalDate], async (req: AuthRequest, res) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ errors: validationResult(req).array() });
    const result = await pool.query(
      `SELECT ${goalFields} FROM health_goals g ${joinProgress('$3')} WHERE g.id = $1 AND g.user_id = $2`,
      [req.params.id, req.userId, goalDate(req.query.date)]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Health goal not found' });
    }

    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get health goal error:', error);
    res.status(500).json({ error: 'Failed to fetch health goal' });
  }
});

// Create health goal
router.post(
  ['/', '/tracked'],
  authenticate,
  [
    body('title').notEmpty().isString(),
    body('description').optional().isString(),
    body('target_value').optional().isFloat({ min: 0 }),
    body('current_value').optional().isFloat({ min: 0 }),
    body('unit').optional().isString(),
    body('target_date').optional().isISO8601().toDate(),
    body('status').optional().isIn(['active', 'completed', 'paused']),
    body('period').optional().isIn(periods),
    body('metric').optional().isIn(Object.keys(metricUnits)),
    durationValidation, mealsValidation, ...directionValidation,
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { title, description, target_value, current_value = 0, unit, target_date, status = 'active', period = 'one_time' } = req.body;
      const metric = req.body.metric as keyof typeof metricUnits | undefined;
      const { minimum_minutes, minimum_meals_rating } = req.body;
      if (req.path === '/tracked' && !metric) return res.status(400).json({ error: 'Select a metric from daily logs.' });
      if (metric && (typeof target_value !== 'number' || target_value <= 0
        || target_value !== Number(target_value.toFixed(metric === 'sleep_hours' ? 2 : 0)))) {
        return res.status(400).json({ error: 'Enter a valid target for this metric.' });
      }
      const canAimLower = period === 'one_time' && !metric;
      if (req.body.lower_is_better && !canAimLower) return res.status(400).json({ error: directionError });
      const lowerIsBetter = canAimLower && (req.body.lower_is_better
        ?? (target_value != null && Number(current_value) > Number(target_value)));
      const startValue = lowerIsBetter ? req.body.start_value ?? current_value : null;

      const result = await pool.query(
        `INSERT INTO health_goals (user_id, title, description, target_value, current_value, unit, target_date, status, period,
          metric, minimum_minutes, minimum_meals_rating, lower_is_better, start_value)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [req.userId, title, description, target_value, period === 'one_time' ? current_value : null,
          metric ? metricUnits[metric] : unit, period === 'one_time' ? target_date : null, status, period, metric,
          minimum_minutes, minimum_meals_rating, lowerIsBetter, startValue]
      );

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      if (error.code === '23505') return res.status(409).json({ error: 'A goal already tracks this metric for this period.' });
      if (error.constraint === 'health_goals_lower_is_better_check') return res.status(400).json({ error: directionError });
      if (error.constraint === 'health_goals_minimum_minutes_check') {
        return res.status(400).json({ error: 'Only walking and gym goals can have a minimum duration.' });
      }
      if (['health_goals_metric_target_check', 'health_goals_minimum_meals_rating_check'].includes(error.constraint) || error.code === '22003') {
        return res.status(400).json({ error: 'Enter a valid target for this metric and period.' });
      }
      console.error('Create health goal error:', error);
      res.status(500).json({ error: 'Failed to create health goal' });
    }
  }
);

// Update health goal
router.put(
  '/:id',
  authenticate,
  [
    healthGoalDate,
    body('title').optional().isString(),
    body('description').optional().isString(),
    body('target_value').optional().isFloat({ min: 0 }),
    body('current_value').optional().isFloat({ min: 0 }),
    body('unit').optional().isString(),
    body('target_date').optional().isISO8601().toDate(),
    body('status').optional().isIn(['active', 'completed', 'paused']),
    body('period').optional().isIn(periods),
    durationValidation, mealsValidation, ...directionValidation,
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { title, description, target_value, current_value, unit, target_date, status, period } = req.body;
      if (req.body.lower_is_better && period && period !== 'one_time') return res.status(400).json({ error: directionError });

      const result = await pool.query(
        `WITH updated AS (UPDATE health_goals
         SET title = COALESCE($1, title),
             description = COALESCE($2, description),
             target_value = COALESCE($3, target_value),
             current_value = CASE WHEN COALESCE($8, period) = 'one_time' THEN COALESCE($4, current_value) ELSE current_value END,
             unit = CASE WHEN metric IS NULL THEN COALESCE($5, unit) ELSE unit END,
             target_date = COALESCE($6, target_date),
             status = COALESCE($7, status),
             period = COALESCE($8, period),
             minimum_minutes = CASE WHEN $12::boolean THEN $13::smallint ELSE minimum_minutes END,
             minimum_meals_rating = CASE WHEN $14::boolean THEN $15::smallint ELSE minimum_meals_rating END,
             lower_is_better = COALESCE($8, period) = 'one_time' AND COALESCE($16::boolean, lower_is_better),
             start_value = CASE WHEN COALESCE($8, period) = 'one_time' AND COALESCE($16::boolean, lower_is_better)
               THEN CASE WHEN $17::boolean AND $18::numeric IS NOT NULL THEN $18::numeric
                 ELSE COALESCE(start_value, current_value, $4::numeric) END END,
             updated_at = NOW()
         WHERE id = $9 AND user_id = $10 AND (metric IS NULL OR $4::numeric IS NULL)
           AND (metric IS NULL OR $3::numeric IS NULL OR $3::numeric = trunc($3::numeric, CASE WHEN metric = 'sleep_hours' THEN 2 ELSE 0 END))
         RETURNING *)
         SELECT ${goalFields} FROM updated g ${joinProgress('$11')}`,
        [title, description, target_value, current_value, unit, target_date, status, period, req.params.id, req.userId,
          goalDate(req.query.date), req.body.minimum_minutes !== undefined, req.body.minimum_minutes,
          req.body.minimum_meals_rating !== undefined, req.body.minimum_meals_rating,
          req.body.lower_is_better ?? null, req.body.start_value !== undefined, req.body.start_value ?? null]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Health goal not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      if (error.code === '23505') return res.status(409).json({ error: 'A goal already tracks this metric for this period.' });
      if (error.constraint === 'health_goals_lower_is_better_check') return res.status(400).json({ error: directionError });
      if (error.constraint === 'health_goals_minimum_minutes_check') {
        return res.status(400).json({ error: 'Only walking and gym goals can have a minimum duration.' });
      }
      if (['health_goals_metric_target_check', 'health_goals_minimum_meals_rating_check'].includes(error.constraint) || error.code === '22003') {
        return res.status(400).json({ error: 'Enter a valid target for this metric and period.' });
      }
      console.error('Update health goal error:', error);
      res.status(500).json({ error: 'Failed to update health goal' });
    }
  }
);

router.put('/:id/period-progress', authenticate, [
  healthGoalDate,
  body('period').isIn([...healthGoalPeriods]),
  body('current_value').custom(value => typeof value === 'number' && value >= 0 && value <= 99999999.99 &&
    Number(value.toFixed(2)) === value),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ errors: validationResult(req).array() });
  try {
    const { rows } = await pool.query(
      `WITH selected AS (
         SELECT id, period FROM health_goals WHERE id = $1 AND user_id = $2 AND period = $3 AND metric IS NULL FOR UPDATE
       ), saved AS (
         INSERT INTO health_goal_period_progress (goal_id, period, period_start, current_value)
         SELECT id, period, ${periodStart('period', '$4')}, $5 FROM selected
         ON CONFLICT (goal_id, period, period_start) DO UPDATE SET current_value = EXCLUDED.current_value
         RETURNING current_value
       ) SELECT * FROM saved`,
      [req.params.id, req.userId, req.body.period, goalDate(req.query.date), req.body.current_value],
    );
    if (!rows.length) return res.status(404).json({ error: 'Health goal not found for this period.' });
    return res.json(rows[0]);
  } catch (error) { next(error); }
});

// Delete health goal
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM health_goals WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Health goal not found' });
    }

    res.json({ message: 'Health goal deleted successfully' });
  } catch (error: any) {
    console.error('Delete health goal error:', error);
    res.status(500).json({ error: 'Failed to delete health goal' });
  }
});

export default router;
