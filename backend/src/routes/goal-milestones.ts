import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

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

router.get('/', query('year').isInt({ min: 1900, max: 9998 }).bail().toInt(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a year from 1900 to 9998.' });
  try {
    const { rows } = await pool.query(`SELECT CASE WHEN savings_goal_id IS NOT NULL THEN 'savings_goal'
        WHEN financial_plan_id IS NOT NULL THEN 'financial_plan' WHEN career_goal_id IS NOT NULL THEN 'career_goal'
        ELSE 'health_goal' END AS goal_type, goal_id, quarter, title, status
      FROM goal_milestones WHERE user_id = $1 AND year = $2 ORDER BY goal_id, quarter`, [req.userId, Number(req.query.year)]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.put('/:type/:id/:year/:quarter', [
  ...target, body('title').isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('status').optional().isString().bail().isIn(outcomes),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(message);
  const [table, field] = sources[req.params.type as GoalType];
  try {
    const { rows: [milestone] } = await pool.query(`INSERT INTO goal_milestones (user_id, ${field}, year, quarter, title, status)
      SELECT user_id, id, $3, $4, $5, COALESCE($6::text, 'in_progress') FROM ${table} WHERE user_id = $1 AND id = $2
      ON CONFLICT (goal_id, year, quarter) DO UPDATE SET title = EXCLUDED.title,
        status = COALESCE($6::text, goal_milestones.status), updated_at = CURRENT_TIMESTAMP
      RETURNING quarter, title, status`,
    [req.userId, req.params.id, req.params.year, req.params.quarter, req.body.title, req.body.status ?? null]);
    if (!milestone) return res.status(404).json({ error: 'Goal not found.' });
    res.json(milestone);
  } catch (error) { next(error); }
});

router.patch('/:type/:id/:year/:quarter/status', [...target, body('status').isString().bail().isIn(outcomes)],
  async (req: AuthRequest, res, next) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json(message);
    try {
      const { rowCount } = await pool.query(`UPDATE goal_milestones SET status = $5, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $1 AND ${column(req.params.type)} = $2 AND year = $3 AND quarter = $4`,
      [req.userId, req.params.id, req.params.year, req.params.quarter, req.body.status]);
      if (!rowCount) return res.status(404).json({ error: 'Milestone not found.' });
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
