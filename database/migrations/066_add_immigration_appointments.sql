CREATE TABLE immigration_appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(160) NOT NULL CHECK (BTRIM(title) <> ''),
    appointment_date DATE NOT NULL,
    appointment_time TIME(0),
    time_zone VARCHAR(80),
    location VARCHAR(255),
    notes TEXT,
    status VARCHAR(10) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
    CHECK (appointment_time IS NOT NULL OR time_zone IS NULL)
);

CREATE INDEX immigration_appointments_user_date_idx
    ON immigration_appointments (user_id, appointment_date, appointment_time);
