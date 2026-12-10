-- 004: links and safety (fix batch 2 after the 2026-12-09 full system test).

-- A converted lead points at what it became, so both sides can link to each other.
ALTER TABLE leads ADD COLUMN converted_contact_id text;
ALTER TABLE leads ADD COLUMN converted_account_id text;
ALTER TABLE leads ADD COLUMN converted_deal_id    text;
ALTER TABLE leads ADD COLUMN converted_at         timestamptz;

-- The product a deal is about, carried over from the lead's interested product.
ALTER TABLE deals ADD COLUMN product_id text;

-- Each bell item belongs to one person, and may open a record.
-- Older items have no person; nobody sees them any more.
ALTER TABLE notifications ADD COLUMN user_id text;
ALTER TABLE notifications ADD COLUMN link    text;
CREATE INDEX notifications_user_idx ON notifications (bank_id, user_id);

-- What changed on a record, field by field. Kept small: the API trims it to the
-- newest rows (see fieldHistory.ts), and the demo reset clears it.
CREATE TABLE field_history (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  module                 text NOT NULL,
  record_id              text NOT NULL,
  changes                jsonb NOT NULL DEFAULT '[]',
  by_id                  text,
  by_name                text NOT NULL,
  at                     timestamptz NOT NULL,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);
CREATE INDEX field_history_record_idx ON field_history (bank_id, module, record_id);
