ALTER TABLE financial_accounts
    ADD COLUMN credit_limit NUMERIC(18, 2) CHECK (credit_limit > 0),
    ADD COLUMN apr NUMERIC(5, 2) CHECK (apr >= 0),
    ADD COLUMN statement_balance NUMERIC(18, 2),
    ADD COLUMN minimum_payment NUMERIC(18, 2) CHECK (minimum_payment >= 0),
    ADD COLUMN payment_due_date DATE,
    ADD COLUMN autopay_enabled BOOLEAN,
    ADD COLUMN card_details_updated_at TIMESTAMPTZ,
    ADD CONSTRAINT financial_accounts_credit_card_details_check CHECK (
        account_type = 'credit_card' OR num_nonnulls(
            credit_limit, apr, statement_balance, minimum_payment, payment_due_date,
            autopay_enabled, card_details_updated_at
        ) = 0
    );
