-- Automatic quarter progress for Finance, Health, and Employment goals.

-- A milestone can now hold a quarter target and a manual status override without a title.
ALTER TABLE goal_milestones
  ALTER COLUMN title DROP NOT NULL,
  ADD COLUMN target NUMERIC(14, 2) CHECK (target > 0 AND target < 1000000000000),
  ADD COLUMN status_manual BOOLEAN NOT NULL DEFAULT false;
-- Statuses chosen before automatic progress existed stay as manual overrides.
UPDATE goal_milestones SET status_manual = true WHERE status <> 'in_progress';

-- Every change to a goal's amount, so a quarter can compare its start and end values.
CREATE TABLE goal_amount_history (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_type TEXT NOT NULL CHECK (goal_type IN ('savings_goal', 'financial_plan', 'health_goal')),
  goal_id UUID NOT NULL,
  amount NUMERIC(14, 2) NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX goal_amount_history_goal_idx ON goal_amount_history (goal_id, recorded_at);

-- TG_ARGV: goal type, amount column.
CREATE FUNCTION record_goal_amount() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  amount NUMERIC;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM goal_amount_history WHERE goal_id = OLD.id;
    RETURN OLD;
  END IF;
  amount := (to_jsonb(NEW) ->> TG_ARGV[1])::numeric;
  IF amount IS NOT NULL AND (TG_OP = 'INSERT' OR amount IS DISTINCT FROM (to_jsonb(OLD) ->> TG_ARGV[1])::numeric) THEN
    INSERT INTO goal_amount_history (user_id, goal_type, goal_id, amount) VALUES (NEW.user_id, TG_ARGV[0], NEW.id, amount);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER savings_goals_amount_history AFTER INSERT OR UPDATE OF current_amount OR DELETE ON savings_goals
  FOR EACH ROW EXECUTE FUNCTION record_goal_amount('savings_goal', 'current_amount');
CREATE TRIGGER financial_plans_amount_history AFTER INSERT OR UPDATE OF current_amount OR DELETE ON financial_plans
  FOR EACH ROW EXECUTE FUNCTION record_goal_amount('financial_plan', 'current_amount');
CREATE TRIGGER health_goals_amount_history AFTER INSERT OR UPDATE OF current_value OR DELETE ON health_goals
  FOR EACH ROW EXECUTE FUNCTION record_goal_amount('health_goal', 'current_value');

INSERT INTO goal_amount_history (user_id, goal_type, goal_id, amount)
SELECT user_id, 'savings_goal', id, current_amount FROM savings_goals WHERE current_amount IS NOT NULL
UNION ALL SELECT user_id, 'financial_plan', id, current_amount FROM financial_plans WHERE current_amount IS NOT NULL
UNION ALL SELECT user_id, 'health_goal', id, current_value FROM health_goals WHERE period = 'one_time' AND current_value IS NOT NULL;

-- Employment records can count as proof for a career goal. Routes check the goal belongs to the same user.
ALTER TABLE impact_notes ADD COLUMN career_goal_id UUID REFERENCES career_goals(id) ON DELETE SET NULL;
ALTER TABLE learning_entries ADD COLUMN career_goal_id UUID REFERENCES career_goals(id) ON DELETE SET NULL;
ALTER TABLE career_milestones ADD COLUMN career_goal_id UUID REFERENCES career_goals(id) ON DELETE SET NULL;
ALTER TABLE feedback_notes ADD COLUMN career_goal_id UUID REFERENCES career_goals(id) ON DELETE SET NULL;
CREATE INDEX impact_notes_career_goal_idx ON impact_notes (career_goal_id) WHERE career_goal_id IS NOT NULL;
CREATE INDEX learning_entries_career_goal_idx ON learning_entries (career_goal_id) WHERE career_goal_id IS NOT NULL;
CREATE INDEX career_milestones_career_goal_idx ON career_milestones (career_goal_id) WHERE career_goal_id IS NOT NULL;
CREATE INDEX feedback_notes_career_goal_idx ON feedback_notes (career_goal_id) WHERE career_goal_id IS NOT NULL;

-- A savings goal can link an account and update itself from Upcoming contributions and Budget savings entries.
ALTER TABLE savings_goals
  ADD COLUMN linked_account_id UUID REFERENCES financial_accounts(id) ON DELETE SET NULL,
  ADD COLUMN auto_progress BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN progress_budget_category VARCHAR(100) CHECK (btrim(progress_budget_category) <> ''),
  ADD COLUMN progress_start_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (progress_start_amount >= 0),
  ADD COLUMN progress_from DATE,
  ADD CONSTRAINT savings_goals_auto_progress_check CHECK (NOT auto_progress OR progress_from IS NOT NULL);

-- Contributions confirmed from Upcoming ("Mark as contributed").
CREATE TABLE account_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES financial_accounts(id) ON DELETE CASCADE,
  contributed_on DATE NOT NULL,
  amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, contributed_on)
);
CREATE INDEX account_contributions_owner_idx ON account_contributions (user_id, account_id, contributed_on);

-- Budget savings entries count as recorded. An Upcoming contribution counts only when no Budget contribution
-- falls within 3 days of it; a matching pair shows as 'both', or 'check' when the amounts differ.
CREATE FUNCTION savings_goal_contributions(p_goal UUID)
RETURNS TABLE (entry_on DATE, amount NUMERIC, source TEXT, expected NUMERIC)
LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH goal AS (SELECT * FROM savings_goals g0 WHERE g0.id = p_goal AND g0.auto_progress),
  budget AS (
    SELECT e.entry_on, e.kind, (CASE e.kind WHEN 'withdrawal' THEN -e.amount ELSE e.amount END)::numeric AS amount
    FROM budget_workspace_entries e JOIN goal g ON e.user_id = g.user_id
    WHERE e.tracker = 'savings' AND e.kind IN ('contribution', 'withdrawal') AND g.progress_budget_category IS NOT NULL
      AND lower(e.category) = lower(g.progress_budget_category) AND e.currency = g.currency::text AND e.entry_on >= g.progress_from
  ),
  upcoming AS (
    SELECT c.contributed_on, c.amount::numeric AS amount FROM account_contributions c JOIN goal g
      ON c.user_id = g.user_id AND c.account_id = g.linked_account_id
    WHERE c.contributed_on >= g.progress_from
  )
  SELECT b.entry_on, b.amount,
    CASE WHEN m.amount IS NULL THEN 'budget' WHEN m.amount = b.amount THEN 'both' ELSE 'check' END::text, m.amount
  FROM budget b LEFT JOIN LATERAL (
    SELECT u.amount FROM upcoming u WHERE b.kind = 'contribution' AND abs(u.contributed_on - b.entry_on) <= 3
    ORDER BY abs(u.contributed_on - b.entry_on) LIMIT 1
  ) m ON true
  UNION ALL
  SELECT u.contributed_on, u.amount, 'upcoming'::text, NULL::numeric FROM upcoming u
  WHERE NOT EXISTS (SELECT 1 FROM budget b WHERE b.kind = 'contribution' AND abs(u.contributed_on - b.entry_on) <= 3);
END;
$$;

CREATE FUNCTION refresh_savings_goal_progress(p_user UUID) RETURNS void LANGUAGE sql AS $$
  UPDATE savings_goals g SET current_amount = next.amount, updated_at = CURRENT_TIMESTAMP
  FROM (
    SELECT s.id, LEAST(GREATEST(s.progress_start_amount + COALESCE((SELECT SUM(c.amount) FROM savings_goal_contributions(s.id) c), 0), 0),
      9999999999.99) AS amount
    FROM savings_goals s WHERE s.user_id = p_user AND s.auto_progress
  ) next
  WHERE g.id = next.id AND g.current_amount IS DISTINCT FROM next.amount
$$;
