-- Rollback for migrations/20261207000001_foundation.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops the objects (and any data) that migration created. Apply rollbacks in reverse
-- order (0006 first). Never run against a project holding real data without an explicit
-- owner decision and a backup. Tested by tests/run.sh (down to empty, then up again).
begin;
drop function if exists app.can_see_profile(uuid, uuid);
drop function if exists app.shares_active_community(uuid, uuid);
drop function if exists app.require_profile();
drop function if exists app.require_user();
drop function if exists app.rate_limit_hit(uuid, text, int, interval);
drop function if exists app.audit(uuid, text, text, text, jsonb);
drop function if exists app.routing_current();
drop function if exists app.economy_current();
drop function if exists app.fail(text, text);
drop table if exists app.rate_limits, app.notifications, app.audit_log, app.staff,
  app.org_karma_policies, app.community_incentives, app.routing_config, app.economy_config,
  app.community_members, app.communities, app.org_members, app.organizations,
  app.profile_private, app.profiles;
drop function if exists app.forbid_mutation();
drop function if exists app.routing_weights_valid(jsonb);
drop function if exists app.economy_params_valid(jsonb);
-- Schemas are dropped only if empty (no cascade), so nothing else is ever removed.
drop schema if exists api;
drop schema if exists app;
commit;
