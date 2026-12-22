CREATE TABLE paystub_deposit_links (
    paystub_id UUID NOT NULL REFERENCES paystub_imports(id) ON DELETE CASCADE,
    deposit_index INTEGER NOT NULL CHECK (deposit_index >= 0),
    transaction_id UUID NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
    PRIMARY KEY (paystub_id, deposit_index)
);
