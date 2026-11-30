UPDATE gmail_receipt_connections
SET expanded_scan_pending = TRUE,
    sync_version = gen_random_uuid(),
    next_sync_at = clock_timestamp()
WHERE full_history;

UPDATE gmail_receipt_processed
SET expanded_checked = FALSE
WHERE discovery_only AND expanded_checked;
