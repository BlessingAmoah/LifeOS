import express from 'express';
import { body, param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);
const starterCompetencies = ['Technical skills', 'Scope and impact', 'Collaboration', 'Leadership'];
const ratings = ['not_started', 'developing', 'meeting', 'exceeding'];
const planFields = 'current_level, target_level, target_date::text, evidence_since::text, notes, updated_at';
const competencyFields = 'id, name, rating, evidence, next_step, updated_at';
const optionalDate = (field: string) => body(field).optional({ values: 'null' }).custom(isCalendarDate);
const competencyBody = [
  body('name').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('rating').isString().bail().isIn(ratings),
  body('evidence').isString().bail().trim().isLength({ max: 4000 }),
  body('next_step').isString().bail().trim().isLength({ max: 500 }),
];
const duplicateName = (error: unknown) => (error as { code?: string }).code === '23505';

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    await pool.query(`WITH plan AS (
      INSERT INTO promotion_plans (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING RETURNING user_id
    ) INSERT INTO promotion_competencies (user_id, name, created_at, updated_at)
      SELECT plan.user_id, starter.name, CURRENT_TIMESTAMP + starter.seq * INTERVAL '1 millisecond', CURRENT_TIMESTAMP
      FROM plan, unnest($2::text[]) WITH ORDINALITY AS starter(name, seq)`,
    [req.userId, starterCompetencies]);
    const [plan, competencies] = await Promise.all([
      pool.query(`SELECT ${planFields} FROM promotion_plans WHERE user_id = $1`, [req.userId]),
      pool.query(`SELECT ${competencyFields} FROM promotion_competencies WHERE user_id = $1 ORDER BY created_at, id`, [req.userId]),
    ]);
    res.json({ plan: plan.rows[0], competencies: competencies.rows });
  } catch (error) { next(error); }
});

router.put('/plan', [
  body('current_level').isString().bail().trim().isLength({ max: 60 }),
  body('target_level').isString().bail().trim().isLength({ max: 60 }),
  optionalDate('target_date'), optionalDate('evidence_since'),
  body('notes').isString().bail().trim().isLength({ max: 2000 }),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Check the levels, dates, and notes.' });
  const { current_level, target_level, target_date, evidence_since, notes } = req.body;
  try {
    const { rows } = await pool.query(`INSERT INTO promotion_plans (user_id, current_level, target_level, target_date, evidence_since, notes)
      VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id) DO UPDATE SET current_level = $2, target_level = $3,
        target_date = $4, evidence_since = $5, notes = $6, updated_at = CURRENT_TIMESTAMP
      RETURNING ${planFields}`, [req.userId, current_level, target_level, target_date ?? null, evidence_since ?? null, notes]);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.post('/competencies', competencyBody, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a competency name and valid rating.' });
  const { name, rating, evidence, next_step } = req.body;
  try {
    const { rows } = await pool.query(`INSERT INTO promotion_competencies (user_id, name, rating, evidence, next_step)
      VALUES ($1, $2, $3, $4, $5) RETURNING ${competencyFields}`, [req.userId, name, rating, evidence, next_step]);
    res.status(201).json(rows[0]);
  } catch (error) {
    if (duplicateName(error)) return res.status(409).json({ error: 'You already track a competency with that name.' });
    next(error);
  }
});

router.put('/competencies/:id', [param('id').isUUID(), ...competencyBody], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a competency name and valid rating.' });
  const { name, rating, evidence, next_step } = req.body;
  try {
    const { rows } = await pool.query(`UPDATE promotion_competencies SET name = $3, rating = $4, evidence = $5, next_step = $6,
      updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2 RETURNING ${competencyFields}`,
    [req.userId, req.params.id, name, rating, evidence, next_step]);
    if (!rows.length) return res.status(404).json({ error: 'Competency not found.' });
    res.json(rows[0]);
  } catch (error) {
    if (duplicateName(error)) return res.status(409).json({ error: 'You already track a competency with that name.' });
    next(error);
  }
});

router.delete('/competencies/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid competency.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM promotion_competencies WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Competency not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

const compensationFields = `id, cycle, effective_date::text, currency, level, base_salary::text, merit_increase_percent::text,
  cash_reward::text, stock_reward::text, reward_rating, notes, stock_first_vest_months, stock_vest_every_months, stock_vest_count, stock_vests`;
const vestingMonths = (field: string, min: number, max: number) => body(field).optional().isInt({ min, max }).toInt();
const money = (field: string) => body(field).optional({ values: 'null' })
  .custom(value => (typeof value === 'number' || typeof value === 'string') && /^\d{1,12}(\.\d{1,2})?$/.test(String(value)));
const moneyPattern = /^\d{1,12}(\.\d{1,2})?$/;
type Vest = { date: string; amount: string };
// Actual vests: 1–60 distinct dates, each with the value that vested. null clears them; omitted keeps the saved ones.
const vestList = (field: string) => body(field).optional().custom(value => value === null || (Array.isArray(value)
  && value.length >= 1 && value.length <= 60
  && value.every(vest => vest && typeof vest === 'object' && isCalendarDate(vest.date)
    && (typeof vest.amount === 'number' || typeof vest.amount === 'string') && moneyPattern.test(String(vest.amount)))
  && new Set(value.map(vest => vest.date)).size === value.length)).customSanitizer(value => Array.isArray(value)
  ? value.map((vest: Vest | null) => ({ date: String(vest?.date), amount: Number(vest?.amount).toFixed(2) })).sort((a, b) => a.date.localeCompare(b.date))
  : value);
const vestJson = (value: unknown) => value == null ? null : JSON.stringify(value);
// New records use the Finance currency list; an edit may keep a record's existing (older, free-text) code.
const currencyField = body('currency').isString().bail().trim().toUpperCase().matches(/^[A-Z]{3}$/);
async function currencyAllowed(req: AuthRequest, table: 'compensation_records' | 'cash_bonuses' | 'stock_grants') {
  if (financialCurrencies.includes(req.body.currency)) return true;
  if (!req.params.id) return false;
  const { rows } = await pool.query(`SELECT 1 FROM ${table} WHERE user_id = $1 AND id = $2 AND currency = $3`,
    [req.userId, req.params.id, req.body.currency]);
  return rows.length > 0;
}
const compensationBody = [
  body('cycle').isString().bail().trim().isLength({ min: 1, max: 60 }),
  body('effective_date').custom(isCalendarDate),
  currencyField,
  body('level').isString().bail().trim().isLength({ max: 60 }),
  money('base_salary'), money('cash_reward'), money('stock_reward'),
  body('merit_increase_percent').optional({ values: 'null' })
    .custom(value => (typeof value === 'number' || typeof value === 'string') && /^-?\d{1,4}(\.\d{1,2})?$/.test(String(value))
      && Number(value) >= -100 && Number(value) <= 1000),
  body('reward_rating').isString().bail().trim().isLength({ max: 60 }),
  body('notes').isString().bail().trim().isLength({ max: 1000 }),
  vestingMonths('stock_first_vest_months', 0, 120), vestingMonths('stock_vest_every_months', 1, 60), vestingMonths('stock_vest_count', 1, 60),
  vestList('stock_vests'),
];
const compensationValues = (req: AuthRequest) => {
  const { cycle, effective_date, currency, level, base_salary, merit_increase_percent, cash_reward, stock_reward, reward_rating, notes } = req.body;
  return [cycle, effective_date, currency, level, base_salary ?? null, merit_increase_percent ?? null,
    cash_reward ?? null, stock_reward ?? null, reward_rating, notes, req.body.stock_first_vest_months ?? 6,
    req.body.stock_vest_every_months ?? 6, req.body.stock_vest_count ?? 8, req.body.stock_vests !== undefined, vestJson(req.body.stock_vests)];
};
const compensationError = 'Enter a review cycle, effective date, currency, and valid amounts.';

router.get('/compensation', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${compensationFields} FROM compensation_records WHERE user_id = $1
      ORDER BY effective_date DESC, created_at DESC, id`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post('/compensation', compensationBody, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: compensationError });
  try {
    if (!await currencyAllowed(req, 'compensation_records')) return res.status(400).json({ error: compensationError });
    const { rows } = await pool.query(`INSERT INTO compensation_records (user_id, cycle, effective_date, currency, level, base_salary,
      merit_increase_percent, cash_reward, stock_reward, reward_rating, notes, stock_first_vest_months, stock_vest_every_months,
      stock_vest_count, stock_vests) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, CASE WHEN $15 THEN $16::jsonb END)
      RETURNING ${compensationFields}`, [req.userId, ...compensationValues(req)]);
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});

router.put('/compensation/:id', [param('id').isUUID(), ...compensationBody], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: compensationError });
  try {
    if (!await currencyAllowed(req, 'compensation_records')) return res.status(400).json({ error: compensationError });
    const { rows } = await pool.query(`UPDATE compensation_records SET cycle = $3, effective_date = $4, currency = $5, level = $6,
      base_salary = $7, merit_increase_percent = $8, cash_reward = $9, stock_reward = $10, reward_rating = $11, notes = $12,
      stock_first_vest_months = $13, stock_vest_every_months = $14, stock_vest_count = $15,
      stock_vests = CASE WHEN $16 THEN $17::jsonb ELSE stock_vests END
      WHERE user_id = $1 AND id = $2 RETURNING ${compensationFields}`, [req.userId, req.params.id, ...compensationValues(req)]);
    if (!rows.length) return res.status(404).json({ error: 'Compensation record not found.' });
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.delete('/compensation/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid compensation record.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM compensation_records WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Compensation record not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

const bonusFields = 'id, bonus_type, received_on::text, currency, amount::text, notes';
const bonusBody = [
  body('bonus_type').isIn(['sign_on', 'spot', 'referral', 'retention', 'performance', 'other']),
  body('received_on').custom(isCalendarDate),
  currencyField,
  body('amount').custom(value => (typeof value === 'number' || typeof value === 'string') && /^\d{1,12}(\.\d{1,2})?$/.test(String(value))),
  body('notes').optional().isString().bail().trim().isLength({ max: 1000 }),
];
const bonusValues = (req: AuthRequest) => {
  const { bonus_type, received_on, currency, amount, notes } = req.body;
  return [bonus_type, received_on, currency, amount, notes ?? ''];
};
const bonusError = 'Enter a bonus type, date received, currency, and a valid amount.';

router.get('/bonuses', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${bonusFields} FROM cash_bonuses WHERE user_id = $1
      ORDER BY received_on DESC, created_at DESC, id`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post('/bonuses', bonusBody, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: bonusError });
  try {
    if (!await currencyAllowed(req, 'cash_bonuses')) return res.status(400).json({ error: bonusError });
    const { rows } = await pool.query(`INSERT INTO cash_bonuses (user_id, bonus_type, received_on, currency, amount, notes)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${bonusFields}`, [req.userId, ...bonusValues(req)]);
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});

router.put('/bonuses/:id', [param('id').isUUID(), ...bonusBody], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: bonusError });
  try {
    if (!await currencyAllowed(req, 'cash_bonuses')) return res.status(400).json({ error: bonusError });
    const { rows } = await pool.query(`UPDATE cash_bonuses SET bonus_type = $3, received_on = $4, currency = $5, amount = $6, notes = $7
      WHERE user_id = $1 AND id = $2 RETURNING ${bonusFields}`, [req.userId, req.params.id, ...bonusValues(req)]);
    if (!rows.length) return res.status(404).json({ error: 'Bonus not found.' });
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.delete('/bonuses/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid bonus.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM cash_bonuses WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Bonus not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

const grantFields = 'id, grant_type, granted_on::text, currency, amount::text, first_vest_months, vest_every_months, vest_count, notes, vests';
const grantBody = [
  body('grant_type').isIn(['sign_on', 'promotion', 'refresh', 'retention', 'other']),
  body('granted_on').custom(isCalendarDate),
  currencyField,
  body('amount').custom(value => (typeof value === 'number' || typeof value === 'string') && /^\d{1,12}(\.\d{1,2})?$/.test(String(value))),
  body('first_vest_months').isInt({ min: 0, max: 120 }).toInt(),
  body('vest_every_months').isInt({ min: 1, max: 60 }).toInt(),
  body('vest_count').isInt({ min: 1, max: 60 }).toInt(),
  body('notes').optional().isString().bail().trim().isLength({ max: 1000 }),
  vestList('vests'),
];
const grantValues = (req: AuthRequest) => {
  const { grant_type, granted_on, currency, amount, first_vest_months, vest_every_months, vest_count, notes } = req.body;
  return [grant_type, granted_on, currency, amount, first_vest_months, vest_every_months, vest_count, notes ?? '',
    req.body.vests !== undefined, vestJson(req.body.vests)];
};
const grantError = 'Enter a grant type, grant date, currency, amount, and a valid vesting schedule.';

router.get('/stock-grants', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${grantFields} FROM stock_grants WHERE user_id = $1
      ORDER BY granted_on DESC, created_at DESC, id`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post('/stock-grants', grantBody, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: grantError });
  try {
    if (!await currencyAllowed(req, 'stock_grants')) return res.status(400).json({ error: grantError });
    const { rows } = await pool.query(`INSERT INTO stock_grants (user_id, grant_type, granted_on, currency, amount, first_vest_months,
      vest_every_months, vest_count, notes, vests) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $10 THEN $11::jsonb END) RETURNING ${grantFields}`, [req.userId, ...grantValues(req)]);
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});

router.put('/stock-grants/:id', [param('id').isUUID(), ...grantBody], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: grantError });
  try {
    if (!await currencyAllowed(req, 'stock_grants')) return res.status(400).json({ error: grantError });
    const { rows } = await pool.query(`UPDATE stock_grants SET grant_type = $3, granted_on = $4, currency = $5, amount = $6,
      first_vest_months = $7, vest_every_months = $8, vest_count = $9, notes = $10,
      vests = CASE WHEN $11 THEN $12::jsonb ELSE vests END
      WHERE user_id = $1 AND id = $2 RETURNING ${grantFields}`, [req.userId, req.params.id, ...grantValues(req)]);
    if (!rows.length) return res.status(404).json({ error: 'Stock grant not found.' });
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.delete('/stock-grants/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid stock grant.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM stock_grants WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Stock grant not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
