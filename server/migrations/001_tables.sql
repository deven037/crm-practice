-- 001: proper tables for every bank's data (Phase 3c, step 1).
-- Matches the approved design in design/v3/database.html (PR #154).
-- Creates the tables empty, next to the old records table; nothing reads them yet.
-- Every key and link includes bank_id, so a row can only point at rows of its own bank.
-- Links are DEFERRABLE so the data move (step 4) can insert rows in any order inside one transaction.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Staff of a bank. Sign-in data stays here; owners on every other table point to this one.
CREATE TABLE users (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  email                  text NOT NULL,
  phone                  text,
  password_hash          text NOT NULL,
  role                   text NOT NULL,
  role_id                text,
  branch_id              text,
  team_id                text,
  active                 boolean NOT NULL DEFAULT true,
  must_change_password   boolean NOT NULL DEFAULT false,
  token_version          integer NOT NULL DEFAULT 0,
  invite_token_hash      text,
  invite_expires_at      timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Roles a bank defines. A real table because users point to it.
CREATE TABLE role_defs (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  description            text,
  is_system              boolean NOT NULL DEFAULT false,
  base_role              text,
  permissions            jsonb,
  scopes                 jsonb,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Regions, branches and teams. A real table because users and reports group by it.
CREATE TABLE org_units (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  kind                   text NOT NULL,
  name                   text NOT NULL,
  parent_id              text,
  code                   text,
  city                   text,
  manager_id             text,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Companies.
CREATE TABLE accounts (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  industry               text,
  employees              integer,
  revenue                numeric(14,2),
  website                text,
  phone                  text,
  owner_id               text,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- People at accounts. Notes move to their own table; files to record_files.
CREATE TABLE contacts (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  email                  text,
  phone                  text,
  account_id             text,
  title                  text,
  tags                   text[],
  avatar                 text,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Notes on a contact, one row each (today a list inside the contact).
CREATE TABLE contact_notes (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  contact_id             text NOT NULL,
  text                   text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bank_id, id)
);

-- The biggest table in most banks.
CREATE TABLE leads (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  company                text,
  email                  text,
  phone                  text,
  status                 text NOT NULL,
  source                 text,
  owner_id               text,
  value                  numeric(14,2),
  product_id             text,
  campaign_id            text,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Pipeline. Stage history gets its own table so pipeline reports can count stage moves in SQL.
CREATE TABLE deals (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  account_id             text,
  amount                 numeric(14,2),
  stage                  text NOT NULL,
  close_date             date,
  probability            smallint,
  owner_id               text,
  campaign_id            text,
  next_step              text,
  lost_reason            text,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- One row per stage move.
CREATE TABLE deal_stage_history (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  deal_id                text NOT NULL,
  stage                  text NOT NULL,
  at                     timestamptz NOT NULL,
  by_name                text,
  note                   text,
  PRIMARY KEY (bank_id, id)
);

-- The bank’s product catalogue.
CREATE TABLE products (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  sku                    text,
  category               text,
  price                  numeric(14,2) NOT NULL,
  description            text,
  active                 boolean NOT NULL DEFAULT true,
  unit                   text,
  price_history          jsonb,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Quotes. Line items get their own table so product sales can be added up in SQL.
CREATE TABLE quotes (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  quote_number           text NOT NULL,
  account_id             text,
  deal_id                text,
  status                 text NOT NULL,
  valid_until            date,
  owner_id               text,
  approval               text,
  approved_by            text,
  sent_at                timestamptz,
  decided_at             timestamptz,
  reject_reason          text,
  history                jsonb,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- One row per line on a quote; the product name and price are copied, so old quotes never change.
CREATE TABLE quote_line_items (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  quote_id               text NOT NULL,
  position               smallint NOT NULL,
  product_id             text,
  product_name           text NOT NULL,
  sku                    text,
  unit                   text,
  quantity               numeric(12,3) NOT NULL,
  unit_price             numeric(14,2) NOT NULL,
  discount_pct           numeric(5,2) NOT NULL,
  PRIMARY KEY (bank_id, id)
);

-- Campaigns.
CREATE TABLE campaigns (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  channel                text,
  budget                 numeric(14,2),
  start_date             date,
  end_date               date,
  status                 text NOT NULL,
  owner_id               text,
  audience               text,
  target_leads           integer,
  spent                  numeric(14,2),
  cancel_reason          text,
  spend_log              jsonb,
  history                jsonb,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Service tickets. SLA times become real timestamps so overdue lists are one SQL query.
CREATE TABLE tickets (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  subject                text NOT NULL,
  description            text,
  requester              text,
  priority               text NOT NULL,
  status                 text NOT NULL,
  channel                text,
  category               text,
  contact_id             text,
  account_id             text,
  owner_id               text,
  sla_due                timestamptz,
  first_reply_due        timestamptz,
  first_reply_at         timestamptz,
  paused_at              timestamptz,
  paused_minutes         integer NOT NULL DEFAULT 0,
  resolved_at            timestamptz,
  escalation             smallint,
  warned_at              timestamptz,
  layout_name            text,
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Replies and internal notes on a ticket.
CREATE TABLE ticket_comments (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  ticket_id              text NOT NULL,
  author                 text NOT NULL,
  author_id              text,
  kind                   text,
  text                   text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bank_id, id)
);

-- To-dos, optionally linked to any record.
CREATE TABLE tasks (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  title                  text NOT NULL,
  due_date               date,
  due_time               text,
  priority               text NOT NULL,
  completed              boolean NOT NULL DEFAULT false,
  sort_order             integer NOT NULL,
  owner_id               text,
  record_module          text,
  record_id              text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Meetings and calls. Who attends moves to two small link tables.
CREATE TABLE meetings (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  title                  text NOT NULL,
  type                   text NOT NULL,
  start_at               timestamptz NOT NULL,
  duration_min           integer NOT NULL,
  owner_id               text,
  location               text,
  reminder               text,
  notes                  text,
  record_module          text,
  record_id              text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Staff at a meeting.
CREATE TABLE meeting_attendees (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  meeting_id             text NOT NULL,
  user_id                text NOT NULL,
  PRIMARY KEY (bank_id, meeting_id, user_id)
);

-- Customers at a meeting.
CREATE TABLE meeting_contacts (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  meeting_id             text NOT NULL,
  contact_id             text NOT NULL,
  PRIMARY KEY (bank_id, meeting_id, contact_id)
);

-- File details for contacts and tickets (name and size, as today).
CREATE TABLE record_files (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  record_module          text NOT NULL,
  record_id              text NOT NULL,
  name                   text NOT NULL,
  size                   bigint NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bank_id, id)
);

-- Timeline entries on records. Grows fast, so it is indexed by record and time.
CREATE TABLE activities (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  text                   text NOT NULL,
  icon                   text,
  at                     timestamptz NOT NULL,
  type                   text,
  user_id                text,
  user_name              text,
  record_module          text,
  record_id              text,
  record_name            text,
  outcome                text,
  duration_min           integer,
  notes                  text,
  system                 boolean NOT NULL DEFAULT false,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- The bell list.
CREATE TABLE notifications (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  text                   text NOT NULL,
  read                   boolean NOT NULL DEFAULT false,
  at                     timestamptz NOT NULL,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Who changed what. Never edited, only added to.
CREATE TABLE audit_log (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  user_name              text NOT NULL,
  action                 text NOT NULL,
  detail                 text,
  at                     timestamptz NOT NULL,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Stage moves and deletes waiting for a manager.
CREATE TABLE approvals (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  rule_id                text NOT NULL,
  rule_name              text NOT NULL,
  module                 text NOT NULL,
  record_id              text NOT NULL,
  label                  text NOT NULL,
  action                 text NOT NULL,
  field                  text,
  from_value             text,
  to_value               text,
  requested_by           text NOT NULL,
  requested_by_id        text,
  requested_at           timestamptz NOT NULL,
  approver_role_ids      text[] NOT NULL DEFAULT '{}',
  escalate_role_id       text,
  escalate_after_hours   integer,
  status                 text NOT NULL,
  decided_by             text,
  decided_at             timestamptz,
  note                   text,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Deleted records waiting to be restored. A snapshot is JSON by nature, so it stays JSON.
CREATE TABLE recycle_bin (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  module                 text NOT NULL,
  label                  text NOT NULL,
  record                 jsonb NOT NULL,
  related                jsonb NOT NULL,
  relink                 jsonb,
  deleted_by             text NOT NULL,
  deleted_at             timestamptz NOT NULL,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Recent searches, one row per user.
CREATE TABLE search_history (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  user_id                text NOT NULL,
  terms                  text[] NOT NULL DEFAULT '{}',
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Saved datasets.
CREATE TABLE ds_datasets (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  module                 text NOT NULL,
  fields                 text[] NOT NULL DEFAULT '{}',
  filters                jsonb NOT NULL,
  owner_id               text,
  owner_name             text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Analysis runs. The report is the largest thing per row (about 9.6 KB) and stays JSON.
CREATE TABLE ds_runs (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  name                   text NOT NULL,
  module                 text NOT NULL,
  dataset_id             text,
  started_by_id          text,
  started_by             text,
  again                  boolean NOT NULL DEFAULT false,
  keep                   boolean NOT NULL DEFAULT false,
  row_count              integer NOT NULL,
  col_count              integer NOT NULL,
  money_columns          text[] NOT NULL DEFAULT '{}',
  source_artifact_id     bigint,
  source_run_id          bigint,
  status                 text NOT NULL,
  error                  text,
  failed_at              text,
  report                 jsonb,
  artifact_id            bigint,
  created_at             timestamptz NOT NULL DEFAULT now(),
  dispatched_at          timestamptz,
  fetched_at             timestamptz,
  completed_at           timestamptz,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Charts pinned to a user’s board.
CREATE TABLE ds_pins (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  user_id                text NOT NULL,
  run_id                 text NOT NULL,
  dataset_name           text,
  chart                  jsonb NOT NULL,
  pinned_at              timestamptz NOT NULL,
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);

-- Setup screens read and save whole documents, keep drafts and published versions, and never list or sort them. Splitting these into columns would add work and nothing you could use, so they stay JSON in one tidy table, one row per document.
CREATE TABLE bank_settings (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  kind                   text NOT NULL,
  id                     text NOT NULL,
  data                   jsonb NOT NULL,
  seq                    bigint NOT NULL DEFAULT 0,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bank_id, kind, id)
);

-- Links between tables
ALTER TABLE users ADD CONSTRAINT users_role_id_fkey FOREIGN KEY (bank_id, role_id) REFERENCES role_defs (bank_id, id) ON DELETE SET NULL (role_id) DEFERRABLE;
ALTER TABLE users ADD CONSTRAINT users_branch_id_fkey FOREIGN KEY (bank_id, branch_id) REFERENCES org_units (bank_id, id) ON DELETE SET NULL (branch_id) DEFERRABLE;
ALTER TABLE users ADD CONSTRAINT users_team_id_fkey FOREIGN KEY (bank_id, team_id) REFERENCES org_units (bank_id, id) ON DELETE SET NULL (team_id) DEFERRABLE;
ALTER TABLE org_units ADD CONSTRAINT org_units_parent_id_fkey FOREIGN KEY (bank_id, parent_id) REFERENCES org_units (bank_id, id) ON DELETE SET NULL (parent_id) DEFERRABLE;
ALTER TABLE org_units ADD CONSTRAINT org_units_manager_id_fkey FOREIGN KEY (bank_id, manager_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (manager_id) DEFERRABLE;
ALTER TABLE accounts ADD CONSTRAINT accounts_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE contacts ADD CONSTRAINT contacts_account_id_fkey FOREIGN KEY (bank_id, account_id) REFERENCES accounts (bank_id, id) ON DELETE SET NULL (account_id) DEFERRABLE;
ALTER TABLE contact_notes ADD CONSTRAINT contact_notes_contact_id_fkey FOREIGN KEY (bank_id, contact_id) REFERENCES contacts (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE leads ADD CONSTRAINT leads_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE leads ADD CONSTRAINT leads_product_id_fkey FOREIGN KEY (bank_id, product_id) REFERENCES products (bank_id, id) ON DELETE SET NULL (product_id) DEFERRABLE;
ALTER TABLE leads ADD CONSTRAINT leads_campaign_id_fkey FOREIGN KEY (bank_id, campaign_id) REFERENCES campaigns (bank_id, id) ON DELETE SET NULL (campaign_id) DEFERRABLE;
ALTER TABLE deals ADD CONSTRAINT deals_account_id_fkey FOREIGN KEY (bank_id, account_id) REFERENCES accounts (bank_id, id) ON DELETE SET NULL (account_id) DEFERRABLE;
ALTER TABLE deals ADD CONSTRAINT deals_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE deals ADD CONSTRAINT deals_campaign_id_fkey FOREIGN KEY (bank_id, campaign_id) REFERENCES campaigns (bank_id, id) ON DELETE SET NULL (campaign_id) DEFERRABLE;
ALTER TABLE deal_stage_history ADD CONSTRAINT deal_stage_history_deal_id_fkey FOREIGN KEY (bank_id, deal_id) REFERENCES deals (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE quotes ADD CONSTRAINT quotes_account_id_fkey FOREIGN KEY (bank_id, account_id) REFERENCES accounts (bank_id, id) ON DELETE SET NULL (account_id) DEFERRABLE;
ALTER TABLE quotes ADD CONSTRAINT quotes_deal_id_fkey FOREIGN KEY (bank_id, deal_id) REFERENCES deals (bank_id, id) ON DELETE SET NULL (deal_id) DEFERRABLE;
ALTER TABLE quotes ADD CONSTRAINT quotes_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE quote_line_items ADD CONSTRAINT quote_line_items_quote_id_fkey FOREIGN KEY (bank_id, quote_id) REFERENCES quotes (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE quote_line_items ADD CONSTRAINT quote_line_items_product_id_fkey FOREIGN KEY (bank_id, product_id) REFERENCES products (bank_id, id) ON DELETE SET NULL (product_id) DEFERRABLE;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE tickets ADD CONSTRAINT tickets_contact_id_fkey FOREIGN KEY (bank_id, contact_id) REFERENCES contacts (bank_id, id) ON DELETE SET NULL (contact_id) DEFERRABLE;
ALTER TABLE tickets ADD CONSTRAINT tickets_account_id_fkey FOREIGN KEY (bank_id, account_id) REFERENCES accounts (bank_id, id) ON DELETE SET NULL (account_id) DEFERRABLE;
ALTER TABLE tickets ADD CONSTRAINT tickets_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE ticket_comments ADD CONSTRAINT ticket_comments_ticket_id_fkey FOREIGN KEY (bank_id, ticket_id) REFERENCES tickets (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE ticket_comments ADD CONSTRAINT ticket_comments_author_id_fkey FOREIGN KEY (bank_id, author_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (author_id) DEFERRABLE;
ALTER TABLE tasks ADD CONSTRAINT tasks_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE meetings ADD CONSTRAINT meetings_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE meeting_attendees ADD CONSTRAINT meeting_attendees_meeting_id_fkey FOREIGN KEY (bank_id, meeting_id) REFERENCES meetings (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE meeting_attendees ADD CONSTRAINT meeting_attendees_user_id_fkey FOREIGN KEY (bank_id, user_id) REFERENCES users (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE meeting_contacts ADD CONSTRAINT meeting_contacts_meeting_id_fkey FOREIGN KEY (bank_id, meeting_id) REFERENCES meetings (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE meeting_contacts ADD CONSTRAINT meeting_contacts_contact_id_fkey FOREIGN KEY (bank_id, contact_id) REFERENCES contacts (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE activities ADD CONSTRAINT activities_user_id_fkey FOREIGN KEY (bank_id, user_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (user_id) DEFERRABLE;
ALTER TABLE approvals ADD CONSTRAINT approvals_requested_by_id_fkey FOREIGN KEY (bank_id, requested_by_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (requested_by_id) DEFERRABLE;
ALTER TABLE approvals ADD CONSTRAINT approvals_escalate_role_id_fkey FOREIGN KEY (bank_id, escalate_role_id) REFERENCES role_defs (bank_id, id) ON DELETE SET NULL (escalate_role_id) DEFERRABLE;
ALTER TABLE search_history ADD CONSTRAINT search_history_user_id_fkey FOREIGN KEY (bank_id, user_id) REFERENCES users (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE ds_datasets ADD CONSTRAINT ds_datasets_owner_id_fkey FOREIGN KEY (bank_id, owner_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (owner_id) DEFERRABLE;
ALTER TABLE ds_runs ADD CONSTRAINT ds_runs_dataset_id_fkey FOREIGN KEY (bank_id, dataset_id) REFERENCES ds_datasets (bank_id, id) ON DELETE SET NULL (dataset_id) DEFERRABLE;
ALTER TABLE ds_runs ADD CONSTRAINT ds_runs_started_by_id_fkey FOREIGN KEY (bank_id, started_by_id) REFERENCES users (bank_id, id) ON DELETE SET NULL (started_by_id) DEFERRABLE;
ALTER TABLE ds_pins ADD CONSTRAINT ds_pins_user_id_fkey FOREIGN KEY (bank_id, user_id) REFERENCES users (bank_id, id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE ds_pins ADD CONSTRAINT ds_pins_run_id_fkey FOREIGN KEY (bank_id, run_id) REFERENCES ds_runs (bank_id, id) ON DELETE CASCADE DEFERRABLE;

-- Indexes
CREATE INDEX users_role_id_idx ON users (bank_id, role_id);
CREATE INDEX users_branch_id_idx ON users (bank_id, branch_id);
CREATE INDEX users_team_id_idx ON users (bank_id, team_id);
CREATE UNIQUE INDEX users_email_key ON users (bank_id, lower(email));
CREATE INDEX org_units_parent_id_idx ON org_units (bank_id, parent_id);
CREATE INDEX org_units_manager_id_idx ON org_units (bank_id, manager_id);
CREATE INDEX accounts_search_idx ON accounts USING gin (name gin_trgm_ops);
CREATE INDEX accounts_owner_id_idx ON accounts (bank_id, owner_id);
CREATE INDEX contacts_account_id_idx ON contacts (bank_id, account_id);
CREATE INDEX contacts_search_idx ON contacts USING gin (name gin_trgm_ops, email gin_trgm_ops);
CREATE INDEX contact_notes_contact_id_idx ON contact_notes (bank_id, contact_id);
CREATE INDEX leads_product_id_idx ON leads (bank_id, product_id);
CREATE INDEX leads_status_idx ON leads (bank_id, status);
CREATE INDEX leads_owner_id_idx ON leads (bank_id, owner_id);
CREATE INDEX leads_campaign_id_idx ON leads (bank_id, campaign_id);
CREATE INDEX leads_search_idx ON leads USING gin (name gin_trgm_ops, company gin_trgm_ops, email gin_trgm_ops);
CREATE INDEX deals_owner_id_idx ON deals (bank_id, owner_id);
CREATE INDEX deals_campaign_id_idx ON deals (bank_id, campaign_id);
CREATE INDEX deals_stage_idx ON deals (bank_id, stage);
CREATE INDEX deals_close_date_idx ON deals (bank_id, close_date);
CREATE INDEX deals_account_id_idx ON deals (bank_id, account_id);
CREATE INDEX deal_stage_history_deal_id_idx ON deal_stage_history (bank_id, deal_id);
CREATE INDEX quotes_account_id_idx ON quotes (bank_id, account_id);
CREATE INDEX quotes_deal_id_idx ON quotes (bank_id, deal_id);
CREATE INDEX quotes_owner_id_idx ON quotes (bank_id, owner_id);
CREATE UNIQUE INDEX quotes_quote_number_key ON quotes (bank_id, quote_number);
CREATE INDEX quote_line_items_quote_id_idx ON quote_line_items (bank_id, quote_id);
CREATE INDEX quote_line_items_product_id_idx ON quote_line_items (bank_id, product_id);
CREATE INDEX campaigns_owner_id_idx ON campaigns (bank_id, owner_id);
CREATE INDEX tickets_contact_id_idx ON tickets (bank_id, contact_id);
CREATE INDEX tickets_account_id_idx ON tickets (bank_id, account_id);
CREATE INDEX tickets_status_idx ON tickets (bank_id, status, sla_due);
CREATE INDEX tickets_owner_id_idx ON tickets (bank_id, owner_id);
CREATE INDEX ticket_comments_ticket_id_idx ON ticket_comments (bank_id, ticket_id);
CREATE INDEX ticket_comments_author_id_idx ON ticket_comments (bank_id, author_id);
CREATE INDEX tasks_record_module_idx ON tasks (bank_id, record_module, record_id);
CREATE INDEX tasks_owner_id_idx ON tasks (bank_id, owner_id, completed, due_date);
CREATE INDEX meetings_owner_id_idx ON meetings (bank_id, owner_id);
CREATE INDEX meetings_start_at_idx ON meetings (bank_id, start_at);
CREATE INDEX meeting_attendees_user_id_idx ON meeting_attendees (bank_id, user_id);
CREATE INDEX meeting_contacts_contact_id_idx ON meeting_contacts (bank_id, contact_id);
CREATE INDEX activities_user_id_idx ON activities (bank_id, user_id);
CREATE INDEX activities_record_module_idx ON activities (bank_id, record_module, record_id, at DESC);
CREATE INDEX activities_at_recent_idx ON activities (bank_id, at DESC);
CREATE INDEX audit_log_at_recent_idx ON audit_log (bank_id, at DESC);
CREATE INDEX approvals_requested_by_id_idx ON approvals (bank_id, requested_by_id);
CREATE INDEX approvals_escalate_role_id_idx ON approvals (bank_id, escalate_role_id);
CREATE INDEX approvals_status_idx ON approvals (bank_id, status);
CREATE UNIQUE INDEX search_history_user_id_key ON search_history (bank_id, user_id);
CREATE INDEX ds_datasets_owner_id_idx ON ds_datasets (bank_id, owner_id);
CREATE INDEX ds_runs_dataset_id_idx ON ds_runs (bank_id, dataset_id);
CREATE INDEX ds_runs_started_by_id_idx ON ds_runs (bank_id, started_by_id);
CREATE INDEX ds_runs_status_idx ON ds_runs (bank_id, status);
CREATE INDEX ds_pins_user_id_idx ON ds_pins (bank_id, user_id);
CREATE INDEX ds_pins_run_id_idx ON ds_pins (bank_id, run_id);
