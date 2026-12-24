CREATE TABLE immigration_case_steps (
  case_id UUID NOT NULL REFERENCES status_timeline(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES immigration_appointments(id) ON DELETE CASCADE,
  deadline_id UUID REFERENCES deadlines_reminders(id) ON DELETE CASCADE,
  document_id UUID REFERENCES document_checklist(id) ON DELETE CASCADE,
  CHECK (num_nonnulls(appointment_id, deadline_id, document_id) = 1),
  UNIQUE (case_id, appointment_id),
  UNIQUE (case_id, deadline_id),
  UNIQUE (case_id, document_id)
);

CREATE INDEX immigration_case_steps_appointment_idx ON immigration_case_steps (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX immigration_case_steps_deadline_idx ON immigration_case_steps (deadline_id) WHERE deadline_id IS NOT NULL;
CREATE INDEX immigration_case_steps_document_idx ON immigration_case_steps (document_id) WHERE document_id IS NOT NULL;
