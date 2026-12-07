-- Rollback for migrations/20261207000002_relationships.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops the objects (and any data) that migration created. Apply rollbacks in reverse
-- order (0006 first). Never run against a project holding real data without an explicit
-- owner decision and a backup. Tested by tests/run.sh (down to empty, then up again).
begin;
drop function if exists app.edge_consented(uuid, uuid, text);
drop function if exists app.comfort_band(smallint);
drop table if exists app.relationship_edges;
commit;
