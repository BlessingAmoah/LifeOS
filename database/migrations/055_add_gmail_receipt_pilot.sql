CREATE TABLE gmail_receipt_oauth_attempts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    state_hash TEXT NOT NULL UNIQUE,
    verifier TEXT NOT NULL,
    consumed BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE gmail_receipt_connections (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    mailbox TEXT NOT NULL,
    refresh_credential TEXT NOT NULL,
    label_id TEXT NOT NULL,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    paused BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE gmail_receipt_processed (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_hash TEXT NOT NULL,
    PRIMARY KEY (user_id, source_hash)
);

ALTER TABLE finance_receipt_drafts ADD COLUMN gmail_source BOOLEAN NOT NULL DEFAULT FALSE;
