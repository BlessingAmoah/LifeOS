ALTER TABLE planner_tasks ADD COLUMN goal_status TEXT
    CHECK (goal_status IN ('partial', 'not_completed'));
ALTER TABLE planner_tasks ADD CONSTRAINT planner_tasks_goal_status_open_resolution
    CHECK (goal_status IS NULL OR (period = 'resolution' AND completed_at IS NULL));

CREATE TABLE promotion_plans (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    current_level VARCHAR(60) NOT NULL DEFAULT '',
    target_level VARCHAR(60) NOT NULL DEFAULT '',
    target_date DATE,
    evidence_since DATE,
    notes VARCHAR(2000) NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE promotion_competencies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL CHECK (btrim(name) <> ''),
    rating TEXT NOT NULL DEFAULT 'not_started'
        CHECK (rating IN ('not_started', 'developing', 'meeting', 'exceeding')),
    evidence VARCHAR(4000) NOT NULL DEFAULT '',
    next_step VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX promotion_competencies_owner_name ON promotion_competencies (user_id, lower(name));

CREATE TABLE compensation_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cycle VARCHAR(60) NOT NULL CHECK (btrim(cycle) <> ''),
    effective_date DATE NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
    level VARCHAR(60) NOT NULL DEFAULT '',
    base_salary NUMERIC(14, 2) CHECK (base_salary >= 0),
    merit_increase_percent NUMERIC(6, 2) CHECK (merit_increase_percent BETWEEN -100 AND 1000),
    cash_reward NUMERIC(14, 2) CHECK (cash_reward >= 0),
    stock_reward NUMERIC(14, 2) CHECK (stock_reward >= 0),
    reward_rating VARCHAR(60) NOT NULL DEFAULT '',
    notes VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX compensation_records_owner_date ON compensation_records (user_id, effective_date DESC);
