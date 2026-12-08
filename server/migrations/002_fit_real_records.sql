-- 002: what mapping the real records onto the 001 tables showed (Phase 3c, step 3).

-- These "dates" are full timestamps in the app (date pickers send an ISO time), so a
-- date column would cut the time off.
ALTER TABLE deals     ALTER COLUMN close_date  TYPE timestamptz USING close_date::timestamptz;
ALTER TABLE campaigns ALTER COLUMN start_date  TYPE timestamptz USING start_date::timestamptz;
ALTER TABLE campaigns ALTER COLUMN end_date    TYPE timestamptz USING end_date::timestamptz;
ALTER TABLE quotes    ALTER COLUMN valid_until TYPE timestamptz USING valid_until::timestamptz;
ALTER TABLE tasks     ALTER COLUMN due_date    TYPE timestamptz USING due_date::timestamptz;

-- An approved request is marked used once the change it allowed is made.
ALTER TABLE approvals ADD COLUMN used_at timestamptz;

-- Lists inside a record keep their order, and an id only has to be unique within its
-- record (a copied quote may repeat line ids).
ALTER TABLE contact_notes ADD COLUMN position integer NOT NULL DEFAULT 0;
ALTER TABLE contact_notes DROP CONSTRAINT contact_notes_pkey;
ALTER TABLE contact_notes ADD PRIMARY KEY (bank_id, contact_id, id);
DROP INDEX contact_notes_contact_id_idx;

ALTER TABLE deal_stage_history ADD COLUMN position integer NOT NULL DEFAULT 0;
ALTER TABLE deal_stage_history DROP CONSTRAINT deal_stage_history_pkey;
ALTER TABLE deal_stage_history ADD PRIMARY KEY (bank_id, deal_id, id);
DROP INDEX deal_stage_history_deal_id_idx;

ALTER TABLE ticket_comments ADD COLUMN position integer NOT NULL DEFAULT 0;
ALTER TABLE ticket_comments DROP CONSTRAINT ticket_comments_pkey;
ALTER TABLE ticket_comments ADD PRIMARY KEY (bank_id, ticket_id, id);
DROP INDEX ticket_comments_ticket_id_idx;

ALTER TABLE quote_line_items DROP CONSTRAINT quote_line_items_pkey;
ALTER TABLE quote_line_items ADD PRIMARY KEY (bank_id, quote_id, id);
DROP INDEX quote_line_items_quote_id_idx;

ALTER TABLE record_files ADD COLUMN position integer NOT NULL DEFAULT 0;
ALTER TABLE record_files DROP CONSTRAINT record_files_pkey;
ALTER TABLE record_files ADD PRIMARY KEY (bank_id, record_module, record_id, id);

ALTER TABLE meeting_attendees ADD COLUMN position integer NOT NULL DEFAULT 0;
ALTER TABLE meeting_contacts  ADD COLUMN position integer NOT NULL DEFAULT 0;

-- Whether a bank's data has moved from the old records table into these tables.
-- Each bank moves the first time the server loads it (see tenancy.ts).
ALTER TABLE banks ADD COLUMN data_in_tables boolean NOT NULL DEFAULT false;

-- Minutes and positions the app works out can have fractions (a pause of 30.0003 min,
-- a task dropped between two others).
ALTER TABLE tickets    ALTER COLUMN paused_minutes       TYPE numeric;
ALTER TABLE tasks      ALTER COLUMN sort_order           TYPE numeric;
ALTER TABLE activities ALTER COLUMN duration_min         TYPE numeric;
ALTER TABLE meetings   ALTER COLUMN duration_min         TYPE numeric;
ALTER TABLE approvals  ALTER COLUMN escalate_after_hours TYPE numeric;
