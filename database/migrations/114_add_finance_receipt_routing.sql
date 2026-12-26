CREATE TABLE finance_receipt_routing_rules (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  routing_key text NOT NULL CHECK (routing_key ~ '^[a-f0-9]{64}$'),
  label varchar(200) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bill', 'expense', 'scheduled_payment', 'scheduled_transfer')),
  category_kind text CHECK (category_kind IN ('expense', 'savings', 'investment')),
  category varchar(100),
  frequency text NOT NULL CHECK (frequency IN ('once', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, routing_key),
  CHECK ((category_kind IS NULL) = (category IS NULL)),
  CHECK (kind <> 'expense' OR frequency = 'once')
);

CREATE TABLE finance_payment_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('bill', 'scheduled_payment', 'scheduled_transfer')),
  label varchar(200) NOT NULL,
  category_kind text CHECK (category_kind IN ('expense', 'savings', 'investment')),
  category varchar(100),
  amount numeric(12,2) CHECK (amount > 0),
  currency char(3) CHECK (currency IN ('USD', 'GHS', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'JPY')),
  due_on date NOT NULL,
  anchor_day smallint NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
  frequency text NOT NULL CHECK (frequency IN ('once', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
  routing_key text,
  last_completed_on date,
  completed_at timestamptz,
  archived_at timestamptz,
  UNIQUE (user_id, id),
  CHECK ((category_kind IS NULL) = (category IS NULL)),
  CHECK (amount IS NULL OR currency IS NOT NULL)
);

CREATE INDEX finance_payment_schedules_active_idx
  ON finance_payment_schedules (user_id, kind, due_on) WHERE archived_at IS NULL AND completed_at IS NULL;

ALTER TABLE finance_receipt_drafts
  ADD COLUMN routing_key text,
  ADD COLUMN review_kind text CHECK (review_kind IN ('bill', 'expense', 'scheduled_payment', 'scheduled_transfer')),
  ADD COLUMN review_category_kind text CHECK (review_category_kind IN ('expense', 'savings', 'investment')),
  ADD COLUMN review_category varchar(100),
  ADD COLUMN review_frequency text NOT NULL DEFAULT 'once'
    CHECK (review_frequency IN ('once', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
  ADD COLUMN schedule_id uuid,
  ADD CONSTRAINT finance_receipt_drafts_schedule_fk FOREIGN KEY (user_id, schedule_id)
    REFERENCES finance_payment_schedules (user_id, id) ON DELETE SET NULL (schedule_id),
  ADD CONSTRAINT finance_receipt_drafts_category_pair CHECK ((review_category_kind IS NULL) = (review_category IS NULL));
