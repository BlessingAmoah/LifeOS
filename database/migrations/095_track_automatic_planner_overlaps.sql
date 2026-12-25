CREATE TABLE planner_auto_overlaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_kind text NOT NULL CHECK (task_kind IN ('task', 'series')),
  task_id uuid NOT NULL,
  habit_id uuid NOT NULL,
  task_title text NOT NULL,
  habit_title text NOT NULL,
  kept_kind text NOT NULL CHECK (kept_kind IN ('task', 'habit')),
  archived_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'undone')),
  UNIQUE (user_id, task_kind, task_id, habit_id)
);

CREATE INDEX planner_auto_overlaps_pending_idx ON planner_auto_overlaps (user_id, archived_at DESC, id)
  WHERE status = 'pending';
