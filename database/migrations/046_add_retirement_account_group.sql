ALTER TABLE financial_accounts
    ADD COLUMN is_retirement BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT financial_accounts_retirement_type_check
        CHECK (NOT is_retirement OR account_type = 'investment');
