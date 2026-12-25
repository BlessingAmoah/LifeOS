ALTER TABLE resume_versions
  ADD COLUMN resume_content JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(resume_content) = 'object');
