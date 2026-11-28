CREATE TABLE statement_import_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL,
    currency CHAR(3) NOT NULL,
    file_sha256 CHAR(64) NOT NULL,
    report JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, id),
    UNIQUE (user_id, account_id, file_sha256),
    FOREIGN KEY (user_id, account_id, currency)
        REFERENCES financial_accounts (user_id, id, currency)
);

ALTER TABLE transactions
    ADD COLUMN statement_import_batch_id UUID,
    ADD COLUMN statement_row_line INTEGER,
    ADD CONSTRAINT transactions_statement_batch_fk FOREIGN KEY (user_id, statement_import_batch_id)
        REFERENCES statement_import_batches (user_id, id),
    ADD CONSTRAINT transactions_statement_row_check CHECK (
        (statement_import_batch_id IS NULL AND statement_row_line IS NULL)
        OR (statement_import_batch_id IS NOT NULL AND statement_row_line IS NOT NULL AND statement_row_line >= 2)
    ),
    ADD CONSTRAINT transactions_statement_row_key UNIQUE (statement_import_batch_id, statement_row_line);
