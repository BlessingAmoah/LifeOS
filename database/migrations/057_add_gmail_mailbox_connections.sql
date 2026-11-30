DELETE FROM gmail_receipt_oauth_attempts;

ALTER TABLE gmail_receipt_connections
    DROP CONSTRAINT gmail_receipt_connections_pkey,
    DROP CONSTRAINT gmail_receipt_connections_id_key,
    ADD PRIMARY KEY (id),
    ADD CONSTRAINT gmail_receipt_connections_mailbox_key UNIQUE (mailbox),
    ADD COLUMN sync_version UUID NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN next_sync_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();

CREATE INDEX gmail_receipt_connections_user_idx ON gmail_receipt_connections (user_id);
CREATE INDEX gmail_receipt_connections_due_idx ON gmail_receipt_connections (next_sync_at)
    WHERE discovery_enabled_at IS NOT NULL AND NOT paused;

ALTER TABLE finance_receipt_drafts ADD COLUMN gmail_mailbox TEXT;

CREATE TABLE gmail_receipt_fingerprints (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    PRIMARY KEY (user_id, fingerprint)
);

INSERT INTO gmail_receipt_fingerprints (user_id, fingerprint)
SELECT user_id, fingerprint FROM finance_receipt_drafts WHERE gmail_source;
