ALTER TABLE planner_tasks
    ADD COLUMN life_area TEXT CHECK (life_area IN (
        'christian_life', 'career', 'finance', 'personal_development', 'immigration', 'health',
        'identity', 'hobbies', 'relationships', 'service', 'life_systems'
    )),
    ADD COLUMN goal_year INTEGER CHECK (goal_year BETWEEN 1900 AND 9998),
    ADD COLUMN annual_target TEXT CHECK (char_length(annual_target) <= 200),
    ADD CONSTRAINT planner_tasks_goal_plan_resolution
        CHECK ((life_area IS NULL AND goal_year IS NULL AND annual_target IS NULL) OR period = 'resolution');

CREATE TABLE planner_goal_milestones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id UUID NOT NULL REFERENCES planner_tasks(id) ON DELETE CASCADE,
    quarter SMALLINT NOT NULL CHECK (quarter BETWEEN 1 AND 4),
    title VARCHAR(200) NOT NULL CHECK (btrim(title) <> ''),
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'partial', 'completed', 'not_completed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (task_id, quarter)
);

CREATE INDEX planner_goal_milestones_owner_idx ON planner_goal_milestones (user_id, task_id);

ALTER TABLE IF EXISTS evidence_of_grace
    DROP CONSTRAINT IF EXISTS evidence_of_grace_pillar_check,
    ADD CONSTRAINT evidence_of_grace_pillar_check CHECK (pillar IN (
        'identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth',
        'hobbies', 'relationships', 'service', 'life_systems'
    ));
