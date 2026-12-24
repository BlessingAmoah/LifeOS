ALTER TABLE planner_tasks
  ADD COLUMN converted_at timestamptz,
  ADD COLUMN converted_to_habit_id uuid REFERENCES habits(id) ON DELETE SET NULL;

ALTER TABLE habits
  ADD COLUMN converted_at timestamptz,
  ADD COLUMN converted_to_task_id uuid REFERENCES planner_tasks(id) ON DELETE SET NULL;

CREATE INDEX planner_tasks_conversion_history_idx ON planner_tasks (user_id, converted_at DESC) WHERE converted_at IS NOT NULL;
CREATE INDEX habits_conversion_history_idx ON habits (user_id, converted_at DESC) WHERE converted_at IS NOT NULL;
