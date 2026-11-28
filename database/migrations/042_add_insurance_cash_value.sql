ALTER TABLE insurance_policies
    ADD COLUMN cash_value NUMERIC(18, 2) CHECK (cash_value >= 0),
    ADD COLUMN cash_value_as_of DATE,
    ADD CONSTRAINT insurance_cash_value_pair CHECK (
        (cash_value IS NULL AND cash_value_as_of IS NULL)
        OR (policy_type = 'life' AND cash_value IS NOT NULL AND cash_value_as_of IS NOT NULL)
    );
