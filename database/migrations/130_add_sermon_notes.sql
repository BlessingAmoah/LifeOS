CREATE TABLE sermon_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL CHECK (btrim(title) <> ''),
    preached_on DATE NOT NULL DEFAULT CURRENT_DATE,
    preacher VARCHAR(200) NOT NULL DEFAULT '',
    scripture VARCHAR(200) NOT NULL DEFAULT '',
    series VARCHAR(200) NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX sermon_notes_owner_date_idx ON sermon_notes (user_id, preached_on DESC, created_at DESC);
