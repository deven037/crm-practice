-- 003: the old records table goes (Phase 3c, last step). Every bank's data now lives
-- in the tables of 001 and 002; records was kept only so each bank could be copied
-- across the first time it loaded.
--
-- Safety: if any bank still has rows in records that were never copied across, this
-- migration stops with an error and changes nothing (it runs in one transaction).
-- Loading that bank once with the previous version of the API copies it.

-- (A new database never had records, so the check is built only when the table exists.)
DO $$
DECLARE
  left_behind boolean;
BEGIN
  IF to_regclass('records') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM records r JOIN banks b ON b.id = r.bank_id WHERE NOT b.data_in_tables)'
      INTO left_behind;
    IF left_behind THEN
      RAISE EXCEPTION 'records still holds data of a bank that has not moved into the tables';
    END IF;
  END IF;
END $$;

DROP TABLE IF EXISTS records;

-- Only the move read this.
ALTER TABLE banks DROP COLUMN IF EXISTS data_in_tables;
