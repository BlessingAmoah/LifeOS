CREATE TABLE writing_upload_parts (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    upload_id UUID NOT NULL,
    part INTEGER NOT NULL CHECK (part >= 0),
    data TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '1 hour',
    PRIMARY KEY (user_id, upload_id, part)
);

CREATE INDEX writing_upload_parts_expiry_idx ON writing_upload_parts (expires_at);
