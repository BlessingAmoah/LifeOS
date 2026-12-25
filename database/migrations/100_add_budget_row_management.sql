CREATE TABLE budget_workspace_hidden_rows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  row_key text NOT NULL CHECK (length(row_key) BETWEEN 1 AND 240),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 210),
  PRIMARY KEY (user_id, scope, row_key)
);

CREATE TABLE budget_category_renames (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_type text NOT NULL CHECK (entry_type IN ('income', 'expense')),
  original_key text NOT NULL CHECK (length(original_key) BETWEEN 1 AND 100),
  category text NOT NULL CHECK (length(category) BETWEEN 1 AND 100),
  category_key text GENERATED ALWAYS AS (lower(btrim(category))) STORED,
  PRIMARY KEY (user_id, entry_type, original_key),
  UNIQUE (user_id, entry_type, category_key)
);
