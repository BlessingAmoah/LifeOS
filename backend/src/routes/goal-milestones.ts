import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { healthMetricValue, periodStart } from '../utils/healthGoalPeriods';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);

// Goal type -> [source table, milestone column]. Both come from this fixed map, never from input.
const sources = {
  savings_goal: ['savings_goals', 'savings_goal_id'],
  financial_plan: ['financial_plans', 'financial_plan_id'],
  career_goal: ['career_goals', 'career_goal_id'],
  health_goal: ['health_goals', 'health_goal_id'],
} as const;
type GoalType = keyof typeof sources;
const outcomes = ['in_progress', 'partial', 'completed', 'not_completed'];
const message = { error: 'Choose a goal, a year, a quarter from 1 to 4, and a valid milestone.' };
const target = [
  param('type').isIn(Object.keys(sources)), param('id').isUUID(),
  param('year').isInt({ min: 1900, max: 9998 }).bail().toInt(), param('quarter').isInt({ min: 1, max: 4 }).bail().toInt(),
];
const column = (type: string) => sources[type as GoalType][1];

type Quarter = { quarter: number; start: string; end: string };
type Progress = {
  goal_type: GoalType; goal_id: string; quarter: number; status: string | null; live: boolean;
  value: number | null; target: number | null; start?: number | null; end?: number | null;
  items?: { kind: string; id: string; title: string; date: string }[];
};
const round = (value: number) => Math.round(value * 100) / 100;
const quartersOf = (year: number): Quarter[] => [1, 2, 3, 4].map((quarter) => {
  const last = new Date(Date.UTC(year, quarter * 3, 0)).getUTCDate();
  const month = String(quarter * 3 - 2).padStart(2, '0');
  return { quarter, start: `${year}-${month}-01`, end: `${year}-${String(quarter * 3).padStart(2, '0')}-${last}` };
});
const daysIn = (q: Quarter) => Math.round((Date.parse(q.end) - Date.parse(q.start)) / 86400000) + 1;
const periodsPerQuarter: Record<string, (q: Quarter) => number> = {
  daily: daysIn, weekly: () => 13, monthly: () => 3, quarterly: () => 1, yearly: () => 0.25,
};
// Past quarters are judged against the target; the running quarter stays in progress; future quarters have no status.
const judge = (q: Quarter, today: string, value: number | null, goalTarget: number | null) => {
  if (q.start > today || value === null || goalTarget === null) return null;
  if (q.end >= today) return 'in_progress';
  return value >= goalTarget ? 'completed' : value > 0 ? 'partial' : 'not_completed';
};
// Amount change from the last value before the quarter (or its first value) to the last value in it so far.
const historyDelta = (rows: { on: string; amount: number }[], q: Quarter, cap: string) => {
  const before = rows.filter((r) => r.on < q.start);
  const inside = rows.filter((r) => r.on >= q.start && r.on <= cap);
  const start = before.length ? before[before.length - 1].amount : inside[0]?.amount;
  if (start === undefined) return null;
  const end = inside.length ? inside[inside.length - 1].amount : start;
  return { start, end, value: round(end - start) };
};

router.get('/progress', [
  query('year').isInt({ min: 1900, max: 9998 }).bail().toInt(), query('today').optional().custom(isCalendarDate),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a year from 1900 to 9998 and a valid date.' });
  const year = Number(req.query.year);
  const today = typeof req.query.today === 'string' ? req.query.today : new Date().toISOString().slice(0, 10);
  const quarters = quartersOf(year);
  const yearStart = quarters[0].start;
  const yearEnd = quarters[3].end;
  const client = await pool.connect();
  try {
    await client.query('SELECT refresh_savings_goal_progress($1)', [req.userId]);
    const [milestones, savings, plans, health, careers, history, entries, periodic, activity, proof] = await Promise.all([
      client.query(`SELECT goal_id, quarter, target::float8 AS target FROM goal_milestones WHERE user_id = $1 AND year = $2`,
        [req.userId, year]),
      client.query(`SELECT id, target_amount::float8 AS goal_target, created_at::date::text AS created, auto_progress,
          progress_from::text AS progress_from, progress_start_amount::float8 AS progress_start
        FROM savings_goals WHERE user_id = $1`, [req.userId]),
      client.query(`SELECT id, target_amount::float8 AS goal_target, created_at::date::text AS created
        FROM financial_plans WHERE user_id = $1`, [req.userId]),
      client.query(`SELECT id, target_value::float8 AS goal_target, created_at::date::text AS created, period, metric,
          lower_is_better, start_value::float8 AS start_value
        FROM health_goals WHERE user_id = $1`, [req.userId]),
      client.query('SELECT id, created_at::date::text AS created FROM career_goals WHERE user_id = $1', [req.userId]),
      client.query(`SELECT goal_id, amount::float8 AS amount, recorded_at::date::text AS "on" FROM goal_amount_history
        WHERE user_id = $1 AND recorded_at::date <= $2 ORDER BY goal_id, recorded_at, id`, [req.userId, yearEnd]),
      client.query(`SELECT s.id AS goal_id, c.entry_on::text AS "on", c.amount::float8 AS amount FROM savings_goals s
        CROSS JOIN LATERAL savings_goal_contributions(s.id) c WHERE s.user_id = $1 AND s.auto_progress AND c.entry_on <= $2`,
      [req.userId, yearEnd]),
      // A manual yearly value cannot be split into quarters; a week starting in late December counts toward Q1.
      client.query(`SELECT p.goal_id, GREATEST(p.period_start, $2::date)::text AS "on", p.current_value::float8 AS amount
        FROM health_goal_period_progress p JOIN health_goals g ON g.id = p.goal_id AND g.period = p.period
        WHERE g.user_id = $1 AND g.metric IS NULL AND g.period <> 'yearly'
          AND p.period_start BETWEEN $2::date - 6 AND $3`, [req.userId, yearStart, yearEnd]),
      // Periods that cross a quarter boundary are split so each log counts in the quarter it was logged.
      client.query(`SELECT g.id AS goal_id, GREATEST(${periodStart('g.period', 'log.logged_on')},
          date_trunc('quarter', log.logged_on)::date)::text AS "on",
          (${healthMetricValue})::float8 AS amount
        FROM health_goals g JOIN health_logs log ON log.user_id = g.user_id AND log.logged_on BETWEEN $2 AND $3
        WHERE g.user_id = $1 AND g.metric IS NOT NULL AND g.period <> 'one_time' GROUP BY g.id, 2`,
      [req.userId, yearStart, yearEnd]),
      client.query(`SELECT goal_id, kind, id, title, "on"::text AS "on" FROM (
          SELECT career_goal_id AS goal_id, 'impact' AS kind, id, title, date_achieved AS "on" FROM impact_notes WHERE user_id = $1
          UNION ALL SELECT career_goal_id, 'learning', id, title, COALESCE(applied_on, created_at::date) FROM learning_entries
            WHERE user_id = $1
          UNION ALL SELECT career_goal_id, 'milestone', id, title, achieved_date FROM career_milestones WHERE user_id = $1
          UNION ALL SELECT career_goal_id, 'feedback', id, left(source || ': ' || content, 120), received_date FROM feedback_notes
            WHERE user_id = $1
        ) proof WHERE goal_id IS NOT NULL AND "on" BETWEEN $2 AND $3 ORDER BY "on", title`, [req.userId, yearStart, yearEnd]),
    ]);
    const group = <T extends { goal_id: string }>(rows: T[]) => rows.reduce((map, row) => {
      map.set(row.goal_id, [...(map.get(row.goal_id) ?? []), row]);
      return map;
    }, new Map<string, T[]>());
    const quarterTargets = new Map(milestones.rows.filter((m) => m.target !== null).map((m) => [`${m.goal_id}:${m.quarter}`, m.target]));
    const targetFor = (id: string, q: Quarter, fallback: number | null) => quarterTargets.get(`${id}:${q.quarter}`)
      ?? (fallback === null ? null : round(fallback));
    const histories = group(history.rows);
    const contributions = group(entries.rows);
    const periods = group([...periodic.rows, ...activity.rows]);
    const proofs = group(proof.rows.map((row) => ({ ...row, on: String(row.on).slice(0, 10) })));
    const result: Progress[] = [];
    const add = (goal_type: GoalType, id: string, q: Quarter, value: number | null, goalTarget: number | null,
      extra: Partial<Progress> = {}) => {
      result.push({ goal_type, goal_id: id, quarter: q.quarter, status: judge(q, today, value, goalTarget),
        live: q.start <= today && q.end >= today, value, target: goalTarget, ...extra });
    };
    // Lower-is-better goals count the decrease; each quarter aims for a quarter of the drop from start to target.
    const amountGoal = (goal_type: GoalType, goal: { id: string; goal_target: number | null; created: string },
      lower?: { start: number }) => {
      for (const q of quarters) {
        const yearly = goal.goal_target === null ? null : lower ? Math.max(0, lower.start - goal.goal_target) : goal.goal_target;
        const goalTarget = targetFor(goal.id, q, yearly === null || yearly === 0 ? null : yearly / 4);
        const cap = q.end < today ? q.end : today;
        const delta = q.start > today || goal.created > q.end ? null : historyDelta(histories.get(goal.id) ?? [], q, cap);
        const value = delta ? lower ? round(-delta.value) : delta.value : null;
        add(goal_type, goal.id, q, value, goalTarget, { start: delta?.start ?? null, end: delta?.end ?? null });
      }
    };
    for (const goal of savings.rows) {
      if (!goal.auto_progress) { amountGoal('savings_goal', goal); continue; }
      const rows = contributions.get(goal.id) ?? [];
      for (const q of quarters) {
        const goalTarget = targetFor(goal.id, q, goal.goal_target === null ? null : goal.goal_target / 4);
        const cap = q.end < today ? q.end : today;
        if (q.start > today || goal.progress_from > q.end) { add('savings_goal', goal.id, q, null, goalTarget); continue; }
        const start = round(goal.progress_start + rows.filter((r) => r.on < q.start).reduce((sum, r) => sum + r.amount, 0));
        const value = round(rows.filter((r) => r.on >= q.start && r.on <= cap).reduce((sum, r) => sum + r.amount, 0));
        add('savings_goal', goal.id, q, value, goalTarget, { start, end: round(start + value) });
      }
    }
    for (const goal of plans.rows) amountGoal('financial_plan', goal);
    for (const goal of health.rows) {
      if (goal.period === 'one_time') {
        amountGoal('health_goal', goal, goal.lower_is_better && goal.start_value !== null ? { start: goal.start_value } : undefined);
        continue;
      }
      const rows = periods.get(goal.id) ?? [];
      for (const q of quarters) {
        const goalTarget = targetFor(goal.id, q, goal.goal_target === null ? null : goal.goal_target * periodsPerQuarter[goal.period](q));
        const inside = rows.filter((r) => r.on >= q.start && r.on <= q.end && r.on <= today);
        const value = q.start > today || (goal.created > q.end && !inside.length)
          || (goal.metric === null && goal.period === 'yearly') ? null
          : round(inside.reduce((sum, r) => sum + r.amount, 0));
        add('health_goal', goal.id, q, value, goalTarget);
      }
    }
    for (const goal of careers.rows) {
      const rows = proofs.get(goal.id) ?? [];
      for (const q of quarters) {
        const items = rows.filter((r) => r.on >= q.start && r.on <= q.end)
          .map((r) => ({ kind: r.kind, id: r.id, title: r.title, date: r.on }));
        const value = q.start > today || (goal.created > q.end && !items.length) ? null : items.length;
        add('career_goal', goal.id, q, value, targetFor(goal.id, q, 1), { items });
      }
    }
    res.json(result);
  } catch (error) { next(error); } finally { client.release(); }
});

router.get('/', query('year').isInt({ min: 1900, max: 9998 }).bail().toInt(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a year from 1900 to 9998.' });
  try {
    const { rows } = await pool.query(`SELECT CASE WHEN savings_goal_id IS NOT NULL THEN 'savings_goal'
        WHEN financial_plan_id IS NOT NULL THEN 'financial_plan' WHEN career_goal_id IS NOT NULL THEN 'career_goal'
        ELSE 'health_goal' END AS goal_type, goal_id, quarter, title, status, target::float8 AS target, status_manual
      FROM goal_milestones WHERE user_id = $1 AND year = $2 ORDER BY goal_id, quarter`, [req.userId, Number(req.query.year)]);
    res.json(rows);
  } catch (error) { next(error); }
});

const optionalTarget = body('target').optional({ values: 'null' }).isFloat({ gt: 0, lt: 1e12 }).bail().toFloat();

router.put('/:type/:id/:year/:quarter', [
  ...target, body('title').optional({ values: 'null' }).isString().bail().trim().isLength({ max: 200 }), optionalTarget,
  body('status').optional().isString().bail().isIn(outcomes),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(message);
  const [table, field] = sources[req.params.type as GoalType];
  const title = req.body.title || null;
  const goalTarget = req.body.target ?? null;
  if (!title && goalTarget === null && !req.body.status) return res.status(400).json(message);
  try {
    const { rows: [milestone] } = await pool.query(`INSERT INTO goal_milestones
        (user_id, ${field}, year, quarter, title, target, status, status_manual)
      SELECT user_id, id, $3, $4, $5, $6, COALESCE($7::text, 'in_progress'), $7::text IS NOT NULL
      FROM ${table} WHERE user_id = $1 AND id = $2
      ON CONFLICT (goal_id, year, quarter) DO UPDATE SET title = EXCLUDED.title, target = EXCLUDED.target,
        status = COALESCE($7::text, goal_milestones.status), status_manual = goal_milestones.status_manual OR $7::text IS NOT NULL,
        updated_at = CURRENT_TIMESTAMP
      RETURNING quarter, title, status, target::float8 AS target, status_manual`,
    [req.userId, req.params.id, req.params.year, req.params.quarter, title, goalTarget, req.body.status ?? null]);
    if (!milestone) return res.status(404).json({ error: 'Goal not found.' });
    res.json(milestone);
  } catch (error) { next(error); }
});

// 'auto' hands the quarter back to automatic progress; any other status overrides it.
router.patch('/:type/:id/:year/:quarter/status', [...target, body('status').isString().bail().isIn([...outcomes, 'auto'])],
  async (req: AuthRequest, res, next) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json(message);
    const [table, field] = sources[req.params.type as GoalType];
    const manual = req.body.status !== 'auto';
    const status = manual ? req.body.status : 'in_progress';
    try {
      const { rowCount } = await pool.query(`INSERT INTO goal_milestones (user_id, ${field}, year, quarter, status, status_manual)
        SELECT user_id, id, $3, $4, $5, $6 FROM ${table} WHERE user_id = $1 AND id = $2
        ON CONFLICT (goal_id, year, quarter) DO UPDATE SET status = $5, status_manual = $6, updated_at = CURRENT_TIMESTAMP`,
      [req.userId, req.params.id, req.params.year, req.params.quarter, status, manual]);
      if (!rowCount) return res.status(404).json({ error: 'Goal not found.' });
      res.sendStatus(204);
    } catch (error) { next(error); }
  });

router.delete('/:type/:id/:year/:quarter', target, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(message);
  try {
    const { rowCount } = await pool.query(`DELETE FROM goal_milestones
      WHERE user_id = $1 AND ${column(req.params.type)} = $2 AND year = $3 AND quarter = $4`,
    [req.userId, req.params.id, req.params.year, req.params.quarter]);
    if (!rowCount) return res.status(404).json({ error: 'Milestone not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
