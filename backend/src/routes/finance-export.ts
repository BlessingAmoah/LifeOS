import express from 'express';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();

// Keep the export allowlisted, with decimal amounts and calendar dates represented as strings.
const datasets = {
  accounts: `SELECT id, name, account_type, currency, institution_name, account_suffix, source,
    is_archived, is_stale, is_retirement, net_worth_source, credit_limit::text, apr::text,
    statement_balance::text, minimum_payment::text, payment_due_date, payment_repeat_day,
    autopay_enabled, contribution_amount::text, contribution_frequency, contribution_due_date,
    contribution_anchor_day, created_at, updated_at
    FROM financial_accounts WHERE user_id = $1 ORDER BY id`,
  balance_history: `SELECT b.id::text, b.account_id, b.balance::text, b.balance_as_of, b.recorded_at
    FROM financial_account_balances b JOIN financial_accounts a ON a.id = b.account_id
    WHERE a.user_id = $1 ORDER BY b.account_id, b.balance_as_of, b.id`,
  transactions: `SELECT id, type, amount::text, currency, category, description, transaction_date,
    payment_method, tags, account, financial_account_id, destination_account_id, refund_of_id,
    allocation_kind, report_duplicate_of_id, is_recurring, frequency, created_at, updated_at
    FROM transactions WHERE user_id = $1 ORDER BY transaction_date, id`,
  finance_custom_categories: `SELECT kind, label FROM finance_custom_categories WHERE user_id = $1 ORDER BY kind, category_key`,
  payment_schedules: `SELECT id, kind, label, category_kind, category, amount::text, currency, due_on::text,
    frequency, anchor_day, last_completed_on::text, completed_at, archived_at
    FROM finance_payment_schedules WHERE user_id = $1 ORDER BY due_on, id`,
  receipt_routing_rules: `SELECT label, kind, category_kind, category, frequency, updated_at
    FROM finance_receipt_routing_rules WHERE user_id = $1 ORDER BY updated_at, routing_key`,
  budgets: `SELECT id, category, budget_amount::text, period, start_date, end_date, description, created_at, updated_at
    FROM budgets WHERE user_id = $1 ORDER BY id`,
  budget_plans: `SELECT period, TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start, currency, entry_type, category, planned::text
    FROM budget_plans WHERE user_id = $1 ORDER BY period_start, period, currency, entry_type, category_key`,
  budget_category_groups: `SELECT category_key, spending_group
    FROM budget_category_groups WHERE user_id = $1 ORDER BY category_key`,
  budget_spending_groups: `SELECT group_key, label FROM budget_spending_groups WHERE user_id = $1 ORDER BY group_key`,
  budget_workspace_views: `SELECT id, name, categories FROM budget_workspace_views WHERE user_id = $1 ORDER BY id`,
  budget_workspace_columns: `SELECT id, scope, name FROM budget_workspace_columns WHERE user_id = $1 ORDER BY id`,
  budget_workspace_cells: `SELECT v.column_id, v.row_key, v.value FROM budget_workspace_cells v
    JOIN budget_workspace_columns c ON c.id = v.column_id WHERE c.user_id = $1 ORDER BY v.column_id, v.row_key`,
  budget_workspace_entries: `SELECT id, tracker, kind, period, entry_on::text AS date, currency, category, account,
    amount::text, balance::text, paid FROM budget_workspace_entries WHERE user_id = $1 ORDER BY tracker, entry_on, id`,
  budget_workspace_rows: `SELECT tracker, category, account FROM budget_workspace_rows
    WHERE user_id = $1 ORDER BY tracker, category, account`,
  budget_workspace_hidden_rows: `SELECT scope, row_key, label FROM budget_workspace_hidden_rows
    WHERE user_id = $1 ORDER BY scope, row_key`,
  budget_category_renames: `SELECT entry_type, original_key, category FROM budget_category_renames
    WHERE user_id = $1 ORDER BY entry_type, original_key`,
  manual_financial_review_tabs: `SELECT id, label FROM manual_financial_review_tabs WHERE user_id = $1 ORDER BY id`,
  manual_financial_reviews: `SELECT period, TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start, currency, entries, notes, updated_at
    FROM manual_financial_reviews WHERE user_id = $1 ORDER BY period_start, period, currency`,
  savings_goals: `SELECT id, name, target_amount::text, current_amount::text, target_date, description,
    status, is_emergency_fund, currency, created_at, updated_at FROM savings_goals WHERE user_id = $1 ORDER BY id`,
  goal_allocations: `SELECT goal_id, account_id, currency, amount::text
    FROM savings_goal_allocations WHERE user_id = $1 ORDER BY goal_id, account_id`,
  holdings: `SELECT id, name, type, symbol, quantity::text, purchase_price::text, current_price::text,
    purchase_date, valuation_date, currency, financial_account_id, automatic_pricing,
    net_worth_standalone, notes, created_at, updated_at FROM investments WHERE user_id = $1 ORDER BY id`,
};

const exportQuery = `SELECT ${Object.entries(datasets).map(([name, select]) =>
  `(SELECT COALESCE(json_agg(record), '[]'::json) FROM (${select}) AS record) AS ${name}`
).join(', ')}`;

router.get('/', authenticate, async (req: AuthRequest, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const { rows } = await pool.query(exportQuery, [req.userId]);
    res.json({ version: 1, exported_at: new Date().toISOString(), datasets: rows[0] });
  } catch {
    console.error('Finance data export query failed');
    res.status(500).json({ error: 'Could not prepare your Finance export. Please try again.' });
  }
});

export default router;
