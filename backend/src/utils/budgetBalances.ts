import pool from '../config/db';

export const budgetPeriodBounds = `
  SELECT DATE_TRUNC(CASE $4 WHEN 'weekly' THEN 'week' WHEN 'monthly' THEN 'month'
    WHEN 'quarterly' THEN 'quarter' ELSE 'year' END, $2::date::timestamp)::date AS start_date,
    CASE $4 WHEN 'weekly' THEN INTERVAL '1 week' WHEN 'monthly' THEN INTERVAL '1 month'
    WHEN 'quarterly' THEN INTERVAL '3 months' ELSE INTERVAL '1 year' END AS duration`;

export async function getBudgetBalances(
  userId: string | undefined, date: string, currency: string, period: string, accountIds: string[], today: string,
) {
  const { rows } = await pool.query<{ account_count: number }>(`
    WITH bounds AS (${budgetPeriodBounds}), dates AS (
      SELECT start_date, start_date - 1 AS opening_date, (start_date + duration)::date - 1 AS period_end,
        LEAST((start_date + duration)::date - 1, $6::date) AS end_date
      FROM bounds
    ), accounts AS (
      SELECT id FROM financial_accounts WHERE user_id = $1 AND currency = $3
        AND account_type IN ('checking', 'savings', 'cash') AND id = ANY($5::uuid[])
    ), per_account AS (
      SELECT snapshot.balance + activity.before_start AS opening_balance, closing.balance AS closing_balance,
        activity.money_in, activity.money_out
      FROM accounts a CROSS JOIN dates d
      LEFT JOIN LATERAL (
        SELECT balance, balance_as_of FROM financial_account_balances
        WHERE account_id = a.id AND balance_as_of <= d.opening_date AND d.end_date >= d.start_date
        ORDER BY balance_as_of DESC, id DESC LIMIT 1
      ) snapshot ON TRUE
      LEFT JOIN LATERAL (
        SELECT balance FROM financial_account_balances
        WHERE account_id = a.id AND balance_as_of = d.end_date AND d.end_date >= d.start_date
        ORDER BY id DESC LIMIT 1
      ) closing ON TRUE
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(delta) FILTER (WHERE transaction_date < d.start_date), 0.00) AS before_start,
          COALESCE(SUM(delta) FILTER (WHERE transaction_date >= d.start_date AND delta > 0), 0.00) AS money_in,
          COALESCE(-SUM(delta) FILTER (WHERE transaction_date >= d.start_date AND delta < 0), 0.00) AS money_out
        FROM (
          SELECT t.transaction_date, CASE WHEN t.destination_account_id = a.id OR t.type = 'income'
            THEN t.amount ELSE -t.amount END AS delta
          FROM transactions t
          WHERE t.user_id = $1 AND t.currency = $3
            AND (t.financial_account_id = a.id OR t.destination_account_id = a.id)
            AND t.transaction_date BETWEEN COALESCE(snapshot.balance_as_of + 1, d.start_date) AND d.end_date
        ) ledger
      ) activity
    ), internal AS (
      SELECT COALESCE(SUM(t.amount), 0.00) AS amount
      FROM transactions t CROSS JOIN dates d
      WHERE t.user_id = $1 AND t.currency = $3 AND t.type = 'transfer'
        AND t.financial_account_id IN (SELECT id FROM accounts)
        AND t.destination_account_id IN (SELECT id FROM accounts)
        AND t.transaction_date BETWEEN d.start_date AND d.end_date
    ), totals AS (
      SELECT COUNT(*)::int AS account_count, COUNT(*) FILTER (WHERE opening_balance IS NULL)::int AS missing_opening,
        COUNT(*) FILTER (WHERE closing_balance IS NULL)::int AS missing_closing,
        CASE WHEN COUNT(opening_balance) = COUNT(*) THEN SUM(opening_balance) END AS beginning_balance,
        CASE WHEN COUNT(closing_balance) = COUNT(*) THEN SUM(closing_balance) END AS recorded_ending,
        SUM(money_in) - (SELECT amount FROM internal) AS money_in,
        SUM(money_out) - (SELECT amount FROM internal) AS money_out
      FROM per_account
    )
    SELECT account_count, missing_opening, missing_closing,
      TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
      TO_CHAR(opening_date, 'YYYY-MM-DD') AS opening_date,
      TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end,
      TO_CHAR(CASE WHEN end_date >= start_date THEN end_date END, 'YYYY-MM-DD') AS end_date,
      beginning_balance::text, recorded_ending::text,
      money_in::text, money_out::text, (money_in - money_out)::text AS net_change,
      (beginning_balance + money_in - money_out)::text AS ending_balance,
      (recorded_ending - (beginning_balance + money_in - money_out))::text AS difference
    FROM totals CROSS JOIN dates`,
  [userId, date, currency, period, accountIds, today]);
  return rows[0].account_count === accountIds.length ? rows[0] : null;
}
