CREATE TABLE planner_overlap_decisions (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_kind text NOT NULL CHECK (first_kind IN ('task', 'series', 'habit')),
  first_id uuid NOT NULL,
  second_kind text NOT NULL CHECK (second_kind IN ('task', 'series', 'habit')),
  second_id uuid NOT NULL,
  first_schedule jsonb NOT NULL,
  second_schedule jsonb NOT NULL,
  PRIMARY KEY (user_id, first_kind, first_id, second_kind, second_id)
);

ALTER TABLE planner_tasks
  ADD COLUMN combined_task_id uuid REFERENCES planner_tasks(id) ON DELETE SET NULL,
  ADD COLUMN combined_series_id uuid REFERENCES planner_task_series(id) ON DELETE SET NULL;
ALTER TABLE planner_task_series
  ADD COLUMN combined_task_id uuid REFERENCES planner_tasks(id) ON DELETE SET NULL,
  ADD COLUMN combined_series_id uuid REFERENCES planner_task_series(id) ON DELETE SET NULL;
ALTER TABLE habits
  ADD COLUMN combined_habit_id uuid REFERENCES habits(id) ON DELETE SET NULL;
