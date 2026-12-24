CREATE TABLE journal_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  UNIQUE (user_id, id)
);

CREATE UNIQUE INDEX journal_folder_name_idx ON journal_folders (user_id, lower(name));

CREATE TABLE journal_workspace_entries (
  id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id UUID,
  kind TEXT NOT NULL CHECK (kind IN ('diary', 'note', 'reflection', 'meditation')),
  title TEXT NOT NULL CHECK (char_length(title) <= 160),
  subtitle TEXT NOT NULL CHECK (char_length(subtitle) <= 240),
  content JSONB NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  body_text TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  trashed_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (user_id, folder_id) REFERENCES journal_folders (user_id, id) ON DELETE NO ACTION
    DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX journal_entry_history_idx
  ON journal_workspace_entries (user_id, (trashed_at IS NOT NULL), updated_at DESC, id DESC);
CREATE INDEX journal_entry_folder_idx ON journal_workspace_entries (user_id, folder_id);
