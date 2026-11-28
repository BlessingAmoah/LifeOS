ALTER TABLE statement_import_batches
    ADD COLUMN undone_at TIMESTAMPTZ,
    ALTER COLUMN file_sha256 DROP NOT NULL,
    ADD CONSTRAINT statement_import_batches_undo_check
        CHECK ((undone_at IS NULL) = (file_sha256 IS NOT NULL));

CREATE INDEX statement_import_batches_history_idx
    ON statement_import_batches (user_id, created_at DESC, id DESC);
