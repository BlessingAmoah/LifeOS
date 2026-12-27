import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
const safeZone = (value: string) => {
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/.test(value)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
};
const nullable = { values: 'null' } as const;
const scheduleFields = [
  body('interview_date').optional(nullable).custom(isCalendarDate),
  body('interview_time').optional(nullable).isString().bail().matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  body('follow_up_local').optional(nullable).isString().bail().matches(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
    .bail().custom(value => isCalendarDate(value.slice(0, 10))),
  body(['interview_time_zone', 'follow_up_time_zone']).optional(nullable).isString().bail().custom(safeZone),
];

async function scheduledInstant(local: string | null, zone: string | null) {
  if (!local || !zone) return null;
  const { rows: [row] } = await pool.query<{ instant: Date }>(`
    SELECT ($1::timestamp AT TIME ZONE name) AS instant FROM pg_timezone_names
    WHERE name = $2 AND ($1::timestamp AT TIME ZONE name) AT TIME ZONE name = $1::timestamp`, [local, zone]);
  return row?.instant ?? null;
}

async function readSchedule(input: Record<string, string | null | undefined>) {
  const { interview_date, interview_time, interview_time_zone, follow_up_local, follow_up_time_zone } = input;
  if (Boolean(interview_time) !== Boolean(interview_time_zone) || (interview_time && !interview_date) ||
      Boolean(follow_up_local) !== Boolean(follow_up_time_zone)) return null;
  const [interviewAt, followUpAt] = await Promise.all([
    scheduledInstant(interview_time ? `${interview_date}T${interview_time}` : null, interview_time_zone ?? null),
    scheduledInstant(follow_up_local ?? null, follow_up_time_zone ?? null),
  ]);
  if ((interview_time && !interviewAt) || (follow_up_local && !followUpAt)) return null;
  return { interviewAt, followUpAt };
}
const invalidSchedule = 'Choose a date, time and valid time zone together. The time must exist in that zone.';

// Get all interview prep entries
router.get(
  '/',
  authenticate,
  [
    query('company').optional().isString(),
    query('outcome').optional().isIn(['pending', 'passed', 'failed', 'withdrawn', 'offer']),
    query('interview_type').optional().isIn(['phone', 'video', 'onsite', 'technical', 'behavioral', 'panel', 'final']),
    query('start_date').optional().isISO8601({ strict: true }),
    query('end_date').optional().isISO8601({ strict: true }),
    query('limit').optional().isInt({ min: 1, max: 1000 }),
    query('offset').optional().isInt({ min: 0 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { company, outcome, interview_type, limit = 100, offset = 0, start_date, end_date } = req.query;

      let query = 'SELECT * FROM interview_prep WHERE user_id = $1';
      const params: any[] = [req.userId];
      let paramIndex = 2;

      if (company) {
        query += ` AND company = $${paramIndex++}`;
        params.push(company);
      }
      if (outcome) {
        query += ` AND outcome = $${paramIndex++}`;
        params.push(outcome);
      }
      if (interview_type) {
        query += ` AND interview_type = $${paramIndex++}`;
        params.push(interview_type);
      }

      query += ` AND ($${paramIndex}::date IS NULL OR interview_date >= $${paramIndex}::date)
                 AND ($${paramIndex + 1}::date IS NULL OR interview_date <= $${paramIndex + 1}::date)
                 ORDER BY interview_date DESC NULLS LAST, created_at DESC, id DESC LIMIT $${paramIndex + 2} OFFSET $${paramIndex + 3}`;
      params.push(start_date ?? null, end_date ?? null, limit, offset);

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (error: any) {
      console.error('Get interview prep error:', error);
      res.status(500).json({ error: 'Failed to fetch interview prep entries' });
    }
  }
);

router.get('/next-schedule', authenticate, query('zone').isString().bail().custom(safeZone),
  query('mode').optional().isIn(['queue']),
  async (req: AuthRequest, res, next) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid time zone.' });
    try {
      const { rows } = await pool.query(`
        WITH clock AS (
          SELECT name AS zone, (now() AT TIME ZONE name)::date AS today
          FROM pg_timezone_names WHERE name = $2
        ), next_events AS (
          SELECT DISTINCT ON (CASE WHEN $3::boolean THEN event.kind ELSE '' END)
            i.id, event.kind, event.scheduled_at, event.day, event.zone, event.sort_at
          FROM interview_prep i CROSS JOIN clock
          CROSS JOIN LATERAL (
            SELECT 'interview' AS kind, i.interview_at AS scheduled_at, to_char(i.interview_date, 'YYYY-MM-DD') AS day,
              i.interview_time_zone AS zone,
              COALESCE(i.interview_at, (i.interview_date + time '23:59:59.999') AT TIME ZONE clock.zone) AS sort_at
            WHERE i.outcome = 'pending' AND (i.interview_at >= now()
              OR (i.interview_at IS NULL AND i.interview_date >= clock.today))
            UNION ALL
            SELECT 'follow-up', i.follow_up_at, NULL, i.follow_up_time_zone, i.follow_up_at
            WHERE i.outcome <> 'withdrawn' AND i.follow_up_at IS NOT NULL AND i.follow_up_completed_at IS NULL
          ) event
          WHERE i.user_id = $1
          ORDER BY CASE WHEN $3::boolean THEN event.kind ELSE '' END, event.sort_at, i.id, event.kind
        )
        SELECT to_jsonb(i) AS interview, event.kind, event.scheduled_at, event.day, event.zone
        FROM next_events event JOIN interview_prep i ON i.id = event.id
        ORDER BY event.sort_at, i.id, event.kind`, [req.userId, req.query.zone, req.query.mode === 'queue']);
      res.json(rows.map(({ scheduled_at, day, ...event }) => ({ ...event, date: scheduled_at ?? day })));
    } catch (error) { next(error); }
  });

// Get single interview prep entry
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'SELECT * FROM interview_prep WHERE id = $1 AND user_id = $2',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Interview prep entry not found' });
    }
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get interview prep error:', error);
    res.status(500).json({ error: 'Failed to fetch interview prep entry' });
  }
});

// Create interview prep entry
router.post(
  '/',
  authenticate,
  [
    body('company').notEmpty().isString().trim(),
    body('role').notEmpty().isString().trim(),
    ...scheduleFields,
    body('interview_type').optional(nullable).isIn(['phone', 'video', 'onsite', 'technical', 'behavioral', 'panel', 'final']),
    body('stage').optional().isString(),
    body('preparation_notes').optional().isString(),
    body('questions_prepared').optional().isArray(),
    body('answers_prepared').optional().isArray(),
    body('feedback').optional().isString(),
    body('outcome').optional().isIn(['pending', 'passed', 'failed', 'withdrawn', 'offer']),
    body('follow_up_actions').optional().isArray(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { company, role, interview_date, interview_type, stage, preparation_notes, questions_prepared, answers_prepared, feedback, outcome = 'pending', follow_up_actions } = req.body;
      const schedule = await readSchedule(req.body);
      if (!schedule) return res.status(400).json({ error: invalidSchedule });

      const result = await pool.query(
        `INSERT INTO interview_prep (user_id, company, role, interview_date, interview_type, stage, preparation_notes,
           questions_prepared, answers_prepared, feedback, outcome, follow_up_actions, interview_at, interview_time_zone,
           follow_up_at, follow_up_time_zone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING *`,
        [
          req.userId,
          company,
          role,
          interview_date || null,
          interview_type || null,
          stage || null,
          preparation_notes || null,
          questions_prepared || [],
          answers_prepared || [],
          feedback || null,
          outcome,
          follow_up_actions || [],
          schedule.interviewAt, req.body.interview_time_zone ?? null,
          schedule.followUpAt, req.body.follow_up_time_zone ?? null,
        ]
      );

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create interview prep error:', error);
      res.status(500).json({ error: 'Failed to create interview prep entry' });
    }
  }
);

// Update interview prep entry
router.patch('/:id/follow-up', authenticate, [
  body('action').isIn(['complete', 'reschedule']),
  body('scheduled_at').isISO8601({ strict: true }),
  body('scheduled_zone').optional({ values: 'null' }).isString(),
  ...scheduleFields,
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: invalidSchedule });
  const { action, scheduled_at, scheduled_zone, follow_up_local, follow_up_time_zone } = req.body;
  const args = [req.params.id, req.userId, scheduled_at, scheduled_zone ?? null];
  const condition = `id = $1 AND user_id = $2 AND follow_up_at = $3::timestamptz
    AND follow_up_time_zone IS NOT DISTINCT FROM $4 AND follow_up_completed_at IS NULL AND outcome <> 'withdrawn'`;
  try {
    const schedule = action === 'reschedule' && await readSchedule({ follow_up_local, follow_up_time_zone });
    if (action === 'reschedule' && (!schedule || !schedule.followUpAt || schedule.followUpAt.getTime() <= Date.now())) {
      return res.status(400).json({ error: 'Choose a valid future follow-up date, time and time zone.' });
    }
    const result = action === 'complete'
      ? await pool.query(`UPDATE interview_prep SET follow_up_completed_at = now(), updated_at = now() WHERE ${condition} RETURNING *`, args)
      : await pool.query(`UPDATE interview_prep SET follow_up_at = $5, follow_up_time_zone = $6, updated_at = now()
          WHERE ${condition} RETURNING *`, [...args, schedule && schedule.followUpAt, follow_up_time_zone]);
    if (!result.rowCount) return res.status(409).json({ error: 'This follow-up is no longer current. Refresh and review the schedule.' });
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

router.put(
  '/:id',
  authenticate,
  [
    body('company').optional().isString().trim(),
    body('role').optional().isString().trim(),
    ...scheduleFields,
    body('interview_type').optional(nullable).isIn(['phone', 'video', 'onsite', 'technical', 'behavioral', 'panel', 'final']),
    body('stage').optional().isString(),
    body('preparation_notes').optional().isString(),
    body('questions_prepared').optional().isArray(),
    body('answers_prepared').optional().isArray(),
    body('feedback').optional().isString(),
    body('outcome').optional().isIn(['pending', 'passed', 'failed', 'withdrawn', 'offer']),
    body('follow_up_actions').optional().isArray(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { company, role, interview_date, interview_type, stage, preparation_notes, questions_prepared, answers_prepared, feedback, outcome, follow_up_actions } = req.body;
      const schedule = await readSchedule(req.body);
      if (!schedule) return res.status(400).json({ error: invalidSchedule });

      // Check if entry exists and belongs to user
      const checkResult = await pool.query(
        'SELECT * FROM interview_prep WHERE id = $1 AND user_id = $2',
        [id, req.userId]
      );
      if (checkResult.rows.length === 0) {
        return res.status(404).json({ error: 'Interview prep entry not found' });
      }

      // Build update query dynamically
      const updates: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (company !== undefined) {
        updates.push(`company = $${paramIndex++}`);
        values.push(company);
      }
      if (role !== undefined) {
        updates.push(`role = $${paramIndex++}`);
        values.push(role);
      }
      if (interview_date !== undefined) {
        if (req.body.interview_time === undefined && req.body.interview_time_zone === undefined) {
          updates.push(`interview_at = CASE WHEN interview_date = $${paramIndex}::date THEN interview_at END`,
            `interview_time_zone = CASE WHEN interview_date = $${paramIndex}::date THEN interview_time_zone END`);
        }
        updates.push(`interview_date = $${paramIndex++}`);
        values.push(interview_date);
      }
      if (req.body.interview_time !== undefined || req.body.interview_time_zone !== undefined) {
        updates.push(`interview_at = $${paramIndex++}`, `interview_time_zone = $${paramIndex++}`);
        values.push(schedule.interviewAt, req.body.interview_time_zone ?? null);
      }
      if (req.body.follow_up_local !== undefined || req.body.follow_up_time_zone !== undefined) {
        updates.push(`follow_up_at = $${paramIndex++}`, `follow_up_time_zone = $${paramIndex++}`);
        values.push(schedule.followUpAt, req.body.follow_up_time_zone ?? null);
      }
      if (interview_type !== undefined) {
        updates.push(`interview_type = $${paramIndex++}`);
        values.push(interview_type);
      }
      if (stage !== undefined) {
        updates.push(`stage = $${paramIndex++}`);
        values.push(stage);
      }
      if (preparation_notes !== undefined) {
        updates.push(`preparation_notes = $${paramIndex++}`);
        values.push(preparation_notes);
      }
      if (questions_prepared !== undefined) {
        updates.push(`questions_prepared = $${paramIndex++}`);
        values.push(questions_prepared);
      }
      if (answers_prepared !== undefined) {
        updates.push(`answers_prepared = $${paramIndex++}`);
        values.push(answers_prepared);
      }
      if (feedback !== undefined) {
        updates.push(`feedback = $${paramIndex++}`);
        values.push(feedback);
      }
      if (outcome !== undefined) {
        updates.push(`outcome = $${paramIndex++}`);
        values.push(outcome);
      }
      if (follow_up_actions !== undefined) {
        updates.push(`follow_up_actions = $${paramIndex++}`);
        values.push(follow_up_actions);
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      values.push(id, req.userId);
      const result = await pool.query(
        `UPDATE interview_prep SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $${paramIndex++} AND user_id = $${paramIndex++}
         RETURNING *`,
        values
      );

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Update interview prep error:', error);
      res.status(500).json({ error: 'Failed to update interview prep entry' });
    }
  }
);

// Delete interview prep entry
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM interview_prep WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Interview prep entry not found' });
    }
    res.json({ message: 'Interview prep entry deleted successfully' });
  } catch (error: any) {
    console.error('Delete interview prep error:', error);
    res.status(500).json({ error: 'Failed to delete interview prep entry' });
  }
});

export default router;
