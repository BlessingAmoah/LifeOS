import express from 'express';
import { body, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();
const frequencies = ['daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'];
const scheduleFields = [
  body('recurring').optional().custom(value => typeof value === 'boolean').withMessage('Recurring must be true or false.'),
  body('scheduled_on').optional({ values: 'null' }).isString().bail()
    .matches(/^(?!0000|9999)\d{4}-\d{2}-\d{2}$/).bail().isISO8601({ strict: true })
    .withMessage('Enter a valid calendar date (YYYY-MM-DD).'),
];
const missingScheduleDate = 'Choose a date for a one-time habit.';

// Get all habits with stats (streak, success rate)
router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const { identity_link } = req.query;
    let query = 'SELECT *, scheduled_on::text AS scheduled_on FROM habits WHERE user_id = $1 AND converted_at IS NULL';
    const params: any[] = [req.userId];
    
    if (identity_link) {
      query += ' AND identity_link = $2';
      params.push(identity_link);
    }
    
    query += ' ORDER BY created_at DESC';
    
    const habitsResult = await pool.query(query, params);

    // Get stats for each habit
    const habitsWithStats = await Promise.all(
      habitsResult.rows.map(async (habit) => {
        // Get all logs for this habit
        const logsResult = await pool.query(
          'SELECT completed_on::text AS completed_on, status FROM habit_logs WHERE habit_id = $1 ORDER BY completed_on DESC',
          [habit.id]
        );

        const allLogs = logsResult.rows.map((row: any) => ({
          date: row.completed_on,
          status: row.status || 'completed',
        }));

        return {
          ...habit,
          calendarData: allLogs.map((log: any) => log.date), // Array of completion dates (YYYY-MM-DD format)
          calendarDataWithStatus: allLogs, // Array with status for calendar view
        };
      })
    );

    res.json(habitsWithStats);
  } catch (error: any) {
    console.error('Get habits error:', error);
    res.status(500).json({ error: 'Failed to fetch habits' });
  }
});

// Get single habit with logs
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const habitResult = await pool.query(
      'SELECT *, scheduled_on::text AS scheduled_on FROM habits WHERE id = $1 AND user_id = $2',
      [req.params.id, req.userId]
    );

    if (habitResult.rows.length === 0) {
      return res.status(404).json({ error: 'Habit not found' });
    }

    const logsResult = await pool.query(
      'SELECT * FROM habit_logs WHERE habit_id = $1 ORDER BY completed_on DESC',
      [req.params.id]
    );

    res.json({
      ...habitResult.rows[0],
      logs: logsResult.rows
    });
  } catch (error: any) {
    console.error('Get habit error:', error);
    res.status(500).json({ error: 'Failed to fetch habit' });
  }
});

// Create habit
router.post(
  '/',
  authenticate,
  [
    body('name').notEmpty().isString(),
    body('category').optional().isString(),
    body('frequency').isIn(frequencies),
    body('identity_link').optional().isString(),
    ...scheduleFields,
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, category, frequency, identity_link, recurring = true, scheduled_on = null } = req.body;
      if (!recurring) return res.status(400).json({ error: 'Add a one-time activity as a task in Planner.' });

      const result = await pool.query(
        `INSERT INTO habits (user_id, name, category, frequency, identity_link, recurring, scheduled_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *, scheduled_on::text AS scheduled_on`,
        [req.userId, name, category, frequency, identity_link, recurring, scheduled_on]
      );

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create habit error:', error);
      res.status(500).json({ error: 'Failed to create habit' });
    }
  }
);

// Update habit
router.put(
  '/:id',
  authenticate,
  [
    body('name').optional().isString(),
    body('category').optional().isString(),
    body('frequency').optional().isIn(frequencies),
    body('identity_link').optional().isString(),
    ...scheduleFields,
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, category, frequency, identity_link, recurring, scheduled_on } = req.body;

      const result = await pool.query(
        `UPDATE habits 
         SET name = COALESCE($1, name),
             category = COALESCE($2, category),
             frequency = COALESCE($3, frequency),
             identity_link = COALESCE($4, identity_link),
             recurring = COALESCE($5, recurring),
             scheduled_on = CASE WHEN $6 THEN $7::date ELSE scheduled_on END
         WHERE id = $8 AND user_id = $9 AND converted_at IS NULL
         RETURNING *, scheduled_on::text AS scheduled_on`,
        [name, category, frequency, identity_link, recurring, scheduled_on !== undefined, scheduled_on, req.params.id, req.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Habit not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      if (error.code === '23514' && error.constraint === 'habits_one_time_date_required') {
        return res.status(400).json({ error: missingScheduleDate });
      }
      console.error('Update habit error:', error);
      res.status(500).json({ error: 'Failed to update habit' });
    }
  }
);

// Delete habit
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM habits WHERE id = $1 AND user_id = $2 AND converted_at IS NULL RETURNING id',
      [req.params.id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Habit not found' });
    }

    res.json({ message: 'Habit deleted successfully' });
  } catch (error: any) {
    console.error('Delete habit error:', error);
    res.status(500).json({ error: 'Failed to delete habit' });
  }
});

// Log habit completion
router.post(
  '/:id/logs',
  authenticate,
  [
    body('completed_on').optional().isString().bail().matches(/^\d{4}-\d{2}-\d{2}(?:T|$)/).bail().isISO8601({ strict: true }),
    body('status').optional().isIn(['completed', 'not_completed', 'partial', 'not_today']),
    body('expected_version').optional().isString().bail().matches(/^\d{1,10}$/),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      // Verify habit belongs to user
      const habitCheck = await pool.query(
        'SELECT recurring, frequency, scheduled_on::text AS scheduled_on FROM habits WHERE id = $1 AND user_id = $2 AND converted_at IS NULL',
        [req.params.id, req.userId]
      );

      if (habitCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Habit not found' });
      }

      // Format date in local timezone (YYYY-MM-DD)
      const formatDateLocal = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      };
      
      const completedOn = req.body.completed_on?.slice(0, 10) ?? formatDateLocal(new Date());
      const habit = habitCheck.rows[0];
      if (!habit.recurring && completedOn !== habit.scheduled_on) {
        return res.status(400).json({ error: 'Log this one-time habit on its scheduled date.' });
      }
      if (habit.recurring && habit.frequency === 'weekdays') {
        const weekday = new Date(`${completedOn}T00:00:00Z`).getUTCDay();
        if (weekday === 0 || weekday === 6 || (habit.scheduled_on && completedOn < habit.scheduled_on)) {
          return res.status(400).json({ error: 'Log this habit Monday to Friday, on or after its start date.' });
        }
      }
      const status = req.body.status || 'completed';
      const expectedVersion = req.body.expected_version;
      if (expectedVersion) {
        const result = await pool.query(
          `WITH active AS (SELECT id FROM habits WHERE id = $1 AND user_id = $4 AND converted_at IS NULL FOR SHARE)
           UPDATE habit_logs l SET status = $3 FROM active
           WHERE l.habit_id = active.id AND l.completed_on = $2 AND l.xmin::text = $5
           RETURNING l.*, l.xmin::text AS version`,
          [req.params.id, completedOn, status, req.userId, expectedVersion]
        );
        return result.rowCount ? res.json(result.rows[0]) : res.status(409).json({ error: 'This check-in has changed.' });
      }

      const result = await pool.query(
        `INSERT INTO habit_logs (habit_id, completed_on, status)
         SELECT id, $2, $3 FROM habits WHERE id = $1 AND user_id = $4 AND converted_at IS NULL FOR SHARE
         ON CONFLICT (habit_id, completed_on) 
         DO UPDATE SET status = $3
         RETURNING *, xmin::text AS version`,
        [req.params.id, completedOn, status, req.userId]
      );

      if (!result.rows.length) return res.status(404).json({ error: 'Habit not found' });
      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Log habit error:', error);
      res.status(500).json({ error: 'Failed to log habit' });
    }
  }
);

// Delete habit log
router.delete('/:id/logs/:logId', authenticate, async (req: AuthRequest, res) => {
  try {
    const version = req.query.expected_version;
    if (version !== undefined && (typeof version !== 'string' || !/^\d{1,10}$/.test(version))) {
      return res.status(400).json({ error: 'Choose a valid check-in version.' });
    }
    const result = await pool.query(
      `WITH active AS (SELECT id FROM habits WHERE id = $2 AND user_id = $3 AND converted_at IS NULL FOR SHARE)
       DELETE FROM habit_logs l USING active WHERE l.id = $1 AND l.habit_id = active.id
         AND ($4::text IS NULL OR l.xmin::text = $4) RETURNING l.id`,
      [req.params.logId, req.params.id, req.userId, version ?? null]
    );

    if (result.rows.length === 0) {
      return res.status(version ? 409 : 404).json({ error: version ? 'This check-in has changed.' : 'Habit log not found' });
    }

    res.json({ message: 'Habit log deleted successfully' });
  } catch (error: any) {
    console.error('Delete habit log error:', error);
    res.status(500).json({ error: 'Failed to delete habit log' });
  }
});

export default router;
