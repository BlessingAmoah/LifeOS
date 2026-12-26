ALTER TABLE health_logs ADD COLUMN water_liters NUMERIC(4,2) CHECK (water_liters BETWEEN 0 AND 99.99);
ALTER TABLE users ADD COLUMN daily_water_goal_liters NUMERIC(4,2) CHECK (daily_water_goal_liters BETWEEN 0.01 AND 99.99);
