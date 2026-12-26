import express from 'express';
import { body, param, validationResult } from 'express-validator';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import type { AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';
import { validReceiptAmount } from '../utils/receiptDrafts';
import { nextScheduleDate, receiptAccountName, receiptKindSql, receiptKinds, scheduleFrequencies, scheduleKinds,
  type ScheduleFrequency } from '../utils/receiptRouting';

const router = express.Router();
const draftColumns = `id, merchant, amount, currency, receipt_date::text, transaction_id, gmail_source, gmail_mailbox,
  gmail_kind, archived_at, reminder_added_at, ${receiptKindSql()} AS review_kind, review_category_kind, review_category,
  review_frequency, schedule_id, routing_key IS NOT NULL AS can_remember`;
export { draftColumns };

const scheduleColumns = `id, kind, label, category_kind, category, amount::text, currency, due_on::text, frequency,
  last_completed_on::text, completed_at, archived_at`;
const pending = `transaction_id IS NULL AND archived_at IS NULL AND reminder_added_at IS NULL`;
const categoryKinds = ['expense', 'savings', 'investment'];
const categoryFields = () => [
  body('category_kind').custom(value => value === null || categoryKinds.includes(value)),
  body('category').custom(value => value === null || typeof value === 'string' && value.length <= 100 && !!value.trim()),
];
const invalidCategory = (kind: string, categoryKind: string | null, category: string | null) =>
  (categoryKind === null) !== (category === null) || (categoryKind !== null && kind !== 'scheduled_transfer' && categoryKind !== 'expense');
async function categoryExists(client: Pick<PoolClient, 'query'>, owner: string | undefined, kind: string | null, label: string | null) {
  if (!kind || !label) return true;
  return !!(await client.query(`SELECT 1 FROM finance_builtin_categories($2) AS labels(label) WHERE label = $3
    UNION ALL SELECT 1 FROM finance_custom_categories WHERE user_id = $1 AND kind = $2 AND label = $3`, [owner, kind, label])).rowCount;
}

router.get('/routing-rules', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT routing_key AS id, label, kind, category_kind, category, frequency
      FROM finance_receipt_routing_rules WHERE user_id = $1 ORDER BY updated_at DESC, routing_key`, [req.userId]);
    res.json(rows);
  } catch { next(new Error('Could not load receipt routing rules')); }
});

router.delete('/routing-rules/:key', param('key').matches(/^[a-f0-9]{64}$/), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.sendStatus(400); return; }
  try {
    const { rowCount } = await pool.query('DELETE FROM finance_receipt_routing_rules WHERE user_id = $1 AND routing_key = $2',
      [req.userId, req.params.key]);
    res.sendStatus(rowCount ? 204 : 404);
  } catch { next(new Error('Could not forget the receipt routing rule')); }
});

router.patch('/:id/classification', [
  param('id').isUUID(),
  body('kind').isIn(receiptKinds),
  body('frequency').isIn(scheduleFrequencies),
  body('remember').custom(value => typeof value === 'boolean'),
  ...categoryFields(),
], async (req: AuthRequest, res, next) => {
  const { kind, frequency, remember, category_kind, category } = req.body;
  if (!validationResult(req).isEmpty() || invalidCategory(kind, category_kind, category) || kind === 'expense' && frequency !== 'once') {
    res.status(400).json({ error: 'Choose a valid type, category, and schedule frequency.' }); return;
  }
  const client: PoolClient | null = await pool.connect().catch(() => null);
  if (!client) { next(new Error('Could not open the receipt review')); return; }
  try {
    await client.query('BEGIN');
    const { rows: [draft] } = await client.query(`SELECT routing_key, merchant
      FROM finance_receipt_drafts WHERE user_id = $1 AND id = $2 AND ${pending} FOR UPDATE`, [req.userId, req.params.id]);
    if (!draft || !(await categoryExists(client, req.userId, category_kind, category))) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'The draft or category is no longer available. Refresh and review again.' }); return;
    }
    if (remember) {
      if (!draft.routing_key) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: 'This draft has no reliable pattern to remember. You can still classify it without a rule.' }); return;
      }
      await client.query(`INSERT INTO finance_receipt_routing_rules (user_id, routing_key, label, kind, category_kind, category, frequency)
        VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (user_id, routing_key) DO UPDATE SET label = EXCLUDED.label,
        kind = EXCLUDED.kind, category_kind = EXCLUDED.category_kind, category = EXCLUDED.category,
        frequency = EXCLUDED.frequency, updated_at = CURRENT_TIMESTAMP`,
      [req.userId, draft.routing_key, draft.merchant || 'Gmail notice', kind, category_kind, category, frequency]);
    }
    const { rows: [updated] } = await client.query(`UPDATE finance_receipt_drafts
      SET review_kind = $3, review_frequency = $4, review_category_kind = $5, review_category = $6
      WHERE user_id = $1 AND id = $2 RETURNING ${draftColumns}`,
    [req.userId, req.params.id, kind, frequency, category_kind, category]);
    await client.query('COMMIT');
    res.json(updated);
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    next(new Error('Could not save the receipt classification'));
  } finally { client.release(); }
});

router.get('/schedules', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${scheduleColumns} FROM finance_payment_schedules
      WHERE user_id = $1 AND archived_at IS NULL ORDER BY due_on, label, id`, [req.userId]);
    res.json(rows);
  } catch { next(new Error('Could not load bills and scheduled payments')); }
});

const scheduleFields = () => [
  body('kind').isIn(scheduleKinds),
  body('label').isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('due_on').custom(isCalendarDate),
  body('frequency').isIn(scheduleFrequencies),
  body('amount').custom(value => value === null || validReceiptAmount(value)),
  body('currency').custom(value => value === null || financialCurrencies.includes(value)),
  ...categoryFields(),
];

router.post('/schedules', scheduleFields(), async (req: AuthRequest, res, next) => {
  const { kind, label, due_on, frequency, amount, currency, category_kind, category } = req.body;
  if (!validationResult(req).isEmpty() || invalidCategory(kind, category_kind, category) || amount !== null && currency === null) {
    res.status(400).json({ error: 'Enter a name, date, and valid frequency, category, and amount if applicable.' }); return;
  }
  try {
    if (!(await categoryExists(pool, req.userId, category_kind, category))) {
      res.status(409).json({ error: 'That category is no longer available.' }); return;
    }
    const { rows: [saved] } = await pool.query(`INSERT INTO finance_payment_schedules
      (user_id, kind, label, due_on, frequency, amount, currency, category_kind, category, anchor_day)
      VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, EXTRACT(DAY FROM $4::date)::smallint) RETURNING ${scheduleColumns}`,
    [req.userId, kind, label, due_on, frequency, amount, currency, category_kind, category]);
    res.status(201).json(saved);
  } catch { next(new Error('Could not save the schedule')); }
});

router.put('/schedules/:id', [param('id').isUUID(), ...scheduleFields()], async (req: AuthRequest, res, next) => {
  const { kind, label, due_on, frequency, amount, currency, category_kind, category } = req.body;
  if (!validationResult(req).isEmpty() || invalidCategory(kind, category_kind, category) || amount !== null && currency === null) {
    res.status(400).json({ error: 'Enter a name, date, and valid frequency, category, and amount if applicable.' }); return;
  }
  try {
    if (!(await categoryExists(pool, req.userId, category_kind, category))) {
      res.status(409).json({ error: 'That category is no longer available.' }); return;
    }
    const { rows: [saved] } = await pool.query(`UPDATE finance_payment_schedules
      SET kind = $3, label = $4, due_on = $5::date, frequency = $6, amount = $7, currency = $8,
        category_kind = $9, category = $10,
        anchor_day = CASE WHEN due_on = $5::date THEN anchor_day ELSE EXTRACT(DAY FROM $5::date)::smallint END,
        routing_key = CASE WHEN kind = $3 THEN routing_key END
      WHERE user_id = $1 AND id = $2 AND archived_at IS NULL AND completed_at IS NULL RETURNING ${scheduleColumns}`,
    [req.userId, req.params.id, kind, label, due_on, frequency, amount, currency, category_kind, category]);
    if (!saved) { res.sendStatus(404); return; }
    res.json(saved);
  } catch { next(new Error('Could not update the schedule')); }
});

router.delete('/schedules/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.sendStatus(400); return; }
  try {
    const { rowCount } = await pool.query(`UPDATE finance_payment_schedules SET archived_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND id = $2 AND archived_at IS NULL`, [req.userId, req.params.id]);
    res.sendStatus(rowCount ? 204 : 404);
  } catch { next(new Error('Could not archive the schedule')); }
});

router.post('/schedules/:id/complete', [param('id').isUUID(), body('due_on').custom(isCalendarDate)], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.sendStatus(400); return; }
  const args = [req.userId, req.params.id, req.body.due_on];
  try {
    const { rows: [current] } = await pool.query<{ frequency: ScheduleFrequency; anchor_day: number }>(`
      SELECT frequency, anchor_day FROM finance_payment_schedules
      WHERE user_id = $1 AND id = $2 AND due_on = $3::date AND archived_at IS NULL AND completed_at IS NULL`, args);
    if (current) {
      const nextDate = nextScheduleDate(req.body.due_on, current.frequency, current.anchor_day);
      if (!isCalendarDate(nextDate)) { res.status(422).json({ error: 'The next date is outside the supported calendar range.' }); return; }
      const { rows: [saved] } = await pool.query(`UPDATE finance_payment_schedules
        SET last_completed_on = due_on, due_on = $4::date, completed_at = CASE WHEN frequency = 'once' THEN CURRENT_TIMESTAMP END
        WHERE user_id = $1 AND id = $2 AND due_on = $3::date AND frequency = $5 AND anchor_day = $6
          AND archived_at IS NULL AND completed_at IS NULL RETURNING ${scheduleColumns}`,
      [...args, nextDate, current.frequency, current.anchor_day]);
      if (saved) { res.json(saved); return; }
    }
    res.status(409).json({ error: 'That occurrence has changed. Refresh the schedule and try again.' });
  } catch { next(new Error('Could not complete the schedule occurrence')); }
});

type ScheduleDraft = {
  merchant: string | null; amount: string | null; currency: string | null; receipt_date: string | null;
  kind: typeof scheduleKinds[number]; review_category_kind: string | null; review_category: string | null;
  review_frequency: ScheduleFrequency; routing_key: string | null;
};
const loadScheduleDraft = (client: Pick<PoolClient, 'query'>, owner: string | undefined, id: string, lock = false) =>
  client.query<ScheduleDraft>(`SELECT merchant, amount::text, currency, receipt_date::text, ${receiptKindSql()} AS kind,
    review_category_kind, review_category, review_frequency, routing_key
    FROM finance_receipt_drafts WHERE user_id = $1 AND id = $2 AND ${pending}
    AND ${receiptKindSql()} IN ('bill', 'scheduled_payment', 'scheduled_transfer')${lock ? ' FOR UPDATE' : ''}`, [owner, id]);
const matchingSchedules = (client: Pick<PoolClient, 'query'>, owner: string | undefined, draft: ScheduleDraft) =>
  client.query<{ id: string }>(`SELECT ${scheduleColumns} FROM finance_payment_schedules
    WHERE user_id = $1 AND kind = $2 AND archived_at IS NULL
      AND ((routing_key = $3::text AND (due_on = $4::date OR last_completed_on = $4::date OR frequency <> 'once'))
        OR ((due_on = $4::date OR last_completed_on = $4::date) AND finance_category_key(label) = finance_category_key($5)
          AND amount IS NOT DISTINCT FROM $6::numeric AND currency IS NOT DISTINCT FROM $7::char(3)))
    ORDER BY due_on, label, id LIMIT 20`,
  [owner, draft.kind, draft.routing_key, draft.receipt_date, draft.merchant, draft.amount, draft.currency]);

router.get('/:id/schedule-matches', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.sendStatus(400); return; }
  try {
    const { rows: [draft] } = await loadScheduleDraft(pool, req.userId, req.params.id as string);
    if (!draft) { res.sendStatus(404); return; }
    res.json((await matchingSchedules(pool, req.userId, draft)).rows);
  } catch { next(new Error('Could not find matching schedules')); }
});

router.post('/:id/keep-schedule', [param('id').isUUID(), body('schedule_id').optional().isUUID()], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.sendStatus(400); return; }
  const client: PoolClient | null = await pool.connect().catch(() => null);
  if (!client) { next(new Error('Could not open the schedule review')); return; }
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 114))', [req.userId]);
    const { rows: [draft] } = await loadScheduleDraft(client, req.userId, req.params.id as string, true);
    if (!draft || !draft.receipt_date || !draft.merchant?.trim() || draft.amount && !draft.currency) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'Review the draft name, date, and currency before keeping it.' }); return;
    }
    const matches = (await matchingSchedules(client, req.userId, draft)).rows;
    let scheduleId = req.body.schedule_id;
    if (scheduleId && !matches.some(match => match.id === scheduleId) || !scheduleId && matches.length) {
      await client.query('ROLLBACK');
      res.status(409).json({ error: 'Review the existing schedule before keeping this notice.' }); return;
    }
    if (!scheduleId) {
      if (draft.kind === 'scheduled_payment' && draft.amount && draft.currency) {
        const accounts = await client.query<{ name: string; institution_name: string | null }>(`SELECT name, institution_name
          FROM financial_accounts WHERE user_id = $1 AND NOT is_archived AND account_type IN ('credit_card', 'loan')
            AND payment_due_date = $2::date AND payment_reminder_amount = $3::numeric AND currency = $4
            AND payment_due_date IS DISTINCT FROM payment_reminder_paid_for
            AND payment_due_date IS DISTINCT FROM payment_reminder_dismissed_on FOR SHARE`,
        [req.userId, draft.receipt_date, draft.amount, draft.currency]);
        const name = receiptAccountName(draft.merchant);
        if (name && accounts.rows.some(account => [account.name, account.institution_name].some(value => receiptAccountName(value) === name))) {
          await client.query('ROLLBACK');
          res.status(409).json({ error: 'This notice matches an account reminder. Review the saved reminder to keep it without a duplicate.' }); return;
        }
      }
      const { rows: [saved] } = await client.query<{ id: string }>(`INSERT INTO finance_payment_schedules
        (user_id, kind, label, due_on, frequency, amount, currency, category_kind, category, anchor_day, routing_key)
        VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, EXTRACT(DAY FROM $4::date)::smallint, $10) RETURNING id`,
      [req.userId, draft.kind, draft.merchant, draft.receipt_date, draft.review_frequency, draft.amount, draft.currency,
        draft.review_category_kind, draft.review_category, draft.routing_key]);
      scheduleId = saved.id;
    }
    await client.query(`UPDATE finance_receipt_drafts SET schedule_id = $3, reminder_added_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND id = $2`, [req.userId, req.params.id, scheduleId]);
    await client.query('COMMIT');
    res.json({ schedule_id: scheduleId });
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    next(new Error('Could not keep the scheduled notice'));
  } finally { client.release(); }
});

export default router;
