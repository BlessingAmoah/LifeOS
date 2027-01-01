-- Weekly habits can ask for more than one check-in day per Monday-to-Sunday week (for example, gym 3 times a week).
-- The default of 1 keeps every existing habit's schedule, streaks and consistency unchanged.
ALTER TABLE habits ADD COLUMN weekly_target SMALLINT NOT NULL DEFAULT 1
  CHECK (weekly_target BETWEEN 1 AND 7);
