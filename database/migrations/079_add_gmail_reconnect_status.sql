ALTER TABLE gmail_receipt_connections
  ADD COLUMN IF NOT EXISTS reconnect_required BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE gmail_receipt_oauth_attempts
  ADD COLUMN IF NOT EXISTS reconnect_connection_id UUID;
