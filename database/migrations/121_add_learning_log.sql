CREATE TABLE learning_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entry_type TEXT NOT NULL CHECK (entry_type IN ('book', 'course', 'lesson')),
    title VARCHAR(200) NOT NULL CHECK (btrim(title) <> ''),
    source VARCHAR(200) NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done')),
    progress VARCHAR(60) NOT NULL DEFAULT '',
    key_lesson VARCHAR(4000) NOT NULL DEFAULT '',
    application VARCHAR(4000) NOT NULL DEFAULT '',
    applied_on DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT learning_entries_applied_on_matches_application CHECK ((btrim(application) = '') = (applied_on IS NULL))
);

CREATE INDEX learning_entries_owner_created ON learning_entries (user_id, created_at DESC);
CREATE INDEX learning_entries_owner_applied ON learning_entries (user_id, applied_on) WHERE applied_on IS NOT NULL;
