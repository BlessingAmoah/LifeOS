ALTER TABLE financial_accounts ADD COLUMN payment_reminder_amount NUMERIC(18, 2)
    CHECK (payment_reminder_amount > 0 AND payment_due_date IS NOT NULL
        OR payment_reminder_amount IS NULL);

ALTER TABLE finance_receipt_drafts ADD COLUMN reminder_added_at TIMESTAMPTZ;
