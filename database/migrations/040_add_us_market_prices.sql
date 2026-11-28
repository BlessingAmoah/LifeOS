ALTER TABLE investments
    ADD COLUMN automatic_pricing BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT investments_automatic_pricing_check CHECK (
        NOT automatic_pricing OR (
            currency = 'USD' AND type IN ('stock', 'etf')
            AND symbol IS NOT NULL AND symbol ~ '^[A-Z][A-Z0-9]{0,14}([.-][A-Z0-9]{1,5})?$'
        )
    );

CREATE INDEX investments_automatic_symbols_idx ON investments (symbol) WHERE automatic_pricing;

CREATE TABLE us_market_sessions (
    session_date DATE PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('pending', 'published', 'closed')),
    attempted_at TIMESTAMPTZ
);

CREATE TABLE us_market_closes (
    symbol TEXT NOT NULL,
    session_date DATE NOT NULL REFERENCES us_market_sessions (session_date) ON DELETE CASCADE,
    close NUMERIC CHECK (close IS NULL OR (close > 0 AND close < 10000000000)),
    PRIMARY KEY (symbol, session_date)
);
