ALTER TABLE financial_accounts
    ADD COLUMN contribution_amount NUMERIC(18, 2),
    ADD COLUMN contribution_frequency VARCHAR(10),
    ADD COLUMN contribution_due_date DATE,
    ADD COLUMN contribution_anchor_day SMALLINT,
    ADD CONSTRAINT financial_accounts_contribution_check CHECK (
        num_nonnulls(contribution_amount, contribution_frequency, contribution_due_date, contribution_anchor_day) = 0 OR
        (num_nonnulls(contribution_amount, contribution_frequency, contribution_due_date, contribution_anchor_day) = 4
            AND account_type IN ('savings', 'investment') AND contribution_amount > 0
            AND contribution_frequency IN ('weekly', 'biweekly', 'monthly') AND contribution_anchor_day BETWEEN 1 AND 31)
    );
