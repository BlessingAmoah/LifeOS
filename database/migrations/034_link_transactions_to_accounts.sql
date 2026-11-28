ALTER TABLE financial_accounts
    ADD CONSTRAINT financial_accounts_owner_currency_key UNIQUE (user_id, id, currency);

ALTER TABLE transactions
    DROP CONSTRAINT transactions_type_check,
    ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD',
    ADD COLUMN financial_account_id UUID,
    ADD COLUMN destination_account_id UUID,
    ADD CONSTRAINT transactions_type_check CHECK (type IN ('income', 'expense', 'transfer')),
    ADD CONSTRAINT transactions_source_account_fk FOREIGN KEY (user_id, financial_account_id, currency)
        REFERENCES financial_accounts (user_id, id, currency),
    ADD CONSTRAINT transactions_destination_account_fk FOREIGN KEY (user_id, destination_account_id, currency)
        REFERENCES financial_accounts (user_id, id, currency),
    ADD CONSTRAINT transactions_account_shape_check CHECK (
        (type = 'transfer' AND financial_account_id IS NOT NULL AND destination_account_id IS NOT NULL
            AND financial_account_id <> destination_account_id AND account IS NULL
            AND category = 'Transfer' AND is_recurring IS FALSE AND frequency IS NULL AND payment_method IS NULL)
        OR
        (type IN ('income', 'expense') AND destination_account_id IS NULL
            AND (financial_account_id IS NOT NULL OR currency = 'USD'))
    );

CREATE INDEX transactions_source_account_idx ON transactions (user_id, financial_account_id)
    WHERE financial_account_id IS NOT NULL;
CREATE INDEX transactions_destination_account_idx ON transactions (user_id, destination_account_id)
    WHERE destination_account_id IS NOT NULL;
