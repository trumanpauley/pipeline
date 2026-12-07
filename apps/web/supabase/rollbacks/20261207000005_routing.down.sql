-- Rollback for migrations/20261207000005_routing.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops the objects (and any data) that migration created. Apply rollbacks in reverse
-- order (0006 first). Never run against a project holding real data without an explicit
-- owner decision and a backup. Tested by tests/run.sh (down to empty, then up again).
begin;
drop function if exists app.hop_reasons(uuid, uuid, uuid);
drop function if exists app.routes_find_core(uuid, uuid, jsonb, int, boolean);
drop function if exists app.hop_z(uuid, uuid, int, int, boolean, jsonb);
commit;
