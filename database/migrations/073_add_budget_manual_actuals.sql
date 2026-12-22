CREATE TABLE budget_manual_actuals (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    period VARCHAR(7) NOT NULL CHECK (period IN ('weekly', 'monthly')),
    period_start DATE NOT NULL CHECK (
        (period = 'weekly' AND EXTRACT(ISODOW FROM period_start) = 1)
        OR (period = 'monthly' AND EXTRACT(DAY FROM period_start) = 1)
    ),
    currency VARCHAR(3) NOT NULL,
    entry_type VARCHAR(7) NOT NULL CHECK (entry_type IN ('income', 'expense')),
    category VARCHAR(100) NOT NULL CHECK (BTRIM(category) <> ''),
    category_key TEXT GENERATED ALWAYS AS (LOWER(BTRIM(category))) STORED,
    amount NUMERIC(18, 2) NOT NULL CHECK (amount >= 0),
    PRIMARY KEY (user_id, period, currency, period_start, entry_type, category_key)
);
