ALTER TABLE budgets
    DROP CONSTRAINT budgets_period_check,
    ADD CONSTRAINT budgets_period_check CHECK (period IN ('weekly', 'monthly', 'quarterly', 'yearly'));
