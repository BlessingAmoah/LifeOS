import express from 'express';
import { body, param, validationResult } from 'express-validator';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isDecimalAmount } from '../utils/financeValidation';

const router = express.Router({ mergeParams: true });
const eligible = "NOT a.is_archived AND a.account_type IN ('checking', 'savings', 'cash')";
const today = () => new Date().toISOString().slice(0, 10);
const balances = `
  LEFT JOIN LATERAL (
    SELECT balance, balance_as_of FROM financial_account_balances
    WHERE account_id = a.id AND balance_as_of <= $3::date
    ORDER BY balance_as_of DESC, id DESC LIMIT 1
  ) latest ON true
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(amount), 0) AS reserved
    FROM savings_goal_allocations WHERE user_id = a.user_id AND account_id = a.id
  ) totals
  LEFT JOIN savings_goal_allocations current ON current.user_id = a.user_id
    AND current.account_id = a.id AND current.goal_id = $2`;
const available = 'GREATEST(COALESCE(latest.balance, 0), 0) - totals.reserved';

router.get('/', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid savings goal ID' });
  try {
    const result = await pool.query(
      `SELECT g.id, COALESCE((
         SELECT json_agg(row_to_json(account) ORDER BY account.name, account.id)
         FROM (
           SELECT a.id, a.name, a.institution_name, a.currency, (${eligible}) AS eligible,
             a.is_stale, latest.balance::text AS balance, TO_CHAR(latest.balance_as_of, 'YYYY-MM-DD') AS balance_as_of,
             COALESCE(current.amount, 0)::text AS allocated,
             (CASE WHEN ${eligible} THEN GREATEST(${available}, 0) ELSE 0 END)::text AS available,
             GREATEST(-(${available}), 0)::text AS shortfall
           FROM financial_accounts a ${balances}
           WHERE a.user_id = g.user_id AND a.currency = g.currency AND ((${eligible}) OR current.amount IS NOT NULL)
         ) account
       ), '[]'::json) AS accounts
       FROM savings_goals g WHERE g.user_id = $1 AND g.id = $2`,
      [req.userId, req.params.id, today()]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Savings goal not found' });
    return res.json(result.rows[0].accounts);
  } catch (error) {
    console.error('Get savings goal allocations error:', error);
    return res.status(500).json({ error: 'Failed to load account allocations' });
  }
});

router.put('/:accountId', authenticate, [
  param('id').isUUID(), param('accountId').isUUID(),
  body('amount').custom(value => isDecimalAmount(value) && !value.startsWith('-')),
], async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json({ error: 'Provide valid IDs and a nonnegative amount with up to two decimal places' });
  }
  const { id, accountId } = req.params;
  const values = [req.userId, id, accountId, req.body.amount];
  let client: PoolClient | undefined;
  let committed = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const goal = await client.query(
      'SELECT currency FROM savings_goals WHERE user_id = $1 AND id = $2 FOR KEY SHARE', values.slice(0, 2)
    );
    if (!goal.rows.length) return res.status(404).json({ error: 'Savings goal not found' });
    // Serialize allocations and new balance observations for this account.
    const account = await client.query(
      'SELECT id FROM financial_accounts WHERE user_id = $1 AND id = $2 AND currency = $3 FOR NO KEY UPDATE',
      [req.userId, accountId, goal.rows[0].currency]
    );
    if (!account.rows.length) return res.status(400).json({ error: 'Choose an owned account in the goal currency' });
    const { rows: [check] } = await client.query(
      `SELECT $5::numeric = 0 AS release,
         $5::numeric <= COALESCE(current.amount, 0) OR (
           (${eligible}) AND $5::numeric - COALESCE(current.amount, 0) <= ${available}
         ) AS allowed
       FROM financial_accounts a ${balances}
       WHERE a.user_id = $1 AND a.id = $4`,
      [req.userId, id, today(), accountId, req.body.amount]
    );
    if (!check.allowed) {
      return res.status(409).json({ error: 'The account is unavailable or does not have enough unallocated balance' });
    }
    if (check.release) {
      await client.query('DELETE FROM savings_goal_allocations WHERE user_id = $1 AND goal_id = $2 AND account_id = $3', values.slice(0, 3));
    } else {
      await client.query(
        `INSERT INTO savings_goal_allocations (user_id, goal_id, account_id, amount, currency)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, goal_id, account_id) DO UPDATE SET amount = EXCLUDED.amount`,
        [...values, goal.rows[0].currency]
      );
    }
    await client.query('COMMIT');
    committed = true;
    return res.sendStatus(204);
  } catch (error) {
    console.error('Save savings goal allocation error:', error);
    return res.status(500).json({ error: 'Failed to save account allocation' });
  } finally {
    if (client) {
      if (!committed) {
        try { await client.query('ROLLBACK'); } catch (error) { console.error('Allocation rollback failed:', error); }
      }
      client.release();
    }
  }
});

export default router;
