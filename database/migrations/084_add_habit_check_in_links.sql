CREATE TABLE habit_check_in_links (
  log_id UUID PRIMARY KEY REFERENCES habit_logs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
  health_log_id UUID REFERENCES health_logs(id) ON DELETE CASCADE,
  journal_entry_id UUID,
  FOREIGN KEY (user_id, journal_entry_id) REFERENCES journal_workspace_entries(user_id, id) ON DELETE CASCADE,
  CHECK (num_nonnulls(transaction_id, health_log_id, journal_entry_id) = 1)
);

CREATE INDEX habit_check_in_links_transaction_idx ON habit_check_in_links (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX habit_check_in_links_health_idx ON habit_check_in_links (health_log_id) WHERE health_log_id IS NOT NULL;
CREATE INDEX habit_check_in_links_journal_idx ON habit_check_in_links (user_id, journal_entry_id);
