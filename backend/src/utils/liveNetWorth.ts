import pool from '../config/db';
import {
  effectiveInvestmentPricing, investmentMarketDate, investmentMarketValue, staleInvestmentValue,
} from './investmentPricing';
import { refreshTabAccountBalances } from './tabAccountBalances';

interface LiveNetWorth {
  as_of: string;
  currencies: { currency: string; net: string | null; missing: number; review: number }[];
}

export async function getLiveNetWorth(userId: string | undefined, now = new Date()): Promise<LiveNetWorth> {
  await refreshTabAccountBalances(userId);
  const { rows } = await pool.query<{ report: LiveNetWorth }>(`
    WITH accounts AS (
      SELECT a.id, a.name, a.currency, a.account_type, a.net_worth_source, a.is_stale,
        b.balance + COALESCE(activity.change, 0) AS balance, b.balance_as_of, activity.change IS NOT NULL AS estimated,
        CASE WHEN a.account_type = 'investment' THEN
          COALESCE(a.net_worth_source, CASE WHEN b.balance IS NULL
            OR EXISTS (SELECT 1 FROM investments linked WHERE linked.financial_account_id = a.id) THEN 'holdings' ELSE 'balance' END) END AS mode
      FROM financial_accounts a
      LEFT JOIN LATERAL (
        SELECT balance, balance_as_of, source FROM financial_account_balances
        WHERE account_id = a.id AND balance_as_of <= $3::date
        ORDER BY balance_as_of DESC, id DESC LIMIT 1
      ) b ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(CASE WHEN t.destination_account_id = a.id OR t.type = 'income' THEN t.amount ELSE -t.amount END) AS change
        FROM transactions t
        WHERE a.account_type IN ('checking', 'savings', 'cash') AND b.source <> 'savings_tab'
          AND t.user_id = a.user_id AND t.currency = a.currency
          AND t.transaction_date > b.balance_as_of AND t.transaction_date <= $3::date
          AND (t.financial_account_id = a.id OR t.destination_account_id = a.id)
      ) activity ON TRUE
      WHERE a.user_id = $1 AND NOT a.is_archived
    ), holdings AS (
      SELECT i.id, i.name, i.currency, i.financial_account_id, i.net_worth_standalone,
        ROUND(${investmentMarketValue}, 2) AS value,
        COALESCE(q.session_date, i.valuation_date) AS value_date,
        (${staleInvestmentValue}) IS TRUE AS stale,
        CASE WHEN q.close IS NOT NULL THEN 'market_close' WHEN valuation.price IS NOT NULL THEN 'manual_price'
          ELSE 'missing_price' END AS source,
        CASE
          WHEN i.financial_account_id IS NOT NULL THEN
            CASE WHEN a.id IS NULL THEN 'archived' WHEN a.mode = 'balance' THEN 'covered' ELSE 'included' END
          WHEN i.net_worth_standalone IS FALSE THEN 'covered'
          WHEN i.net_worth_standalone IS TRUE OR NOT EXISTS (
            SELECT 1 FROM accounts candidate WHERE candidate.currency = i.currency
              AND candidate.mode = 'balance' AND candidate.balance IS NOT NULL
          ) THEN 'included'
          ELSE 'review'
        END AS status
      FROM investments i LEFT JOIN accounts a ON a.id = i.financial_account_id
      ${effectiveInvestmentPricing}
      WHERE i.user_id = $1
    ), lines AS (
      SELECT a.id, a.name, a.currency, 'account' AS kind, a.account_type::text AS account_type,
        CASE WHEN a.account_type IN ('credit_card', 'loan') THEN -a.balance ELSE a.balance END AS value,
        a.balance_as_of AS value_date, (a.is_stale OR a.balance_as_of < $3::date - 30) IS TRUE AS stale,
        CASE WHEN a.mode = 'cash_and_holdings' THEN 'brokerage_cash' WHEN a.mode = 'holdings' THEN 'holdings'
          WHEN a.account_type IN ('credit_card', 'loan') THEN 'amount_owed'
          WHEN a.estimated THEN 'estimated_balance' ELSE 'balance' END AS source,
        CASE WHEN a.mode = 'holdings' THEN
          CASE WHEN EXISTS (SELECT 1 FROM holdings h WHERE h.financial_account_id = a.id) THEN 'covered' ELSE 'review' END
          ELSE 'included' END AS status,
        a.mode AS account_mode, a.net_worth_source AS account_choice, FALSE AS unlinked, NULL::boolean AS standalone
      FROM accounts a
      UNION ALL
      SELECT id, name, currency, 'holding', NULL, value, value_date, stale, source, status,
        NULL, NULL, financial_account_id IS NULL, net_worth_standalone
      FROM holdings
      UNION ALL
      SELECT id, name, currency, 'insurance', NULL, cash_value, cash_value_as_of,
        cash_value_as_of < $3::date - 30, 'insurance_cash_value', 'included', NULL, NULL, FALSE, NULL
      FROM insurance_policies
      WHERE user_id = $1 AND policy_type = 'life' AND status = 'active' AND NOT is_archived
        AND cash_value IS NOT NULL AND cash_value_as_of <= $3::date
    ), totals AS (
      SELECT currency,
        CASE WHEN count(value) FILTER (WHERE status = 'included') > 0
          THEN COALESCE(sum(value) FILTER (WHERE status = 'included' AND value > 0), 0)::numeric(24,2)::text END AS assets,
        CASE WHEN count(value) FILTER (WHERE status = 'included') > 0
          THEN COALESCE(-sum(value) FILTER (WHERE status = 'included' AND value < 0), 0)::numeric(24,2)::text END AS liabilities,
        sum(value) FILTER (WHERE status = 'included')::numeric(24,2)::text AS net,
        count(*) FILTER (WHERE status = 'included' AND value IS NULL)::int AS missing,
        count(*) FILTER (WHERE status = 'review')::int AS review,
        count(*) FILTER (WHERE status = 'included' AND value IS NOT NULL AND stale)::int AS stale,
        count(*) FILTER (WHERE status = 'included' AND source = 'estimated_balance')::int AS estimated
      FROM lines GROUP BY currency
    )
    SELECT jsonb_build_object(
      'as_of', TO_CHAR($3::date, 'YYYY-MM-DD'),
      'currencies', COALESCE((SELECT jsonb_agg(t ORDER BY currency) FROM totals t), '[]'::jsonb),
      'lines', COALESCE((SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object(
          'value', l.value::numeric(24,2)::text, 'value_date', TO_CHAR(l.value_date, 'YYYY-MM-DD')
        ) ORDER BY l.currency, l.kind, l.name, l.id) FROM lines l), '[]'::jsonb)
    ) AS report`, [userId, investmentMarketDate(now), now.toISOString().slice(0, 10)]);
  return rows[0].report;
}
