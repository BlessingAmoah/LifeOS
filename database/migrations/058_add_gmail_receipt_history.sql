ALTER TABLE gmail_receipt_connections
    ADD COLUMN full_history BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN scan_after BIGINT,
    ADD COLUMN scan_before BIGINT,
    ADD COLUMN scan_page_token TEXT;

ALTER TABLE gmail_receipt_processed
    ADD COLUMN history_checked BOOLEAN NOT NULL DEFAULT FALSE;
