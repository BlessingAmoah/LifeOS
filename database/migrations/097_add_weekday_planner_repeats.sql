ALTER TABLE planner_task_series DROP CONSTRAINT planner_task_series_repeat_rule_check;
ALTER TABLE planner_task_series ADD CONSTRAINT planner_task_series_repeat_rule_check
  CHECK (repeat_rule IN ('daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'));

CREATE OR REPLACE FUNCTION planner_task_occurs(rule text, first_on date, scheduled_on date)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT scheduled_on >= first_on AND CASE rule
    WHEN 'daily' THEN true
    WHEN 'weekdays' THEN EXTRACT(ISODOW FROM scheduled_on) BETWEEN 1 AND 5
    WHEN 'weekly' THEN (scheduled_on - first_on) % 7 = 0
    WHEN 'monthly' THEN scheduled_on = anchor_day
    WHEN 'quarterly' THEN months_since % 3 = 0 AND scheduled_on = anchor_day
    WHEN 'yearly' THEN months_since % 12 = 0 AND scheduled_on = anchor_day
    ELSE false END
  FROM (SELECT (
    date_trunc('month', scheduled_on::timestamp)::date
      + LEAST(EXTRACT(DAY FROM first_on), EXTRACT(DAY FROM date_trunc('month', scheduled_on::timestamp) + interval '1 month - 1 day'))::integer - 1
  ) AS anchor_day, ((EXTRACT(YEAR FROM scheduled_on) - EXTRACT(YEAR FROM first_on)) * 12
    + EXTRACT(MONTH FROM scheduled_on) - EXTRACT(MONTH FROM first_on))::integer AS months_since) AS month;
$$;
