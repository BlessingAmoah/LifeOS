ALTER TABLE budget_category_groups
  DROP CONSTRAINT budget_category_groups_spending_group_check,
  ADD CONSTRAINT budget_category_groups_spending_group_check
    CHECK (spending_group IN ('needs', 'wants', 'debt'));
