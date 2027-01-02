import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { staleReview, taskReviewField } from '../utils/plannerDayReview';
import { readPeriodReview, reviewPeriods } from '../utils/plannerPeriodReview';
import { changeOccurrence, listRecurringTasks, recurrenceId, taskRepeatRules } from '../utils/recurringPlannerTasks';

const router = express.Router();
router.use(authenticate);
const periods = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'resolution', 'todo'];
export const lifeAreas = ['christian_life', 'career', 'finance', 'personal_development', 'immigration', 'health',
  'identity', 'hobbies', 'relationships', 'service', 'life_systems'];
const goalOutcomes = ['in_progress', 'partial', 'completed', 'not_completed'];
const goalStatuses = [...goalOutcomes, 'released'];
const goalPlanKeys = ['life_area', 'goal_year', 'annual_target'] as const;
const milestoneColumns = `COALESCE((SELECT json_agg(json_build_object('quarter', m.quarter, 'title', m.title, 'status', m.status)
  ORDER BY m.quarter) FROM planner_goal_milestones m WHERE m.task_id = planner_tasks.id AND m.user_id = planner_tasks.user_id), '[]'::json)`;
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

router.get('/period-review', [
  query('period').isString().bail().isIn(reviewPeriods), query('date').custom(isCalendarDate),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid review period and date.' });
  const { period, date } = req.query as { period: string; date: string };
  try {
    res.json(await readPeriodReview(req.userId, period, periodStart(period, date)!));
  } catch (error) { next(error); }
});

router.get('/', [query('period').isIn(periods), query('date').custom(isCalendarDate),
  query('occurrence').optional().isString().bail().custom(value => Boolean(recurrenceId(value))),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid task period and date.' });
  const { period, date } = req.query as { period: string; date: string };
  try {
    const reviewVersion = period === 'daily' || period === 'todo' ? ", 'r:' || xmin::text AS review_version" : '';
    const extra = period === 'todo' ? ', due_on::text'
      : period === 'resolution' ? `, goal_status, life_area, goal_year, annual_target, ${milestoneColumns} AS milestones` : '';
    const regular = pool.query(`SELECT id, title, notes, completed_at${reviewVersion}${extra} FROM planner_tasks
      WHERE user_id = $1 AND converted_at IS NULL AND period = $2 AND starts_on IS NOT DISTINCT FROM $3::date
      ORDER BY created_at, id`, [req.userId, period, periodStart(period, date)]);
    const [{ rows }, repeating] = await Promise.all([regular, period === 'todo'
      ? listRecurringTasks(req.userId, { today: date, selected: req.query.occurrence as string | undefined }) : []]);
    res.json([...rows, ...repeating]);
  } catch (error) { next(error); }
});

router.get('/overview', query('date').optional().custom(isCalendarDate), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid date.' });
  const today = req.query.date as string | undefined ?? new Date().toISOString().slice(0, 10);
  try {
    const regular = pool.query(`WITH recent AS (
      SELECT id FROM planner_tasks
      WHERE user_id = $1 AND converted_at IS NULL AND completed_at IS NOT NULL
      ORDER BY completed_at DESC, id LIMIT 25
    )
    SELECT id, title, notes, period, starts_on::text, due_on::text, completed_at FROM planner_tasks
    WHERE user_id = $1 AND converted_at IS NULL AND (completed_at IS NULL OR id IN (SELECT id FROM recent))
    ORDER BY completed_at DESC NULLS FIRST, COALESCE(due_on, starts_on), created_at, id`, [req.userId]);
    const [{ rows }, repeating] = await Promise.all([regular, listRecurringTasks(req.userId, { today })]);
    const tasks = [...rows, ...repeating];
    const open = tasks.filter(task => !task.completed_at).sort((a, b) =>
      (a.due_on ?? a.starts_on ?? '9999').localeCompare(b.due_on ?? b.starts_on ?? '9999'));
    const completed = tasks.filter(task => task.completed_at).sort((a, b) =>
      new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime() || a.id.localeCompare(b.id));
    res.json([...open, ...completed.slice(0, 25)]);
  } catch (error) { next(error); }
});

router.get('/calendar', [query('from').custom(isCalendarDate), query('to').custom(isCalendarDate)], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid calendar range.' });
  const { from, to } = req.query as { from: string; to: string };
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (days < 0 || days > 30) return res.status(400).json({ error: 'Choose a calendar range of at most 31 days.' });
  try {
    const regular = pool.query(`
      SELECT id, title, notes, period, starts_on::text, due_on::text, completed_at FROM planner_tasks
      WHERE user_id = $1 AND converted_at IS NULL AND (starts_on BETWEEN $2::date AND $3::date OR due_on BETWEEN $2::date AND $3::date)
      ORDER BY COALESCE(due_on, starts_on), created_at, id`, [req.userId, from, to]);
    const [{ rows }, repeating] = await Promise.all([regular, listRecurringTasks(req.userId, { from, to })]);
    res.json([...rows, ...repeating].sort((a, b) =>
      (a.due_on ?? a.starts_on).localeCompare(b.due_on ?? b.starts_on)));
  } catch (error) { next(error); }
});

const taskText = [
  body('title').isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('notes').isString().bail().trim().isLength({ max: 2000 }),
];
const taskFields = [
  ...taskText,
  body('period').isIn(periods),
  body('date').custom(isCalendarDate),
  body('due_on').optional({ values: 'null' }).custom((value, { req }) =>
    req.body.period === 'todo' && isCalendarDate(value)),
];
const goalPlanFields = (mode: 'create' | 'update' | 'required') => {
  // Goal plan fields only apply to goals. An update that moves a goal to another plan may resend them; the update clears them.
  const required = mode === 'required';
  const field = (name: string, valid: (value: unknown) => boolean) =>
    (required ? body(name).exists() : body(name).optional({ values: 'null' }))
      .custom((value, { req }) => value === null || (required || req.body.period === 'resolution' ? valid(value) : mode === 'update'));
  return [
    field('life_area', value => typeof value === 'string' && lifeAreas.includes(value)),
    field('goal_year', value => Number.isInteger(value) && Number(value) >= 1900 && Number(value) <= 9998),
    field('annual_target', value => typeof value === 'string' && value.trim().length <= 200),
  ];
};
const goalPlanError = (req: express.Request) => validationResult(req).array()
  .some(error => error.type === 'field' && (goalPlanKeys as readonly string[]).includes(error.path));
const goalPlanMessage = { error: 'Choose a valid life area, goal year, and annual target of up to 200 characters.' };
const goalPlan = (source: Record<string, unknown>) => Object.fromEntries(goalPlanKeys.filter(key => key in source).map(key =>
  [key, key === 'annual_target' ? (source[key] as string | null)?.trim() || null : source[key]]));
const captureIdField = () => body('capture_id').optional().isUUID().toLowerCase();
async function sameCapture(id: string | undefined, userId: string | undefined, recurring = false) {
  if (!id) return false;
  const { rowCount } = await pool.query(`SELECT id FROM ${recurring ? 'planner_task_series' : 'planner_tasks'}
    WHERE id = $1 AND user_id = $2`, [id, userId]);
  return Boolean(rowCount);
}
router.post('/recurring', [
  ...taskText, body('date').custom(isCalendarDate), body('repeat_rule').isString().bail().isIn(taskRepeatRules), captureIdField(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json({ error: 'Enter a task name, first due date, and repeat rule.' });
  }
  const { date, title, notes, repeat_rule, capture_id } = req.body;
  try {
    const result = await pool.query(`INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes, id)
      VALUES ($1, $2, $3, $4, $5, COALESCE($6::uuid, gen_random_uuid())) ON CONFLICT (id) DO NOTHING`,
    [req.userId, date, repeat_rule, title, notes, capture_id ?? null]);
    if (!result.rowCount && !await sameCapture(capture_id, req.userId, true)) return res.sendStatus(409);
    res.sendStatus(201);
  } catch (error) { next(error); }
});

router.post('/', [...taskFields, ...goalPlanFields('create'), captureIdField()], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json(goalPlanError(req) ? goalPlanMessage
      : { error: 'Enter a task name, valid period, and valid due date if provided.' });
  }
  const { period, date, title, notes, due_on, repeat_rule, capture_id } = req.body;
  if (repeat_rule !== undefined) return res.status(400).json({ error: 'Use the recurring task endpoint to start a repeat schedule.' });
  const plan: Record<string, unknown> = period === 'resolution' ? goalPlan(req.body) : {};
  try {
    const result = await pool.query(`INSERT INTO planner_tasks (user_id, period, starts_on, title, notes, due_on, id,
        life_area, goal_year, annual_target)
      VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::uuid, gen_random_uuid()), $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
    [req.userId, period, periodStart(period, date), title, notes, due_on ?? null, capture_id ?? null,
      plan.life_area ?? null, plan.goal_year ?? null, plan.annual_target ?? null]);
    if (!result.rowCount && !await sameCapture(capture_id, req.userId)) return res.sendStatus(409);
    res.sendStatus(201);
  } catch (error) { next(error); }
});

const validId = () => param('id').if((value: string) => !recurrenceId(value)).isUUID();
const editScope = body('scope').if((_, { req }) => Boolean(recurrenceId(req.params?.id ?? ''))).isIn(['this', 'future']);
const sendOccurrenceResult = (res: express.Response, status: number) => status === 404
  ? res.status(404).json({ error: 'Task not found.' })
  : status === 409 ? res.status(409).json({ error: 'This repeat schedule has ended.' }) : res.sendStatus(status);

router.patch('/:id/period-review', [
  param('id').isUUID(),
  body('period').isString().bail().isIn(reviewPeriods),
  body('from').custom((from, { req }) => isCalendarDate(from) && periodStart(req.body.period, from) === from),
  body('expected_review').isString().bail().matches(/^r:\d{1,10}$/),
  body('action').isString().bail().isIn(['complete', 'move']),
  body('to').custom((to, { req }) => req.body.action === 'complete' ? to === undefined
    : isCalendarDate(to) && periodStart(req.body.period, to) === to && to > req.body.from),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid review action and period.' });
  const { period, from, expected_review, action, to } = req.body;
  try {
    const { rowCount } = await pool.query(`UPDATE planner_tasks
      SET starts_on = COALESCE($6::date, starts_on),
        completed_at = CASE WHEN $6::date IS NULL THEN CURRENT_TIMESTAMP ELSE completed_at END
      WHERE user_id = $1 AND id = $2 AND period = $3 AND starts_on = $4::date
        AND converted_at IS NULL AND completed_at IS NULL AND 'r:' || xmin::text = $5`,
    [req.userId, req.params.id, period, from, expected_review, action === 'move' ? to : null]);
    if (!rowCount) return res.status(409).json(staleReview);
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.put('/:id', [validId(), ...taskFields, ...goalPlanFields('update'), editScope], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json(goalPlanError(req) ? goalPlanMessage
      : { error: 'Enter a task name, valid period, and valid due date if provided.' });
  }
  const { period, date, title, notes, due_on, scope } = req.body;
  const occurrence = recurrenceId(req.params.id);
  if (occurrence && (period !== 'todo' || (scope === 'this' && !due_on))) {
    return res.status(400).json({ error: 'A recurring task occurrence needs a due date.' });
  }
  try {
    if (occurrence) return sendOccurrenceResult(res, await changeOccurrence(req.userId, occurrence,
      { kind: 'edit', scope, title, notes, dueOn: due_on }));
    const { rows: [{ updated }] } = await pool.query(`WITH updated AS (
      UPDATE planner_tasks SET period = $3, starts_on = $4, title = $5, notes = $6, due_on = $7,
        goal_status = CASE WHEN $3::text = 'resolution' THEN goal_status END,
        life_area = CASE WHEN $3::text <> 'resolution' THEN NULL WHEN $8::jsonb ? 'life_area' THEN $8::jsonb->>'life_area' ELSE life_area END,
        goal_year = CASE WHEN $3::text <> 'resolution' THEN NULL WHEN $8::jsonb ? 'goal_year' THEN ($8::jsonb->>'goal_year')::integer ELSE goal_year END,
        annual_target = CASE WHEN $3::text <> 'resolution' THEN NULL
          WHEN $8::jsonb ? 'annual_target' THEN $8::jsonb->>'annual_target' ELSE annual_target END
      WHERE user_id = $1 AND id = $2 AND converted_at IS NULL RETURNING id, period
    ), cleared AS (
      DELETE FROM planner_goal_milestones m USING updated
      WHERE m.task_id = updated.id AND m.user_id = $1 AND updated.period <> 'resolution'
    ) SELECT count(*)::integer AS updated FROM updated`,
    [req.userId, req.params.id, period, periodStart(period, date), title, notes, due_on ?? null, JSON.stringify(goalPlan(req.body))]);
    if (!updated) return res.status(404).json({ error: 'Task not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.delete('/:id', [validId(), query('scope').optional().isIn(['future'])], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid task.' });
  try {
    const occurrence = recurrenceId(req.params.id);
    if (occurrence) return sendOccurrenceResult(res, await changeOccurrence(req.userId, occurrence,
      { kind: 'delete', future: req.query.scope === 'future' }));
    if (req.query.scope) return res.status(400).json({ error: 'Only a recurring task has a repeat schedule.' });
    const { rowCount } = await pool.query('DELETE FROM planner_tasks WHERE user_id = $1 AND id = $2 AND converted_at IS NULL', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Task not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.patch('/:id/reschedule', [
  validId(), taskReviewField(), body('from').custom(isCalendarDate),
  body('to').custom((to, { req }) => isCalendarDate(to) && to > req.body.from),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a later date for this task.' });
  const { from, to, expected_review } = req.body;
  try {
    const occurrence = recurrenceId(req.params.id);
    const review = expected_review === undefined ? undefined : { date: from, version: expected_review };
    const status = occurrence ? await changeOccurrence(req.userId, occurrence, { kind: 'reschedule', from, to }, review)
      : (await pool.query(`UPDATE planner_tasks SET
          starts_on = CASE WHEN period = 'daily' THEN $4::date ELSE starts_on END,
          due_on = CASE WHEN period = 'todo' THEN $4::date ELSE due_on END
        WHERE user_id = $1 AND id = $2 AND converted_at IS NULL AND completed_at IS NULL
          AND CASE WHEN period = 'daily' THEN starts_on WHEN period = 'todo' THEN due_on END
            IN ($3::date, CASE WHEN $5::text IS NULL THEN $4::date END)
          AND ($5::text IS NULL OR 'r:' || xmin::text = $5)`,
      [req.userId, req.params.id, from, to, expected_review ?? null])).rowCount ? 204 : 409;
    return status === 204 ? res.sendStatus(204)
      : res.status(status).json(review ? staleReview : { error: 'This task is no longer open on the reviewed date.' });
  } catch (error) { next(error); }
});

router.patch('/:id/completion', [
  validId(), taskReviewField(), body('completed').custom(value => typeof value === 'boolean'),
  body('review_on').if((_, { req }) => req.body.expected_review !== undefined || req.body.review_on !== undefined)
    .custom((value, { req }) => isCalendarDate(value) && req.body.expected_review !== undefined && req.body.completed === true),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid task and completion status.' });
  const { completed, review_on, expected_review } = req.body;
  const review = expected_review === undefined ? undefined : { date: review_on, version: expected_review };
  try {
    const occurrence = recurrenceId(req.params.id);
    if (occurrence) {
      const status = await changeOccurrence(req.userId, occurrence, { kind: 'completion', completed }, review);
      return review && status === 409 ? res.status(409).json(staleReview) : sendOccurrenceResult(res, status);
    }
    const { rowCount } = await pool.query(`UPDATE planner_tasks
      SET completed_at = CASE WHEN $3::boolean THEN COALESCE(completed_at, CURRENT_TIMESTAMP) END,
        goal_status = CASE WHEN $3::boolean THEN NULL ELSE goal_status END
      WHERE user_id = $1 AND id = $2 AND converted_at IS NULL AND ($4::text IS NULL OR (
        'r:' || xmin::text = $4 AND completed_at IS NULL
        AND CASE WHEN period = 'daily' THEN starts_on WHEN period = 'todo' THEN due_on END = $5::date
      ))`, [req.userId, req.params.id, completed, expected_review ?? null, review_on ?? null]);
    if (!rowCount) return review ? res.status(409).json(staleReview) : res.status(404).json({ error: 'Task not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.patch('/:id/goal-status', [
  param('id').isUUID(), body('status').isString().bail().isIn(goalStatuses),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid goal and status.' });
  const { status } = req.body as { status: string };
  try {
    const { rowCount } = await pool.query(`UPDATE planner_tasks
      SET completed_at = CASE WHEN $3::text = 'completed' THEN COALESCE(completed_at, CURRENT_TIMESTAMP) END,
        goal_status = CASE WHEN $3::text IN ('partial', 'not_completed', 'released') THEN $3::text END
      WHERE user_id = $1 AND id = $2 AND period = 'resolution' AND converted_at IS NULL`, [req.userId, req.params.id, status]);
    if (!rowCount) return res.status(404).json({ error: 'Goal not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.patch('/:id/goal-plan', [param('id').isUUID(), ...goalPlanFields('required')], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(goalPlanMessage);
  const plan = goalPlan(req.body);
  try {
    const { rowCount } = await pool.query(`UPDATE planner_tasks SET life_area = $3, goal_year = $4, annual_target = $5
      WHERE user_id = $1 AND id = $2 AND period = 'resolution' AND converted_at IS NULL`,
    [req.userId, req.params.id, plan.life_area, plan.goal_year, plan.annual_target]);
    if (!rowCount) return res.status(404).json({ error: 'Goal not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

const milestoneTarget = [param('id').isUUID(), param('quarter').isInt({ min: 1, max: 4 }).bail().toInt()];
const milestoneMessage = { error: 'Choose a goal, a quarter from 1 to 4, and a valid milestone.' };
const ownedGoal = `SELECT 1 FROM planner_tasks t WHERE t.id = m.task_id AND t.user_id = $1
  AND t.period = 'resolution' AND t.converted_at IS NULL`;

router.put('/:id/milestones/:quarter', [
  ...milestoneTarget, body('title').isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('status').optional().isString().bail().isIn(goalOutcomes),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(milestoneMessage);
  try {
    const { rows: [milestone] } = await pool.query(`INSERT INTO planner_goal_milestones (user_id, task_id, quarter, title, status)
      SELECT user_id, id, $3, $4, COALESCE($5::text, 'in_progress') FROM planner_tasks
      WHERE user_id = $1 AND id = $2 AND period = 'resolution' AND converted_at IS NULL
      ON CONFLICT (task_id, quarter) DO UPDATE SET title = EXCLUDED.title,
        status = COALESCE($5::text, planner_goal_milestones.status), updated_at = CURRENT_TIMESTAMP
      RETURNING quarter, title, status`, [req.userId, req.params.id, req.params.quarter, req.body.title, req.body.status ?? null]);
    if (!milestone) return res.status(404).json({ error: 'Goal not found.' });
    res.json(milestone);
  } catch (error) { next(error); }
});

router.patch('/:id/milestones/:quarter/status', [...milestoneTarget, body('status').isString().bail().isIn(goalOutcomes)],
  async (req: AuthRequest, res, next) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json(milestoneMessage);
    try {
      const { rowCount } = await pool.query(`UPDATE planner_goal_milestones m SET status = $4, updated_at = CURRENT_TIMESTAMP
        WHERE m.user_id = $1 AND m.task_id = $2 AND m.quarter = $3 AND EXISTS (${ownedGoal})`,
      [req.userId, req.params.id, req.params.quarter, req.body.status]);
      if (!rowCount) return res.status(404).json({ error: 'Milestone not found.' });
      res.sendStatus(204);
    } catch (error) { next(error); }
  });

router.delete('/:id/milestones/:quarter', milestoneTarget, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(milestoneMessage);
  try {
    const { rowCount } = await pool.query(`DELETE FROM planner_goal_milestones m
      WHERE m.user_id = $1 AND m.task_id = $2 AND m.quarter = $3 AND EXISTS (${ownedGoal})`,
    [req.userId, req.params.id, req.params.quarter]);
    if (!rowCount) return res.status(404).json({ error: 'Milestone not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
