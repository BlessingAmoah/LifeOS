import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { Pool, PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { taskRepeatRules } from '../utils/recurringPlannerTasks';
import checkInLinks from './planner-check-in-links';

const router = express.Router();
router.use(authenticate);
router.use(checkInLinks);
const frequencies = ['daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'];
const taskKinds = ['task', 'series'];
const activityKinds = [...taskKinds, 'habit'];
const sourceParams = [param('kind').isIn(activityKinds), param('id').isUUID()];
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
        WHERE s.user_id = $1 AND s.ends_before IS NULL AND s.converted_at IS NULL
          AND ${normalized('COALESCE(e.title, s.title)')} = ${normalized('$2::text')}
      ) matches WHERE id IS DISTINCT FROM $3::uuid ORDER BY done, day NULLS LAST, kind, id LIMIT 6`,
    [req.userId, req.query.title, req.query.exclude ?? null]);
    res.json(rows);
  } catch (error) { next(error); }
});

const historyPage = () => query('page').optional().isInt({ min: 1, max: 10000 }).toInt();
const pageOffset = (page: unknown) => (Number(page ?? 1) - 1) * 20;
const paged = <T>(rows: T[]) => ({ rows: rows.slice(0, 20), more: rows.length > 20 });
const seriesTitle = 'COALESCE(e.title, s.title)';
const latestSeriesEdit = `LEFT JOIN LATERAL (
  SELECT title, notes FROM planner_task_series_edits WHERE series_id = s.id ORDER BY effective_on DESC LIMIT 1
) e ON true`;

router.get('/overlaps', historyPage(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid overlaps page.' });
  try {
    const { rows } = await pool.query(`
      WITH tasks AS (
        SELECT id, 'task' AS kind, title, COALESCE(due_on, starts_on)::text AS day,
          NULL::text AS frequency, completed_at IS NOT NULL AS done
        FROM planner_tasks WHERE user_id = $1 AND converted_at IS NULL
        UNION ALL
        SELECT s.id, 'series', ${seriesTitle}, first_on::text, repeat_rule, false
        FROM planner_task_series s ${latestSeriesEdit}
        WHERE s.user_id = $1 AND s.converted_at IS NULL AND s.ends_before IS NULL
      )
      SELECT to_jsonb(t) AS task, jsonb_build_object('id', h.id, 'kind', 'habit', 'title', h.name,
        'day', h.scheduled_on::text, 'frequency', CASE WHEN h.recurring THEN h.frequency END) AS habit
      FROM tasks t JOIN habits h ON ${normalized('t.title')} = ${normalized('h.name')}
      WHERE h.user_id = $1 AND h.converted_at IS NULL
      ORDER BY ${normalized('t.title')}, t.kind, t.id, h.id LIMIT 21 OFFSET $2`,
    [req.userId, pageOffset(req.query.page)]);
    res.json(paged(rows));
  } catch (error) { next(error); }
});

async function loadSource(db: Pool | PoolClient, userId: string | undefined, id: string, kind: string, lock = false) {
  const { rows: [source] } = await db.query(kind === 'task' ? `
    SELECT id, title, notes, COALESCE(due_on, starts_on)::text AS day, completed_at, xmin::text AS revision
    FROM planner_tasks WHERE user_id = $1 AND id = $2 AND converted_at IS NULL ${lock ? 'FOR UPDATE' : ''}
  ` : kind === 'series' ? `
    SELECT s.id, ${seriesTitle} AS title, COALESCE(e.notes, s.notes) AS notes, s.first_on::text AS day,
      s.repeat_rule AS frequency, s.xmin::text AS revision
    FROM planner_task_series s ${latestSeriesEdit}
    WHERE s.user_id = $1 AND s.id = $2 AND s.converted_at IS NULL ${lock ? 'FOR UPDATE OF s' : ''}
  ` : `
    SELECT id, name AS title, category, identity_link, scheduled_on::text AS day, recurring, frequency, xmin::text AS revision
    FROM habits WHERE user_id = $1 AND id = $2 AND converted_at IS NULL ${lock ? 'FOR UPDATE' : ''}
  `, [userId, id]);
  if (!source) return null;
  if (kind === 'habit') {
    const { rows: logs } = await db.query(`
      SELECT completed_on::text AS day, status, created_at AT TIME ZONE 'UTC' AS logged_at, xmin::text AS revision
      FROM habit_logs WHERE habit_id = $1 ORDER BY completed_on`, [id]);
    source.revision = [source.revision, ...logs.map(log => `${log.day}:${log.revision}`)].join(',');
    source.completed_at = source.recurring ? null
      : logs.find(log => log.day === source.day && (log.status ?? 'completed') === 'completed')?.logged_at ?? null;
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

async function archiveSource(db: PoolClient, kind: string, id: string, destinationKind: string, destination: string) {
  const table = kind === 'habit' ? 'habits' : kind === 'series' ? 'planner_task_series' : 'planner_tasks';
  const column = destinationKind === 'habit' ? 'converted_to_habit_id'
    : destinationKind === 'series' ? 'converted_to_series_id' : 'converted_to_task_id';
  await db.query(`UPDATE ${table} SET converted_at = CURRENT_TIMESTAMP, ${column} = $2 WHERE id = $1`, [id, destination]);
}

router.post('/conversion/:kind/:id', [
  ...sourceParams,
  body('title').isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('revision').isString().bail().notEmpty(),
  body('frequency').if((_, { req }) => req.params?.kind !== 'habit').isIn(frequencies),
  body('repeat').optional().if((_, { req }) => req.params?.kind === 'habit').isIn(taskRepeatRules),
  body('start').if((value, { req }) => req.params?.kind !== 'habit' || req.body?.repeat !== undefined || value !== undefined)
    .custom(isCalendarDate),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a valid name and habit schedule.' });
  const { kind, id } = req.params;
  const { title, frequency, start, revision, repeat } = req.body;
  let db: PoolClient | undefined;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    const source = await loadSource(db, req.userId, id, kind, true);
    if (!source || source.revision !== revision) {
      await db.query('ROLLBACK');
      return res.status(409).json({ error: 'The activity changed or was already converted. Close this preview and try again.' });
    }
    const destinationKind = kind !== 'habit' ? 'habit' : repeat ? 'series' : 'task';
    const { rows: [{ id: destination }] } = destinationKind === 'habit'
      ? await db.query(`INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on)
          VALUES ($1, $2, $3, true, $4) RETURNING id`, [req.userId, title, frequency, start])
      : destinationKind === 'series'
        ? await db.query(`INSERT INTO planner_task_series (user_id, title, notes, first_on, repeat_rule)
            VALUES ($1, $2, '', $3, $4) RETURNING id`, [req.userId, title, start, repeat])
        : await db.query(`INSERT INTO planner_tasks (user_id, period, title, notes, due_on, completed_at)
          VALUES ($1, 'todo', $2, '', $3, $4) RETURNING id`,
        [req.userId, title, source.recurring ? start ?? source.day : source.day, source.completed_at]);
    await archiveSource(db, kind, id, destinationKind, destination);
    await db.query('COMMIT');
    res.status(201).json({ id: destination });
  } catch (error) {
    if (db) await db.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { db?.release(); }
});

router.post('/combine/:kind/:id', [
  ...sourceParams,
  body('revision').isString().bail().notEmpty(),
  body('keep.id').isUUID(),
  body('keep.kind').custom((kind, { req }) => req.params?.kind === 'habit' ? taskKinds.includes(kind) : kind === 'habit'),
  body('keep.revision').isString().bail().notEmpty(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a task and a habit to combine.' });
  const { kind, id } = req.params;
  const { keep, revision } = req.body;
  const source = { kind, id, revision };
  const [habit, task] = kind === 'habit' ? [source, keep] : [keep, source];
  let db: PoolClient | undefined;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    // Both choices lock in the same order, including when two previews pick opposite destinations.
    for (const entry of [habit, task]) {
      const current = await loadSource(db, req.userId, entry.id, entry.kind, true);
      if (!current || current.revision !== entry.revision) {
        await db.query('ROLLBACK');
        return res.status(409).json({ error: 'An activity changed or is no longer available. Close this preview and review the matches again.' });
      }
    }
    await archiveSource(db, kind, id, keep.kind, keep.id);
    await db.query('COMMIT');
    res.json({ id: keep.id });
  } catch (error) {
    if (db) await db.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { db?.release(); }
});

router.get('/conversions', [
  historyPage(),
  query('source').optional().isUUID(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid conversion history page.' });
  try {
    const { rows } = await pool.query(`
      SELECT * FROM (
        SELECT t.id, 'task' AS kind, t.title, t.notes, COALESCE(t.due_on, t.starts_on)::text AS day,
          t.completed_at, t.converted_at, NULL::text AS category, NULL::text AS identity_link, '[]'::json AS logs,
          h.id AS destination, h.converted_at IS NOT NULL AS destination_archived,
          'habit' AS destination_kind, NULL::text AS destination_period, NULL::text AS destination_day,
          NULL::text AS frequency, '[]'::json AS occurrences
        FROM planner_tasks t LEFT JOIN habits h ON h.id = t.converted_to_habit_id AND h.user_id = t.user_id
        WHERE t.user_id = $1 AND t.converted_at IS NOT NULL AND ($2::uuid IS NULL OR t.id = $2)
        UNION ALL
        SELECT h.id, 'habit', h.name, '', h.scheduled_on::text, NULL::timestamptz, h.converted_at, h.category, h.identity_link,
          COALESCE((SELECT json_agg(json_build_object('day', l.completed_on::text, 'status', COALESCE(l.status, 'completed'))
            ORDER BY l.completed_on) FROM habit_logs l WHERE l.habit_id = h.id), '[]'::json),
          COALESCE(t.id, s.id), COALESCE(t.converted_at, s.converted_at) IS NOT NULL,
          CASE WHEN s.id IS NOT NULL THEN 'series' ELSE 'task' END, t.period,
          COALESCE(t.due_on, t.starts_on, CASE WHEN s.ends_before IS NULL AND NOT EXISTS (
            SELECT 1 FROM planner_task_occurrences o WHERE o.series_id = s.id AND o.scheduled_on = s.first_on AND o.deleted
          ) THEN s.first_on END)::text,
          CASE WHEN h.recurring THEN h.frequency END, '[]'::json
        FROM habits h LEFT JOIN planner_tasks t ON t.id = h.converted_to_task_id AND t.user_id = h.user_id
        LEFT JOIN planner_task_series s ON s.id = h.converted_to_series_id AND s.user_id = h.user_id
        WHERE h.user_id = $1 AND h.converted_at IS NOT NULL AND ($2::uuid IS NULL OR h.id = $2)
        UNION ALL
        SELECT s.id, 'series', ${seriesTitle}, COALESCE(e.notes, s.notes), s.first_on::text, NULL::timestamptz,
          s.converted_at, NULL, NULL, '[]'::json, h.id, h.converted_at IS NOT NULL, 'habit', NULL, NULL, s.repeat_rule,
          COALESCE((SELECT json_agg(json_build_object('day', o.due_on::text, 'scheduled', o.scheduled_on::text,
            'completed_at', o.completed_at, 'title', COALESCE(o.title, edit.title, s.title),
            'notes', COALESCE(o.notes, edit.notes, s.notes),
            'deleted', o.deleted) ORDER BY o.scheduled_on)
            FROM planner_task_occurrences o LEFT JOIN LATERAL (
              SELECT title, notes FROM planner_task_series_edits WHERE series_id = s.id AND effective_on <= o.scheduled_on
              ORDER BY effective_on DESC LIMIT 1
            ) edit ON true WHERE o.series_id = s.id), '[]'::json)
        FROM planner_task_series s ${latestSeriesEdit}
        LEFT JOIN habits h ON h.id = s.converted_to_habit_id AND h.user_id = s.user_id
        WHERE s.user_id = $1 AND s.converted_at IS NOT NULL AND ($2::uuid IS NULL OR s.id = $2)
      ) history ORDER BY converted_at DESC, kind, id LIMIT 21 OFFSET $3`, [req.userId, req.query.source ?? null, pageOffset(req.query.page)]);
    res.json(paged(rows));
  } catch (error) { next(error); }
});

export default router;
