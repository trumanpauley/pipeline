-- Rollback for migrations/20261207000007_m4_schema.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops what that migration added and restores, verbatim, the earlier definition of
-- every function it replaced, so the database matches "migrations up to the previous
-- one" (tests/run.sh checks this with a schema fingerprint). Apply rollbacks in reverse
-- order. Never run against a project holding real data without an explicit owner
-- decision and a backup.
begin;

-- restored from 20261207000004_intros.sql
create or replace function app.notify(p_user uuid, p_kind text, p_payload jsonb)
returns void language sql set search_path = '' as $$
  insert into app.notifications (user_id, kind, payload) values (p_user, p_kind, coalesce(p_payload, '{}'));
$$;

-- restored from 20261207000001_foundation.sql
create or replace function app.forbid_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001',
    message = 'invalid_state', detail = format('%s is append-only (%s blocked)', tg_table_name, tg_op);
end $$;

drop trigger if exists karma_entries_earned_guard on app.karma_entries;
drop function if exists app.karma_entry_earned_guard();
drop function if exists app.notification_copy(text, jsonb);
drop table if exists app.relationship_consent_log;

alter table app.notifications drop constraint if exists notifications_kind_m4_check;
drop index if exists app.notifications_unread_idx;
drop index if exists app.notifications_public_id_key;
alter table app.notifications alter column created_at set default now();
alter table app.notifications drop column if exists body, drop column if exists title,
  drop column if exists org_id, drop column if exists community_id,
  drop column if exists intro_id, drop column if exists public_id;

alter table app.karma_entries add constraint karma_entries_check check (not counts_as_earned or amount > 0);

alter table app.karma_txns drop constraint if exists karma_txns_kind_m4_check;
alter table app.karma_txns add constraint karma_txns_kind_check
  check (kind in ('grant', 'org_fund', 'hold', 'refund', 'settle', 'bonus', 'adjustment'));

alter table app.karma_accounts drop constraint if exists karma_accounts_kind_m4_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_owner_m4_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_sign_m4_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_cached_m4_check;
alter table app.karma_accounts add constraint karma_accounts_owner_kind_check
  check (owner_kind in ('user', 'organization', 'escrow', 'system'));
alter table app.karma_accounts add constraint karma_accounts_check
  check ((owner_kind in ('user', 'organization')) = (owner_id is not null));
alter table app.karma_accounts add constraint karma_accounts_check1
  check (owner_kind not in ('user', 'organization') or balance >= 0);
alter table app.karma_accounts add constraint karma_accounts_check2
  check (owner_kind in ('user', 'organization') or (balance = 0 and lifetime_earned = 0));

drop index if exists app.intro_requests_open_idx;
alter table app.intro_requests drop constraint if exists intro_requests_status_m4_check;
alter table app.intro_requests add constraint intro_requests_status_check check (status in
  ('pending', 'forwarded', 'accepted', 'completed', 'declined', 'expired', 'cancelled', 'disputed'));

alter table app.org_karma_policies drop constraint if exists org_karma_policies_period_m4_check;
alter table app.org_karma_policies add constraint org_karma_policies_period_check
  check (period in ('week', 'month', 'year', 'none'));

alter table app.org_members drop constraint if exists org_members_role_m4_check;
alter table app.org_members add constraint org_members_role_check check (role in ('member', 'admin'));

alter table app.profiles add constraint profiles_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete cascade;
alter table app.profiles drop column if exists deleted_at;
commit;
