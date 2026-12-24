ALTER TABLE interview_prep
  ADD COLUMN follow_up_completed_at TIMESTAMPTZ,
  ADD COLUMN follow_up_history JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE FUNCTION preserve_employment_follow_up() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.follow_up_at, OLD.follow_up_time_zone) IS DISTINCT FROM (NEW.follow_up_at, NEW.follow_up_time_zone) THEN
    IF OLD.follow_up_at IS NOT NULL THEN
      NEW.follow_up_history := OLD.follow_up_history || jsonb_build_array(jsonb_build_object(
        'scheduled_at', OLD.follow_up_at, 'time_zone', OLD.follow_up_time_zone,
        'completed_at', OLD.follow_up_completed_at
      ));
    END IF;
    NEW.follow_up_completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER interview_prep_preserve_follow_up BEFORE UPDATE OF follow_up_at, follow_up_time_zone ON interview_prep
  FOR EACH ROW EXECUTE FUNCTION preserve_employment_follow_up();
