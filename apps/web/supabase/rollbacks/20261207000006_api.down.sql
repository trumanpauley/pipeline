-- Rollback for migrations/20261207000006_api.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops the objects (and any data) that migration created. Apply rollbacks in reverse
-- order (0006 first). Never run against a project holding real data without an explicit
-- owner decision and a backup. Tested by tests/run.sh (down to empty, then up again).
begin;
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname in ('v1_intro_expire', 'v1_reconcile');
  end if;
end $$;
drop function if exists api.karma_summary();
drop function if exists api.intro_dispute(uuid, text);
drop function if exists api.intro_cancel(uuid);
drop function if exists api.intro_confirm(uuid, text);
drop function if exists api.intro_accept(uuid);
drop function if exists api.intro_decline(uuid);
drop function if exists api.intro_forward(uuid, text);
drop function if exists api.intro_sent();
drop function if exists api.intro_inbox();
drop function if exists api.intro_request(uuid, text, text, text, uuid, text);
drop function if exists api.routes_find(uuid, jsonb, int);
drop function if exists api.relationship_remove(uuid);
drop function if exists api.relationship_hide(uuid, boolean);
drop function if exists api.relationship_set_consent(uuid, text);
drop function if exists api.relationship_set(uuid, int, int, text);
drop function if exists api.relationship_list();
drop function if exists api.community_members(uuid, int, int);
drop function if exists api.community_set_routable(uuid, boolean);
drop function if exists api.community_leave(uuid);
drop function if exists api.community_join(uuid);
drop function if exists api.community_discover(text);
drop function if exists api.community_list_mine();
drop function if exists api.people_search(text, int);
drop function if exists api.profile_get(text);
drop function if exists api.profile_me();
drop function if exists api.profile_upsert(text, text, text, text);
drop function if exists api.public_config();
drop function if exists app.funding_options(uuid, int);
drop function if exists app.can_see_community(uuid, uuid);
drop function if exists app.domain_matches(text, text[]);
drop function if exists app.verified_email_domain(uuid);
drop function if exists app.intro_json(uuid, uuid);
drop function if exists app.relationship_json(uuid, uuid);
drop function if exists app.community_json(uuid, uuid);
drop function if exists app.my_profile_json(uuid);
drop function if exists app.profile_json(uuid, uuid);
commit;
