import express, { RequestHandler } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { financialCurrencies as currencies, isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import { effectiveInvestmentPricing, investmentMarketDate, investmentMarketValue } from '../utils/investmentPricing';
import { refreshTabAccountBalances } from '../utils/tabAccountBalances';

const router = express.Router();
const accountTypes = ['checking', 'savings', 'cash', 'credit_card', 'investment', 'loan', 'other'];
// Keep accepting the legacy preference during rollout; reminder eligibility no longer uses it.
const metadataFields = ['name', 'account_type', 'institution_name', 'account_suffix', 'is_stale', 'is_retirement', 'credit_card_details', 'payment_reminders_enabled', 'payment_due_date', 'recurring_contribution', 'payment_repeats_monthly'];
const cardFields = ['credit_limit', 'apr', 'statement_balance', 'minimum_payment', 'payment_due_date', 'autopay_enabled'] as const;
const nonnegativeAmount = (value: unknown) => isDecimalAmount(value) && !value.startsWith('-');
const contributionFrequencies = ['weekly', 'biweekly', 'monthly'];
const paymentValues = (details: Partial<Record<typeof cardFields[number], string | boolean | null>> | undefined,
  loanDueDate?: string | null) =>
  cardFields.map(field => field === 'payment_due_date' && loanDueDate !== undefined ? loanDueDate : details?.[field] ?? null);
const nextPaymentDueDate = `CASE
  WHEN $4::varchar = 'loan' AND account_type = 'loan' AND NOT $17::boolean THEN payment_due_date
  WHEN $8 THEN $13::date
  WHEN account_type = 'credit_card' THEN payment_due_date END`;
const monthlyOccurrence = (date: string, day: string) => `LEAST(
  (date_trunc('month', ${date}::timestamp) + INTERVAL '1 month')::date + (${day} - 1),
  (date_trunc('month', ${date}::timestamp) + INTERVAL '2 months - 1 day')::date)`;
const validate: RequestHandler = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }
  next();
};
const fields = (allowed: string[]) => body().custom(value =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => allowed.includes(key))
).withMessage('Unsupported account fields');
const metadata = () => [
  body('name').isString().bail().trim().isLength({ min: 1, max: 100 }).withMessage('Account name must contain 1-100 characters'),
  body('account_type').isString().bail().isIn(accountTypes).withMessage('Choose a valid account type'),
  body('institution_name').optional({ nullable: true }).isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('account_suffix').optional({ nullable: true }).isString().bail().matches(/^\d{4}$/).withMessage('Use only the last four digits'),
  body('is_stale').optional().custom(value => typeof value === 'boolean'),
  body('is_retirement').optional().custom((value, { req }) =>
    typeof value === 'boolean' && (value === false || req.body.account_type === 'investment')
  ).withMessage('Only investment accounts can be marked as retirement accounts'),
  body('payment_reminders_enabled').optional().custom((value, { req }) =>
    typeof value === 'boolean' && (!value || req.body.account_type === 'credit_card')
  ).withMessage('Only credit cards can have payment reminders'),
  body('credit_card_details').optional().custom((value, { req }) =>
    req.body.account_type === 'credit_card' && value !== null && typeof value === 'object' &&
    !Array.isArray(value) && Object.keys(value).every(key => cardFields.some(field => field === key))
  ).withMessage('Only credit card accounts can have supported credit card details'),
  body('payment_due_date').optional().custom((value, { req }) =>
    req.body.account_type === 'loan' && (value === null || isCalendarDate(value))
  ).withMessage('Use a valid loan payment due date'),
  body('payment_repeats_monthly').optional().custom((value, { req }) => {
    if (typeof value !== 'boolean') return false;
    if (!value) return true;
    return req.body.account_type === 'loan' && isCalendarDate(req.body.payment_due_date) ||
      req.body.account_type === 'credit_card' && isCalendarDate(req.body.credit_card_details?.payment_due_date);
  }).withMessage('Set a payment due date on a credit card or loan to repeat it monthly'),
  body('recurring_contribution').optional().custom((value, { req }) => {
    if (!['savings', 'investment'].includes(req.body.account_type)) return false;
    return value === null || (typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 3 && nonnegativeAmount(value.amount) && Number(value.amount) > 0 &&
      contributionFrequencies.includes(value.frequency) && isCalendarDate(value.due_date));
  }).withMessage('Choose a positive contribution amount, a weekly, bi-weekly, or monthly frequency, and a valid due date'),
  body('credit_card_details.credit_limit').optional({ nullable: true })
    .custom(value => nonnegativeAmount(value) && Number(value) > 0).withMessage('Credit limit must be a positive decimal amount'),
  body('credit_card_details.apr').optional({ nullable: true })
    .custom(value => nonnegativeAmount(value) && Number(value) <= 999.99).withMessage('APR must be between 0 and 999.99 with at most two decimal places'),
  body('credit_card_details.statement_balance').optional({ nullable: true })
    .custom(isDecimalAmount).withMessage('Statement balance must be a decimal amount'),
  body('credit_card_details.minimum_payment').optional({ nullable: true })
    .custom(nonnegativeAmount).withMessage('Minimum payment must be a nonnegative decimal amount'),
  body('credit_card_details.payment_due_date').optional({ nullable: true })
    .custom(isCalendarDate).withMessage('Use a valid payment due date'),
  body('credit_card_details.autopay_enabled').optional({ nullable: true })
    .custom(value => typeof value === 'boolean').withMessage('Autopay status must be on, off, or unknown'),
];
const balanceFields = () => [
  body('balance').isString().bail().custom(isDecimalAmount)
    .withMessage('Balance must be a decimal amount with at most two decimal places'),
  body('balance_as_of').isString().bail().custom(isCalendarDate).withMessage('Use a valid calendar date'),
];
const cardUtilization = `CASE WHEN a.credit_limit > 0 AND b.balance IS NOT NULL
  THEN ROUND(100 * GREATEST(b.balance, 0) / a.credit_limit, 2)::text END AS credit_utilization,
  COALESCE(a.account_type = 'credit_card' AND a.credit_limit > 0 AND b.balance * 4 > a.credit_limit, false)
    AS credit_utilization_over_target`;
const accountSelect = (marketDate: string) => `
  SELECT a.*, b.balance, TO_CHAR(b.balance_as_of, 'YYYY-MM-DD') AS balance_as_of,
    b.recorded_at AS balance_recorded_at, COALESCE(b.source, 'manual') AS balance_source,
    TO_CHAR(a.payment_due_date, 'YYYY-MM-DD') AS payment_due_date,
    TO_CHAR(a.payment_reminder_paid_for, 'YYYY-MM-DD') AS payment_reminder_paid_for,
    TO_CHAR(a.contribution_due_date, 'YYYY-MM-DD') AS contribution_due_date,
    h.holdings_value, h.holdings_as_of, COALESCE(h.holdings_count, 0) AS holdings_count, COALESCE(h.unpriced, 0) AS holdings_unpriced,
    CASE WHEN a.account_type = 'investment' THEN COALESCE(a.net_worth_source,
      CASE WHEN h.holdings_count > 0 OR b.balance IS NULL THEN 'holdings' ELSE 'balance' END) END AS balance_mode,
    EXISTS (SELECT 1 FROM budget_workspace_rows r WHERE r.user_id = a.user_id AND r.financial_account_id = a.id) AS tab_linked,
    ${cardUtilization}
  FROM financial_accounts a
  LEFT JOIN LATERAL (
    SELECT balance, balance_as_of, recorded_at, source FROM financial_account_balances
    WHERE account_id = a.id ORDER BY balance_as_of DESC, id DESC LIMIT 1
  ) b ON TRUE
  LEFT JOIN LATERAL (
    SELECT ROUND(SUM(${investmentMarketValue}), 2)::text AS holdings_value, COUNT(*)::int AS holdings_count,
      COUNT(*) FILTER (WHERE valuation.price IS NULL)::int AS unpriced,
      TO_CHAR(MAX(COALESCE(q.session_date, i.valuation_date)), 'YYYY-MM-DD') AS holdings_as_of
    FROM investments i ${effectiveInvestmentPricing.split('$2::date').join(`${marketDate}::date`)}
    WHERE a.account_type = 'investment' AND i.user_id = a.user_id AND i.financial_account_id = a.id
  ) h ON TRUE`;

router.use(authenticate);

router.get('/', [query('include_archived').optional().isString().bail().isIn(['true', 'false'])], validate, async (req: AuthRequest, res) => {
  try {
    await refreshTabAccountBalances(req.userId);
    const result = await pool.query(
      `${accountSelect('$2')} WHERE a.user_id = $1 ${req.query.include_archived === 'true' ? '' : 'AND NOT a.is_archived'}
       ORDER BY a.currency, a.name, a.id`,
      [req.userId, investmentMarketDate()]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Get financial accounts error:', error);
    res.status(500).json({ error: 'Failed to load financial accounts' });
  }
});

router.get('/payment-reminders', async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, name, currency, account_type, minimum_payment, payment_reminder_amount, contribution_amount, contribution_frequency,
        payment_repeat_day IS NOT NULL AS payment_repeats_monthly,
        TO_CHAR(COALESCE(payment_due_date, contribution_due_date), 'YYYY-MM-DD') AS payment_due_date
      FROM financial_accounts WHERE user_id = $1 AND NOT is_archived AND (
        contribution_due_date IS NOT NULL OR (account_type IN ('credit_card', 'loan') AND payment_due_date IS NOT NULL
          AND payment_reminder_dismissed_on IS DISTINCT FROM payment_due_date
          AND payment_reminder_paid_for IS DISTINCT FROM payment_due_date))
      ORDER BY payment_due_date, name, id`, [req.userId]);
    res.json(rows);
  } catch (error) {
    console.error('Get payment reminders error:', error);
    res.status(500).json({ error: 'Could not load upcoming payments.' });
  }
});

router.post('/:id/payment-reminders/:action', [
  param('id').isUUID(), param('action').isIn(['dismiss', 'mark-paid', 'mark-contributed']), fields(['payment_due_date']),
  body('payment_due_date').custom(isCalendarDate).withMessage('Use a valid payment due date'),
], validate, async (req: AuthRequest, res) => {
  try {
    const markPaid = req.params.action === 'mark-paid';
    // A confirmed contribution is also recorded so savings goals linked to the account can count it.
    const { rowCount } = req.params.action === 'mark-contributed' ? await pool.query(`
      WITH moved AS (UPDATE financial_accounts SET contribution_due_date = CASE contribution_frequency
        WHEN 'weekly' THEN contribution_due_date + 7
        WHEN 'biweekly' THEN contribution_due_date + 14
        WHEN 'monthly' THEN ${monthlyOccurrence('contribution_due_date', 'contribution_anchor_day')}
        END
      WHERE user_id = $1 AND id = $2 AND NOT is_archived AND contribution_due_date = $3::date
        AND contribution_due_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date
      RETURNING contribution_amount),
      recorded AS (INSERT INTO account_contributions (user_id, account_id, contributed_on, amount)
        SELECT $1, $2, $3::date, contribution_amount FROM moved WHERE contribution_amount > 0
        ON CONFLICT (account_id, contributed_on) DO NOTHING)
      SELECT 1 FROM moved`,
    [req.userId, req.params.id, req.body.payment_due_date]) : await pool.query(`
      UPDATE financial_accounts SET
        payment_due_date = CASE WHEN $4 AND payment_repeat_day IS NOT NULL
          THEN ${monthlyOccurrence('payment_due_date', 'payment_repeat_day')} ELSE payment_due_date END,
        payment_reminder_amount = CASE WHEN NOT ($4 AND payment_repeat_day IS NOT NULL) THEN payment_reminder_amount END,
        payment_reminder_dismissed_on = CASE WHEN NOT $4 THEN payment_due_date
          WHEN payment_repeat_day IS NULL THEN payment_reminder_dismissed_on END,
        payment_reminder_paid_for = CASE WHEN NOT $4 THEN payment_reminder_paid_for
          WHEN payment_repeat_day IS NULL THEN payment_due_date END
      WHERE user_id = $1 AND id = $2 AND account_type IN ('credit_card', 'loan') AND NOT is_archived
        AND payment_due_date = $3::date
        AND ($4 OR payment_repeat_day IS NULL)
        AND (NOT $4 OR payment_due_date < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date
          OR (payment_repeat_day IS NOT NULL AND payment_due_date = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date))`,
    [req.userId, req.params.id, req.body.payment_due_date, markPaid]);
    if (!rowCount) return res.status(409).json({ error: 'This payment reminder is no longer available. Refresh the list and try again.' });
    return res.sendStatus(204);
  } catch (error) {
    console.error('Update payment reminder error:', error);
    return res.status(500).json({ error: 'Could not update this payment reminder.' });
  }
});

router.get('/:id', [param('id').isUUID()], validate, async (req: AuthRequest, res) => {
  try {
    await refreshTabAccountBalances(req.userId);
    const result = await pool.query(`${accountSelect('$3')} WHERE a.id = $1 AND a.user_id = $2`,
      [req.params.id, req.userId, investmentMarketDate()]);
    if (!result.rows.length) return res.status(404).json({ error: 'Account not found' });
    const history = await pool.query(
      `SELECT b.id, b.balance, TO_CHAR(b.balance_as_of, 'YYYY-MM-DD') AS balance_as_of, b.recorded_at, b.source
       FROM financial_account_balances b JOIN financial_accounts a ON a.id = b.account_id
       WHERE a.id = $1 AND a.user_id = $2 ORDER BY b.balance_as_of DESC, b.id DESC`,
      [req.params.id, req.userId]
    );
    res.json({ account: result.rows[0], balance_history: history.rows });
  } catch (error) {
    console.error('Get financial account detail error:', error);
    res.status(500).json({ error: 'Failed to load account history' });
  }
});

router.post('/', [
  fields([...metadataFields, 'currency', 'balance', 'balance_as_of']),
  ...metadata(), body('currency').isString().bail().isIn(currencies).withMessage('Choose a supported currency'), ...balanceFields(),
], validate, async (req: AuthRequest, res) => {
  try {
    const data = req.body;
    // One statement makes the account and initial balance atomic.
    const result = await pool.query(
      `WITH new_account AS (
         INSERT INTO financial_accounts (user_id, name, account_type, currency, institution_name, account_suffix, is_stale,
           credit_limit, apr, statement_balance, minimum_payment, payment_due_date, autopay_enabled, card_details_updated_at,
           is_retirement, payment_reminders_enabled, contribution_amount, contribution_frequency, contribution_due_date, contribution_anchor_day,
           payment_repeat_day)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $10, $11, $12, $13, $14, $15,
           CASE WHEN $3::varchar = 'credit_card' AND num_nonnulls($10::numeric, $11::numeric, $12::numeric, $13::numeric, $14::date, $15::boolean) > 0
             THEN CURRENT_TIMESTAMP END, $16, $17, $18, $19, $20::date, EXTRACT(DAY FROM $20::date),
           CASE WHEN $21::boolean THEN EXTRACT(DAY FROM $14::date) END) RETURNING *
       ), initial_balance AS (
         INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
         SELECT id, $8::numeric, $9::date FROM new_account RETURNING *
       )
       SELECT a.*, b.balance, TO_CHAR(b.balance_as_of, 'YYYY-MM-DD') AS balance_as_of,
         b.recorded_at AS balance_recorded_at, TO_CHAR(a.payment_due_date, 'YYYY-MM-DD') AS payment_due_date,
         ${cardUtilization} FROM new_account a JOIN initial_balance b ON b.account_id = a.id`,
      [req.userId, data.name, data.account_type, data.currency, data.institution_name ?? null,
        data.account_suffix ?? null, data.is_stale ?? false, data.balance, data.balance_as_of,
        ...paymentValues(data.credit_card_details, data.payment_due_date),
        data.is_retirement ?? false, data.payment_reminders_enabled ?? false,
        data.recurring_contribution?.amount ?? null, data.recurring_contribution?.frequency ?? null, data.recurring_contribution?.due_date ?? null,
        data.payment_repeats_monthly ?? true]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Create financial account error:', error);
    res.status(500).json({ error: 'Failed to create account and initial balance' });
  }
});

router.put('/:id', [
  param('id').isUUID(), fields(metadataFields), ...metadata(),
], validate, async (req: AuthRequest, res) => {
  try {
    const data = req.body;
    const result = await pool.query(
      `UPDATE financial_accounts SET name = $3, account_type = $4, institution_name = $5,
         account_suffix = $6, is_stale = $7, updated_at = CURRENT_TIMESTAMP,
         net_worth_source = CASE WHEN $4::varchar = 'investment' THEN net_worth_source END,
         is_retirement = CASE WHEN $4::varchar = 'investment' THEN COALESCE($15, is_retirement) ELSE false END,
         payment_reminders_enabled = CASE WHEN $4::varchar = 'credit_card'
           THEN COALESCE($16, payment_reminders_enabled) ELSE false END,
         payment_reminder_dismissed_on = CASE WHEN account_type = $4::varchar
           AND payment_due_date IS NOT DISTINCT FROM (${nextPaymentDueDate})
           AND NOT (COALESCE($22::boolean, false) AND payment_repeat_day IS NULL) THEN payment_reminder_dismissed_on END,
         payment_reminder_paid_for = CASE WHEN account_type = $4::varchar
           AND payment_due_date IS NOT DISTINCT FROM (${nextPaymentDueDate}) THEN payment_reminder_paid_for END,
         credit_limit = CASE WHEN $8 THEN $9 ELSE credit_limit END,
         apr = CASE WHEN $8 THEN $10 ELSE apr END,
         statement_balance = CASE WHEN $8 THEN $11 ELSE statement_balance END,
         minimum_payment = CASE WHEN $8 THEN $12 ELSE minimum_payment END,
         payment_due_date = ${nextPaymentDueDate},
         payment_reminder_amount = CASE WHEN account_type = $4::varchar
           AND payment_due_date IS NOT DISTINCT FROM (${nextPaymentDueDate}) THEN payment_reminder_amount END,
         payment_repeat_day = CASE
           WHEN $4::varchar IN ('credit_card', 'loan')
             AND COALESCE($22::boolean, account_type <> $4::varchar OR payment_due_date IS NULL OR payment_repeat_day IS NOT NULL)
           THEN CASE WHEN account_type = $4::varchar AND payment_repeat_day IS NOT NULL
             AND payment_due_date IS NOT DISTINCT FROM (${nextPaymentDueDate}) THEN payment_repeat_day
             ELSE EXTRACT(DAY FROM (${nextPaymentDueDate})) END END,
         contribution_amount = CASE WHEN $4::varchar IN ('savings', 'investment')
           THEN CASE WHEN $18 THEN $19 ELSE contribution_amount END END,
         contribution_frequency = CASE WHEN $4::varchar IN ('savings', 'investment')
           THEN CASE WHEN $18 THEN $20 ELSE contribution_frequency END END,
         contribution_due_date = CASE WHEN $4::varchar IN ('savings', 'investment')
           THEN CASE WHEN $18 THEN $21::date ELSE contribution_due_date END END,
         contribution_anchor_day = CASE WHEN $4::varchar IN ('savings', 'investment')
           THEN CASE WHEN $18 AND contribution_due_date IS DISTINCT FROM $21::date
             THEN EXTRACT(DAY FROM $21::date) ELSE contribution_anchor_day END END,
         autopay_enabled = CASE WHEN $8 THEN $14 ELSE autopay_enabled END,
         card_details_updated_at = CASE
           WHEN $4::varchar <> 'credit_card' THEN NULL
           WHEN NOT $8 THEN card_details_updated_at
           WHEN num_nonnulls($9::numeric, $10::numeric, $11::numeric, $12::numeric, $13::date, $14::boolean) = 0 THEN NULL
           WHEN (credit_limit, apr, statement_balance, minimum_payment, payment_due_date, autopay_enabled)
             IS DISTINCT FROM ($9, $10, $11, $12, $13, $14) THEN CURRENT_TIMESTAMP
           ELSE card_details_updated_at END
       WHERE id = $1 AND user_id = $2 AND NOT is_archived
       RETURNING *, TO_CHAR(payment_due_date, 'YYYY-MM-DD') AS payment_due_date`,
      [req.params.id, req.userId, data.name, data.account_type, data.institution_name ?? null,
        data.account_suffix ?? null, data.is_stale ?? false,
        data.account_type !== 'credit_card' || data.credit_card_details !== undefined,
        ...paymentValues(data.credit_card_details, data.payment_due_date),
        data.is_retirement ?? null, data.payment_reminders_enabled ?? null, data.payment_due_date !== undefined,
        data.recurring_contribution !== undefined, data.recurring_contribution?.amount ?? null,
        data.recurring_contribution?.frequency ?? null, data.recurring_contribution?.due_date ?? null,
        data.payment_repeats_monthly ?? null]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Active account not found' });
    res.json(result.rows[0]);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23503' &&
        'constraint' in error && error.constraint === 'investments_account_fk') {
      return res.status(409).json({ error: 'Unlink this account’s investment holdings before changing its type' });
    }
    console.error('Update financial account error:', error);
    res.status(500).json({ error: 'Failed to update account' });
  }
});

router.patch('/:id', [
  param('id').isUUID(), fields(['is_archived']), body('is_archived').custom(value => typeof value === 'boolean'),
], validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `UPDATE financial_accounts SET is_archived = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND user_id = $2 RETURNING *, TO_CHAR(payment_due_date, 'YYYY-MM-DD') AS payment_due_date`,
      [req.params.id, req.userId, req.body.is_archived]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Account not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Archive financial account error:', error);
    res.status(500).json({ error: 'Failed to change account status' });
  }
});

router.post('/:id/balances', [
  param('id').isUUID(), fields(['balance', 'balance_as_of']), ...balanceFields(),
], validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
       SELECT id, $3::numeric, $4::date FROM financial_accounts
       WHERE id = $1 AND user_id = $2 AND NOT is_archived
       FOR NO KEY UPDATE
       RETURNING id, balance, TO_CHAR(balance_as_of, 'YYYY-MM-DD') AS balance_as_of, recorded_at, source`,
      [req.params.id, req.userId, req.body.balance, req.body.balance_as_of]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Active account not found' });
    await refreshTabAccountBalances(req.userId);
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Record account balance error:', error);
    res.status(500).json({ error: 'Failed to record account balance' });
  }
});

const manualTypes = ['investment', 'savings', 'loan', 'credit_card'];

/** Chooses between tab/holdings updates and a balance the user updates themselves. */
router.put('/:id/balance-updates', [
  param('id').isUUID(), fields(['manual']), body('manual').custom(value => typeof value === 'boolean'),
], validate, async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [account] } = await client.query<{ account_type: string }>(
      `SELECT account_type FROM financial_accounts WHERE id = $1 AND user_id = $2 AND NOT is_archived FOR UPDATE`,
      [req.params.id, req.userId]);
    if (!account) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Active account not found' });
    }
    if (!manualTypes.includes(account.account_type)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This account is always updated manually' });
    }
    const manual = req.body.manual as boolean;
    if (account.account_type === 'investment') {
      await client.query(`UPDATE financial_accounts SET net_worth_source = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND user_id = $2`, [req.params.id, req.userId, manual ? 'balance' : null]);
    } else {
      if (manual) {
        // Keep the latest tab balance as the starting manual balance before the tab link is removed.
        await client.query(`UPDATE financial_account_balances SET source = 'manual' WHERE id = (
            SELECT id FROM financial_account_balances WHERE account_id = $1 ORDER BY balance_as_of DESC, id DESC LIMIT 1
          ) AND source <> 'manual'`, [req.params.id]);
        await client.query(`UPDATE budget_workspace_rows SET financial_account_id = NULL, account_link_chosen = true
          WHERE user_id = $2 AND financial_account_id = $1`, [req.params.id, req.userId]);
      }
      await client.query(`UPDATE financial_accounts SET manual_balance = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND user_id = $2`, [req.params.id, req.userId, manual]);
    }
    await refreshTabAccountBalances(req.userId, client);
    await client.query('COMMIT');
    res.sendStatus(204);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Change account balance updates error:', error);
    res.status(500).json({ error: 'Failed to change how this balance is updated' });
  } finally {
    client.release();
  }
});

/** Links holdings to an investment account; holdings in another account move here. */
router.put('/:id/holdings', [
  param('id').isUUID(), fields(['investment_ids']),
  body('investment_ids').isArray({ min: 1, max: 500 }), body('investment_ids.*').isUUID(),
], validate, async (req: AuthRequest, res) => {
  const ids = [...new Set(req.body.investment_ids as string[])];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [account] } = await client.query<{ currency: string }>(
      `SELECT currency FROM financial_accounts WHERE id = $1 AND user_id = $2 AND account_type = 'investment'
       AND NOT is_archived FOR UPDATE`, [req.params.id, req.userId]);
    if (!account) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Active investment account not found' });
    }
    const { rows } = await client.query<{ id: string; currency: string }>(
      'SELECT id, currency FROM investments WHERE user_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE', [req.userId, ids]);
    if (rows.length !== ids.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'One or more holdings were not found' });
    }
    if (rows.some(row => row.currency !== account.currency)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Only ${account.currency} holdings can be linked to this account` });
    }
    await client.query(`UPDATE investments SET financial_account_id = $3, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND id = ANY($2::uuid[])`, [req.userId, ids, req.params.id]);
    await client.query(`UPDATE financial_accounts SET net_worth_source = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND user_id = $2 AND net_worth_source = 'balance'`, [req.params.id, req.userId]);
    await client.query('COMMIT');
    res.json({ linked: ids.length });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Link account holdings error:', error);
    res.status(500).json({ error: 'Failed to link holdings' });
  } finally {
    client.release();
  }
});

const deleteImpact = `SELECT
  (SELECT COUNT(*)::int FROM financial_account_balances WHERE account_id = a.id) AS balances,
  (SELECT COUNT(*)::int FROM transactions t WHERE t.user_id = a.user_id AND t.financial_account_id = a.id
    AND t.type <> 'transfer' AND t.currency = 'USD') AS transactions,
  (SELECT COUNT(*)::int FROM investments i WHERE i.user_id = a.user_id AND i.financial_account_id = a.id) AS holdings,
  (SELECT COUNT(*)::int FROM budget_workspace_rows r WHERE r.user_id = a.user_id AND r.financial_account_id = a.id) AS tab_rows,
  (SELECT COUNT(*)::int FROM savings_goal_allocations g WHERE g.user_id = a.user_id AND g.account_id = a.id) AS goal_allocations,
  (SELECT COUNT(*)::int FROM account_contributions c WHERE c.account_id = a.id) AS contributions,
  (SELECT COUNT(*)::int FROM transactions t WHERE t.user_id = a.user_id AND t.type = 'transfer'
    AND a.id IN (t.financial_account_id, t.destination_account_id)) AS transfers,
  (SELECT COUNT(*)::int FROM transactions t WHERE t.user_id = a.user_id AND t.financial_account_id = a.id
    AND t.type <> 'transfer' AND t.currency <> 'USD') AS foreign_transactions,
  (SELECT COUNT(*)::int FROM statement_import_batches s WHERE s.user_id = a.user_id AND s.account_id = a.id) AS statement_imports
  FROM financial_accounts a WHERE a.id = $1 AND a.user_id = $2`;
type DeleteImpact = Record<'balances' | 'transactions' | 'holdings' | 'tab_rows' | 'goal_allocations' | 'contributions'
  | 'transfers' | 'foreign_transactions' | 'statement_imports', number>;
const deleteBlocker = (impact: DeleteImpact) => {
  if (impact.transfers) return 'This account has transfers. Archive it instead so transfer history stays complete.';
  if (impact.foreign_transactions) return 'This account has non-USD transactions that need an account. Archive it instead.';
  if (impact.statement_imports) return 'This account has imported statements. Archive it instead.';
  return null;
};

router.get('/:id/delete-impact', [param('id').isUUID()], validate, async (req: AuthRequest, res) => {
  try {
    const { rows: [impact] } = await pool.query<DeleteImpact>(deleteImpact, [req.params.id, req.userId]);
    if (!impact) return res.status(404).json({ error: 'Account not found' });
    res.json({ ...impact, blocked_reason: deleteBlocker(impact) });
  } catch (error) {
    console.error('Account delete impact error:', error);
    res.status(500).json({ error: 'Failed to check what deleting this account removes' });
  }
});

/** Deletes an account and its balance history; transactions and holdings stay but lose the account link. */
router.delete('/:id', [param('id').isUUID()], validate, async (req: AuthRequest, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query('SELECT 1 FROM financial_accounts WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [req.params.id, req.userId]);
    if (!locked.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Account not found' });
    }
    const { rows: [impact] } = await client.query<DeleteImpact>(deleteImpact, [req.params.id, req.userId]);
    const blocked = deleteBlocker(impact);
    if (blocked) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: blocked });
    }
    await client.query(`UPDATE transactions SET financial_account_id = NULL
      WHERE user_id = $2 AND financial_account_id = $1 AND type <> 'transfer' AND currency = 'USD'`, [req.params.id, req.userId]);
    await client.query('UPDATE investments SET financial_account_id = NULL WHERE user_id = $2 AND financial_account_id = $1',
      [req.params.id, req.userId]);
    await client.query('DELETE FROM financial_accounts WHERE id = $1 AND user_id = $2', [req.params.id, req.userId]);
    await refreshTabAccountBalances(req.userId, client);
    await client.query('COMMIT');
    res.sendStatus(204);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Delete financial account error:', error);
    res.status(500).json({ error: 'Failed to delete account' });
  } finally {
    client.release();
  }
});

export default router;
