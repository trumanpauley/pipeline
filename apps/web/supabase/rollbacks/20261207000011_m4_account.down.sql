-- Rollback for migrations/20261207000011_m4_account.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops what that migration added and restores, verbatim, the earlier definition of
-- every function it replaced, so the database matches "migrations up to the previous
-- one" (tests/run.sh checks this with a schema fingerprint). Apply rollbacks in reverse
-- order. Never run against a project holding real data without an explicit owner
-- decision and a backup.
begin;
drop trigger if exists pipeline_v1_erase_before_delete on auth.users;
drop function if exists api.account_export();
drop function if exists api.account_delete(text);
drop function if exists app.on_auth_user_delete();
drop function if exists app.account_erase(uuid);
drop function if exists app.redact_jsonb(jsonb, text[]);
drop function if exists app.redact_text(text, text[]);
drop function if exists app.redaction_patterns(text[]);

-- restored from 20261207000001_foundation.sql
create or replace function app.require_user()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    perform app.fail('not_authenticated');
  end if;
  return v_uid;
end $$;

-- restored from 20261207000001_foundation.sql
create or replace function app.require_profile()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
begin
  if not exists (select 1 from app.profiles p where p.user_id = v_uid) then
    perform app.fail('forbidden', 'complete onboarding (profile_upsert) first');
  end if;
  return v_uid;
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.profile_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
begin
  if not exists (select 1 from app.profiles p where p.user_id = v_uid) then
    perform app.fail('not_found');                    -- frontend: go to onboarding
  end if;
  return app.my_profile_json(v_uid);
end $$;

commit;
