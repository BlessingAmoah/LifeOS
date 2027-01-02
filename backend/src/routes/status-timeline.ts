import express from 'express';
import { body, param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
const statusColumns = `id, user_id, case_type, current_status, TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
  TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date, notes, created_at, updated_at`;
const optionalEndDate = () => body('end_date').optional({ values: 'null' })
  .customSanitizer(value => value === '' ? null : value)
  .custom(value => value === null || isCalendarDate(value));
const stepSources = {
  appointment: { table: 'immigration_appointments', column: 'appointment_id' },
  deadline: { table: 'deadlines_reminders', column: 'deadline_id' },
  document: { table: 'document_checklist', column: 'document_id' },
};

router.get('/case-steps', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT s.case_id,
        CASE WHEN a.id IS NOT NULL THEN 'appointment' WHEN d.id IS NOT NULL THEN 'deadline' ELSE 'document' END AS kind,
        COALESCE(a.id, d.id, doc.id) AS record_id
      FROM immigration_case_steps s JOIN status_timeline c ON c.id = s.case_id
      LEFT JOIN immigration_appointments a ON a.id = s.appointment_id AND a.user_id = c.user_id
      LEFT JOIN deadlines_reminders d ON d.id = s.deadline_id AND d.user_id = c.user_id
      LEFT JOIN document_checklist doc ON doc.id = s.document_id AND doc.user_id = c.user_id
      WHERE c.user_id = $1 AND COALESCE(a.id, d.id, doc.id) IS NOT NULL`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.put('/:id/case-steps/:kind/:record', authenticate, [
  param(['id', 'record']).isUUID(),
  param('kind').isIn(Object.keys(stepSources)),
  body('linked').custom(value => typeof value === 'boolean'),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid case and source record.' });
  const { id, kind, record } = req.params;
  const { table, column } = stepSources[kind as keyof typeof stepSources];
  const args = [id, record, req.userId];
  try {
    if (req.body.linked) {
      const result = await pool.query(`WITH owned AS (
          SELECT c.id AS case_id, r.id AS record_id FROM status_timeline c
          CROSS JOIN ${table} r WHERE c.id = $1 AND r.id = $2 AND c.user_id = $3 AND r.user_id = $3
        ), added AS (
          INSERT INTO immigration_case_steps (case_id, ${column}) SELECT case_id, record_id FROM owned
          ON CONFLICT (case_id, ${column}) DO NOTHING
        ) SELECT case_id FROM owned`, args);
      if (!result.rowCount) return res.status(404).json({ error: 'The case or source record is not available.' });
    } else {
      await pool.query(`DELETE FROM immigration_case_steps s USING status_timeline c
        WHERE c.id = s.case_id AND c.id = $1 AND s.${column} = $2 AND c.user_id = $3`, args);
    }
    res.sendStatus(204);
  } catch (error) { next(error); }
});

// Get all status timeline entries
router.get('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT ${statusColumns} FROM status_timeline WHERE user_id = $1 ORDER BY start_date DESC, created_at DESC`,
      [req.userId]
    );
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error fetching status timeline:', error);
    res.status(500).json({ error: 'Failed to fetch status timeline' });
  }
});

// Get a single entry
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(`SELECT ${statusColumns} FROM status_timeline WHERE id = $1 AND user_id = $2`, [id, req.userId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Status timeline entry not found' });
    }

    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Error fetching status timeline entry:', error);
    res.status(500).json({ error: 'Failed to fetch status timeline entry' });
  }
});

// Create a new entry
router.post(
  '/',
  authenticate,
  [
    body('case_type').notEmpty().trim(),
    body('current_status').notEmpty().trim(),
    body('start_date').custom(isCalendarDate),
    optionalEndDate(),
    body('notes').optional().trim(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { case_type, current_status, start_date, end_date, notes } = req.body;
      const result = await pool.query(
        `INSERT INTO status_timeline (user_id, case_type, current_status, start_date, end_date, notes)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${statusColumns}`,
        [req.userId, case_type, current_status, start_date, end_date ?? null, notes || null]
      );

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Error creating status timeline entry:', error);
      res.status(500).json({ error: 'Failed to create status timeline entry' });
    }
  }
);

// Update an entry
router.put(
  '/:id',
  authenticate,
  [
    body('case_type').optional().trim(),
    body('current_status').optional().trim(),
    body('start_date').optional().custom(isCalendarDate),
    optionalEndDate(),
    body('notes').optional().trim(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { case_type, current_status, start_date, end_date, notes } = req.body;
      const updates: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (case_type !== undefined) {
        updates.push(`case_type = $${paramIndex++}`);
        values.push(case_type);
      }
      if (current_status !== undefined) {
        updates.push(`current_status = $${paramIndex++}`);
        values.push(current_status);
      }
      if (start_date !== undefined) {
        updates.push(`start_date = $${paramIndex++}`);
        values.push(start_date);
      }
      if (end_date !== undefined) {
        updates.push(`end_date = $${paramIndex++}`);
        values.push(end_date);
      }
      if (notes !== undefined) {
        updates.push(`notes = $${paramIndex++}`);
        values.push(notes);
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      values.push(id, req.userId);
      const query = `UPDATE status_timeline SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP 
                     WHERE id = $${paramIndex++} AND user_id = $${paramIndex++} RETURNING ${statusColumns}`;

      const result = await pool.query(query, values);

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Status timeline entry not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Error updating status timeline entry:', error);
      res.status(500).json({ error: 'Failed to update status timeline entry' });
    }
  }
);

// Deadlines a path created for this case. Ones also linked to another case stay, because that case still uses them.
const casePathDeadlines = `SELECT p.deadline_id FROM immigration_path_steps p
  WHERE p.case_id = $1 AND p.user_id = $2 AND p.deadline_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM immigration_case_steps s WHERE s.deadline_id = p.deadline_id AND s.case_id <> $1)`;

router.get('/:id/delete-impact', authenticate, param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid case.' });
  try {
    const { rows } = await pool.query(`SELECT
        (SELECT COUNT(*)::int FROM (${casePathDeadlines}) path) AS path_deadlines,
        (SELECT COUNT(*)::int FROM immigration_case_steps s WHERE s.case_id = $1 AND s.deadline_id IS NOT NULL
          AND s.deadline_id NOT IN (SELECT deadline_id FROM immigration_path_steps WHERE case_id = $1 AND deadline_id IS NOT NULL)) AS kept_deadlines
      WHERE EXISTS (SELECT 1 FROM status_timeline WHERE id = $1 AND user_id = $2)`, [req.params.id, req.userId]);
    if (!rows.length) return res.status(404).json({ error: 'Status timeline entry not found' });
    res.json(rows[0]);
  } catch (error) { next(error); }
});

// Deleting a case also removes the deadlines its paths created (and their reminders); deadlines linked by hand are kept.
router.delete('/:id', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(404).json({ error: 'Status timeline entry not found' });
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query('BEGIN');
    const { rows: pathDeadlines } = await client.query(`${casePathDeadlines}
      AND EXISTS (SELECT 1 FROM status_timeline WHERE id = $1 AND user_id = $2) FOR UPDATE OF p`, [id, req.userId]);
    const result = await client.query('DELETE FROM status_timeline WHERE id = $1 AND user_id = $2 RETURNING id', [id, req.userId]);
    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Status timeline entry not found' });
    }
    const deadlineIds = pathDeadlines.map(row => row.deadline_id);
    if (deadlineIds.length) {
      await client.query(`DELETE FROM notifications WHERE user_id = $1 AND type = 'deadline' AND related_id = ANY($2::uuid[])`, [req.userId, deadlineIds]);
      await client.query('DELETE FROM deadlines_reminders WHERE user_id = $1 AND id = ANY($2::uuid[])', [req.userId, deadlineIds]);
    }
    await client.query('COMMIT');
    res.json({ message: 'Status timeline entry deleted successfully', deleted_deadlines: deadlineIds.length });
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => undefined);
    console.error('Error deleting status timeline entry:', error);
    res.status(500).json({ error: 'Failed to delete status timeline entry' });
  } finally {
    client.release();
  }
});

export default router;
