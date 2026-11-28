ALTER TABLE financial_accounts
    ADD CONSTRAINT financial_accounts_owner_currency_type_key UNIQUE (user_id, id, currency, account_type);

ALTER TABLE investments
    ALTER COLUMN purchase_price DROP NOT NULL,
    ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
    ADD COLUMN financial_account_id UUID,
    ADD COLUMN valuation_date DATE,
    ADD COLUMN linked_account_type VARCHAR(20) GENERATED ALWAYS AS ('investment') STORED,
    ADD CONSTRAINT investments_account_fk FOREIGN KEY (user_id, financial_account_id, currency, linked_account_type)
        REFERENCES financial_accounts (user_id, id, currency, account_type),
    ADD CONSTRAINT investments_valuation_shape_check CHECK (valuation_date IS NULL OR current_price IS NOT NULL);

CREATE INDEX investments_financial_account_idx ON investments (user_id, financial_account_id)
    WHERE financial_account_id IS NOT NULL;
