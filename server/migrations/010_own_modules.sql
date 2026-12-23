-- 010: records of the modules a bank makes itself (Phase 4, design/v3/modules.html).
--
-- One table holds the records of every such module: `module` says which. The values of the fields
-- made for it are in `custom`, as for every other module. What a module is made of (its name, stages
-- and switches) is Setup data, kept in bank_settings with the kind 'modules'.
CREATE TABLE own_records (
  bank_id                text NOT NULL REFERENCES banks (id) ON DELETE CASCADE,
  id                     text NOT NULL,
  module                 text NOT NULL,
  name                   text NOT NULL,
  stage                  text,
  stage_at               timestamptz,
  owner_id               text,
  branch_id              text,
  layout_name            text,
  record_type_id         text,
  next_step              text,
  stage_history          jsonb NOT NULL DEFAULT '[]',
  custom                 jsonb NOT NULL DEFAULT '{}',
  created_by_id          text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  seq                    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bank_id, id)
);
CREATE INDEX own_records_module_idx ON own_records (bank_id, module);
