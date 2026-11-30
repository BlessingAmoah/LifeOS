ALTER TABLE financial_accounts
    ADD COLUMN payment_repeat_day SMALLINT,
    ADD CONSTRAINT financial_accounts_payment_repeat_check CHECK (
        payment_repeat_day IS NULL OR
        (account_type IN ('credit_card', 'loan') AND payment_due_date IS NOT NULL AND payment_repeat_day BETWEEN 1 AND 31)
    );
