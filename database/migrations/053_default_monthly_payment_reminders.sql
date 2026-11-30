UPDATE financial_accounts
SET payment_repeat_day = EXTRACT(DAY FROM payment_due_date),
    payment_due_date = CASE
        WHEN payment_reminder_paid_for = payment_due_date OR payment_reminder_dismissed_on = payment_due_date
        THEN (payment_due_date + INTERVAL '1 month')::date
        ELSE payment_due_date
    END,
    payment_reminder_paid_for = NULL,
    payment_reminder_dismissed_on = NULL
WHERE account_type IN ('credit_card', 'loan')
    AND payment_due_date IS NOT NULL AND payment_repeat_day IS NULL;
