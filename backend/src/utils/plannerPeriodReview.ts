import pool from '../config/db';
import { recurringTaskRangeCountsSql } from './recurringPlannerTasks';

export const reviewPeriods = ['weekly', 'monthly', 'quarterly', 'yearly'];

export async function readPeriodReview(userId: string | undefined, period: string, start: string) {
  const { rows: [review] } = await pool.query(`
    WITH bounds AS (
      SELECT $3::date AS range_start, LEAST(($3::date + CASE $2::text
        WHEN 'weekly' THEN interval '1 week' WHEN 'monthly' THEN interval '1 month'
        WHEN 'quarterly' THEN interval '3 months' ELSE interval '1 year'
      END)::date - 1, DATE '9998-12-31') AS range_end
    ), plan_items AS (
      SELECT id, title, notes, completed_at, 'r:' || xmin::text AS review_version, created_at
      FROM planner_tasks
      WHERE user_id = $1 AND converted_at IS NULL AND period = $2 AND starts_on = $3
    ), dated_tasks AS (
      SELECT count(*)::int AS total, count(completed_at)::int AS completed
      FROM planner_tasks CROSS JOIN bounds
      WHERE user_id = $1 AND converted_at IS NULL AND (
        (period = 'daily' AND starts_on BETWEEN range_start AND range_end)
        OR (period = 'todo' AND due_on BETWEEN range_start AND range_end)
      )
    ), recurring AS (
      ${recurringTaskRangeCountsSql('(SELECT range_start FROM bounds)', '(SELECT range_end FROM bounds)')}
    ), children AS (
      SELECT day::date AS starts_on, CASE WHEN $2 = 'monthly' THEN 'weekly' ELSE 'quarterly' END AS period
      FROM bounds
      CROSS JOIN LATERAL generate_series(
        CASE WHEN $2 = 'monthly' THEN range_start + (8 - EXTRACT(ISODOW FROM range_start)::int) % 7 ELSE range_start END::timestamp,
        range_end::timestamp,
        CASE WHEN $2 = 'monthly' THEN interval '1 week' ELSE interval '3 months' END
      ) day
      WHERE $2 IN ('monthly', 'yearly')
    ), breakdown AS (
      SELECT c.starts_on::text AS date, count(t.id)::int AS total, count(t.completed_at)::int AS completed
      FROM children c LEFT JOIN planner_tasks t
        ON t.user_id = $1 AND t.converted_at IS NULL AND t.period = c.period AND t.starts_on = c.starts_on
      GROUP BY c.starts_on
    )
    SELECT (SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'created_at' ORDER BY created_at, id), '[]') FROM plan_items p) AS items,
      (SELECT jsonb_build_object('total', d.total + r.total, 'completed', d.completed + r.completed)
        FROM dated_tasks d CROSS JOIN recurring r) AS dated,
      (SELECT COALESCE(jsonb_agg(b ORDER BY date), '[]') FROM breakdown b) AS breakdown
  `, [userId, period, start]);
  return review;
}
