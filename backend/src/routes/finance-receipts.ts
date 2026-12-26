import express from 'express';
import { body, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';
import { insertReceiptDraft, receiptDraftValues, validReceiptAmount } from '../utils/receiptDrafts';
import { receiptAccountName as accountName, receiptKindSql } from '../utils/receiptRouting';
import schedules, { draftColumns as columns } from './finance-receipt-schedules';

const router = express.Router();
const draftIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const archiveStampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const archiveIds = () => body('ids').isArray({ min: 1 }).bail().custom((ids: unknown[]) =>
  ids.every(id => typeof id === 'string' && draftIdPattern.test(id)));

const matchesDraft = `t.user_id = d.user_id AND t.type = 'expense' AND t.refund_of_id IS NULL
  AND t.allocation_kind IS NULL AND t.report_duplicate_of_id IS NULL
  AND d.archived_at IS NULL
  AND (${receiptKindSql('d.')} = 'expense' OR (d.review_kind IS NULL AND d.gmail_kind IS NULL))
  AND d.reminder_added_at IS NULL
  AND t.amount = d.amount AND t.currency = d.currency AND t.transaction_date = d.receipt_date`;

router.use(authenticate, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(schedules);

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${columns} FROM finance_receipt_drafts WHERE user_id = $1
      ORDER BY created_at DESC, id`, [req.userId]);
    res.json(rows);
  } catch { next(new Error('Could not load receipt drafts')); }
});

router.post('/', body('text').isString().bail().trim().isLength({ min: 1, max: 12_000 }),
  async (req: AuthRequest, res, next) => {
    if (!validationResult(req).isEmpty()) {
      res.status(400).json({ error: 'Paste between 1 and 12,000 characters of receipt or bill text.' });
      return;
    }
    try {
      const { rowCount } = await pool.query(insertReceiptDraft, receiptDraftValues(req.userId, req.body.text));
      if (!rowCount) res.status(409).json({ error: 'This text already has a receipt draft.' });
      else res.sendStatus(201);
    } catch { next(new Error('Could not save receipt draft')); }
  });

router.param('id', (req, res, next, value: string) => {
  if (!draftIdPattern.test(value)) {
    res.status(400).json({ error: 'Invalid receipt draft ID.' });
    return;
  }
  next();
});

router.put('/:id', [
  body('merchant').custom(value => value === null || (typeof value === 'string' && value.trim().length > 0 && value.length <= 200)),
  body('amount').custom(value => value === null || validReceiptAmount(value)),
  body('currency').custom(value => value === null || financialCurrencies.includes(value)),
  body('receipt_date').custom(value => value === null || isCalendarDate(value)),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    res.status(400).json({ error: 'Use a valid merchant, positive decimal amount, currency, and date, or leave unknown fields blank.' });
    return;
  }
  try {
    const { rows } = await pool.query<{ archive_stamp: string } & Record<string, unknown>>(`UPDATE finance_receipt_drafts
      SET merchant = $3, amount = $4, currency = $5, receipt_date = $6
      WHERE user_id = $1 AND id = $2 AND transaction_id IS NULL AND archived_at IS NULL AND reminder_added_at IS NULL RETURNING ${columns}`,
    [req.userId, req.params.id, req.body.merchant?.trim() ?? null, req.body.amount, req.body.currency, req.body.receipt_date]);
    if (!rows.length) res.status(404).json({ error: 'Editable receipt draft not found.' });
    else res.json(rows[0]);
  } catch { next(new Error('Could not update receipt draft')); }
});

router.patch('/archive', archiveIds(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    res.status(400).json({ error: 'Select at least one valid receipt draft to archive.' });
    return;
  }
  const ids = [...new Set((req.body.ids as string[]).map(id => id.toLowerCase()))];
  try {
    const { rows } = await pool.query(`UPDATE finance_receipt_drafts
      SET archived_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND id = ANY($2::uuid[]) AND archived_at IS NULL
      RETURNING ${columns}, to_char(archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS archive_stamp`, [req.userId, ids]);
    const archived = rows.map(({ archive_stamp, ...draft }) => draft);
    res.json({ archived, skipped: ids.length - rows.length, archiveStamp: rows[0]?.archive_stamp ?? null });
  } catch { next(new Error('Could not archive selected receipt drafts')); }
});

router.patch('/restore-archive', [archiveIds(), body('archiveStamp').isString().bail()
  .matches(archiveStampPattern).bail().custom(value => Number.isFinite(Date.parse(value)))], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid receipt archive to undo.' });
  const ids = [...new Set((req.body.ids as string[]).map(id => id.toLowerCase()))];
  try {
    const { rows } = await pool.query(`UPDATE finance_receipt_drafts SET archived_at = NULL
      WHERE user_id = $1 AND id = ANY($2::uuid[]) AND archived_at = $3::timestamptz
        AND archived_at > CURRENT_TIMESTAMP - INTERVAL '10 minutes' RETURNING ${columns}`,
    [req.userId, ids, req.body.archiveStamp]);
    res.json({ restored: rows, skipped: ids.length - rows.length });
  } catch (error) { next(error); }
});

router.patch('/:id/archive', body('archived').custom(value => typeof value === 'boolean'), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    res.status(400).json({ error: 'Choose whether to archive or restore the draft.' });
    return;
  }
  try {
    const { rows: [draft] } = await pool.query(`UPDATE finance_receipt_drafts
      SET archived_at = CASE WHEN $3::boolean THEN CURRENT_TIMESTAMP END
      WHERE user_id = $1 AND id = $2 AND $3::boolean = (archived_at IS NULL)
      RETURNING ${columns}`, [req.userId, req.params.id, req.body.archived]);
    if (!draft) res.status(409).json({ error: 'This draft is no longer available for that action. Refresh and try again.' });
    else res.json(draft);
  } catch { next(new Error('Could not update receipt draft archive status')); }
});

router.get('/:id/matches', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT t.id, t.description, t.category, t.transaction_date::text AS date,
        t.amount::text, t.currency, COALESCE(a.name, t.account, 'No account') AS account
      FROM finance_receipt_drafts d JOIN transactions t ON ${matchesDraft}
      LEFT JOIN financial_accounts a ON a.id = t.financial_account_id AND a.user_id = t.user_id
      WHERE d.user_id = $1 AND d.id = $2 AND d.transaction_id IS NULL
      ORDER BY t.created_at DESC, t.id LIMIT 20`, [req.userId, req.params.id]);
    res.json(rows);
  } catch { next(new Error('Could not find matching transactions')); }
});

router.get('/:id/reminder-match', query('account_id').optional().isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.status(400).json({ error: 'Choose a saved card or loan.' }); return; }
  try {
    const { rows: [draft] } = await pool.query<{
      merchant: string | null; receipt_date: string | null; amount: string | null; currency: string | null;
    }>(`
      SELECT merchant, receipt_date::text, amount::text, currency FROM finance_receipt_drafts
      WHERE user_id = $1 AND id = $2 AND ${receiptKindSql()} = 'scheduled_payment'
        AND archived_at IS NULL AND reminder_added_at IS NULL`, [req.userId, req.params.id]);
    if (!draft) { res.status(404).json({ error: 'Scheduled payment draft not found.' }); return; }
    if (!draft.receipt_date) { res.json({ status: 'unconfirmed' }); return; }
    const name = accountName(draft.merchant);
    const { rows } = await pool.query<{
      id: string; name: string; institution_name: string | null; due: string | null; minimum: string | null; currency: string;
      saved_amount: string | null; inactive: boolean;
    }>(`
      SELECT id, name, institution_name, payment_due_date::text AS due, currency,
        payment_reminder_amount::text AS saved_amount,
        (payment_due_date IS NOT NULL AND (payment_due_date = payment_reminder_paid_for
          OR payment_due_date = payment_reminder_dismissed_on)) IS TRUE AS inactive,
        CASE WHEN account_type = 'credit_card' THEN minimum_payment::text END AS minimum
      FROM financial_accounts
      WHERE user_id = $1 AND NOT is_archived AND account_type IN ('credit_card', 'loan') ORDER BY name, id`, [req.userId]);
    const accounts = rows.map(({ id, name, institution_name }) => ({ id, name, institution: institution_name }));
    const matches = req.query.account_id ? rows.filter(account => account.id === req.query.account_id)
      : name && req.query.choose_account !== 'true'
        ? rows.filter(account => [account.name, account.institution_name].some(value => accountName(value) === name)) : [];
    if (matches.length !== 1) {
      res.json({ status: 'unconfirmed', accounts });
      return;
    }
    const [account] = matches;
    const sameDate = account.due === draft.receipt_date;
    const amountDifference = sameDate && draft.currency === account.currency && draft.amount !== null &&
      account.minimum !== null && draft.amount !== account.minimum
      ? { scheduledAmount: draft.amount, savedMinimum: account.minimum, currency: account.currency }
      : undefined;
    res.json({
      status: !account.due ? 'no_reminder' : sameDate ? 'match' : 'different_date',
      account: account.name, reminderDate: account.due, accountId: account.id, accountCurrency: account.currency,
      savedAmount: account.saved_amount, inactive: account.inactive, accounts,
      alreadyAdded: !account.inactive && sameDate && draft.currency === account.currency &&
        draft.amount !== null && draft.amount === account.saved_amount,
      ...(amountDifference && { amountDifference }),
    });
  } catch { next(new Error('Could not compare the scheduled payment with your reminders')); }
});

router.post('/:id/payment-reminder', [
  body('account_id').isUUID(),
  body('payment_due_date').custom(isCalendarDate),
  body('repeat_monthly').custom(value => typeof value === 'boolean'),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    res.status(400).json({ error: 'Choose a saved card or loan, a valid draft payment date, and whether to repeat monthly.' });
    return;
  }
  try {
    const { rows: [account] } = await pool.query<{ name: string }>(`
      UPDATE financial_accounts a SET payment_due_date = d.receipt_date,
        payment_reminder_amount = CASE WHEN a.currency = d.currency THEN d.amount END,
        payment_repeat_day = CASE WHEN $5::boolean THEN EXTRACT(DAY FROM d.receipt_date)::integer END,
        payment_reminder_dismissed_on = NULL, payment_reminder_paid_for = NULL
      FROM (SELECT receipt_date, amount, currency FROM finance_receipt_drafts
        WHERE user_id = $1 AND id = $2 AND ${receiptKindSql()} = 'scheduled_payment'
          AND transaction_id IS NULL AND archived_at IS NULL AND reminder_added_at IS NULL AND receipt_date = $4::date FOR SHARE) d
      WHERE a.user_id = $1 AND a.id = $3 AND NOT a.is_archived
        AND a.account_type IN ('credit_card', 'loan') AND a.payment_due_date IS NULL
      RETURNING a.name`, [req.userId, req.params.id, req.body.account_id, req.body.payment_due_date, req.body.repeat_monthly]);
    if (!account) res.status(409).json({ error: 'The draft or account changed, or a reminder already exists. Refresh and try again.' });
    else res.status(201).json({ account: account.name });
  } catch { next(new Error('Could not create the payment reminder')); }
});

router.post('/:id/reminder-resolution', [
  body('account_id').isUUID(),
  body('action').isIn(['override', 'mark_added']),
  body(['payment_due_date', 'saved_due_date']).custom(isCalendarDate),
  body(['amount', 'saved_amount']).custom(value => value === null || validReceiptAmount(value)),
  body('currency').custom(value => value === null || financialCurrencies.includes(value)),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) { res.status(400).json({ error: 'Review the account, dates, and amounts again.' }); return; }
  const { account_id, action, payment_due_date, saved_due_date, amount, saved_amount, currency } = req.body;
  try {
    const { rowCount } = await pool.query(`WITH draft AS (
        SELECT id, receipt_date, amount, currency FROM finance_receipt_drafts
        WHERE user_id = $1 AND id = $2 AND ${receiptKindSql()} = 'scheduled_payment' AND transaction_id IS NULL
          AND archived_at IS NULL AND reminder_added_at IS NULL AND receipt_date = $4::date
          AND amount IS NOT DISTINCT FROM $7::numeric AND currency IS NOT DISTINCT FROM $8::char(3) FOR UPDATE
      ), saved AS (
        SELECT a.id, a.currency, a.payment_due_date, a.payment_reminder_amount FROM financial_accounts a CROSS JOIN draft
        WHERE a.user_id = $1 AND a.id = $3 AND NOT a.is_archived AND a.account_type IN ('credit_card', 'loan')
          AND a.payment_due_date = $5::date AND a.payment_reminder_amount IS NOT DISTINCT FROM $6::numeric
          AND a.payment_due_date IS DISTINCT FROM a.payment_reminder_paid_for
          AND a.payment_due_date IS DISTINCT FROM a.payment_reminder_dismissed_on FOR UPDATE OF a
      ), overridden AS (
        UPDATE financial_accounts a SET payment_due_date = d.receipt_date, payment_reminder_amount = d.amount,
          payment_repeat_day = CASE WHEN a.payment_repeat_day IS NULL THEN NULL
            WHEN s.payment_due_date = d.receipt_date THEN a.payment_repeat_day ELSE EXTRACT(DAY FROM d.receipt_date)::integer END,
          payment_reminder_paid_for = NULL, payment_reminder_dismissed_on = NULL
        FROM draft d, saved s
        WHERE $9::text = 'override' AND a.id = s.id AND (d.amount IS NULL OR d.currency = s.currency)
          AND (d.receipt_date <> s.payment_due_date OR (d.amount IS NOT NULL AND d.amount IS DISTINCT FROM s.payment_reminder_amount))
        RETURNING a.id
      ), marked AS (
        UPDATE finance_receipt_drafts target SET reminder_added_at = CURRENT_TIMESTAMP
        FROM draft d, saved s WHERE $9 = 'mark_added' AND target.id = d.id
          AND d.receipt_date = s.payment_due_date AND d.currency = s.currency AND d.amount = s.payment_reminder_amount
        RETURNING target.id
      ) SELECT id FROM overridden UNION ALL SELECT id FROM marked`,
    [req.userId, req.params.id, account_id, payment_due_date, saved_due_date, saved_amount, amount, currency, action]);
    if (!rowCount) res.status(409).json({ error: 'The draft or reminder no longer matches this action. Refresh and review it again.' });
    else res.sendStatus(204);
  } catch { next(new Error('Could not update the payment reminder review')); }
});

router.post('/:id/link', body('transaction_id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    res.status(400).json({ error: 'Choose a valid transaction.' });
    return;
  }
  try {
    const { rowCount } = await pool.query(`UPDATE finance_receipt_drafts d SET transaction_id = t.id
      FROM transactions t WHERE d.user_id = $1 AND d.id = $2 AND t.id = $3 AND t.user_id = d.user_id
      AND (d.transaction_id = t.id OR (d.transaction_id IS NULL AND ${matchesDraft}))`, [req.userId, req.params.id, req.body.transaction_id]);
    if (!rowCount) res.status(409).json({ error: 'That transaction no longer matches an editable receipt draft.' });
    else res.sendStatus(204);
  } catch { next(new Error('Could not link receipt draft')); }
});

router.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM finance_receipt_drafts WHERE user_id = $1 AND id = $2 AND archived_at IS NULL',
      [req.userId, req.params.id]);
    if (!rowCount) res.status(404).json({ error: 'Receipt draft not found.' });
    else res.sendStatus(204);
  } catch { next(new Error('Could not discard receipt draft')); }
});

export default router;
