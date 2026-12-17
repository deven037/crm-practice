-- 008: documents on records (Phase 4, design/v3/documents.html).
-- documents holds what a file is (name, size, type, category, who added it, history). It is
-- small and is read with the rest of a bank's data. document_contents holds the bytes, one row
-- per file, and is read only when someone opens or downloads that file.
CREATE TABLE documents (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  record_module          text NOT NULL,
  record_id              text NOT NULL,
  name                   text NOT NULL,
  size                   bigint NOT NULL DEFAULT 0,
  mime                   text NOT NULL DEFAULT '',
  category_id            text NOT NULL DEFAULT 'cat-other',
  added_by_id            text,
  added_by_name          text NOT NULL DEFAULT '',
  -- Older attachments kept only a name and size (decision 8): there is nothing to open.
  name_only              boolean NOT NULL DEFAULT false,
  deleted_at             timestamptz,
  deleted_by_name        text,
  history                jsonb NOT NULL DEFAULT '[]',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);
CREATE INDEX documents_record_idx ON documents (bank_id, record_module, record_id);

CREATE TABLE document_contents (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  data                   bytea NOT NULL,
  PRIMARY KEY (bank_id, id)
);

-- File space each bank may use, set by the platform owner. NULL: the default
-- (50 MB for a kept bank, 10 MB for a test bank that "Reset data" clears).
ALTER TABLE banks ADD COLUMN IF NOT EXISTS file_allowance_mb integer;

-- Contact files and ticket attachments so far were names only. They move here, marked.
INSERT INTO documents (bank_id, id, record_module, record_id, name, size, category_id, name_only, created_at, seq, history)
SELECT bank_id, 'doc-' || record_module || '-' || record_id || '-' || id, record_module, record_id, name, size, 'cat-other', true, created_at, 0, '[]'
FROM record_files
ON CONFLICT DO NOTHING;

DROP TABLE record_files;
