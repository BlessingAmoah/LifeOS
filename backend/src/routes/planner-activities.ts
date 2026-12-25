import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import type { Pool, PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { overlapKeys, overlapMatch, overlapName } from '../utils/plannerOverlapNames';
import { overlapScheduleKeys, overlapScheduleMatch, type OverlapSchedule } from '../utils/plannerOverlapSchedules';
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
type OverlapRecord = OverlapSchedule & { id: string; title: string; done: boolean; schedule: unknown };
const pairKey = (a: { kind: string; id: string }, b: { kind: string; id: string }) => `${a.kind}:${a.id}:${b.kind}:${b.id}`;

function overlapCandidates(records: OverlapRecord[], names: string[][]) {
  const buckets = new Map<string, number[]>();
  records.forEach((record, index) => {
    for (const schedule of overlapScheduleKeys(record)) for (const name of names[index]) {
      const key = `${schedule}:${name}`;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(index); else buckets.set(key, [index]);
    }
  });
  return (index: number, keys: string[]) => {
    const candidates = new Set<number>();
    for (const schedule of overlapScheduleKeys(records[index], true)) for (const name of keys) {
      for (const candidate of buckets.get(`${schedule}:${name}`) ?? []) {
        if (candidate > index) candidates.add(candidate);
      }
    }
    return [...candidates].sort((a, b) => a - b);
  };
}

const pairFilters = [
  query('group').optional().isIn(['all', 'cross', 'same']),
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
    const { rows: [{ records, decisions, automatic }] } = await pool.query(`${overlapRecords}
      SELECT COALESCE((SELECT json_agg(records ORDER BY kind = 'habit', kind, id) FROM records), '[]') AS records,
        COALESCE((SELECT json_agg(d) FROM planner_overlap_decisions d WHERE user_id = $1), '[]') AS decisions,
        ARRAY(SELECT task_kind || ':' || task_id || ':habit:' || habit_id
          FROM planner_auto_overlaps WHERE user_id = $1) AS automatic`, [req.userId]);
    const activities = (records as OverlapRecord[]).map(({ schedule, ...record }) => {
      const name = overlapName(record.title);
      return { record, snapshot: JSON.stringify(schedule), name, keys: [...overlapKeys(name)] };
    });
    const saved = new Map<string, [string, string]>(decisions.map(d => [
      `${d.first_kind}:${d.first_id}:${d.second_kind}:${d.second_id}`,
      [JSON.stringify(d.first_schedule), JSON.stringify(d.second_schedule)],
    ]));
    const handledAutomatically = new Set<string>(automatic);
    const candidates = overlapCandidates(records, activities.map(({ keys }) => keys));
    const rows = [];
    let skip = pageOffset(req.query.page);
    const group = req.query.group ?? 'cross';
    const dismissed = req.query.dismissed === 'true';
    for (const match of ['exact', 'similar'] as const) {
      for (const [index, a] of activities.entries()) {
        const [exactKey, ...similarKeys] = a.keys;
        for (const candidate of candidates(index, match === 'exact' ? [exactKey] : similarKeys)) {
          const b = activities[candidate];
          const same = (a.record.kind === 'habit') === (b.record.kind === 'habit');
          if (group !== 'all' && same !== (group === 'same')) continue;
          if (overlapMatch(a.name, b.name) !== match) continue;
          const overlap = overlapScheduleMatch(a.record, b.record);
          if (!overlap) continue;
          const key = pairKey(a.record, b.record);
          if (handledAutomatically.has(key)) continue;
          const decision = saved.get(key);
          const kept = decision?.[0] === a.snapshot && decision?.[1] === b.snapshot;
          if (kept !== dismissed) continue;
          if (skip > 0) { skip--; continue; }
          rows.push({ task: a.record, habit: b.record, match, overlap, day: overlap === 'date' ? a.record.day : undefined });
          if (rows.length === 21) return res.json(paged(rows));
        }
      }
    }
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
    let snapshots: string[] = [];
    if (dismissed) {
      const { rows: [pair] } = await pool.query(`${overlapRecords}
        SELECT row_to_json(a) AS first, row_to_json(b) AS second
        FROM records a JOIN records b ON ${pairOrder}
        WHERE a.kind = $2 AND a.id = $3 AND b.kind = $4 AND b.id = $5`, args);
      if (!pair || !overlapScheduleMatch(pair.first, pair.second)
        || !overlapMatch(overlapName(pair.first.title), overlapName(pair.second.title))) return res.sendStatus(409);
      snapshots = [JSON.stringify(pair.first.schedule), JSON.stringify(pair.second.schedule)];
    }
    const result = dismissed
      ? await pool.query(`${overlapRecords}
          INSERT INTO planner_overlap_decisions (user_id, first_kind, first_id, second_kind, second_id, first_schedule, second_schedule)
          SELECT $1, a.kind, a.id, b.kind, b.id, a.schedule, b.schedule
          FROM records a JOIN records b ON ${pairOrder}
          WHERE a.kind = $2 AND a.id = $3 AND b.kind = $4 AND b.id = $5
            AND a.schedule = $6::jsonb AND b.schedule = $7::jsonb
          ON CONFLICT (user_id, first_kind, first_id, second_kind, second_id)
          DO UPDATE SET first_schedule = EXCLUDED.first_schedule, second_schedule = EXCLUDED.second_schedule`, [...args, ...snapshots])
      : await pool.query(`DELETE FROM planner_overlap_decisions WHERE user_id = $1 AND first_kind = $2
          AND first_id = $3 AND second_kind = $4 AND second_id = $5`, args);
    return res.sendStatus(result.rowCount || !dismissed ? 204 : 409);
  } catch (error) { next(error); }
});

async function loadSource(db: Pool | PoolClient, userId: string | undefined, id: string, kind: string, lock = false) {
  const { rows: [source] } = await db.query(kind === 'task' ? `
    SELECT id, title, notes, period, COALESCE(due_on, starts_on)::text AS day, completed_at, xmin::text AS revision
    FROM planner_tasks WHERE user_id = $1 AND id = $2 AND converted_at IS NULL ${lock ? 'FOR UPDATE' : ''}
  ` : kind === 'series' ? `
    SELECT s.id, ${seriesTitle} AS title, COALESCE(e.notes, s.notes) AS notes, s.first_on::text AS day,
      s.repeat_rule AS frequency, s.xmin::text AS revision, s.ends_before,
      EXISTS (SELECT 1 FROM planner_task_series_edits WHERE series_id = s.id) AS has_edits,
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
  const { rows: [row] } = await db.query(`UPDATE ${table} SET converted_at = CURRENT_TIMESTAMP, ${column} = $2
    WHERE id = $1 RETURNING converted_at::text`, [id, destination]);
  return row.converted_at as string;
}

router.get('/auto-overlaps', [historyPage()], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid overlaps page.' });
  try {
    const { rows } = await pool.query(`SELECT id, task_kind, task_title, habit_title, kept_kind
      FROM planner_auto_overlaps WHERE user_id = $1 AND status = 'pending'
      ORDER BY archived_at DESC, id LIMIT 21 OFFSET $2`, [req.userId, pageOffset(req.query.page)]);
    res.json(paged(rows));
  } catch (error) { next(error); }
});

router.post('/auto-overlaps', async (req: AuthRequest, res, next) => {
  let db: PoolClient | undefined;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    // Serialize sweeps for the account; compare live records again under the same row locks as manual conversion.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('planner-auto-overlaps:' || $1::text, 0))", [req.userId]);
    const { rows: [{ records, previous }] } = await db.query(`${overlapRecords}
      SELECT COALESCE((SELECT json_agg(records ORDER BY kind = 'habit', kind, id) FROM records), '[]') AS records,
        ARRAY(SELECT task_kind || ':' || task_id || ':habit:' || habit_id
          FROM planner_auto_overlaps WHERE user_id = $1
          UNION SELECT first_kind || ':' || first_id || ':' || second_kind || ':' || second_id
          FROM planner_overlap_decisions WHERE user_id = $1 AND second_kind = 'habit') AS previous`, [req.userId]);
    const activities = records as OverlapRecord[];
    const words = activities.map(record => overlapName(record.title).words);
    const keys = words.map(name => name.length >= 6 ? [name] : []);
    const candidates = overlapCandidates(activities, keys);
    const blocked = new Set<string>(previous);
    const pairs: { task: OverlapRecord; habit: OverlapRecord; slot: string; name: string }[] = [];
    const taskCounts = new Map<OverlapRecord, number>();
    const habitSlots = new Map<string, number>();
    const habitSeries = new Set<string>();
    const habitTasks = new Set<string>();
    for (const [index, task] of activities.entries()) {
      if (task.kind === 'habit') break;
      for (const candidate of candidates(index, keys[index])) {
        const habit = activities[candidate];
        if (habit.kind !== 'habit' || !overlapScheduleMatch(task, habit)) continue;
        const slot = `${habit.id}:${task.day}`;
        taskCounts.set(task, (taskCounts.get(task) ?? 0) + 1);
        habitSlots.set(slot, (habitSlots.get(slot) ?? 0) + 1);
        (task.kind === 'series' ? habitSeries : habitTasks).add(habit.id);
        pairs.push({ task, habit, slot, name: words[index] });
      }
    }
    let merged = 0;
    for (const pair of pairs) {
      const { task: taskRecord, habit: habitRecord, slot, name } = pair;
      if (taskCounts.get(taskRecord) !== 1 || habitSlots.get(slot) !== 1 || blocked.has(pairKey(taskRecord, habitRecord))
        || (habitSeries.has(habitRecord.id) && habitTasks.has(habitRecord.id))) continue;
      // Use the manual-combine lock order (habit sorts before both task kinds).
      const habit = await loadSource(db, req.userId, habitRecord.id, 'habit', true);
      const task = await loadSource(db, req.userId, taskRecord.id, taskRecord.kind, true);
      if (!task || !habit || task.ends_before || task.day !== taskRecord.day || habit.day !== habitRecord.day
        || overlapName(task.title).words !== name || overlapName(habit.title).words !== name
        || !overlapScheduleMatch({ ...task, kind: taskRecord.kind },
          { ...habit, kind: 'habit', frequency: habit.recurring ? habit.frequency : null })) continue;
      const isSeries = taskRecord.kind === 'series';
      const keepHabit = habit.recurring && !task.notes.trim() && (isSeries ? !task.has_edits && !task.occurrences.length
        : ['daily', 'todo'].includes(task.period) && !task.completed_at);
      const keepTask = !isSeries && ['daily', 'todo'].includes(task.period)
        && !habit.recurring && !habit.logs.length && !habit.category && !habit.identity_link;
      if (!keepHabit && !keepTask) continue;
      const archivedKind = keepHabit ? taskRecord.kind : 'habit';
      const archivedId = keepHabit ? task.id : habit.id;
      if ((await db.query(`SELECT 1
        FROM quarterly_commitment_actions a JOIN quarterly_audits q ON q.id = a.audit_id
        WHERE q.user_id = $1 AND a.destination = $2 AND a.record_id = $3 LIMIT 1`,
      [req.userId, archivedKind, archivedId])).rowCount) continue;
      if (keepHabit && !isSeries && (await db.query(`SELECT 1 FROM habits WHERE converted_to_task_id = $1
        UNION ALL SELECT 1 FROM planner_tasks WHERE combined_task_id = $1
        UNION ALL SELECT 1 FROM planner_task_series WHERE combined_task_id = $1 LIMIT 1`, [archivedId])).rowCount) continue;
      if (keepHabit && isSeries && (await db.query(`SELECT 1 FROM habits WHERE converted_to_series_id = $1
        UNION ALL SELECT 1 FROM planner_tasks WHERE combined_series_id = $1
        UNION ALL SELECT 1 FROM planner_task_series WHERE combined_series_id = $1 LIMIT 1`, [archivedId])).rowCount) continue;
      if (keepTask && (await db.query(`SELECT 1 FROM planner_tasks WHERE converted_to_habit_id = $1
        UNION ALL SELECT 1 FROM planner_task_series WHERE converted_to_habit_id = $1
        UNION ALL SELECT 1 FROM habits WHERE combined_habit_id = $1 LIMIT 1`, [archivedId])).rowCount) continue;
      const keptKind = keepHabit ? 'habit' : 'task';
      const stamp = keepHabit
        ? await archiveSource(db, taskRecord.kind, task.id, 'habit', habit.id)
        : await archiveSource(db, 'habit', habit.id, 'task', task.id);
      await db.query(`INSERT INTO planner_auto_overlaps
        (user_id, task_kind, task_id, habit_id, task_title, habit_title, kept_kind, archived_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [req.userId, taskRecord.kind, task.id, habit.id, task.title, habit.title, keptKind, stamp]);
      if (++merged === 20) break;
    }
    await db.query('COMMIT');
    res.json({ merged });
  } catch (error) {
    if (db) await db.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { db?.release(); }
});

router.put('/auto-overlaps/:id', [
  param('id').isUUID(),
  body('decision').isIn(['confirm', 'undo']),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid overlap decision.' });
  let db: PoolClient | undefined;
  try {
    db = await pool.connect();
    await db.query('BEGIN');
    const { rows: [merge] } = await db.query(`SELECT *, archived_at::text AS stamp FROM planner_auto_overlaps
      WHERE user_id = $1 AND id = $2 FOR UPDATE`, [req.userId, req.params.id]);
    if (!merge) {
      await db.query('ROLLBACK');
      return res.sendStatus(404);
    }
    const undo = req.body.decision === 'undo';
    const state = undo ? 'undone' : 'confirmed';
    if (merge.status !== state) {
      if (merge.status !== 'pending' && !(undo && merge.status === 'confirmed')) {
        await db.query('ROLLBACK');
        return res.sendStatus(409);
      }
      if (undo) {
        const keptHabit = merge.kept_kind === 'habit';
        const table = keptHabit ? merge.task_kind === 'series' ? 'planner_task_series' : 'planner_tasks' : 'habits';
        const link = keptHabit ? 'converted_to_habit_id' : 'converted_to_task_id';
        const restored = await db.query(`UPDATE ${table} SET converted_at = NULL, ${link} = NULL
          WHERE user_id = $1 AND id = $2 AND converted_at = $3 AND (${link} = $4 OR ${link} IS NULL)`,
        [req.userId, keptHabit ? merge.task_id : merge.habit_id, merge.stamp, keptHabit ? merge.habit_id : merge.task_id]);
        if (!restored.rowCount) {
          await db.query('ROLLBACK');
          return res.status(409).json({ error: 'The archived record changed and could not be restored.' });
        }
      }
      await db.query('UPDATE planner_auto_overlaps SET status = $2 WHERE id = $1', [merge.id, state]);
    }
    await db.query('COMMIT');
    res.sendStatus(204);
  } catch (error) {
    if (db) await db.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { db?.release(); }
});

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
    const activities: (OverlapSchedule & { title: string })[] = [];
    for (const entry of pair) {
      const current = await loadSource(db, req.userId, entry.id, entry.kind, true);
      if (!current || current.ends_before || current.revision !== entry.revision) {
        await db.query('ROLLBACK');
        return res.status(409).json({ error: 'An activity changed or is no longer available. Close this preview and review the matches again.' });
      }
      activities.push({ ...current, kind: entry.kind,
        frequency: entry.kind === 'habit' && !current.recurring ? null : current.frequency });
    }
    if (req.body.manual !== true) {
      const [a, b] = activities;
      if (!overlapScheduleMatch(a, b) || !overlapMatch(overlapName(a.title), overlapName(b.title))) {
        await db.query('ROLLBACK');
        return res.status(409).json({ error: 'The activity names or schedules no longer overlap.' });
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
