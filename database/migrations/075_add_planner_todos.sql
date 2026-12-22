ALTER TABLE planner_tasks
  DROP CONSTRAINT planner_tasks_period_check,
  DROP CONSTRAINT planner_tasks_check,
  ADD COLUMN due_on DATE,
  ADD CONSTRAINT planner_tasks_period_check
    CHECK (period IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'resolution', 'todo')),
  ADD CONSTRAINT planner_tasks_period_start_check
    CHECK ((period IN ('resolution', 'todo')) = (starts_on IS NULL)),
  ADD CONSTRAINT planner_tasks_due_on_check CHECK (due_on IS NULL OR period = 'todo');
