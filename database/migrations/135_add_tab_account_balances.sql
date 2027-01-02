-- Savings and debt account balances follow the Budget Savings and Debt tabs.
-- Manual balances stay as corrections and become the base for later tab activity.
ALTER TABLE financial_account_balances
  ADD COLUMN source text NOT NULL DEFAULT 'manual'
  CONSTRAINT financial_account_balances_source_check CHECK (source IN ('manual', 'savings_tab', 'debt_tab'));
CREATE INDEX financial_account_balances_auto ON financial_account_balances (account_id) WHERE source <> 'manual';

ALTER TABLE budget_workspace_rows
  ADD COLUMN financial_account_id uuid REFERENCES financial_accounts(id) ON DELETE SET NULL,
  ADD COLUMN account_link_chosen boolean NOT NULL DEFAULT false;
CREATE INDEX budget_workspace_rows_account ON budget_workspace_rows (financial_account_id) WHERE financial_account_id IS NOT NULL;

CREATE FUNCTION refresh_tab_account_balances(p_user uuid, p_today date) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('tab_account_balances:' || p_user::text));

  -- Suggest a link only when exactly one active account matches the row name.
  UPDATE budget_workspace_rows r SET financial_account_id = m.account_id
  FROM (
    SELECT r2.tracker, r2.category, r2.account, MIN(a.id::text)::uuid AS account_id
    FROM budget_workspace_rows r2
    JOIN financial_accounts a ON a.user_id = r2.user_id AND NOT a.is_archived
      AND ((r2.tracker = 'savings' AND a.account_type = 'savings' AND NOT a.is_retirement)
        OR (r2.tracker = 'debt' AND a.account_type IN ('loan', 'credit_card')))
      AND lower(btrim(CASE WHEN r2.tracker = 'savings' AND btrim(r2.account) <> '' THEN r2.account ELSE r2.category END))
        IN (lower(btrim(a.name)), lower(btrim(COALESCE(a.institution_name, ''))))
    WHERE r2.user_id = p_user AND r2.financial_account_id IS NULL AND NOT r2.account_link_chosen
      AND r2.tracker IN ('savings', 'debt')
    GROUP BY r2.tracker, r2.category, r2.account
    HAVING COUNT(DISTINCT a.id) = 1
  ) m
  WHERE r.user_id = p_user AND r.tracker = m.tracker AND r.category = m.category AND r.account = m.account;

  WITH accounts AS (
    SELECT a.id, a.currency, a.account_type FROM financial_accounts a
    WHERE a.user_id = p_user AND NOT a.is_archived
      AND EXISTS (SELECT 1 FROM budget_workspace_rows r WHERE r.user_id = p_user AND r.financial_account_id = a.id)
  ), base AS (
    SELECT a.id, a.currency, a.account_type, m.balance, m.balance_as_of
    FROM accounts a
    LEFT JOIN LATERAL (
      SELECT b.balance, b.balance_as_of FROM financial_account_balances b
      WHERE b.account_id = a.id AND b.source = 'manual' AND b.balance_as_of <= p_today
      ORDER BY b.balance_as_of DESC, b.id DESC LIMIT 1
    ) m ON TRUE
  ), linked_entries AS (
    SELECT base.id AS account_id, e.kind, e.amount, e.balance, e.entry_on, e.id AS entry_id, r.tracker
    FROM base
    JOIN budget_workspace_rows r ON r.user_id = p_user AND r.financial_account_id = base.id
    JOIN budget_workspace_entries e ON e.user_id = p_user AND e.tracker = r.tracker
      AND lower(e.category) = lower(r.category) AND lower(e.account) = lower(r.account)
      AND e.currency = base.currency AND e.entry_on <= p_today
    WHERE (r.tracker = 'savings' AND base.account_type = 'savings' AND e.kind IN ('contribution', 'withdrawal')
        AND (base.balance_as_of IS NULL OR e.entry_on > base.balance_as_of))
      OR (r.tracker = 'debt' AND base.account_type IN ('loan', 'credit_card') AND e.balance IS NOT NULL
        AND (base.balance_as_of IS NULL OR e.entry_on > base.balance_as_of))
  ), desired AS (
    SELECT base.id AS account_id,
      ROUND(COALESCE(base.balance, 0) + SUM(CASE WHEN le.kind = 'withdrawal' THEN -le.amount ELSE le.amount END), 2) AS balance,
      MAX(le.entry_on) AS balance_as_of, 'savings_tab'::text AS source
    FROM base JOIN linked_entries le ON le.account_id = base.id AND le.tracker = 'savings'
    GROUP BY base.id, base.balance
    UNION ALL
    SELECT * FROM (
      SELECT DISTINCT ON (le.account_id) le.account_id, le.balance, le.entry_on, 'debt_tab'::text
      FROM linked_entries le WHERE le.tracker = 'debt'
      ORDER BY le.account_id, le.entry_on DESC, le.entry_id DESC
    ) latest_debt
  ), removed AS (
    DELETE FROM financial_account_balances b
    USING financial_accounts a
    WHERE a.id = b.account_id AND a.user_id = p_user AND NOT a.is_archived AND b.source <> 'manual'
      AND NOT EXISTS (
        SELECT 1 FROM desired d WHERE d.account_id = b.account_id AND d.source = b.source
          AND d.balance = b.balance AND d.balance_as_of = b.balance_as_of)
    RETURNING b.id
  )
  INSERT INTO financial_account_balances (account_id, balance, balance_as_of, source)
  SELECT d.account_id, d.balance, d.balance_as_of, d.source FROM desired d
  WHERE NOT EXISTS (
    SELECT 1 FROM financial_account_balances b WHERE b.account_id = d.account_id AND b.source = d.source
      AND b.balance = d.balance AND b.balance_as_of = d.balance_as_of);
END;
$$;
