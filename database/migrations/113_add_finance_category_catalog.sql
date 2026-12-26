CREATE FUNCTION finance_category_key(label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT lower(btrim(regexp_replace(translate(label, chr(160) || chr(8239), '  '), '[[:space:]]+', ' ', 'g')))
$$;

CREATE FUNCTION finance_builtin_categories(kind text) RETURNS SETOF text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT unnest(CASE kind
    WHEN 'expense' THEN ARRAY['Housing & Utilities', 'Insurance', 'Transportation',
      'Groceries & Food Essentials', 'Grooming & Hygiene Essentials', 'Cleaning Supplies', 'Household Essentials',
      'Faith-Based Giving', 'Debt payments', 'Family', 'Fees & Charges', 'Health & Medication',
      'Dining & Entertainment', 'Car Maintainance', 'Shopping', 'Personal care', 'Travel', 'Miscellaneous']
    WHEN 'income' THEN ARRAY['Salary', 'Bonus', 'Relocation', 'RSU', 'Others']
    WHEN 'savings' THEN ARRAY['Emergency Fund', 'Apartment Fund', 'Annual Vacation', 'Car Fund', 'Credit Card',
      'Entertainment Fund', 'Weekly Savings', 'Rent Fund', 'Land Fund', 'Health Savings Account (HSA)']
    WHEN 'investment' THEN ARRAY['S&P 500', '401(k)', '10-year', 'VTI', 'Bond', 'Life insurance', 'ESPP', 'onepay']
    ELSE ARRAY[]::text[] END)
$$;

CREATE FUNCTION finance_category_alias_key(kind text, label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN kind = 'expense' THEN CASE
    WHEN key IN ('rent', 'utilities', 'housing and utilities', 'housing & utilities', 'housing&utilities', 'rent & utilities',
      'rent and utilities', 'housing utilities', 'electricity', 'water bill', 'gas bill', 'internet',
      'electric bill', 'utility bill', 'utility bills', 'utilities & internet', 'utilities and internet') THEN 'housing & utilities'
    WHEN key IN ('debt payment', 'loan payment', 'credit card payment') THEN 'debt payments'
    WHEN key IN ('car maintenance', 'vehicle maintenance') THEN 'car maintainance'
    WHEN key = 'family support' THEN 'family'
    ELSE key END ELSE key END
  FROM (SELECT finance_category_key(label) AS key) normalized
$$;

CREATE FUNCTION finance_category_label(kind text, label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT COALESCE(
    (SELECT name FROM finance_builtin_categories(kind) AS categories(name)
      WHERE finance_category_key(name) = finance_category_alias_key(kind, label)),
    btrim(regexp_replace(label, '[[:space:]]+', ' ', 'g')))
$$;

CREATE TABLE finance_custom_categories (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('expense', 'income', 'savings', 'investment')),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 100),
  category_key text GENERATED ALWAYS AS (finance_category_key(label)) STORED,
  PRIMARY KEY (user_id, kind, category_key)
);

ALTER TABLE transactions
  ADD COLUMN allocation_kind text,
  ADD CONSTRAINT transactions_allocation_kind_check CHECK (
    allocation_kind IS NULL OR (allocation_kind IN ('savings', 'investment') AND type = 'expense' AND refund_of_id IS NULL)),
  ADD COLUMN report_duplicate_of_id uuid,
  ADD CONSTRAINT transactions_report_duplicate_owner_fk FOREIGN KEY (user_id, report_duplicate_of_id)
    REFERENCES transactions (user_id, id) ON DELETE SET NULL (report_duplicate_of_id),
  ADD CONSTRAINT transactions_report_duplicate_check CHECK (
    report_duplicate_of_id IS NULL OR (report_duplicate_of_id <> id AND type IN ('income', 'expense')
      AND allocation_kind IS NULL AND refund_of_id IS NULL));
CREATE INDEX transactions_report_duplicate_of_idx ON transactions (report_duplicate_of_id)
  WHERE report_duplicate_of_id IS NOT NULL;
