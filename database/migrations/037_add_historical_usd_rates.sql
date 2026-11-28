CREATE TABLE historical_usd_rates (
    rate_date DATE PRIMARY KEY,
    effective_at TIMESTAMPTZ NOT NULL,
    units_per_usd JSONB NOT NULL CHECK (jsonb_typeof(units_per_usd) = 'object'),
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((effective_at AT TIME ZONE 'UTC')::date = rate_date)
);
