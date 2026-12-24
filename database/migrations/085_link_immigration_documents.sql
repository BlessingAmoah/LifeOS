ALTER TABLE documents ADD CONSTRAINT documents_user_file_key UNIQUE (user_id, id);
ALTER TABLE uploaded_documents ADD CONSTRAINT uploaded_documents_user_file_key UNIQUE (user_id, id);

ALTER TABLE document_checklist
  ADD COLUMN document_id UUID UNIQUE,
  ADD COLUMN uploaded_document_id UUID UNIQUE,
  ADD COLUMN approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT checklist_document_owner FOREIGN KEY (user_id, document_id)
    REFERENCES documents(user_id, id),
  ADD CONSTRAINT checklist_private_document_owner FOREIGN KEY (user_id, uploaded_document_id)
    REFERENCES uploaded_documents(user_id, id),
  ADD CONSTRAINT checklist_single_attachment CHECK (num_nonnulls(document_id, uploaded_document_id) <= 1);
