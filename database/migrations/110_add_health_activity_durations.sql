ALTER TABLE health_logs
  ADD COLUMN walking_minutes smallint CHECK (walking_minutes BETWEEN 1 AND 1440),
  ADD COLUMN gym_minutes smallint CHECK (gym_minutes BETWEEN 1 AND 1440);

ALTER TABLE health_goals
  ADD COLUMN minimum_minutes smallint,
  ADD CONSTRAINT health_goals_minimum_minutes_check CHECK (
    minimum_minutes IS NULL OR (metric IS NOT NULL AND metric IN ('walked', 'gym') AND minimum_minutes BETWEEN 1 AND 1440)
  );
