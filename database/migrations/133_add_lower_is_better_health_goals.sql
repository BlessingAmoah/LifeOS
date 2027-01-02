-- One-time health goals can aim for a lower number (weight, screen time); progress runs from the starting value down to the target.
ALTER TABLE health_goals
  ADD COLUMN IF NOT EXISTS lower_is_better BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS start_value NUMERIC(10,2) CHECK (start_value >= 0);

DO $$ BEGIN
  ALTER TABLE health_goals ADD CONSTRAINT health_goals_lower_is_better_check
    CHECK (NOT lower_is_better OR (period = 'one_time' AND metric IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- An open goal already above its target can only be aiming lower; start its progress from today's value.
UPDATE health_goals SET lower_is_better = true, start_value = current_value
WHERE NOT lower_is_better AND period = 'one_time' AND metric IS NULL AND status <> 'completed'
  AND target_value IS NOT NULL AND current_value > target_value;
