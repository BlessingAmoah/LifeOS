ALTER TABLE savings_goals
    ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD'
        CHECK (currency IN ('USD', 'GHS', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'JPY')),
    ADD CONSTRAINT savings_goals_owner_currency_key UNIQUE (user_id, id, currency);

CREATE TABLE savings_goal_allocations (
    user_id UUID NOT NULL,
    goal_id UUID NOT NULL,
    account_id UUID NOT NULL,
    currency CHAR(3) NOT NULL,
    amount NUMERIC(18, 2) NOT NULL CHECK (amount > 0 AND amount < 10000000000000000),
    PRIMARY KEY (user_id, goal_id, account_id),
    FOREIGN KEY (user_id, goal_id, currency)
        REFERENCES savings_goals (user_id, id, currency) ON DELETE CASCADE,
    FOREIGN KEY (user_id, account_id, currency)
        REFERENCES financial_accounts (user_id, id, currency) ON DELETE CASCADE
);

CREATE INDEX savings_goal_allocations_account_idx ON savings_goal_allocations (user_id, account_id);
