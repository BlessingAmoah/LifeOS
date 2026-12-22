CREATE TABLE manual_financial_reviews (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period VARCHAR(9) NOT NULL CHECK (period IN ('weekly', 'monthly', 'quarterly', 'yearly')),
    period_start DATE NOT NULL,
    currency VARCHAR(3) NOT NULL,
    entries JSONB NOT NULL CHECK (jsonb_typeof(entries) = 'array'),
    notes TEXT NOT NULL CHECK (length(notes) <= 5000),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, period, period_start, currency)
);
