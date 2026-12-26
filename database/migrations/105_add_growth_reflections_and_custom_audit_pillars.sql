CREATE TABLE growth_reflections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pillar VARCHAR(30) NOT NULL CHECK (pillar IN ('christian_life', 'personal_growth')),
    field VARCHAR(40) NOT NULL,
    body TEXT NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    version UUID NOT NULL DEFAULT gen_random_uuid(),
    legacy BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX growth_reflections_owner_idx ON growth_reflections (user_id, pillar, created_at DESC);

CREATE TABLE custom_audit_pillars (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL CHECK (length(btrim(name)) > 0),
    purpose VARCHAR(160) NOT NULL DEFAULT '',
    quarter VARCHAR(2) NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    year INTEGER NOT NULL CHECK (year BETWEEN 1900 AND 9998),
    carry_forward BOOLEAN NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX custom_audit_pillars_owner_idx ON custom_audit_pillars (user_id, year, quarter);

ALTER TABLE quarterly_audits DROP CONSTRAINT quarterly_audits_pillar_check;
ALTER TABLE quarterly_audits ADD CONSTRAINT quarterly_audits_pillar_check
    CHECK (pillar IN ('identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth')
        OR pillar ~ '^custom-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$');
