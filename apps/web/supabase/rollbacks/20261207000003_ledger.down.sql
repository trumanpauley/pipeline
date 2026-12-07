-- Rollback for migrations/20261207000003_ledger.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops the objects (and any data) that migration created. Apply rollbacks in reverse
-- order (0006 first). Never run against a project holding real data without an explicit
-- owner decision and a backup. Tested by tests/run.sh (down to empty, then up again).
begin;
drop function if exists app.org_fund(uuid, int, text, text, uuid);
drop function if exists app.grant_karma(uuid, int, text, text, uuid);
drop function if exists app.post_txn(text, text, jsonb, uuid, uuid, uuid, text);
drop function if exists app.account_balance(uuid);
drop function if exists app.ensure_account(text, uuid);
drop function if exists app.escrow_account();
drop function if exists app.system_account();
drop table if exists app.karma_entries, app.karma_txns, app.karma_accounts;
drop function if exists app.karma_txn_balanced();
commit;
