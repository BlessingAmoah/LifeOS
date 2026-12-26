ALTER TABLE health_logs
  ADD COLUMN steps INTEGER CHECK (steps BETWEEN 0 AND 999999999),
  ADD COLUMN walked BOOLEAN,
  ADD COLUMN gym BOOLEAN,
  ADD COLUMN mobility BOOLEAN;

ALTER TABLE health_goals ADD COLUMN metric TEXT;

ALTER TABLE health_goals ADD CONSTRAINT health_goals_metric_target_check CHECK (
  metric IS NULL OR (
    target_value IS NOT NULL AND period <> 'one_time' AND target_value = trunc(target_value)
    AND (
      (metric = 'gym' AND period = 'weekly' AND target_value IN (3, 4))
      OR (metric = 'steps' AND target_value BETWEEN 1 AND 99999999)
      OR (metric IN ('walked', 'mobility', 'weight') AND target_value BETWEEN 1 AND
        CASE period WHEN 'daily' THEN 1 WHEN 'weekly' THEN 7 WHEN 'monthly' THEN 31
          WHEN 'quarterly' THEN 92 WHEN 'yearly' THEN 366 END)
    )
  )
);

CREATE UNIQUE INDEX health_goals_metric_period_idx ON health_goals (user_id, metric, period)
  WHERE metric IS NOT NULL;
