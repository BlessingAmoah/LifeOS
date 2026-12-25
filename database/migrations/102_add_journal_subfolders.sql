ALTER TABLE journal_folders ADD COLUMN parent_id UUID;

ALTER TABLE journal_folders
  ADD CONSTRAINT journal_folder_parent_fk FOREIGN KEY (user_id, parent_id)
    REFERENCES journal_folders (user_id, id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT journal_folder_not_own_parent CHECK (parent_id <> id);

CREATE UNIQUE INDEX journal_root_folder_name_idx
  ON journal_folders (user_id, lower(name)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX journal_subfolder_name_idx
  ON journal_folders (user_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL;
