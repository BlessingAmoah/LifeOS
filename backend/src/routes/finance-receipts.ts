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
    const { rows: [draft] } = await pool.query<{ merchant: string | null; receipt_date: string | null }>(`
      SELECT merchant, receipt_date::text FROM finance_receipt_drafts
      WHERE user_id = $1 AND id = $2 AND gmail_kind = 'scheduled_payment'`, [req.userId, req.params.id]);
    if (!draft) { res.status(404).json({ error: 'Scheduled payment draft not found.' }); return; }
    const name = accountName(draft.merchant);
    if (!name || !draft.receipt_date) { res.json({ status: 'unconfirmed' }); return; }
    const { rows } = await pool.query<{ name: string; institution_name: string | null; due: string | null }>(`
      SELECT name, institution_name, payment_due_date::text AS due FROM financial_accounts
      WHERE user_id = $1 AND NOT is_archived AND account_type IN ('credit_card', 'loan')`, [req.userId]);
    const matches = rows.filter(account => [account.name, account.institution_name].some(value => accountName(value) === name));
    if (matches.length !== 1) { res.json({ status: 'unconfirmed' }); return; }
    const [account] = matches;
    res.json({
      status: !account.due ? 'no_reminder' : account.due === draft.receipt_date ? 'match' : 'different_date',
      account: account.name, reminderDate: account.due,
    });
  } catch { next(new Error('Could not compare the scheduled payment with your reminders')); }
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
