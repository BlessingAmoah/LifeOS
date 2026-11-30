CREATE TABLE paystub_imports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_sha256 CHAR(64) NOT NULL,
    pay_date DATE NOT NULL,
    summary JSONB NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
    UNIQUE (user_id, file_sha256)
);

CREATE INDEX paystub_imports_user_date_idx ON paystub_imports (user_id, pay_date DESC);
