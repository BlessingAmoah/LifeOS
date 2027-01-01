-- Actual vest dates and values (a vest's value follows the stock price). NULL keeps the even schedule.
ALTER TABLE compensation_records
    ADD COLUMN stock_vests JSONB CHECK (stock_vests IS NULL OR jsonb_typeof(stock_vests) = 'array');
ALTER TABLE stock_grants
    ADD COLUMN vests JSONB CHECK (vests IS NULL OR jsonb_typeof(vests) = 'array');
