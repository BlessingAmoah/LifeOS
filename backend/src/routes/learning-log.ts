import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { careerGoalLink } from '../utils/careerGoalLink';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);
const types = ['book', 'course', 'lesson'];
const statuses = ['planned', 'in_progress', 'done'];
const fields = 'id, entry_type, title, source, status, progress, key_lesson, application, applied_on::text, career_goal_id, created_at, updated_at';
const text = (field: string, max: number) => body(field).optional({ values: 'null' }).isString().bail().trim().isLength({ max });
const entryBody = [
  body('entry_type').isIn(types),
  body('title').isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('status').isIn(statuses),
  text('source', 200), text('progress', 60), text('key_lesson', 4000), text('application', 4000),
  body('applied_on').optional({ values: 'null' }).custom(isCalendarDate),
  careerGoalLink(),
];
const entryError = 'Enter a title, type, status, valid applied date, and one of your career goals.';
const invalid = (req: AuthRequest) => !validationResult(req).isEmpty();
const notFound = { error: 'Learning entry not found.' };
const entryValues = (req: AuthRequest) => {
  const { entry_type, title, source, status, progress, key_lesson, application, applied_on } = req.body;
  const applied = typeof application === 'string' && application !== '';
  return [entry_type, title, source ?? '', status, progress ?? '', key_lesson ?? '', application ?? '', applied ? applied_on ?? null : null, applied,
    req.body.career_goal_id ?? null];
};

router.get('/', [
  query('type').optional().isIn(types),
  query('year').optional().isInt({ min: 1900, max: 9998 }).toInt(),
], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Choose a valid type or year.' });
  const { type, year } = req.query as { type?: string; year?: number };
  const filters = ['user_id = $1'];
  const values: unknown[] = [req.userId];
  if (type) {
    values.push(type);
    filters.push(`entry_type = $${values.length}`);
  }
  if (year !== undefined) {
    values.push(year);
    filters.push(`applied_on >= make_date($${values.length}, 1, 1) AND applied_on < make_date($${values.length} + 1, 1, 1)`);
  }
  try {
    const { rows } = await pool.query(`SELECT ${fields} FROM learning_entries WHERE ${filters.join(' AND ')}
      ORDER BY created_at DESC, id`, values);
    res.json(rows);
  } catch (error) { next(error); }
});

// An entry counts as applied only when the application text is filled; applied_on follows it.
router.post('/', entryBody, async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: entryError });
  try {
    const { rows } = await pool.query(`INSERT INTO learning_entries (user_id, entry_type, title, source, status, progress,
      key_lesson, application, applied_on, career_goal_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
        CASE WHEN $10::boolean THEN COALESCE($9::date, CURRENT_DATE) END, $11) RETURNING ${fields}`,
    [req.userId, ...entryValues(req)]);
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});

router.put('/:id', [param('id').isUUID(), ...entryBody], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: entryError });
  try {
    const { rows } = await pool.query(`UPDATE learning_entries SET entry_type = $3, title = $4, source = $5, status = $6,
      progress = $7, key_lesson = $8, application = $9,
      applied_on = CASE WHEN $11::boolean THEN COALESCE($10::date, applied_on, CURRENT_DATE) END, career_goal_id = $12,
      updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2 RETURNING ${fields}`,
    [req.userId, req.params.id, ...entryValues(req)]);
    if (!rows.length) return res.status(404).json(notFound);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.delete('/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Choose a valid learning entry.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM learning_entries WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json(notFound);
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
