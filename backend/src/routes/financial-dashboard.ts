import express from 'express';
import { query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { getBudgetSpending } from '../utils/budgetSpending';
import { userTimeZone } from '../utils/quarterly';
import { localDate } from '../utils/tabAccountBalances';

const router = express.Router();

// Get financial dashboard data
router.get(
  '/',
  authenticate,
  [
    query('month').optional().isInt({ min: 1, max: 12 }),
    query('year').optional().isInt({ min: 1900, max: 9998 }),
    query('latest_if_empty').optional().isIn(['true']),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { month, year } = req.query;
      const today = localDate(await userTimeZone(req.userId));
      const currentYear = Number(today.slice(0, 4));
      let targetYear = year ? Number(year) : currentYear;
      let targetMonth = month ? Number(month) : targetYear < currentYear ? 12 : targetYear > currentYear ? 1 : Number(today.slice(5, 7));
      if (req.query.latest_if_empty === 'true' && month === undefined) {
        const monthEnd = new Date(Date.UTC(targetYear, targetMonth, 0)).toISOString().slice(0, 10);
        const { rows: [latest] } = await pool.query<{ month: number | null; year: number | null }>(`
          SELECT EXTRACT(MONTH FROM MAX(transaction_date))::int AS month,
            EXTRACT(YEAR FROM MAX(transaction_date))::int AS year
          FROM transactions
          WHERE user_id = $1 AND type IN ('income', 'expense') AND transaction_date <= $2::date
            AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
            AND ($3::date IS NULL OR transaction_date >= $3::date)`,
        [req.userId, monthEnd, year ? `${targetYear}-01-01` : null]);
        if (latest?.month && latest.year) {
          targetMonth = latest.month;
          targetYear = latest.year;
        }
      }

      // Calculate date range for the month
      const startDate = `${targetYear}-${String(targetMonth).padStart(2, '0')}-01`;
      const endDate = new Date(Date.UTC(targetYear, targetMonth, 0)).toISOString().split('T')[0];

      // Get income and expenses for the month
      const transactionsResult = await pool.query<{
        currency: string; income: string; expenses: string; net: string; income_count: number; expense_count: number;
      }>(
        `SELECT currency,
          COALESCE(SUM(amount) FILTER (WHERE type = 'income'), 0) AS income,
          COALESCE(SUM(amount) FILTER (WHERE type = 'expense'), 0) AS expenses,
          SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END) AS net,
          COUNT(*) FILTER (WHERE type = 'income')::int AS income_count,
          COUNT(*) FILTER (WHERE type = 'expense')::int AS expense_count
        FROM transactions
        WHERE user_id = $1
          AND type IN ('income', 'expense')
          AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
          AND transaction_date >= $2
          AND transaction_date <= $3
        GROUP BY currency ORDER BY currency`,
        [req.userId, startDate, endDate]
      );

      const byCurrency = transactionsResult.rows.map(row => ({
        currency: row.currency, income: Number(row.income), expenses: Number(row.expenses),
        net_cash_flow: Number(row.net), savings: Math.max(Number(row.net), 0),
        income_count: row.income_count, expense_count: row.expense_count,
      }));
      const usd = byCurrency.find(row => row.currency === 'USD');
      const overview = {
        income: usd?.income ?? 0, expenses: usd?.expenses ?? 0, savings: usd?.savings ?? 0,
        net_cash_flow: usd?.net_cash_flow ?? 0, income_count: usd?.income_count ?? 0, expense_count: usd?.expense_count ?? 0,
      };

      const budgetDate = today < startDate ? startDate : today > endDate ? endDate : today;
      const budgets = await getBudgetSpending(req.userId, budgetDate);

      // Get savings goals (including emergency fund)
      const goalsResult = await pool.query(
        'SELECT * FROM savings_goals WHERE user_id = $1 AND status = $2 ORDER BY is_emergency_fund DESC, created_at DESC',
        [req.userId, 'active']
      );

      const goals = goalsResult.rows.map((row: any) => ({
        ...row,
        progress: (parseFloat(row.current_amount) / parseFloat(row.target_amount)) * 100,
      }));

      // Get recent transactions (last 10)
      const recentTransactionsResult = await pool.query(
        `SELECT transactions.*, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date FROM transactions
         WHERE user_id = $1
           AND ($2::date IS NULL OR transactions.transaction_date BETWEEN $2::date AND $3::date)
         ORDER BY transactions.transaction_date DESC, created_at DESC
         LIMIT 10`,
        [req.userId, year ? `${targetYear}-01-01` : null, year ? `${targetYear}-12-31` : null]
      );

      // Get latest financial reflection (if exists - can be from reviews table with category 'financial')
      // For now, we'll return null and can add this later if reviews table has financial category

      // Calculate financial health indicators
      const surplusRate = overview.income > 0 ? (overview.savings / overview.income) * 100 : 0;
      const expenseToIncomeRatio = overview.income > 0 ? (overview.expenses / overview.income) * 100 : 0;

      // Budget adherence (percentage of budgets not exceeded)
      const budgetsNotExceeded = budgets.filter(b => b.percentage_used <= 100).length;
      const budgetAdherence = budgets.length > 0 ? (budgetsNotExceeded / budgets.length) * 100 : 100;

      res.json({
        period: {
          month: targetMonth,
          year: targetYear,
          start_date: startDate,
          end_date: endDate,
        },
        overview,
        by_currency: byCurrency,
        budgets: budgets,
        savings_goals: goals,
        recent_transactions: recentTransactionsResult.rows,
        health_indicators: {
          savings_rate: surplusRate,
          expense_to_income_ratio: expenseToIncomeRatio,
          budget_adherence: budgetAdherence,
        },
      });
    } catch (error: any) {
      console.error('Get financial dashboard error:', error);
      res.status(500).json({ error: 'Failed to fetch financial dashboard' });
    }
  }
);

// Get cash flow view
router.get(
  '/cash-flow',
  authenticate,
  [
    query('start_date').optional().isISO8601({ strict: true }),
    query('end_date').optional().isISO8601({ strict: true }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { start_date, end_date } = req.query;

      let query = `
        SELECT 
          TO_CHAR(DATE_TRUNC('month', transaction_date), 'YYYY-MM') as month,
          type,
          COALESCE(SUM(amount), 0) as total
        FROM transactions
        WHERE user_id = $1 AND type IN ('income', 'expense') AND currency = 'USD'
          AND allocation_kind IS NULL AND report_duplicate_of_id IS NULL
      `;
      const params: any[] = [req.userId];
      let paramIndex = 2;

      if (start_date) {
        query += ` AND transaction_date >= $${paramIndex}`;
        params.push(start_date);
        paramIndex++;
      }

      if (end_date) {
        query += ` AND transaction_date <= $${paramIndex}`;
        params.push(end_date);
        paramIndex++;
      }

      query += ` GROUP BY month, type ORDER BY month DESC`;

      const result = await pool.query(query, params);

      // Group by month
      const cashFlowByMonth: any = {};
      result.rows.forEach((row: any) => {
        const month = row.month;
        if (!cashFlowByMonth[month]) {
          cashFlowByMonth[month] = { month, income: 0, expenses: 0, net: 0 };
        }
        if (row.type === 'income') {
          cashFlowByMonth[month].income = parseFloat(row.total);
        } else {
          cashFlowByMonth[month].expenses = parseFloat(row.total);
        }
        cashFlowByMonth[month].net = cashFlowByMonth[month].income - cashFlowByMonth[month].expenses;
      });

      res.json(Object.values(cashFlowByMonth));
    } catch (error: any) {
      console.error('Get cash flow error:', error);
      res.status(500).json({ error: 'Failed to fetch cash flow' });
    }
  }
);

export default router;
