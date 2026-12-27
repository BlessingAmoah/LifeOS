CREATE TABLE manual_financial_review_tabs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40)
);

CREATE UNIQUE INDEX manual_financial_review_tabs_owner_label_idx
    ON manual_financial_review_tabs (user_id, lower(label));
