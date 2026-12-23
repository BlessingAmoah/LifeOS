ALTER TABLE budget_plans
    DROP CONSTRAINT budget_plans_period_check,
    DROP CONSTRAINT budget_plans_check;

ALTER TABLE budget_plans
    ALTER COLUMN period TYPE VARCHAR(9),
    ADD CONSTRAINT budget_plans_period_check CHECK (period IN ('weekly', 'monthly', 'quarterly', 'yearly')),
    ADD CONSTRAINT budget_plans_start_check CHECK (
        (period = 'weekly' AND EXTRACT(ISODOW FROM period_start) = 1)
        OR (period = 'monthly' AND EXTRACT(DAY FROM period_start) = 1)
        OR (period = 'quarterly' AND period_start = DATE_TRUNC('quarter', period_start::timestamp)::date)
        OR (period = 'yearly' AND period_start = DATE_TRUNC('year', period_start::timestamp)::date)
    );
