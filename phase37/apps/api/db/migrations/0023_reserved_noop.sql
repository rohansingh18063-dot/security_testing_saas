-- 0023_reserved_noop.sql
-- Intentionally empty. Number 0023 was reserved for the 3d (T2 modules) workstream, which turned out to need no schema
-- change. The CI step "Numbers must start at 0001 and be contiguous" fails on a gap, so this placeholder keeps the
-- sequence 0021..0034 unbroken. Do not delete it and do not put DDL here: if 3d ever needs a table, add a NEW migration.
BEGIN;

SELECT 1;

COMMIT;
