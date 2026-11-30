ALTER TABLE financial_accounts
    DROP CONSTRAINT financial_accounts_credit_card_details_check,
    DROP CONSTRAINT financial_accounts_payment_reminder_check,
    DROP CONSTRAINT financial_accounts_payment_reminder_paid_check,
    ADD CONSTRAINT financial_accounts_credit_card_details_check CHECK (
        account_type = 'credit_card' OR num_nonnulls(
            credit_limit, apr, statement_balance, minimum_payment, autopay_enabled, card_details_updated_at
        ) = 0
    ),
    ADD CONSTRAINT financial_accounts_payment_due_date_check CHECK (
        payment_due_date IS NULL OR account_type IN ('credit_card', 'loan')
    ),
    ADD CONSTRAINT financial_accounts_payment_reminder_check CHECK (
        (NOT payment_reminders_enabled OR account_type = 'credit_card') AND
        (payment_reminder_dismissed_on IS NULL OR
            (payment_due_date IS NOT NULL AND payment_reminder_dismissed_on = payment_due_date))
    ),
    ADD CONSTRAINT financial_accounts_payment_reminder_paid_check CHECK (
        payment_reminder_paid_for IS NULL OR
        (payment_due_date IS NOT NULL AND payment_reminder_paid_for = payment_due_date)
    );
