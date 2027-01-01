-- Hobbies, Relationships, Service & giving, and Life systems become built-in Quarterly Audit pillars.
ALTER TABLE quarterly_audits DROP CONSTRAINT quarterly_audits_pillar_check;
ALTER TABLE quarterly_audits ADD CONSTRAINT quarterly_audits_pillar_check
    CHECK (pillar IN ('identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth',
        'hobbies', 'relationships', 'service', 'life_systems')
        OR pillar ~ '^custom-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$');
