CREATE TABLE quarterly_commitment_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_id INTEGER NOT NULL REFERENCES quarterly_audits(id) ON DELETE CASCADE,
  commitment TEXT NOT NULL CHECK (octet_length(commitment) BETWEEN 1 AND 2000),
  destination TEXT NOT NULL CHECK (destination IN ('task', 'habit', 'career_goal', 'savings_goal')),
  record_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (audit_id, commitment)
);
