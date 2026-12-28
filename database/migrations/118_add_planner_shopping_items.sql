CREATE TABLE planner_shopping_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('stock', 'purchase')),
    category TEXT NOT NULL CHECK (category IN ('groceries', 'health', 'household', 'personal', 'clothing', 'technology')),
    section VARCHAR(60),
    name VARCHAR(120) NOT NULL CHECK (btrim(name) <> ''),
    notes VARCHAR(300) NOT NULL DEFAULT '',
    availability TEXT CHECK (availability IN ('yes', 'no', 'unknown')),
    replacement_on DATE,
    wait_days SMALLINT CHECK (wait_days IN (30, 60, 90)),
    review_on DATE,
    ready BOOLEAN,
    purchased_on DATE,
    CHECK ((wait_days IS NULL) = (review_on IS NULL)),
    CHECK (
        (kind = 'stock' AND category NOT IN ('clothing', 'technology')
            AND availability IS NOT NULL AND wait_days IS NULL AND ready IS NULL AND purchased_on IS NULL)
        OR (kind = 'purchase' AND availability IS NULL AND replacement_on IS NULL)
    )
);

CREATE UNIQUE INDEX planner_shopping_items_owner_name
    ON planner_shopping_items (user_id, kind, category, lower(name));
