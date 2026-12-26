ALTER TABLE health_logs
  ADD COLUMN healthy_meals_rating smallint CHECK (healthy_meals_rating BETWEEN 1 AND 5);

ALTER TABLE health_goals
  ADD COLUMN minimum_meals_rating smallint,
  ADD CONSTRAINT health_goals_minimum_meals_rating_check CHECK (
    CASE WHEN metric = 'healthy_meals_rating' THEN minimum_meals_rating IS NOT NULL AND minimum_meals_rating BETWEEN 1 AND 5
         ELSE minimum_meals_rating IS NULL END
  ),
  DROP CONSTRAINT health_goals_metric_target_check,
  ADD CONSTRAINT health_goals_metric_target_check CHECK (
    metric IS NULL OR (
      target_value IS NOT NULL AND period <> 'one_time'
      AND (metric = 'sleep_hours' OR target_value = trunc(target_value))
      AND (
        (metric = 'gym' AND period = 'weekly' AND target_value IN (3, 4))
        OR (metric IN ('steps', 'active_energy_kcal', 'exercise_minutes') AND target_value BETWEEN 1 AND 99999999)
        OR (metric = 'stand_hours' AND period = 'daily' AND target_value BETWEEN 1 AND 24)
        OR (metric = 'sleep_hours' AND period = 'daily' AND target_value BETWEEN 0.01 AND 24)
        OR (metric = 'healthy_meals_rating' AND (
          (period = 'daily' AND target_value = 1) OR (period = 'weekly' AND target_value BETWEEN 1 AND 7)
        ))
        OR (metric IN ('walked', 'mobility', 'weight') AND target_value BETWEEN 1 AND
          CASE period WHEN 'daily' THEN 1 WHEN 'weekly' THEN 7 WHEN 'monthly' THEN 31
            WHEN 'quarterly' THEN 92 WHEN 'yearly' THEN 366 END)
      )
    )
  );
