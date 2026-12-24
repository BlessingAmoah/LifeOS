import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);
const periods = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'resolution', 'todo'];
function periodStart(period: string, value: string) {
  if (period === 'resolution' || period === 'todo') return null;
  if (period === 'weekly') {
    const date = new Date(`${value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
  }
  if (period === 'yearly') return `${value.slice(0, 4)}-01-01`;
  if (period === 'quarterly') {
    const month = Math.floor((Number(value.slice(5, 7)) - 1) / 3) * 3 + 1;
    return `${value.slice(0, 4)}-${String(month).padStart(2, '0')}-01`;
  }
  return period === 'monthly' ? `${value.slice(0, 7)}-01` : value;
}

router.get('/', [query('period').isIn(periods), query('date').custom(isCalendarDate)], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid task period and date.' });
  const { period, date } = req.query as { period: string; date: string };
  try {
    const { rows } = await pool.query(`SELECT id, title, notes, completed_at${period === 'todo' ? ', due_on::text' : ''} FROM planner_tasks
      WHERE user_id = $1 AND period = $2 AND starts_on IS NOT DISTINCT FROM $3::date
      ORDER BY created_at, id`, [req.userId, period, periodStart(period, date)]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.get('/overview', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`WITH recent AS (
      SELECT id FROM planner_tasks
      WHERE user_id = $1 AND completed_at IS NOT NULL
      ORDER BY completed_at DESC, id LIMIT 25
    )
    SELECT id, title, notes, period, starts_on::text, due_on::text, completed_at FROM planner_tasks
    WHERE user_id = $1 AND (completed_at IS NULL OR id IN (SELECT id FROM recent))
    ORDER BY completed_at DESC NULLS FIRST, COALESCE(due_on, starts_on), created_at, id`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.get('/calendar', [query('from').custom(isCalendarDate), query('to').custom(isCalendarDate)], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid calendar range.' });
  const { from, to } = req.query as { from: string; to: string };
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (days < 0 || days > 30) return res.status(400).json({ error: 'Choose a calendar range of at most 31 days.' });
  try {
    const { rows } = await pool.query(`
      SELECT id, title, notes, period, starts_on::text, due_on::text, completed_at FROM planner_tasks
      WHERE user_id = $1 AND (starts_on BETWEEN $2::date AND $3::date OR due_on BETWEEN $2::date AND $3::date)
      ORDER BY COALESCE(due_on, starts_on), created_at, id`, [req.userId, from, to]);
    res.json(rows);
  } catch (error) { next(error); }
});

const taskPeriod = [body('period').isIn(periods), body('date').custom(isCalendarDate)];
const taskFields = [
  ...taskPeriod,
  body('due_on').optional({ values: 'null' }).custom((value, { req }) =>
    req.body.period === 'todo' && isCalendarDate(value)),
  body('title').isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('notes').isString().bail().trim().isLength({ max: 2000 }),
];
router.post('/', taskFields, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json({ error: 'Enter a task name, valid period, and valid due date if provided.' });
  }
  const { period, date, title, notes, due_on } = req.body;
  try {
    await pool.query(`INSERT INTO planner_tasks (user_id, period, starts_on, title, notes, due_on)
      VALUES ($1, $2, $3, $4, $5, $6)`, [req.userId, period, periodStart(period, date), title, notes, due_on ?? null]);
    res.sendStatus(201);
  } catch (error) { next(error); }
});

router.put('/:id', [param('id').isUUID(), ...taskFields], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json({ error: 'Enter a task name, valid period, and valid due date if provided.' });
  }
  const { period, date, title, notes, due_on } = req.body;
  try {
    const { rowCount } = await pool.query(`UPDATE planner_tasks SET period = $3, starts_on = $4, title = $5, notes = $6, due_on = $7
      WHERE user_id = $1 AND id = $2`, [req.userId, req.params.id, period, periodStart(period, date), title, notes, due_on ?? null]);
    if (!rowCount) return res.status(404).json({ error: 'Task not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.delete('/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid task.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM planner_tasks WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Task not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.patch('/:id/completion', [
  param('id').isUUID(), body('completed').custom(value => typeof value === 'boolean'),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid task and completion status.' });
  try {
    const { rowCount } = await pool.query(`UPDATE planner_tasks
      SET completed_at = CASE WHEN $3::boolean THEN COALESCE(completed_at, CURRENT_TIMESTAMP) END
      WHERE user_id = $1 AND id = $2`, [req.userId, req.params.id, req.body.completed]);
    if (!rowCount) return res.status(404).json({ error: 'Task not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
