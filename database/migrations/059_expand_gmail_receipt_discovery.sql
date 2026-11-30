ALTER TABLE finance_receipt_drafts ADD COLUMN gmail_kind TEXT
    CHECK (gmail_kind IN ('purchase', 'credit', 'transfer', 'scheduled_transfer', 'scheduled_payment', 'bill', 'payment'));

ALTER TABLE gmail_receipt_connections
    ADD COLUMN expanded_scan_pending BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE gmail_receipt_connections SET expanded_scan_pending = TRUE WHERE full_history;

ALTER TABLE gmail_receipt_processed
    ADD COLUMN expanded_checked BOOLEAN NOT NULL DEFAULT FALSE;
