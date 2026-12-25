CREATE TABLE budget_workspace_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  categories text[] NOT NULL CHECK (cardinality(categories) BETWEEN 1 AND 50)
);
CREATE UNIQUE INDEX budget_workspace_view_name ON budget_workspace_views (user_id, lower(name));

CREATE TABLE budget_workspace_columns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40)
);
CREATE UNIQUE INDEX budget_workspace_column_name ON budget_workspace_columns (user_id, scope, lower(name));

CREATE TABLE budget_workspace_cells (
  column_id uuid NOT NULL REFERENCES budget_workspace_columns(id) ON DELETE CASCADE,
  row_key text NOT NULL CHECK (length(row_key) BETWEEN 1 AND 240),
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 300),
  PRIMARY KEY (column_id, row_key)
);

CREATE TABLE budget_workspace_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tracker text NOT NULL CHECK (tracker IN ('savings', 'investments', 'debt', 'tithe')),
  kind text NOT NULL CHECK (kind IN ('contribution', 'withdrawal', 'target', 'payment')),
  period text CHECK (period IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  entry_on date NOT NULL,
  currency text NOT NULL,
  category text NOT NULL CHECK (length(btrim(category)) BETWEEN 1 AND 100),
  account text NOT NULL DEFAULT '' CHECK (length(account) <= 100),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  balance numeric(12, 2) CHECK (balance >= 0),
  paid boolean NOT NULL DEFAULT true,
  CHECK ((kind = 'target') = (period IS NOT NULL)),
  CHECK ((tracker IN ('savings', 'investments') AND kind IN ('contribution', 'withdrawal', 'target'))
    OR (tracker IN ('debt', 'tithe') AND kind = 'payment')),
  CHECK (tracker = 'debt' OR balance IS NULL),
  CHECK (tracker = 'tithe' OR paid)
);
CREATE INDEX budget_workspace_entries_scope ON budget_workspace_entries (user_id, tracker, currency, entry_on);
CREATE UNIQUE INDEX budget_workspace_target ON budget_workspace_entries
  (user_id, tracker, currency, period, entry_on, lower(category), lower(account)) WHERE kind = 'target';
