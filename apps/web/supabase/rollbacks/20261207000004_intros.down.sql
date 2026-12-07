-- Rollback for migrations/20261207000004_intros.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops the objects (and any data) that migration created. Apply rollbacks in reverse
-- order (0006 first). Never run against a project holding real data without an explicit
-- owner decision and a backup. Tested by tests/run.sh (down to empty, then up again).
begin;
drop function if exists app.reconcile();
drop function if exists app.dispute_resolve(uuid, uuid, text, text);
drop function if exists app.intro_dispute(uuid, uuid, text);
drop function if exists app.intro_expire_due(int);
drop function if exists app.intro_cancel(uuid, uuid);
drop function if exists app.intro_confirm(uuid, uuid, text);
drop function if exists app.intro_accept(uuid, uuid);
drop function if exists app.intro_decline(uuid, uuid);
drop function if exists app.intro_forward(uuid, uuid, text);
drop function if exists app.intro_lock(uuid, uuid);
drop function if exists app.intro_create(uuid, uuid, uuid[], text, text, text, uuid, text);
drop function if exists app.intro_shares(int, uuid[]);
drop function if exists app.intro_refund(app.intro_requests, uuid, text);
drop function if exists app.intro_price(int, jsonb);
drop function if exists app.intro_is_participant(app.intro_requests, uuid);
drop function if exists app.notify(uuid, text, jsonb);
drop function if exists app.intro_log(uuid, uuid, text, jsonb);
alter table if exists app.karma_txns drop constraint if exists karma_txns_intro_fk;
drop table if exists app.intermediary_stats, app.pair_history, app.intro_disputes, app.intro_events, app.intro_requests;
commit;
