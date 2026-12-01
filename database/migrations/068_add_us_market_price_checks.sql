CREATE TABLE us_market_price_checks (
    session_date DATE PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('checking', 'finished', 'provider_error'))
);
