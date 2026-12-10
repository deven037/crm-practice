-- 006: records keep their branch, and tickets get plain sequential numbers (fix batch 4).
-- W2: a record carries the branch it belongs to, so moving a person to another branch does not move
-- who can see their old work. Records made before this follow their owner until they are stamped.
ALTER TABLE leads     ADD COLUMN branch_id text;
ALTER TABLE accounts  ADD COLUMN branch_id text;
ALTER TABLE deals     ADD COLUMN branch_id text;
ALTER TABLE quotes    ADD COLUMN branch_id text;
ALTER TABLE campaigns ADD COLUMN branch_id text;
ALTER TABLE tickets   ADD COLUMN branch_id text;

-- T4: TK-0015 after TK-0014, not a number cut from the record id.
ALTER TABLE tickets ADD COLUMN ticket_no integer;
