-- Quarterly milestones for goals kept in other workspaces (Finance, Employment, Health).
-- Planner goals keep theirs in planner_goal_milestones. Exactly one source column is set,
-- so deleting the source goal deletes its milestones.
CREATE TABLE goal_milestones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    savings_goal_id UUID REFERENCES savings_goals(id) ON DELETE CASCADE,
    financial_plan_id UUID REFERENCES financial_plans(id) ON DELETE CASCADE,
    career_goal_id UUID REFERENCES career_goals(id) ON DELETE CASCADE,
    health_goal_id UUID REFERENCES health_goals(id) ON DELETE CASCADE,
    goal_id UUID GENERATED ALWAYS AS (COALESCE(savings_goal_id, financial_plan_id, career_goal_id, health_goal_id)) STORED,
    year INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 9998),
    quarter SMALLINT NOT NULL CHECK (quarter BETWEEN 1 AND 4),
    title VARCHAR(200) NOT NULL CHECK (btrim(title) <> ''),
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'partial', 'completed', 'not_completed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (num_nonnulls(savings_goal_id, financial_plan_id, career_goal_id, health_goal_id) = 1),
    UNIQUE (goal_id, year, quarter)
);

CREATE INDEX goal_milestones_owner_year_idx ON goal_milestones (user_id, year);
