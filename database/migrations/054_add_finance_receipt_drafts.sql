CREATE TABLE finance_receipt_drafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fingerprint CHAR(64) NOT NULL,
    merchant VARCHAR(200),
    amount NUMERIC(12, 2) CHECK (amount > 0),
    currency CHAR(3) CHECK (currency IN ('USD', 'GHS', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'JPY')),
    receipt_date DATE,
    transaction_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, fingerprint),
    FOREIGN KEY (user_id, transaction_id) REFERENCES transactions(user_id, id)
        ON DELETE SET NULL (transaction_id)
);

CREATE INDEX finance_receipt_drafts_transaction_idx
    ON finance_receipt_drafts (user_id, transaction_id) WHERE transaction_id IS NOT NULL;
