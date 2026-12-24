ALTER TABLE growth_content ADD COLUMN field_edit_times JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE growth_content
SET field_edit_times = jsonb_build_object(latest_section, updated_at)
WHERE latest_section IS NOT NULL AND NULLIF(BTRIM(content->>latest_section), '') IS NOT NULL;
