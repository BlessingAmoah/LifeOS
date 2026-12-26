import pool from '../config/db';

interface BudgetSpendingRow {
  id: string;
  category: string;
  spending_start_date: string;
  spending_end_date: string;
  budget_amount: string;
  spent: string;
  remaining: string;
}

export async function getBudgetSpending(userId: string | undefined, referenceDate: string, period: string | null = null) {
  const { rows } = await pool.query<BudgetSpendingRow>(
    `SELECT b.id, b.user_id, b.category, b.budget_amount, b.period, b.description, b.created_at, b.updated_at,
       TO_CHAR(b.start_date, 'YYYY-MM-DD') AS start_date,
       TO_CHAR(b.end_date, 'YYYY-MM-DD') AS end_date,
       TO_CHAR(spending_bounds.start_date, 'YYYY-MM-DD') AS spending_start_date,
       TO_CHAR(spending_bounds.end_date, 'YYYY-MM-DD') AS spending_end_date,
       totals.spent, b.budget_amount - totals.spent AS remaining
     FROM budgets b
     CROSS JOIN LATERAL (
       SELECT DATE_TRUNC(CASE b.period WHEN 'weekly' THEN 'week' WHEN 'monthly' THEN 'month'
                                      WHEN 'quarterly' THEN 'quarter' ELSE 'year' END,
                         $2::date::timestamp) AS start_at,
              CASE b.period WHEN 'weekly' THEN INTERVAL '1 week'
                            WHEN 'monthly' THEN INTERVAL '1 month'
                            WHEN 'quarterly' THEN INTERVAL '3 months' ELSE INTERVAL '1 year' END AS duration
     ) period_bounds
     CROSS JOIN LATERAL (
       SELECT GREATEST(b.start_date, period_bounds.start_at::date) AS start_date,
              LEAST(b.end_date, (period_bounds.start_at + period_bounds.duration)::date - 1) AS end_date
     ) spending_bounds
     CROSS JOIN LATERAL (
       SELECT COALESCE(SUM(t.amount), 0) AS spent
       FROM transactions t
       WHERE t.user_id = b.user_id AND t.type = 'expense' AND t.currency = 'USD'
         AND t.allocation_kind IS NULL AND t.report_duplicate_of_id IS NULL
         AND finance_category_alias_key('expense', t.category) = finance_category_alias_key('expense', b.category)
         AND t.transaction_date BETWEEN spending_bounds.start_date AND spending_bounds.end_date
     ) totals
     WHERE b.user_id = $1 AND b.start_date <= $2::date AND (b.end_date IS NULL OR b.end_date >= $2::date)
       AND ($3::text IS NULL OR b.period = $3)
     ORDER BY b.start_date DESC`,
    [userId, referenceDate, period]
  );
  return rows.map(row => ({
    ...row,
    spent: Number(row.spent),
    remaining: Number(row.remaining),
    percentage_used: (Number(row.spent) / Number(row.budget_amount)) * 100,
  }));
}
