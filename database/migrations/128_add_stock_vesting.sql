-- Vesting schedules: review stock awards vest from the record's effective date; one-off grants (e.g. sign-on) have their own schedule.
ALTER TABLE compensation_records
    ADD COLUMN stock_first_vest_months SMALLINT NOT NULL DEFAULT 6 CHECK (stock_first_vest_months BETWEEN 0 AND 120),
    ADD COLUMN stock_vest_every_months SMALLINT NOT NULL DEFAULT 6 CHECK (stock_vest_every_months BETWEEN 1 AND 60),
    ADD COLUMN stock_vest_count SMALLINT NOT NULL DEFAULT 8 CHECK (stock_vest_count BETWEEN 1 AND 60);

CREATE TABLE stock_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    grant_type VARCHAR(20) NOT NULL DEFAULT 'sign_on'
        CHECK (grant_type IN ('sign_on', 'promotion', 'refresh', 'retention', 'other')),
    granted_on DATE NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
    amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
    first_vest_months SMALLINT NOT NULL DEFAULT 6 CHECK (first_vest_months BETWEEN 0 AND 120),
    vest_every_months SMALLINT NOT NULL DEFAULT 12 CHECK (vest_every_months BETWEEN 1 AND 60),
    vest_count SMALLINT NOT NULL DEFAULT 4 CHECK (vest_count BETWEEN 1 AND 60),
    notes VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX stock_grants_owner_date ON stock_grants (user_id, granted_on DESC);
