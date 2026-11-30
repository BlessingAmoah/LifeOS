ALTER TABLE transactions
    ADD COLUMN refund_of_id UUID,
    DROP CONSTRAINT transactions_amount_check,
    ADD CONSTRAINT transactions_owner_id_key UNIQUE (user_id, id),
    ADD CONSTRAINT transactions_refund_purchase_fk FOREIGN KEY (user_id, refund_of_id)
        REFERENCES transactions (user_id, id),
    ADD CONSTRAINT transactions_amount_check CHECK (
        (refund_of_id IS NULL AND amount > 0) OR
        (refund_of_id IS NOT NULL AND refund_of_id <> id AND type = 'expense'
            AND amount < 0 AND statement_import_batch_id IS NULL AND NOT is_recurring)
    );

CREATE INDEX transactions_refund_purchase_idx ON transactions (user_id, refund_of_id)
    WHERE refund_of_id IS NOT NULL;
