CREATE OR REPLACE FUNCTION finance_builtin_categories(kind text) RETURNS SETOF text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT unnest(CASE kind
    WHEN 'expense' THEN ARRAY['Housing & Utilities', 'Insurance', 'Transportation',
      'Groceries & Food Essentials', 'Grooming & Hygiene Essentials', 'Cleaning Supplies', 'Household Essentials',
      'Faith-Based Giving', 'Debt payments', 'Family', 'Fees & Charges', 'Health & Medication',
      'Dining & Entertainment', 'Car Maintainance', 'Shopping', 'Personal care', 'Travel', 'Miscellaneous']
    WHEN 'income' THEN ARRAY['Salary', 'Bonus', 'Relocation', 'RSU', 'Interest', 'Others']
    WHEN 'savings' THEN ARRAY['Emergency Fund', 'Apartment Fund', 'Annual Vacation', 'Car Fund', 'Credit Card',
      'Entertainment Fund', 'Weekly Savings', 'Rent Fund', 'Land Fund', 'Health Savings Account (HSA)']
    WHEN 'investment' THEN ARRAY['S&P 500', '401(k)', '10-year', 'VTI', 'Bond', 'Life insurance', 'ESPP', 'onepay']
    ELSE ARRAY[]::text[] END)
$$;

CREATE OR REPLACE FUNCTION finance_category_alias_key(kind text, label text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE
    WHEN kind = 'savings' AND key IN ('hsa', 'health savings account') THEN 'health savings account (hsa)'
    WHEN kind = 'expense' THEN CASE
      WHEN key IN ('rent', 'utilities', 'housing and utilities', 'housing & utilities', 'housing&utilities', 'rent & utilities',
        'rent and utilities', 'housing utilities', 'electricity', 'water bill', 'gas bill', 'internet',
        'electric bill', 'utility bill', 'utility bills', 'utilities & internet', 'utilities and internet') THEN 'housing & utilities'
      WHEN key IN ('debt payment', 'loan payment', 'credit card payment') THEN 'debt payments'
      WHEN key IN ('car maintenance', 'vehicle maintenance') THEN 'car maintainance'
      WHEN key = 'family support' THEN 'family'
      ELSE key END
    ELSE key END
  FROM (SELECT finance_category_key(label) AS key) normalized
$$;
