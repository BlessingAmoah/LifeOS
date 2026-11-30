ALTER TABLE financial_accounts
    ADD COLUMN payment_reminders_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN payment_reminder_dismissed_on DATE,
    ADD CONSTRAINT financial_accounts_payment_reminder_check CHECK (
        (NOT payment_reminders_enabled OR account_type = 'credit_card') AND
        (payment_reminder_dismissed_on IS NULL OR
            (account_type = 'credit_card' AND payment_due_date IS NOT NULL AND payment_reminder_dismissed_on = payment_due_date))
    );
