-- Keep the original import account even if a transaction is later recategorized or moved.
CREATE TABLE statement_bank_ids (
    user_id UUID NOT NULL,
    account_id UUID NOT NULL,
    currency CHAR(3) NOT NULL,
    bank_id_hash CHAR(64) NOT NULL,
    transaction_id UUID NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, account_id, bank_id_hash),
    FOREIGN KEY (user_id, account_id, currency)
        REFERENCES financial_accounts (user_id, id, currency) ON DELETE CASCADE
);
