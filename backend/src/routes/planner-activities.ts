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

const overlapRecords = `WITH records AS (
  SELECT id, 'task' AS kind, title, COALESCE(due_on, starts_on)::text AS day,
    NULL::text AS frequency, completed_at IS NOT NULL AS done,
    jsonb_build_array(title, period, starts_on, due_on) AS schedule
  FROM planner_tasks WHERE user_id = $1 AND converted_at IS NULL
  UNION ALL
  SELECT s.id, 'series', ${seriesTitle}, first_on::text, repeat_rule, false,
    jsonb_build_array(${seriesTitle}, s.first_on, s.repeat_rule)
  FROM planner_task_series s ${latestSeriesEdit}
  WHERE s.user_id = $1 AND s.converted_at IS NULL AND s.ends_before IS NULL
  UNION ALL
  SELECT id, 'habit', name, scheduled_on::text, CASE WHEN recurring THEN frequency END, false,
    jsonb_build_array(name, scheduled_on, recurring, frequency)
  FROM habits WHERE user_id = $1 AND converted_at IS NULL
)`;
const pairOrder = `(CASE WHEN a.kind = 'habit' THEN 1 ELSE 0 END, a.kind, a.id)
  < (CASE WHEN b.kind = 'habit' THEN 1 ELSE 0 END, b.kind, b.id)`;
const pairFilters = [
  query('group').optional().isIn(['cross', 'same']),
  query('dismissed').optional().isIn(['true', 'false']),
];
router.get('/compare-candidates', [
  query('q').isString().bail().trim().isLength({ min: 1, max: 160 }), historyPage(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter an activity name to search.' });
  try {
    const { rows } = await pool.query(`${overlapRecords}
      SELECT id, kind, title, day, frequency, done FROM records
      WHERE strpos(${normalized('title')}, ${normalized('$2::text')}) > 0
      ORDER BY ${normalized('title')}, kind, id LIMIT 21 OFFSET $3`,
    [req.userId, req.query.q, pageOffset(req.query.page)]);
    res.json(paged(rows));
  } catch (error) { next(error); }
});
router.get('/overlaps', [historyPage(), ...pairFilters], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid overlaps page.' });
  try {
    const { rows } = await pool.query(`
      ${overlapRecords}
      SELECT to_jsonb(a) AS task, to_jsonb(b) AS habit
      FROM records a JOIN records b ON ${pairOrder} AND ${normalized('a.title')} = ${normalized('b.title')}
      LEFT JOIN planner_overlap_decisions d ON d.user_id = $1 AND d.first_kind = a.kind AND d.first_id = a.id
        AND d.second_kind = b.kind AND d.second_id = b.id AND d.first_schedule = a.schedule AND d.second_schedule = b.schedule
      WHERE ((a.kind = 'habit') = (b.kind = 'habit')) = $3 AND (d.user_id IS NOT NULL) = $4
      ORDER BY ${normalized('a.title')}, a.kind, a.id, b.kind, b.id LIMIT 21 OFFSET $2`,
    [req.userId, pageOffset(req.query.page), req.query.group === 'same', req.query.dismissed === 'true']);
    res.json(paged(rows));
  } catch (error) { next(error); }
});

router.put('/overlap-decision', [
  body(['first.kind', 'second.kind']).isIn(activityKinds),
  body(['first.id', 'second.id']).isUUID(),
  body('dismissed').custom(value => typeof value === 'boolean'),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid pair.' });
  const { first, second, dismissed } = req.body;
  const args = [req.userId, first.kind, first.id, second.kind, second.id];
  try {
    const result = dismissed
      ? await pool.query(`${overlapRecords}
          INSERT INTO planner_overlap_decisions (user_id, first_kind, first_id, second_kind, second_id, first_schedule, second_schedule)
          SELECT $1, a.kind, a.id, b.kind, b.id, a.schedule, b.schedule
          FROM records a JOIN records b ON ${pairOrder} AND ${normalized('a.title')} = ${normalized('b.title')}
          WHERE a.kind = $2 AND a.id = $3 AND b.kind = $4 AND b.id = $5
          ON CONFLICT (user_id, first_kind, first_id, second_kind, second_id)
          DO UPDATE SET first_schedule = EXCLUDED.first_schedule, second_schedule = EXCLUDED.second_schedule`, args)
      : await pool.query(`DELETE FROM planner_overlap_decisions WHERE user_id = $1 AND first_kind = $2
          AND first_id = $3 AND second_kind = $4 AND second_id = $5`, args);
    return res.sendStatus(result.rowCount || !dismissed ? 204 : 409);
  } catch (error) { next(error); }
});

async function loadSource(db: Pool | PoolClient, userId: string | undefined, id: string, kind: string, lock = false) {
  const { rows: [source] } = await db.query(kind === 'task' ? `
    SELECT id, title, notes, COALESCE(due_on, starts_on)::text AS day, completed_at, xmin::text AS revision
    FROM planner_tasks WHERE user_id = $1 AND id = $2 AND converted_at IS NULL ${lock ? 'FOR UPDATE' : ''}
  ` : kind === 'series' ? `
    SELECT s.id, ${seriesTitle} AS title, COALESCE(e.notes, s.notes) AS notes, s.first_on::text AS day,
      s.repeat_rule AS frequency, s.xmin::text AS revision, s.ends_before,
      COALESCE((SELECT json_agg(json_build_object('day', o.due_on::text, 'scheduled', o.scheduled_on::text,
        'completed_at', o.completed_at, 'deleted', o.deleted) ORDER BY o.scheduled_on)
        FROM planner_task_occurrences o WHERE o.series_id = s.id), '[]'::json) AS occurrences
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
  const column = (kind === 'habit') === (destinationKind === 'habit') ? `combined_${destinationKind}_id`
    : destinationKind === 'habit' ? 'converted_to_habit_id'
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
  body('keep.kind').isIn(activityKinds),
  body('keep.revision').isString().bail().notEmpty(),
  body('manual').optional().custom(value => typeof value === 'boolean'),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose valid activities to combine.' });
  const { kind, id } = req.params;
  const { keep, revision } = req.body;
  const source = { kind, id, revision };
  if (kind === keep.kind && id.toLowerCase() === keep.id.toLowerCase()) return res.status(400).json({ error: 'Choose two different records.' });
  const pair = [source, keep].sort((a, b) => `${a.kind}:${a.id.toLowerCase()}`
    .localeCompare(`${b.kind}:${b.id.toLowerCase()}`));
  let db: PoolClient | undefined;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    // Both choices lock in the same order, including when two previews pick opposite destinations.
    const titles = [];
    for (const entry of pair) {
      const current = await loadSource(db, req.userId, entry.id, entry.kind, true);
      if (!current || current.ends_before || current.revision !== entry.revision) {
        await db.query('ROLLBACK');
        return res.status(409).json({ error: 'An activity changed or is no longer available. Close this preview and review the matches again.' });
      }
      titles.push(current.title);
    }
    if (req.body.manual !== true) {
      const { rows: [{ matches }] } = await db.query(
        `SELECT ${normalized('$1::text')} = ${normalized('$2::text')} AS matches`, titles);
      if (!matches) {
        await db.query('ROLLBACK');
        return res.status(409).json({ error: 'The activity names no longer match.' });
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
          COALESCE(h.id, kept.id, s.id) AS destination,
          COALESCE(h.converted_at, kept.converted_at, s.converted_at) IS NOT NULL AS destination_archived,
          CASE WHEN kept.id IS NOT NULL THEN 'task' WHEN s.id IS NOT NULL THEN 'series' ELSE 'habit' END AS destination_kind,
          kept.period AS destination_period, COALESCE(kept.due_on, kept.starts_on)::text AS destination_day,
          NULL::text AS frequency, '[]'::json AS occurrences
        FROM planner_tasks t LEFT JOIN habits h ON h.id = t.converted_to_habit_id AND h.user_id = t.user_id
        LEFT JOIN planner_tasks kept ON kept.id = t.combined_task_id AND kept.user_id = t.user_id
        LEFT JOIN planner_task_series s ON s.id = t.combined_series_id AND s.user_id = t.user_id
        WHERE t.user_id = $1 AND t.converted_at IS NOT NULL AND ($2::uuid IS NULL OR t.id = $2)
        UNION ALL
        SELECT h.id, 'habit', h.name, '', h.scheduled_on::text, NULL::timestamptz, h.converted_at, h.category, h.identity_link,
          COALESCE((SELECT json_agg(json_build_object('day', l.completed_on::text, 'status', COALESCE(l.status, 'completed'))
            ORDER BY l.completed_on) FROM habit_logs l WHERE l.habit_id = h.id), '[]'::json),
          COALESCE(t.id, s.id, kept.id), COALESCE(t.converted_at, s.converted_at, kept.converted_at) IS NOT NULL,
          CASE WHEN kept.id IS NOT NULL THEN 'habit' WHEN s.id IS NOT NULL THEN 'series' ELSE 'task' END, t.period,
          COALESCE(t.due_on, t.starts_on, CASE WHEN s.ends_before IS NULL AND NOT EXISTS (
            SELECT 1 FROM planner_task_occurrences o WHERE o.series_id = s.id AND o.scheduled_on = s.first_on AND o.deleted
          ) THEN s.first_on END)::text,
          CASE WHEN h.recurring THEN h.frequency END, '[]'::json
        FROM habits h LEFT JOIN planner_tasks t ON t.id = h.converted_to_task_id AND t.user_id = h.user_id
        LEFT JOIN planner_task_series s ON s.id = h.converted_to_series_id AND s.user_id = h.user_id
        LEFT JOIN habits kept ON kept.id = h.combined_habit_id AND kept.user_id = h.user_id
        WHERE h.user_id = $1 AND h.converted_at IS NOT NULL AND ($2::uuid IS NULL OR h.id = $2)
        UNION ALL
        SELECT s.id, 'series', ${seriesTitle}, COALESCE(e.notes, s.notes), s.first_on::text, NULL::timestamptz,
          s.converted_at, NULL, NULL, '[]'::json, COALESCE(h.id, kept.id, dest.id),
          COALESCE(h.converted_at, kept.converted_at, dest.converted_at) IS NOT NULL,
          CASE WHEN kept.id IS NOT NULL THEN 'task' WHEN dest.id IS NOT NULL THEN 'series' ELSE 'habit' END,
          kept.period, COALESCE(kept.due_on, kept.starts_on)::text, s.repeat_rule,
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
        LEFT JOIN planner_tasks kept ON kept.id = s.combined_task_id AND kept.user_id = s.user_id
        LEFT JOIN planner_task_series dest ON dest.id = s.combined_series_id AND dest.user_id = s.user_id
        WHERE s.user_id = $1 AND s.converted_at IS NOT NULL AND ($2::uuid IS NULL OR s.id = $2)
      ) history ORDER BY converted_at DESC, kind, id LIMIT 21 OFFSET $3`, [req.userId, req.query.source ?? null, pageOffset(req.query.page)]);
    res.json(paged(rows));
  } catch (error) { next(error); }
});

export default router;
