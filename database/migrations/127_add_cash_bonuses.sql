-- One-off cash bonuses (sign-on, spot, referral, retention) received outside a review cycle.
CREATE TABLE cash_bonuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bonus_type VARCHAR(20) NOT NULL DEFAULT 'other'
        CHECK (bonus_type IN ('sign_on', 'spot', 'referral', 'retention', 'performance', 'other')),
    received_on DATE NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
    amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
    notes VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX cash_bonuses_owner_date ON cash_bonuses (user_id, received_on DESC);
