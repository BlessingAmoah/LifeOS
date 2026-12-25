CREATE TABLE budget_spending_groups (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_key text NOT NULL CHECK (group_key ~ '^custom:[0-9a-f-]{36}$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60 AND label = btrim(label)),
  PRIMARY KEY (user_id, group_key)
);

CREATE UNIQUE INDEX budget_spending_groups_name_idx ON budget_spending_groups (user_id, lower(label));

ALTER TABLE budget_category_groups
  DROP CONSTRAINT budget_category_groups_spending_group_check,
  ALTER COLUMN spending_group TYPE text;

ALTER TABLE budget_category_groups
  ADD CONSTRAINT budget_category_groups_spending_group_check CHECK (
    spending_group IN ('needs', 'wants', 'savings', 'investments', 'family', 'debt', 'tithe', 'car')
    OR spending_group ~ '^custom:[0-9a-f-]{36}$'
  ),
  ADD COLUMN custom_spending_group text GENERATED ALWAYS AS (
    CASE WHEN spending_group LIKE 'custom:%' THEN spending_group END
  ) STORED,
  ADD CONSTRAINT budget_category_groups_custom_fk FOREIGN KEY (user_id, custom_spending_group)
    REFERENCES budget_spending_groups (user_id, group_key) ON DELETE CASCADE;
