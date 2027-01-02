import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import db from '../../config/db';
import { AuthRequest } from '../../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../../utils/financeValidation';
import { currentQuarterFor } from '../../utils/quarterly';
import { auditPillarKey } from './custom-audit-pillars.routes';

const router = express.Router();
const destinations = {
  task: { table: 'planner_tasks', name: 'title' },
  habit: { table: 'habits', name: 'name' },
  career_goal: { table: 'career_goals', name: 'title' },
  savings_goal: { table: 'savings_goals', name: 'name' },
} as const;
type Destination = keyof typeof destinations;
const frequencies = ['daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'];
const destinationValues = Object.keys(destinations);
const period = [param('quarter').isIn(['Q1', 'Q2', 'Q3', 'Q4']), param('year').isInt({ min: 1900, max: 9998 })];

router.get('/options', query('destination').isIn(destinationValues), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a destination.' });
  const { table, name } = destinations[req.query.destination as Destination];
  try {
    const result = await db.query(`SELECT id, ${name} AS title,
      ${table === 'planner_tasks' ? 'COALESCE(due_on, starts_on)::text' : table === 'habits' ? 'frequency' : 'target_date::text'} AS detail
      FROM ${table} WHERE user_id = $1 ${table === 'planner_tasks' ? 'AND converted_at IS NULL' : ''}
      ORDER BY ${name}, id`, [req.userId]);
    return res.json(result.rows);
  } catch (error) { next(error); }
});

router.get('/:quarter/:year', period, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid quarter.' });
  const quarter = Number(req.params.quarter.slice(1));
  const year = Number(req.params.year);
  const followUpStart = quarter === 4 ? `${year + 1}-01-01` : `${year}-${String(quarter * 3 + 1).padStart(2, '0')}-01`;
  try {
    const result = await db.query(
      `SELECT a.id, q.pillar, custom.name AS pillar_name, a.commitment, a.destination, a.record_id,
        COALESCE(t.title, h.name, c.title, s.name) AS title,
        t.period AS task_period, t.starts_on::text AS task_date, h.frequency,
        CASE WHEN t.id IS NOT NULL THEN CASE WHEN t.completed_at IS NULL THEN 'Open' ELSE 'Complete' END
             WHEN h.id IS NOT NULL THEN (SELECT count(*)::text FROM habit_logs logs
               WHERE logs.habit_id = h.id AND logs.status = 'completed' AND logs.completed_on >= $4::date
                 AND logs.completed_on < $4::date + INTERVAL '3 months') || ' completed check-ins in the next quarter'
             ELSE COALESCE(c.status, s.status) END AS progress,
        s.current_amount, s.target_amount, s.currency
      FROM quarterly_commitment_actions a JOIN quarterly_audits q ON q.id = a.audit_id
      LEFT JOIN custom_audit_pillars custom ON q.pillar = 'custom-' || custom.id AND custom.user_id = q.user_id
      LEFT JOIN planner_tasks t ON a.destination = 'task' AND a.record_id = t.id AND t.user_id = q.user_id AND t.converted_at IS NULL
      LEFT JOIN habits h ON a.destination = 'habit' AND a.record_id = h.id AND h.user_id = q.user_id
      LEFT JOIN career_goals c ON a.destination = 'career_goal' AND a.record_id = c.id AND c.user_id = q.user_id
      LEFT JOIN savings_goals s ON a.destination = 'savings_goal' AND a.record_id = s.id AND s.user_id = q.user_id
      WHERE q.user_id = $1 AND q.quarter = $2 AND q.year = $3
      ORDER BY a.created_at, a.id`, [req.userId, req.params.quarter, year, followUpStart],
    );
    return res.json(result.rows);
  } catch (error) { next(error); }
});

router.post('/:quarter/:year/:pillar', [
  ...period, param('pillar').custom(auditPillarKey),
  body('commitment').isString().bail().trim().custom(value => value.length > 0 && Buffer.byteLength(value) <= 2000),
  body('destination').isIn(destinationValues),
  body('record_id').optional().isUUID(),
  body('title').if((_, { req }) => req.body.record_id === undefined).isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('notes').optional().isString().bail().trim().isLength({ max: 2000 }),
  body('date').optional().custom(isCalendarDate),
  body('frequency').if((_, { req }) => req.body.destination === 'habit' && req.body.record_id === undefined).isIn(frequencies),
  body('amount').if((_, { req }) => req.body.destination === 'savings_goal' && req.body.record_id === undefined)
    .isString().bail().matches(/^\d{1,12}(\.\d{1,2})?$/).bail().isFloat({ min: 0.01 }),
  body('currency').if((_, { req }) => req.body.destination === 'savings_goal' && req.body.record_id === undefined)
    .isIn(financialCurrencies),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Review the commitment and enter valid action details.' });
  const { quarter, year, pillar } = req.params;
  const current = await currentQuarterFor(req.userId);
  if (quarter !== current.quarter || Number(year) !== current.year) return res.status(409).json({ error: 'Only the current audit can be edited.' });
  const { commitment, destination, title, notes = '', date = null, frequency, amount, currency } = req.body;
  let recordId: string | undefined = req.body.record_id;
  try {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { rows: [audit] } = await client.query(`SELECT id, next_commitments FROM quarterly_audits
        WHERE user_id = $1 AND quarter = $2 AND year = $3 AND pillar = $4 FOR UPDATE`,
      [req.userId, quarter, year, pillar]);
      if (!Array.isArray(audit?.next_commitments) || !audit.next_commitments.includes(commitment)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Save this commitment in the audit first.' });
      }
      const { rows: [existing] } = await client.query(
        'SELECT id FROM quarterly_commitment_actions WHERE audit_id = $1 AND commitment = $2', [audit.id, commitment]);
      if (existing) { await client.query('COMMIT'); return res.json(existing); }
      const { rows: [lock] } = await client.query('SELECT is_locked FROM quarterly_lock_status WHERE user_id = $1', [req.userId]);
      if (lock?.is_locked) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This audit is locked.' });
      }
      if (recordId) {
        const { table } = destinations[destination as Destination];
        const result = await client.query(`SELECT id FROM ${table} WHERE id = $1 AND user_id = $2
          ${table === 'planner_tasks' ? 'AND converted_at IS NULL' : ''} FOR KEY SHARE`, [recordId, req.userId]);
        if (!result.rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'The selected record was not found.' }); }
      } else {
        const inserts: Record<Destination, { sql: string; args: unknown[] }> = {
          task: { sql: `INSERT INTO planner_tasks (user_id, period, starts_on, title, notes, due_on)
            VALUES ($1, 'todo', NULL, $2, $3, $4)`, args: [req.userId, title, notes, date] },
          habit: { sql: `INSERT INTO habits (user_id, name, frequency, recurring, identity_link)
            VALUES ($1, $2, $3, TRUE, $4)`, args: [req.userId, title, frequency, notes || null] },
          career_goal: { sql: `INSERT INTO career_goals (user_id, title, description, target_date)
            VALUES ($1, $2, $3, $4)`, args: [req.userId, title, notes || null, date] },
          savings_goal: { sql: `INSERT INTO savings_goals (user_id, name, description, target_date, target_amount, currency)
            VALUES ($1, $2, $3, $4, $5, $6)`, args: [req.userId, title, notes || null, date, amount, currency] },
        };
        const { sql, args } = inserts[destination as Destination];
        recordId = (await client.query(`${sql} RETURNING id`, args)).rows[0].id;
      }
      const { rows: [action] } = await client.query(`INSERT INTO quarterly_commitment_actions
        (audit_id, commitment, destination, record_id) VALUES ($1, $2, $3, $4) RETURNING id`, [audit.id, commitment, destination, recordId]);
      await client.query('COMMIT');
      return res.status(201).json(action);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  } catch (error) { next(error); }
});

export default router;
