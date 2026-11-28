ALTER TABLE financial_accounts
    ADD COLUMN net_worth_source TEXT,
    ADD CONSTRAINT financial_accounts_net_worth_source_check CHECK (
        net_worth_source IS NULL OR (
            account_type = 'investment' AND net_worth_source IN ('balance', 'holdings', 'cash_and_holdings')
        )
    );

ALTER TABLE investments ADD COLUMN net_worth_standalone BOOLEAN;

CREATE TABLE live_net_worth_snapshots (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    snapshot_date DATE NOT NULL,
    report JSONB NOT NULL,
    PRIMARY KEY (user_id, snapshot_date)
);

CREATE FUNCTION set_investment_automatic_pricing() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.automatic_pricing := COALESCE(
        NEW.currency = 'USD' AND NEW.type IN ('stock', 'etf')
        AND UPPER(BTRIM(NEW.symbol)) ~ '^[A-Z][A-Z0-9]{0,14}([.-][A-Z0-9]{1,5})?$',
        FALSE
    );
    IF NEW.automatic_pricing THEN
        NEW.symbol := UPPER(BTRIM(NEW.symbol));
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER set_investment_automatic_pricing
    BEFORE INSERT OR UPDATE OF type, currency, symbol, automatic_pricing ON investments
    FOR EACH ROW EXECUTE FUNCTION set_investment_automatic_pricing();

UPDATE investments
SET automatic_pricing = TRUE
WHERE NOT automatic_pricing AND currency = 'USD' AND type IN ('stock', 'etf')
  AND UPPER(BTRIM(symbol)) ~ '^[A-Z][A-Z0-9]{0,14}([.-][A-Z0-9]{1,5})?$';
