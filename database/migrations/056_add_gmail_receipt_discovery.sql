ALTER TABLE gmail_receipt_connections
    ALTER COLUMN label_id DROP NOT NULL,
    ADD COLUMN discovery_enabled_at TIMESTAMPTZ;

ALTER TABLE gmail_receipt_processed
    ADD COLUMN discovery_only BOOLEAN NOT NULL DEFAULT FALSE;
