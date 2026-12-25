import pool from '../config/db';
import { isCalendarDate } from './financeValidation';

export const taskRepeatRules = ['daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'] as const;
export const recurrenceId = (id: string) => {
  const parts = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(\d{4}-\d{2}-\d{2})$/i.exec(id);
  return parts && isCalendarDate(parts[2]) ? { series: parts[1].toLowerCase(), scheduled: parts[2] } : null;
};

const dates = (from: string, to = '$3::date') => `
  SELECT s.id AS series_id, day::date AS scheduled_on FROM series s
  CROSS JOIN LATERAL generate_series(
    GREATEST(s.first_on, ${from})::timestamp,
    LEAST(COALESCE(s.ends_before - 1, ${to}), ${to})::timestamp,
    interval '1 day'
  ) day
  WHERE planner_task_occurs(s.repeat_rule, s.first_on, day::date)`;

const ownedSeries = `series AS (SELECT * FROM planner_task_series WHERE user_id = $1 AND converted_at IS NULL)`;
const adjustedOccurrences = `SELECT o.series_id, o.scheduled_on FROM planner_task_occurrences o JOIN series s ON s.id = o.series_id
  WHERE NOT o.deleted`;
const rangeCandidates = (from: string, to: string) => `
  ${dates(from, to)}
  UNION ${adjustedOccurrences} AND o.due_on BETWEEN ${from} AND ${to}`;
const occurrenceRows = `FROM candidates c JOIN series s ON s.id = c.series_id
  LEFT JOIN planner_task_occurrences o USING (series_id, scheduled_on)`;
const visibleOccurrence = `NOT COALESCE(o.deleted, false)
  AND (s.ends_before IS NULL OR c.scheduled_on < s.ends_before OR o.completed_at IS NOT NULL)`;
const effectiveDueOn = 'COALESCE(o.due_on, c.scheduled_on)';

export const recurringTaskRangeCountsSql = (from: string, to: string) => `
  WITH ${ownedSeries}, candidates AS (${rangeCandidates(from, to)})
  SELECT count(*)::int AS total, count(o.completed_at)::int AS completed
  ${occurrenceRows}
  WHERE ${visibleOccurrence} AND ${effectiveDueOn} BETWEEN ${from} AND ${to}`;

const nextDate = `
  SELECT s.id AS series_id, next_day.scheduled_on FROM series s
  CROSS JOIN LATERAL (
    SELECT day::date AS scheduled_on
    FROM generate_series(
      GREATEST(s.first_on, $3::date + 1)::timestamp,
      LEAST(GREATEST(s.first_on, $3::date + 1) + 366, COALESCE(s.ends_before - 1, '9998-12-31'::date), '9998-12-31'::date)::timestamp,
      interval '1 day'
    ) day
    WHERE planner_task_occurs(s.repeat_rule, s.first_on, day::date)
      AND NOT EXISTS (SELECT 1 FROM planner_task_occurrences o WHERE o.series_id = s.id AND o.scheduled_on = day::date
        AND (o.deleted OR o.completed_at IS NOT NULL OR o.due_on <> o.scheduled_on))
    LIMIT 1
  ) next_day`;

export async function listRecurringTasks(userId: string | undefined, window: { from: string; to: string } | { today: string; selected?: string }) {
  const calendar = 'from' in window;
  const selected = !calendar && window.selected ? recurrenceId(window.selected) : null;
  const values = calendar ? [userId, window.from, window.to]
    : [userId, window.today, window.today, selected?.series ?? null, selected?.scheduled ?? null];
  const candidates = calendar ? rangeCandidates('$2::date', '$3::date') : `
    ${dates("GREATEST($2::date - 30, '1900-01-01'::date)")}
    UNION ${adjustedOccurrences}
    UNION ${nextDate}
    UNION SELECT s.id, $5::date FROM series s WHERE s.id = $4::uuid
      AND planner_task_occurs(s.repeat_rule, s.first_on, $5::date)`;
  const { rows } = await pool.query(`
    WITH ${ownedSeries}, candidates AS (${candidates})
    SELECT s.id::text || '.' || c.scheduled_on::text AS id, COALESCE(o.title, e.title, s.title) AS title,
      COALESCE(o.notes, e.notes, s.notes) AS notes, 'todo' AS period, NULL::text AS starts_on,
      ${effectiveDueOn}::text AS due_on, o.completed_at,
      s.repeat_rule, c.scheduled_on::text AS scheduled_on,
      's:' || COALESCE(o.xmin::text, '0') || ':' || COALESCE(e.version, '0')
        || COALESCE(':' || e.effective_on::text, '') AS review_version,
      COALESCE(c.scheduled_on >= s.ends_before, false) AS repeat_ended
    ${occurrenceRows}
    LEFT JOIN LATERAL (
      SELECT title, notes, xmin::text AS version, effective_on FROM planner_task_series_edits
      WHERE series_id = s.id AND effective_on <= c.scheduled_on ORDER BY effective_on DESC LIMIT 1
    ) e ON true
    WHERE ${visibleOccurrence}
      ${calendar ? `AND ${effectiveDueOn} BETWEEN $2::date AND $3::date` : ''}
    ORDER BY ${effectiveDueOn}, s.id, c.scheduled_on`, values);
  return rows;
}

type Action = { kind: 'edit'; scope: 'this' | 'future'; title: string; notes: string; dueOn?: string }
  | { kind: 'reschedule'; from: string; to: string }
  | { kind: 'completion'; completed: boolean } | { kind: 'delete'; future: boolean };

export async function changeOccurrence(userId: string | undefined, id: NonNullable<ReturnType<typeof recurrenceId>>,
  action: Action, review?: { date: string; version: string }) {
  const db = await pool.connect();
  const key = [id.series, id.scheduled];
  try {
    await db.query('BEGIN');
    const { rows: [series] } = await db.query(`
      SELECT title, notes, COALESCE(ends_before <= $2::date, false) AS ended
      FROM planner_task_series WHERE id = $1 AND user_id = $3 AND converted_at IS NULL
        AND planner_task_occurs(repeat_rule, first_on, $2::date)
      FOR UPDATE`, [...key, userId]);
    const { rows: [occurrence] } = series ? await db.query(
      `SELECT *, due_on::text AS due_on, xmin::text AS version
       FROM planner_task_occurrences WHERE series_id = $1 AND scheduled_on = $2`, key,
    ) : { rows: [] };
    if (!series || occurrence?.deleted || (series.ended && !occurrence?.completed_at)) {
      await db.query('ROLLBACK');
      return review ? 409 : 404;
    }
    if (series.ended && ((action.kind === 'completion' && !action.completed)
      || (action.kind === 'edit' && action.scope === 'future'))) {
      await db.query('ROLLBACK');
      return 409;
    }
    const { rows: [revision] } = await db.query(`
      SELECT title, notes, xmin::text AS version, effective_on::text FROM planner_task_series_edits WHERE series_id = $1 AND effective_on <= $2
      ORDER BY effective_on DESC LIMIT 1`, key);
    const dueOn = occurrence?.due_on ?? id.scheduled;
    // The series row's xmin also changes for writes to other occurrences.
    if (review && (series.ended || occurrence?.completed_at || dueOn !== review.date
      || review.version !== `s:${occurrence?.version ?? '0'}:${revision ? `${revision.version}:${revision.effective_on}` : '0'}`)) {
      await db.query('ROLLBACK');
      return 409;
    }
    if (action.kind === 'reschedule' && (series.ended || occurrence?.completed_at || (dueOn !== action.from && dueOn !== action.to))) {
      await db.query('ROLLBACK');
      return 409;
    }
    if (action.kind === 'edit' && action.scope === 'future') {
      await db.query('DELETE FROM planner_task_series_edits WHERE series_id = $1 AND effective_on >= $2', key);
      await db.query('INSERT INTO planner_task_series_edits (series_id, effective_on, title, notes) VALUES ($1, $2, $3, $4)',
        [...key, action.title, action.notes]);
      await db.query(`UPDATE planner_task_occurrences SET title = NULL, notes = NULL
        WHERE series_id = $1 AND scheduled_on >= $2 AND completed_at IS NULL`, key);
      if (occurrence?.completed_at) await db.query(`
        UPDATE planner_task_occurrences SET title = $3, notes = $4 WHERE series_id = $1 AND scheduled_on = $2`,
      [...key, action.title, action.notes]);
    } else if (action.kind === 'edit') {
      await db.query(`INSERT INTO planner_task_occurrences (series_id, scheduled_on, due_on, title, notes)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (series_id, scheduled_on) DO UPDATE
        SET due_on = EXCLUDED.due_on, title = EXCLUDED.title, notes = EXCLUDED.notes`,
      [...key, action.dueOn ?? dueOn, action.title, action.notes]);
    } else if (action.kind === 'reschedule') {
      await db.query(`INSERT INTO planner_task_occurrences (series_id, scheduled_on, due_on)
        VALUES ($1, $2, $3) ON CONFLICT (series_id, scheduled_on) DO UPDATE SET due_on = EXCLUDED.due_on`,
      [...key, action.to]);
    } else if (action.kind === 'completion') {
      if (action.completed) {
        await db.query(`INSERT INTO planner_task_occurrences (series_id, scheduled_on, due_on, title, notes, completed_at)
          VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP) ON CONFLICT (series_id, scheduled_on) DO UPDATE
          SET completed_at = COALESCE(planner_task_occurrences.completed_at, EXCLUDED.completed_at),
            title = EXCLUDED.title, notes = EXCLUDED.notes`,
        [...key, dueOn, occurrence?.title ?? revision?.title ?? series.title, occurrence?.notes ?? revision?.notes ?? series.notes]);
      } else {
        await db.query('UPDATE planner_task_occurrences SET completed_at = NULL WHERE series_id = $1 AND scheduled_on = $2', key);
      }
    } else if (action.future) {
      await db.query('UPDATE planner_task_series SET ends_before = LEAST(ends_before, $2::date) WHERE id = $1', key);
    } else {
      await db.query(`INSERT INTO planner_task_occurrences (series_id, scheduled_on, due_on, deleted)
        VALUES ($1, $2, $3, true) ON CONFLICT (series_id, scheduled_on) DO UPDATE SET deleted = true`, [...key, dueOn]);
    }
    // Invalidate a pending conversion preview when its series history or schedule changes.
    if (action.kind !== 'delete' || !action.future) {
      await db.query('UPDATE planner_task_series SET notes = notes WHERE id = $1', [id.series]);
    }
    await db.query('COMMIT');
    return 204;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}
