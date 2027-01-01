-- A Planner goal the user chose to let go of at year end, kept apart from goals that need attention.
ALTER TABLE planner_tasks DROP CONSTRAINT planner_tasks_goal_status_check;
ALTER TABLE planner_tasks ADD CONSTRAINT planner_tasks_goal_status_check
    CHECK (goal_status IN ('partial', 'not_completed', 'released'));
