ALTER TABLE health_logs
  ADD COLUMN active_energy_kcal integer CHECK (active_energy_kcal BETWEEN 0 AND 999999),
  ADD COLUMN exercise_minutes smallint CHECK (exercise_minutes BETWEEN 0 AND 1440),
  ADD COLUMN stand_hours smallint CHECK (stand_hours BETWEEN 0 AND 24);
