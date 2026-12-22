ALTER TABLE habits
  ADD COLUMN recurring BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN scheduled_on DATE,
  ADD CONSTRAINT habits_one_time_date_required CHECK (recurring OR scheduled_on IS NOT NULL);
