CREATE TABLE planner_task_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_on date NOT NULL,
  repeat_rule text NOT NULL CHECK (repeat_rule IN ('daily', 'weekly', 'monthly', 'yearly')),
  title text NOT NULL,
  notes text NOT NULL,
  ends_before date CHECK (ends_before >= first_on)
);

CREATE INDEX planner_task_series_owner_idx ON planner_task_series (user_id);

CREATE TABLE planner_task_series_edits (
  series_id uuid NOT NULL REFERENCES planner_task_series(id) ON DELETE CASCADE,
  effective_on date NOT NULL,
  title text NOT NULL,
  notes text NOT NULL,
  PRIMARY KEY (series_id, effective_on)
);

CREATE TABLE planner_task_occurrences (
  series_id uuid NOT NULL REFERENCES planner_task_series(id) ON DELETE CASCADE,
  scheduled_on date NOT NULL,
  due_on date NOT NULL,
  title text,
  notes text,
  completed_at timestamptz,
  deleted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (series_id, scheduled_on)
);

CREATE FUNCTION planner_task_occurs(rule text, first_on date, scheduled_on date)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT scheduled_on >= first_on AND CASE rule
    WHEN 'daily' THEN true
    WHEN 'weekly' THEN (scheduled_on - first_on) % 7 = 0
    WHEN 'monthly' THEN scheduled_on = anchor_day
    WHEN 'yearly' THEN EXTRACT(MONTH FROM scheduled_on) = EXTRACT(MONTH FROM first_on) AND scheduled_on = anchor_day
    ELSE false END
  FROM (SELECT (
    date_trunc('month', scheduled_on::timestamp)::date
      + LEAST(EXTRACT(DAY FROM first_on), EXTRACT(DAY FROM date_trunc('month', scheduled_on::timestamp) + interval '1 month - 1 day'))::integer - 1
  ) AS anchor_day) AS month;
$$;
