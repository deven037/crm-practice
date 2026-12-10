-- 005: record types on records (fix batch 3, finding P9).
-- A record keeps the record type it was made with (Retail Banking, Business Banking...), so its
-- layout, rules, list values and auto-number codes can follow it.
ALTER TABLE leads     ADD COLUMN record_type_id text;
ALTER TABLE contacts  ADD COLUMN record_type_id text;
ALTER TABLE accounts  ADD COLUMN record_type_id text;
ALTER TABLE deals     ADD COLUMN record_type_id text;
ALTER TABLE products  ADD COLUMN record_type_id text;
ALTER TABLE quotes    ADD COLUMN record_type_id text;
ALTER TABLE campaigns ADD COLUMN record_type_id text;
ALTER TABLE tickets   ADD COLUMN record_type_id text;

-- The AutoFlow process a lead was made through (fix batch 3, finding U8).
ALTER TABLE leads ADD COLUMN auto_flow_id text;
