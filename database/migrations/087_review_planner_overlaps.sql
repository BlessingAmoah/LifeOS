ALTER TABLE planner_task_series
  ADD COLUMN converted_at timestamptz,
  ADD COLUMN converted_to_habit_id uuid REFERENCES habits(id) ON DELETE SET NULL;

ALTER TABLE habits
  ADD COLUMN converted_to_series_id uuid REFERENCES planner_task_series(id) ON DELETE SET NULL;

CREATE INDEX planner_series_conversion_history_idx ON planner_task_series (user_id, converted_at DESC)
  WHERE converted_at IS NOT NULL;
