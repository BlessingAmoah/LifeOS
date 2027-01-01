-- Ordered planning-template steps (STEM OPT, H-1B, green card) started on an immigration case.
-- Due dates live in deadlines_reminders so they feed the existing deadline queue, dashboard, and notifications.
CREATE TABLE immigration_path_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES status_timeline(id) ON DELETE CASCADE,
  path_key VARCHAR(40) NOT NULL,
  path_label VARCHAR(100) NOT NULL,
  step_key VARCHAR(80) NOT NULL,
  position SMALLINT NOT NULL CHECK (position >= 0),
  title VARCHAR(255) NOT NULL CHECK (btrim(title) <> ''),
  documents_needed TEXT,
  follow_up TEXT,
  is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'skipped')),
  completed_date DATE,
  deadline_id UUID UNIQUE REFERENCES deadlines_reminders(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (case_id, path_key, step_key)
);

CREATE INDEX immigration_path_steps_user_case_idx ON immigration_path_steps (user_id, case_id, path_key, position);

CREATE TRIGGER update_immigration_path_steps_updated_at BEFORE UPDATE ON immigration_path_steps
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
