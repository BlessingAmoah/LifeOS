-- Savings goals with a linked account or Budget savings category always update automatically.
-- Goals switched on here keep today's saved amount and count contributions from today.
UPDATE savings_goals
SET auto_progress = true, progress_from = CURRENT_DATE, progress_start_amount = current_amount
WHERE NOT auto_progress AND (linked_account_id IS NOT NULL OR progress_budget_category IS NOT NULL);
