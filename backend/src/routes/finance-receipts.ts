import express from 'express';
import { body, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies, isCalendarDate } from '../utils/financeValidation';
import { insertReceiptDraft, receiptDraftValues, validReceiptAmount } from '../utils/receiptDrafts';

const router = express.Router();
const columns = 'id, merchant, amount, currency, receipt_date::text, transaction_id, gmail_source, gmail_mailbox, gmail_kind';
const accountName = (value: string | null) => value?.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() ?? '';

const matchesDraft = `t.user_id = d.user_id AND t.type = 'expense' AND t.refund_of_id IS NULL
  AND (d.gmail_kind IS NULL OR d.gmail_kind = 'purchase')
  AND t.amount = d.amount AND t.currency = d.currency AND t.transaction_date = d.receipt_date`;

router.use(authenticate, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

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
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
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
    const { rows } = await pool.query(`UPDATE finance_receipt_drafts
      SET merchant = $3, amount = $4, currency = $5, receipt_date = $6
      WHERE user_id = $1 AND id = $2 AND transaction_id IS NULL RETURNING ${columns}`,
    [req.userId, req.params.id, req.body.merchant?.trim() ?? null, req.body.amount, req.body.currency, req.body.receipt_date]);
    if (!rows.length) res.status(404).json({ error: 'Editable receipt draft not found.' });
    else res.json(rows[0]);
  } catch { next(new Error('Could not update receipt draft')); }
});

router.get('/:id/matches', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT t.id, t.description, t.category
      FROM finance_receipt_drafts d JOIN transactions t ON ${matchesDraft}
      WHERE d.user_id = $1 AND d.id = $2 AND d.transaction_id IS NULL
      ORDER BY t.created_at DESC, t.id LIMIT 20`, [req.userId, req.params.id]);
    res.json(rows);
  } catch { next(new Error('Could not find matching transactions')); }
});

router.get('/:id/reminder-match', async (req: AuthRequest, res, next) => {
  try {
    const { rows: [draft] } = await pool.query<{
      merchant: string | null; receipt_date: string | null; amount: string | null; currency: string | null;
    }>(`
      SELECT merchant, receipt_date::text, amount::text, currency FROM finance_receipt_drafts
      WHERE user_id = $1 AND id = $2 AND gmail_kind = 'scheduled_payment'`, [req.userId, req.params.id]);
    if (!draft) { res.status(404).json({ error: 'Scheduled payment draft not found.' }); return; }
    if (!draft.receipt_date) { res.json({ status: 'unconfirmed' }); return; }
    const name = accountName(draft.merchant);
    const { rows } = await pool.query<{
      id: string; name: string; institution_name: string | null; due: string | null; minimum: string | null; currency: string;
    }>(`
      SELECT id, name, institution_name, payment_due_date::text AS due, currency,
        CASE WHEN account_type = 'credit_card' THEN minimum_payment::text END AS minimum
      FROM financial_accounts
      WHERE user_id = $1 AND NOT is_archived AND account_type IN ('credit_card', 'loan') ORDER BY name, id`, [req.userId]);
    const matches = name ? rows.filter(account => [account.name, account.institution_name].some(value => accountName(value) === name)) : [];
    if (matches.length !== 1) {
      res.json({ status: 'unconfirmed', accounts: rows.filter(account => !account.due).map(({ id, name, institution_name }) =>
        ({ id, name, institution: institution_name })) });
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
      account: account.name, reminderDate: account.due, ...(!account.due && { accountId: account.id }),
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
        payment_repeat_day = CASE WHEN $5::boolean THEN EXTRACT(DAY FROM d.receipt_date)::integer END,
        payment_reminder_dismissed_on = NULL, payment_reminder_paid_for = NULL
      FROM (SELECT receipt_date FROM finance_receipt_drafts
        WHERE user_id = $1 AND id = $2 AND gmail_kind = 'scheduled_payment'
          AND transaction_id IS NULL AND receipt_date = $4::date FOR SHARE) d
      WHERE a.user_id = $1 AND a.id = $3 AND NOT a.is_archived
        AND a.account_type IN ('credit_card', 'loan') AND a.payment_due_date IS NULL
      RETURNING a.name`, [req.userId, req.params.id, req.body.account_id, req.body.payment_due_date, req.body.repeat_monthly]);
    if (!account) res.status(409).json({ error: 'The draft or account changed, or a reminder already exists. Refresh and try again.' });
    else res.status(201).json({ account: account.name });
  } catch { next(new Error('Could not create the payment reminder')); }
});

router.post('/:id/link', body('transaction_id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) {
    res.status(400).json({ error: 'Choose a valid transaction.' });
    return;
  }
  try {
    const { rowCount } = await pool.query(`UPDATE finance_receipt_drafts d SET transaction_id = t.id
      FROM transactions t WHERE d.user_id = $1 AND d.id = $2 AND d.transaction_id IS NULL
      AND t.id = $3 AND ${matchesDraft}`, [req.userId, req.params.id, req.body.transaction_id]);
    if (!rowCount) res.status(409).json({ error: 'That transaction no longer matches an editable receipt draft.' });
    else res.sendStatus(204);
  } catch { next(new Error('Could not link receipt draft')); }
});

router.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM finance_receipt_drafts WHERE user_id = $1 AND id = $2',
      [req.userId, req.params.id]);
    if (!rowCount) res.status(404).json({ error: 'Receipt draft not found.' });
    else res.sendStatus(204);
  } catch { next(new Error('Could not discard receipt draft')); }
});

export default router;
