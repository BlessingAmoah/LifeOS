CREATE TABLE prayer_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL CHECK (btrim(title) <> ''),
    for_whom VARCHAR(200) NOT NULL DEFAULT '',
    scripture VARCHAR(200) NOT NULL DEFAULT '',
    notes VARCHAR(4000) NOT NULL DEFAULT '',
    started_on DATE NOT NULL DEFAULT CURRENT_DATE,
    answered_on DATE,
    answer VARCHAR(4000) NOT NULL DEFAULT '',
    testimony_entry_id INTEGER REFERENCES evidence_of_grace(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT prayer_requests_answer_needs_date CHECK (answered_on IS NOT NULL OR answer = ''),
    CONSTRAINT prayer_requests_testimony_needs_answer CHECK (testimony_entry_id IS NULL OR answered_on IS NOT NULL)
);

CREATE INDEX prayer_requests_owner_answered ON prayer_requests (user_id, answered_on);
CREATE INDEX prayer_requests_testimony ON prayer_requests (testimony_entry_id) WHERE testimony_entry_id IS NOT NULL;
