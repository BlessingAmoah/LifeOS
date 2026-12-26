import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { goalDate, healthGoalDate, healthGoalPeriods, periodStart, type HealthGoalPeriod } from '../utils/healthGoalPeriods';

const router = express.Router();

const numericLogFields = new Map<string, [min: number, max: number, decimals: number]>([
  ['sleep_hours', [0, 24, 2]], ['energy_level', [1, 10, 0]], ['weight', [0, 999.99, 2]],
  ['blood_pressure_systolic', [0, 300, 0]], ['blood_pressure_diastolic', [0, 200, 0]],
  ['heart_rate', [0, 300, 0]], ['mental_health_score', [1, 10, 0]], ['stress_level', [1, 10, 0]],
  ['water_liters', [0, 99.99, 2]], ['steps', [0, 999999999, 0]],
  ['walking_minutes', [1, 1440, 0]], ['gym_minutes', [1, 1440, 0]],
  ['active_energy_kcal', [0, 999999, 0]], ['exercise_minutes', [0, 1440, 0]], ['stand_hours', [0, 24, 0]],
  ['healthy_meals_rating', [1, 5, 0]],
]);
const textLogFields = new Set(['exercise', 'notes', 'nutrition_notes', 'mental_health_notes', 'mood']);
const activityFields = ['walked', 'gym', 'mobility'] as const;
const activityLogFields = new Set<string>(activityFields);
const trackedFields = ['steps', ...activityFields, 'walking_minutes', 'gym_minutes',
  'active_energy_kcal', 'exercise_minutes', 'stand_hours', 'healthy_meals_rating'] as const;
const trackedFieldValidation = trackedFields.map(field => body(field).optional().custom(value => validLogValue(field, value)));
type LogValue = string | number | boolean | null;
type LogChange = { before: LogValue; after: LogValue };

const validLogValue = (field: string, value: unknown): boolean => {
  if (value === null) return true;
  if (activityLogFields.has(field)) return typeof value === 'boolean';
  const numeric = numericLogFields.get(field);
  if (!numeric) return typeof value === 'string' && (field !== 'mood' || [...value].length <= 50);
  const [min, max, decimals] = numeric;
  return typeof value === 'number' && value >= min && value <= max && Number(value.toFixed(decimals)) === value;
};
const logValue = (field: string, value: LogValue): LogValue =>
  value == null ? null : activityLogFields.has(field) ? value === true || null
    : numericLogFields.has(field) ? Number(value) : String(value).trim() || null;

router.get('/water-goal', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { rows: [user] } = await pool.query('SELECT daily_water_goal_liters FROM users WHERE id = $1', [req.userId]);
    return res.json({ target_liters: user?.daily_water_goal_liters ?? null });
  } catch (error) { next(error); }
});

router.put('/water-goal', authenticate, [
  body('target_liters').custom(value => value === null || (validLogValue('water_liters', value) && value > 0)),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a positive daily goal in litres with up to two decimal places.' });
  try {
    const { rows: [user] } = await pool.query(
      'UPDATE users SET daily_water_goal_liters = $1 WHERE id = $2 RETURNING daily_water_goal_liters',
      [req.body.target_liters, req.userId],
    );
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    return res.json({ target_liters: user.daily_water_goal_liters });
  } catch (error) { next(error); }
});

const waterGoalColumns = {
  daily: 'daily_water_goal_liters',
  weekly: 'weekly_water_goal_liters',
  monthly: 'monthly_water_goal_liters',
  quarterly: 'quarterly_water_goal_liters',
  yearly: 'yearly_water_goal_liters',
} satisfies Record<HealthGoalPeriod, string>;

router.get('/water-goals', authenticate, [healthGoalDate], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a valid calendar date.' });
  try {
    const targets = healthGoalPeriods.map(period => `('${period}', u.${waterGoalColumns[period]})`).join(', ');
    const { rows } = await pool.query(
      `SELECT goal.period, goal.target_liters, SUM(log.water_liters) AS logged_liters
       FROM users u CROSS JOIN LATERAL (VALUES ${targets}) AS goal(period, target_liters)
       LEFT JOIN health_logs log ON log.user_id = u.id
         AND log.logged_on BETWEEN ${periodStart('goal.period', '$2')} AND $2::date
         AND log.water_liters IS NOT NULL
       WHERE u.id = $1 GROUP BY goal.period, goal.target_liters`,
      [req.userId, goalDate(req.query.date)],
    );
    return res.json(rows);
  } catch (error) { next(error); }
});

router.put('/water-goals/:period', authenticate, [
  param('period').isIn([...healthGoalPeriods]),
  body('target_liters').custom((value, { req }) => value === null ||
    (typeof value === 'number' && value > 0 && value <= (req.params?.period === 'daily' ? 99.99 : 99999.99) &&
      Number(value.toFixed(2)) === value)),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a positive target in litres with up to two decimal places.' });
  try {
    const column = waterGoalColumns[req.params.period as HealthGoalPeriod];
    const { rows: [goal] } = await pool.query(
      `UPDATE users SET ${column} = $1 WHERE id = $2 RETURNING ${column} AS target_liters`,
      [req.body.target_liters, req.userId],
    );
    if (!goal) return res.status(404).json({ error: 'Account not found.' });
    return res.json(goal);
  } catch (error) { next(error); }
});

router.patch(
  '/by-date/:date',
  authenticate,
  [
    param('date').custom(isCalendarDate),
    body('log_id').optional().isUUID(),
    body('changes').isObject().bail().custom((changes, { req }) =>
      Object.entries(changes).every(([field, change]) => {
        if (!numericLogFields.has(field) && !textLogFields.has(field) && !activityLogFields.has(field)) return false;
        if (change === null || typeof change !== 'object' || Array.isArray(change)) return false;
        const { before, after } = change as LogChange;
        return validLogValue(field, before) && validLogValue(field, after) && (!!req.body.log_id || before === null);
      })
    ).withMessage('Each change must include valid before and after values for an editable health field.'),
  ],
  async (req: AuthRequest, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { log_id, changes } = req.body as { log_id?: string; changes: Record<string, LogChange> };
    const entries = Object.entries(changes);
    const key = [req.userId, req.params.date];
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (!log_id) {
          const fields = entries.map(([field]) => field);
          const inserted = await client.query(
            `INSERT INTO health_logs (user_id, logged_on, updated_at${fields.map(field => `, ${field}`).join('')})
             VALUES ($1, $2, NOW()${fields.map((_, i) => `, $${i + 3}`).join('')})
             ON CONFLICT (user_id, logged_on) DO NOTHING RETURNING *`,
            [...key, ...entries.map(([field, change]) => logValue(field, change.after))]
          );
          if (inserted.rows[0]) {
            await client.query('COMMIT');
            return res.status(201).json(inserted.rows[0]);
          }
        }

        // Compare and write under the same row lock so a resolution cannot overwrite a newer edit.
        const { rows: [current] } = await client.query(
          'SELECT * FROM health_logs WHERE user_id = $1 AND logged_on = $2 FOR UPDATE', key
        );
        if (!current || (log_id && current.id !== log_id.toLowerCase())) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Health log not found' });
        }

        const conflicts = [];
        const updates: [string, LogValue][] = [];
        for (const [field, change] of entries) {
          const saved = logValue(field, current[field]);
          const after = logValue(field, change.after);
          if (saved === after) continue;
          if (saved === logValue(field, change.before)) updates.push([field, after]);
          else conflicts.push({ field, saved, draft: after });
        }
        if (conflicts.length) {
          await client.query('ROLLBACK');
          return res.status(409).json({ log_id: current.id, conflicts });
        }

        const saved = updates.length ? (await client.query(
          `UPDATE health_logs
           SET ${['updated_at = NOW()', ...updates.map(([field], i) => `${field} = $${i + 3}`)].join(', ')}
           WHERE user_id = $1 AND logged_on = $2 RETURNING *`,
          [...key, ...updates.map(([, value]) => value)]
        )).rows[0] : current;
        await client.query('COMMIT');
        return res.json(saved);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('Save health log error:', error);
      return res.status(500).json({ error: 'Failed to save health log' });
    }
  }
);

// Get all health logs
router.get(
  '/',
  authenticate,
  [
    query('start_date').optional().isISO8601({ strict: true }),
    query('end_date').optional().isISO8601({ strict: true }),
    query('limit').optional().isInt({ min: 1, max: 100 }),
    query('offset').optional().isInt({ min: 0 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { limit = 50, offset = 0, start_date, end_date } = req.query;

      const result = await pool.query(
        `SELECT * FROM health_logs 
         WHERE user_id = $1
           AND ($4::date IS NULL OR logged_on >= $4::date)
           AND ($5::date IS NULL OR logged_on <= $5::date)
         ORDER BY logged_on DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [req.userId, limit, offset, start_date ?? null, end_date ?? null]
      );

      res.json(result.rows);
    } catch (error: any) {
      console.error('Get health logs error:', error);
      res.status(500).json({ error: 'Failed to fetch health logs' });
    }
  }
);

// Get single health log
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM health_logs WHERE id = $1 AND user_id = $2',
      [req.params.id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Health log not found' });
    }

    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get health log error:', error);
    res.status(500).json({ error: 'Failed to fetch health log' });
  }
});

// Create health log
router.post(
  '/',
  authenticate,
  [
    body('create_only').optional().custom(value => typeof value === 'boolean').withMessage('create_only must be a boolean'),
    body('exercise').optional().isString(),
    body('sleep_hours').optional().isFloat({ min: 0, max: 24 }).bail().custom(value => validLogValue('sleep_hours', Number(value))),
    body('water_liters').optional().custom(value => validLogValue('water_liters', value)),
    ...trackedFieldValidation,
    body('energy_level').optional().isInt({ min: 1, max: 10 }),
    body('notes').optional().isString(),
    body('logged_on').optional().custom(isCalendarDate),
    body('nutrition_notes').optional().isString(),
    body('weight').optional().isFloat({ min: 0 }),
    body('blood_pressure_systolic').optional().isInt({ min: 0, max: 300 }),
    body('blood_pressure_diastolic').optional().isInt({ min: 0, max: 200 }),
    body('heart_rate').optional().isInt({ min: 0, max: 300 }),
    body('mental_health_score').optional().isInt({ min: 1, max: 10 }),
    body('mental_health_notes').optional().isString(),
    body('mood').optional().isString(),
    body('stress_level').optional().isInt({ min: 1, max: 10 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { 
        exercise, sleep_hours, energy_level, notes, logged_on, water_liters,
        nutrition_notes, weight, blood_pressure_systolic, blood_pressure_diastolic,
        heart_rate, mental_health_score, mental_health_notes, mood, stress_level, create_only
      } = req.body;
      const loggedOn = logged_on || new Date().toISOString().split('T')[0];

      const result = await pool.query(
        `INSERT INTO health_logs (
          user_id, exercise, sleep_hours, energy_level, notes, logged_on,
          nutrition_notes, weight, blood_pressure_systolic, blood_pressure_diastolic,
          heart_rate, mental_health_score, mental_health_notes, mood, stress_level, water_liters,
          ${trackedFields.join(', ')}, updated_at
        )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
          ${trackedFields.map((_, index) => `$${index + 17}`).join(', ')}, NOW())
         ON CONFLICT (user_id, logged_on)
         ${create_only ? 'DO NOTHING' : `DO UPDATE SET
           exercise = EXCLUDED.exercise,
           sleep_hours = EXCLUDED.sleep_hours,
           energy_level = EXCLUDED.energy_level,
           notes = EXCLUDED.notes,
           nutrition_notes = EXCLUDED.nutrition_notes,
           weight = EXCLUDED.weight,
           blood_pressure_systolic = EXCLUDED.blood_pressure_systolic,
           blood_pressure_diastolic = EXCLUDED.blood_pressure_diastolic,
           heart_rate = EXCLUDED.heart_rate,
           mental_health_score = EXCLUDED.mental_health_score,
           mental_health_notes = EXCLUDED.mental_health_notes,
           mood = EXCLUDED.mood,
           stress_level = EXCLUDED.stress_level,
           ${water_liters !== undefined ? 'water_liters = EXCLUDED.water_liters,' : ''}
           ${trackedFields.filter(field => req.body[field] !== undefined).map(field => `${field} = EXCLUDED.${field},`).join(' ')}
           updated_at = NOW()`}
         RETURNING *`,
        [
          req.userId, exercise, sleep_hours, energy_level, notes, loggedOn,
          nutrition_notes, weight, blood_pressure_systolic, blood_pressure_diastolic,
          heart_rate, mental_health_score, mental_health_notes, mood, stress_level, water_liters,
          ...trackedFields.map(field => req.body[field])
        ]
      );

      if (result.rows.length === 0) {
        return res.status(409).json({ error: 'A health log already exists for that date.' });
      }

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create health log error:', error);
      res.status(500).json({ error: 'Failed to create health log' });
    }
  }
);

// Update health log
router.put(
  '/:id',
  authenticate,
  [
    body('exercise').optional().isString(),
    body('sleep_hours').optional({ values: 'null' }).isFloat({ min: 0, max: 24 }).bail().custom(value => validLogValue('sleep_hours', Number(value))),
    body('water_liters').optional().custom(value => validLogValue('water_liters', value)),
    ...trackedFieldValidation,
    body('energy_level').optional({ values: 'null' }).isInt({ min: 1, max: 10 }),
    body('notes').optional().isString(),
    body('logged_on').optional().custom(isCalendarDate),
    body('nutrition_notes').optional().isString(),
    body('weight').optional({ values: 'null' }).isFloat({ min: 0 }),
    body('blood_pressure_systolic').optional({ values: 'null' }).isInt({ min: 0, max: 300 }),
    body('blood_pressure_diastolic').optional({ values: 'null' }).isInt({ min: 0, max: 200 }),
    body('heart_rate').optional({ values: 'null' }).isInt({ min: 0, max: 300 }),
    body('mental_health_score').optional({ values: 'null' }).isInt({ min: 1, max: 10 }),
    body('mental_health_notes').optional().isString(),
    body('mood').optional().isString(),
    body('stress_level').optional({ values: 'null' }).isInt({ min: 1, max: 10 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const fields = ['exercise', 'sleep_hours', 'water_liters', 'energy_level', 'notes', 'logged_on', 'nutrition_notes', 'weight',
        'blood_pressure_systolic', 'blood_pressure_diastolic', 'heart_rate', 'mental_health_score', 'mental_health_notes',
        'mood', 'stress_level', ...trackedFields].filter(field => Object.prototype.hasOwnProperty.call(req.body, field));
      const result = await pool.query(
        `UPDATE health_logs
         SET ${['updated_at = NOW()', ...fields.map((field, index) => `${field} = $${index + 3}`)].join(', ')}
         WHERE id = $1 AND user_id = $2
         RETURNING *`,
        [req.params.id, req.userId, ...fields.map(field => req.body[field])]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Health log not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Update health log error:', error);
      res.status(500).json({ error: 'Failed to update health log' });
    }
  }
);

// Delete health log
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM health_logs WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Health log not found' });
    }

    res.json({ message: 'Health log deleted successfully' });
  } catch (error: any) {
    console.error('Delete health log error:', error);
    res.status(500).json({ error: 'Failed to delete health log' });
  }
});

export default router;
