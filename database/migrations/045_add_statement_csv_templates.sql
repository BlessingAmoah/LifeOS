CREATE TABLE statement_csv_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    account_id UUID NOT NULL,
    currency CHAR(3) NOT NULL,
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
    header_signature CHAR(64) NOT NULL,
    mapping JSONB NOT NULL CHECK (jsonb_typeof(mapping) = 'object'),
    FOREIGN KEY (user_id, account_id, currency)
        REFERENCES financial_accounts (user_id, id, currency) ON DELETE CASCADE
);

CREATE UNIQUE INDEX statement_csv_templates_owner_name_idx
    ON statement_csv_templates (user_id, account_id, lower(name));
