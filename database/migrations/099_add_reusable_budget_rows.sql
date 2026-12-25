ALTER TABLE budget_category_groups ADD COLUMN category_label text;

CREATE TABLE budget_workspace_rows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tracker text NOT NULL CHECK (tracker IN ('savings', 'investments', 'debt')),
  category text NOT NULL CHECK (length(btrim(category)) BETWEEN 1 AND 100),
  account text NOT NULL CHECK (length(account) <= 100)
);
CREATE UNIQUE INDEX budget_workspace_row_identity
  ON budget_workspace_rows (user_id, tracker, lower(category), lower(account));

INSERT INTO budget_workspace_rows (user_id, tracker, category, account)
SELECT user_id, tracker, category, account FROM budget_workspace_entries
WHERE tracker IN ('savings', 'investments', 'debt')
ORDER BY entry_on DESC, id
ON CONFLICT DO NOTHING;

INSERT INTO budget_workspace_cells (column_id, row_key, value)
SELECT DISTINCT ON (v.column_id, substr(v.row_key, 17))
  v.column_id, 'tracker:' || substr(v.row_key, 17), v.value
FROM budget_workspace_cells v JOIN budget_workspace_columns c ON c.id = v.column_id
WHERE c.scope IN ('savings', 'investments') AND v.row_key ~ '^[A-Z]{3}:annual:[0-9]{4}:'
ORDER BY v.column_id, substr(v.row_key, 17), substr(v.row_key, 12, 4) DESC, v.row_key
ON CONFLICT DO NOTHING;
