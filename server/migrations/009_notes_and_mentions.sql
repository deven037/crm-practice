-- 009: notes with @mentions, and notifications that know what they are about
-- (Phase 4, design/v3/mentions.html, decisions 1-8).
--
-- notes holds the notes written on Leads, Contacts, Accounts, Deals, Quotes, Products and
-- Campaigns. Mentions are stored as the ids of the people named; the text keeps "@Name".
CREATE TABLE notes (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  record_module          text NOT NULL,
  record_id              text NOT NULL,
  text                   text NOT NULL,
  author_id              text,
  author_name            text NOT NULL DEFAULT '',
  mentions               jsonb NOT NULL DEFAULT '[]',
  edited_at              timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);
CREATE INDEX notes_record_idx ON notes (bank_id, record_module, record_id);

-- Contact notes so far had their own table and no writer. They move here.
INSERT INTO notes (bank_id, id, record_module, record_id, text, created_at, updated_at)
SELECT bank_id, id, 'contacts', contact_id, text, created_at, created_at
FROM contact_notes
ON CONFLICT DO NOTHING;

DROP TABLE contact_notes;

-- Each notification says what kind it is, who caused it and which record it is about,
-- so the bell shows the right picture and each person can turn kinds off (decision 5).
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'other';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS actor_id text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS actor_name text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS record_module text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS record_id text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS note_id text;

-- Mentions in a ticket's internal notes (decision 1).
ALTER TABLE ticket_comments ADD COLUMN IF NOT EXISTS mentions jsonb NOT NULL DEFAULT '[]';
