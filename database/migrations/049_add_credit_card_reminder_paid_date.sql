ALTER TABLE financial_accounts
    ADD COLUMN payment_reminder_paid_for DATE,
    ADD CONSTRAINT financial_accounts_payment_reminder_paid_check CHECK (
        payment_reminder_paid_for IS NULL OR
        (account_type = 'credit_card' AND payment_due_date IS NOT NULL AND payment_reminder_paid_for = payment_due_date)
    );
