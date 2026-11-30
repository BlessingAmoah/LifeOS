CREATE TABLE budget_category_groups (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_key VARCHAR(100) NOT NULL CHECK (category_key <> '' AND category_key = LOWER(BTRIM(category_key))),
    spending_group VARCHAR(5) NOT NULL CHECK (spending_group IN ('needs', 'wants')),
    PRIMARY KEY (user_id, category_key)
);
