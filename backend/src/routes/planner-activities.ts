import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { Pool, PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import checkInLinks from './planner-check-in-links';

const router = express.Router();
router.use(authenticate);
router.use(checkInLinks);
const frequencies = ['daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'];
const sourceParams = [param('kind').isIn(['task', 'habit']), param('id').isUUID()];
const normalizedTitle = "lower(btrim(regexp_replace(%s, '[[:space:]]+', ' ', 'g')))";
const normalized = (column: string) => normalizedTitle.replace('%s', column);

router.get('/matches', [
  query('title').isString().bail().trim().isLength({ min: 1, max: 255 }),
  query('exclude').optional().isUUID(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a valid activity name.' });
  try {
    const { rows } = await pool.query(`
      SELECT id, kind, title, day, period, frequency, done FROM (
        SELECT id, 'task' AS kind, title, COALESCE(due_on, starts_on)::text AS day,
          period, NULL::text AS frequency, completed_at IS NOT NULL AS done
        FROM planner_tasks WHERE user_id = $1 AND converted_at IS NULL AND ${normalized('title')} = ${normalized('$2::text')}
        UNION ALL
        SELECT id, 'habit', name, scheduled_on::text, NULL, frequency, false
        FROM habits WHERE user_id = $1 AND converted_at IS NULL AND ${normalized('name')} = ${normalized('$2::text')}
        UNION ALL
        SELECT s.id, 'recurring task', COALESCE(e.title, s.title), s.first_on::text, NULL, s.repeat_rule, false
        FROM planner_task_series s
        LEFT JOIN LATERAL (
          SELECT title FROM planner_task_series_edits WHERE series_id = s.id ORDER BY effective_on DESC LIMIT 1
        ) e ON true
        WHERE s.user_id = $1 AND s.ends_before IS NULL AND ${normalized('COALESCE(e.title, s.title)')} = ${normalized('$2::text')}
      ) matches WHERE id IS DISTINCT FROM $3::uuid ORDER BY done, day NULLS LAST, kind, id LIMIT 6`,
    [req.userId, req.query.title, req.query.exclude ?? null]);
    res.json(rows);
  } catch (error) { next(error); }
});

async function loadSource(db: Pool | PoolClient, userId: string | undefined, id: string, kind: string, lock = false) {
  const { rows: [source] } = await db.query(kind === 'task' ? `
    SELECT id, title, notes, COALESCE(due_on, starts_on)::text AS day, completed_at, xmin::text AS revision
    FROM planner_tasks WHERE user_id = $1 AND id = $2 AND converted_at IS NULL ${lock ? 'FOR UPDATE' : ''}
  ` : `
    SELECT id, name AS title, category, identity_link, scheduled_on::text AS day, xmin::text AS revision
    FROM habits WHERE user_id = $1 AND id = $2 AND converted_at IS NULL AND NOT recurring ${lock ? 'FOR UPDATE' : ''}
  `, [userId, id]);
  if (!source) return null;
  if (kind === 'habit') {
    const { rows: logs } = await db.query(`
      SELECT completed_on::text AS day, status, created_at AT TIME ZONE 'UTC' AS logged_at, xmin::text AS revision
      FROM habit_logs WHERE habit_id = $1 ORDER BY completed_on`, [id]);
    source.revision = [source.revision, ...logs.map(log => `${log.day}:${log.revision}`)].join(',');
    source.completed_at = logs.find(log => log.day === source.day && (log.status ?? 'completed') === 'completed')?.logged_at ?? null;
    source.logs = logs.map(({ day, status }) => ({ day, status: status ?? 'completed' }));
  }
  return source;
}

router.get('/conversion/:kind/:id', sourceParams, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid activity.' });
  try {
    const source = await loadSource(pool, req.userId, req.params.id, req.params.kind);
    if (!source) return res.status(404).json({ error: 'This activity is not available for conversion.' });
    res.json(source);
  } catch (error) { next(error); }
});

router.post('/conversion/:kind/:id', [
  ...sourceParams,
  body('title').isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('revision').isString().bail().notEmpty(),
  body('frequency').if((_, { req }) => req.params?.kind === 'task').isIn(frequencies),
  body('start').if((_, { req }) => req.params?.kind === 'task').custom(isCalendarDate),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a valid name and habit schedule.' });
  const { kind, id } = req.params;
  const { title, frequency, start, revision } = req.body;
  let db: PoolClient | undefined;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    const source = await loadSource(db, req.userId, id, kind, true);
    if (!source || source.revision !== revision) {
      await db.query('ROLLBACK');
      return res.status(409).json({ error: 'The activity changed or was already converted. Close this preview and try again.' });
    }
    const { rows: [{ id: destination }] } = kind === 'task'
      ? await db.query(`INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on)
          VALUES ($1, $2, $3, true, $4) RETURNING id`, [req.userId, title, frequency, start])
      : await db.query(`INSERT INTO planner_tasks (user_id, period, title, notes, due_on, completed_at)
          VALUES ($1, 'todo', $2, '', $3, $4) RETURNING id`, [req.userId, title, source.day, source.completed_at]);
    if (kind === 'task') await db.query(
      'UPDATE planner_tasks SET converted_at = CURRENT_TIMESTAMP, converted_to_habit_id = $2 WHERE id = $1', [id, destination]);
    else await db.query(
      'UPDATE habits SET converted_at = CURRENT_TIMESTAMP, converted_to_task_id = $2 WHERE id = $1', [id, destination]);
    await db.query('COMMIT');
    res.status(201).json({ id: destination });
  } catch (error) {
    if (db) await db.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { db?.release(); }
});

router.get('/conversions', [
  query('page').optional().isInt({ min: 1, max: 10000 }).toInt(),
  query('source').optional().isUUID(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid conversion history page.' });
  const page = Number(req.query.page ?? 1);
  try {
    const { rows } = await pool.query(`
      SELECT * FROM (
        SELECT t.id, 'task' AS kind, t.title, t.notes, COALESCE(t.due_on, t.starts_on)::text AS day,
          t.completed_at, t.converted_at, NULL::text AS category, NULL::text AS identity_link, '[]'::json AS logs,
          h.id AS destination, h.converted_at IS NOT NULL AS destination_archived
        FROM planner_tasks t LEFT JOIN habits h ON h.id = t.converted_to_habit_id AND h.user_id = t.user_id
        WHERE t.user_id = $1 AND t.converted_at IS NOT NULL AND ($2::uuid IS NULL OR t.id = $2)
        UNION ALL
        SELECT h.id, 'habit', h.name, '', h.scheduled_on::text, NULL::timestamptz, h.converted_at, h.category, h.identity_link,
          COALESCE((SELECT json_agg(json_build_object('day', l.completed_on::text, 'status', COALESCE(l.status, 'completed'))
            ORDER BY l.completed_on) FROM habit_logs l WHERE l.habit_id = h.id), '[]'::json),
          t.id, t.converted_at IS NOT NULL
        FROM habits h LEFT JOIN planner_tasks t ON t.id = h.converted_to_task_id AND t.user_id = h.user_id
        WHERE h.user_id = $1 AND h.converted_at IS NOT NULL AND ($2::uuid IS NULL OR h.id = $2)
      ) history ORDER BY converted_at DESC, id LIMIT 21 OFFSET $3`, [req.userId, req.query.source ?? null, (page - 1) * 20]);
    res.json({ rows: rows.slice(0, 20), more: rows.length > 20 });
  } catch (error) { next(error); }
});

export default router;
