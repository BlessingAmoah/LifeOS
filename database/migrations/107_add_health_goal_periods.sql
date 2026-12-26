ALTER TABLE users
  ADD COLUMN weekly_water_goal_liters NUMERIC(7,2) CHECK (weekly_water_goal_liters > 0),
  ADD COLUMN monthly_water_goal_liters NUMERIC(7,2) CHECK (monthly_water_goal_liters > 0),
  ADD COLUMN quarterly_water_goal_liters NUMERIC(7,2) CHECK (quarterly_water_goal_liters > 0),
  ADD COLUMN yearly_water_goal_liters NUMERIC(7,2) CHECK (yearly_water_goal_liters > 0);

ALTER TABLE health_goals ADD COLUMN period TEXT NOT NULL DEFAULT 'one_time'
  CHECK (period IN ('one_time', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly'));

CREATE TABLE health_goal_period_progress (
  goal_id UUID NOT NULL REFERENCES health_goals(id) ON DELETE CASCADE,
  period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
  period_start DATE NOT NULL,
  current_value NUMERIC(10,2) NOT NULL CHECK (current_value >= 0),
  PRIMARY KEY (goal_id, period, period_start)
);
