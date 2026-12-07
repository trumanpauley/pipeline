-- Pipeline V1 — 0007 milestone 4 schema (docs/V1_API_CONTRACT.md §7, v0.3).
--
-- Additive changes only; every earlier migration stays as it was.
--   * profiles: `deleted_at` tombstones (account_delete keeps a nameless profile
--     row so ledger and intro rows stay valid). The FK profiles -> auth.users
--     (ON DELETE CASCADE) is dropped: a cascade would delete the tombstone, and
--     intro_requests reference profiles without cascade. Migration 0011 instead
--     puts a BEFORE DELETE trigger on auth.users that erases the profile first.
--   * org_members.role gains 'owner' (contract OrgSummary.my_role).
--   * org_karma_policies.period gains 'quarter' (contract OrgPolicy.period).
--   * intro_requests.status gains 'closed': resolved with a refund because the
--     route stopped being usable (consent revoked, hidden, participant deleted).
--   * karma: per-user 'receivable' accounts hold debt (P4); txn kinds
--     'correction' (P3) and 'forfeit' (account deletion); a correction may post
--     NEGATIVE counts_as_earned entries (trigger-enforced, nothing else may).
--   * notifications: contract shape (public uuid id, kind, title, body, links),
--     kinds checked; app.notify writes plain copy with no private data.
--   * relationship_consent_log: the caller's own consent/hide history (export).
--   * append-only tables accept UPDATE only inside account erasure (redaction of
--     free text), never DELETE or TRUNCATE.

begin;

-- ---------------------------------------------------------------------------
-- Profiles: tombstones instead of cascading deletes
-- ---------------------------------------------------------------------------
alter table app.profiles add column if not exists deleted_at timestamptz;
alter table app.profiles drop constraint if exists profiles_user_id_fkey;

-- Organizations: owners are admins with the last word (contract OrgSummary).
alter table app.org_members drop constraint if exists org_members_role_check;
alter table app.org_members drop constraint if exists org_members_role_m4_check;
alter table app.org_members add constraint org_members_role_m4_check
  check (role in ('member', 'admin', 'owner'));

alter table app.org_karma_policies drop constraint if exists org_karma_policies_period_check;
alter table app.org_karma_policies drop constraint if exists org_karma_policies_period_m4_check;
alter table app.org_karma_policies add constraint org_karma_policies_period_m4_check
  check (period in ('week', 'month', 'quarter', 'year', 'none'));

-- ---------------------------------------------------------------------------
-- Intros: 'closed'
-- ---------------------------------------------------------------------------
alter table app.intro_requests drop constraint if exists intro_requests_status_check;
alter table app.intro_requests drop constraint if exists intro_requests_status_m4_check;
alter table app.intro_requests add constraint intro_requests_status_m4_check check (status in
  ('pending', 'forwarded', 'accepted', 'completed', 'declined', 'expired', 'cancelled', 'disputed', 'closed'));
create index if not exists intro_requests_open_idx on app.intro_requests (id)
  where status in ('pending', 'forwarded');

-- ---------------------------------------------------------------------------
-- Ledger: receivables (debt), corrections, forfeits
-- ---------------------------------------------------------------------------
alter table app.karma_accounts drop constraint if exists karma_accounts_owner_kind_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_check1;
alter table app.karma_accounts drop constraint if exists karma_accounts_check2;
alter table app.karma_accounts drop constraint if exists karma_accounts_kind_m4_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_owner_m4_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_sign_m4_check;
alter table app.karma_accounts drop constraint if exists karma_accounts_cached_m4_check;
alter table app.karma_accounts add constraint karma_accounts_kind_m4_check
  check (owner_kind in ('user', 'organization', 'escrow', 'system', 'receivable'));
-- receivable.owner_id = the indebted user's id.
alter table app.karma_accounts add constraint karma_accounts_owner_m4_check
  check ((owner_kind in ('user', 'organization', 'receivable')) = (owner_id is not null));
-- Users and orgs never go negative; a receivable is never positive (it holds
-- minus the debt the user owes).
alter table app.karma_accounts add constraint karma_accounts_sign_m4_check
  check (case owner_kind when 'user' then balance >= 0 when 'organization' then balance >= 0
                         when 'receivable' then balance <= 0 else true end);
-- Escrow/system are derived from entries (never cached); receivables are cached
-- but never earn.
alter table app.karma_accounts add constraint karma_accounts_cached_m4_check
  check (case owner_kind when 'user' then true when 'organization' then true
                         when 'receivable' then lifetime_earned = 0
                         else balance = 0 and lifetime_earned = 0 end);

alter table app.karma_txns drop constraint if exists karma_txns_kind_check;
alter table app.karma_txns drop constraint if exists karma_txns_kind_m4_check;
alter table app.karma_txns add constraint karma_txns_kind_m4_check check (kind in
  ('grant', 'org_fund', 'hold', 'refund', 'settle', 'bonus', 'adjustment', 'correction', 'forfeit'));

-- Earned entries are credits, except in a correction (P3), which reverses them.
alter table app.karma_entries drop constraint if exists karma_entries_check;
create or replace function app.karma_entry_earned_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.counts_as_earned and new.amount < 0
     and (select t.kind from app.karma_txns t where t.id = new.txn_id) is distinct from 'correction' then
    raise exception 'karma_entries earned check: negative counts_as_earned entries are only allowed in correction txns'
      using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists karma_entries_earned_guard on app.karma_entries;
create trigger karma_entries_earned_guard before insert on app.karma_entries
  for each row execute function app.karma_entry_earned_guard();

-- ---------------------------------------------------------------------------
-- Notifications (contract Notification)
-- ---------------------------------------------------------------------------
alter table app.notifications add column if not exists public_id uuid not null default gen_random_uuid();
alter table app.notifications add column if not exists intro_id uuid references app.intro_requests (id);
alter table app.notifications add column if not exists community_id uuid references app.communities (id) on delete set null;
alter table app.notifications add column if not exists org_id uuid references app.organizations (id) on delete set null;
alter table app.notifications add column if not exists title text;
alter table app.notifications add column if not exists body text;
-- clock_timestamp: several notices for one user in one transaction (e.g. a
-- deletion closing many intros) keep distinct, ordered timestamps for keyset
-- pagination.
alter table app.notifications alter column created_at set default clock_timestamp();
create unique index if not exists notifications_public_id_key on app.notifications (public_id);
create index if not exists notifications_unread_idx on app.notifications (user_id) where read_at is null;
alter table app.notifications drop constraint if exists notifications_kind_m4_check;
alter table app.notifications add constraint notifications_kind_m4_check check (kind in
  ('intro_received', 'intro_forwarded_to_you', 'intro_accepted', 'intro_completed', 'intro_closed',
   'intro_expired', 'intro_reward', 'intro_refund', 'dispute_opened', 'dispute_resolved',
   'join_request', 'join_approved', 'karma_correction'));

-- Plain, kind copy. Never names, ratings, balances, or who declined (P6).
create or replace function app.notification_copy(p_kind text, p_payload jsonb, out title text, out body text)
language plpgsql stable set search_path = '' as $$
declare
  v_comm text := (select c.name from app.communities c
                  where c.id = nullif(p_payload ->> 'community_id', '')::uuid);
  v_refund text := case when coalesce((p_payload ->> 'refunded')::boolean, false)
                        then ' · your karma was refunded.' else '.' end;
  v_target boolean := (p_payload ->> 'role') = 'target';
begin
  case p_kind
  when 'intro_received' then
    title := 'New introduction request';
    body := case when v_target then 'Someone would like to be introduced to you. Take a look when you have a moment.'
                 else 'Someone asked for your help with an introduction. You can pass it on or say no, whichever suits you.' end;
  when 'intro_forwarded_to_you' then
    title := 'An introduction was passed to you';
    body := case when v_target then 'Someone would like to be introduced to you. Take a look when you have a moment.'
                 else 'Someone asked for your help passing an introduction along. You can pass it on or say no.' end;
  when 'intro_accepted' then
    title := 'Your introduction was accepted';
    body := 'The person you asked to meet is happy to be introduced. You will hear when it is confirmed.';
  when 'intro_completed' then
    title := 'Introduction complete';
    body := 'Your introduction is confirmed. Thank you for asking kindly.';
  when 'intro_closed' then
    title := 'Your request couldn''t go ahead';
    body := 'This introduction couldn''t go ahead' || v_refund;
  when 'intro_expired' then
    title := 'Your request expired';
    body := 'It wasn''t picked up in time, so it has closed' || v_refund;
  when 'intro_reward' then
    title := 'Thanks for helping';
    body := 'An introduction you helped with was completed · karma has been added to your account.';
  when 'intro_refund' then
    title := 'Request cancelled';
    body := 'Your request was cancelled' || v_refund;
  when 'dispute_opened' then
    title := 'We received your report';
    body := 'Thank you for letting us know. We will review it and get back to you.';
  when 'dispute_resolved' then
    case p_payload ->> 'variant'
    when 'reward_reversed' then
      title := 'A reward was reviewed';
      body := 'After a review, the karma for an introduction you helped with was reversed. '
              'Anything you could not cover will be repaid from karma you earn next.';
    when 'rewarded' then
      title := 'Thanks for helping';
      body := 'After a review, you have been thanked with karma for an introduction you helped with.';
    else
      title := 'Your report was reviewed';
      body := 'Thank you for your patience. Our team has reviewed your report' || v_refund;
    end case;
  when 'join_request' then
    title := 'New request to join ' || coalesce(v_comm, 'your community');
    body := 'Someone asked to join. You can review requests in the community settings.';
  when 'join_approved' then
    title := 'Welcome to ' || coalesce(v_comm, 'the community');
    body := 'Your request to join was approved.';
  when 'karma_correction' then
    title := 'A karma correction was made';
    body := 'After a review, a reward was reversed. If this leaves an amount owed, karma you earn next repays it first.';
  else
    raise exception 'app.notification_copy: unknown kind %', p_kind;
  end case;
end $$;

-- The notification helper. p_payload carries ids and flags only:
--   intro_id, community_id, org_id (links), role, refunded, variant (copy).
-- Deleted (tombstoned) users get nothing.
create or replace function app.notify(p_user uuid, p_kind text, p_payload jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_payload jsonb := coalesce(p_payload, '{}');
  c record;
begin
  if p_user is null or not exists (select 1 from app.profiles p where p.user_id = p_user and p.deleted_at is null) then
    return;
  end if;
  select * into c from app.notification_copy(p_kind, v_payload);
  insert into app.notifications (user_id, kind, payload, intro_id, community_id, org_id, title, body)
  values (p_user, p_kind,
          v_payload - 'intro_id' - 'community_id' - 'org_id',
          nullif(v_payload ->> 'intro_id', '')::uuid,
          nullif(v_payload ->> 'community_id', '')::uuid,
          nullif(v_payload ->> 'org_id', '')::uuid,
          c.title, c.body);
end $$;

-- ---------------------------------------------------------------------------
-- Consent history (owner-only; exported, deleted with the account)
-- ---------------------------------------------------------------------------
create table if not exists app.relationship_consent_log (
  id         bigint generated always as identity primary key,
  rater_id   uuid not null references app.profiles (user_id) on delete cascade,
  ratee_id   uuid not null references app.profiles (user_id) on delete cascade,
  field      text not null check (field in ('route_consent', 'hidden_from_routing', 'removed')),
  old_value  text,
  new_value  text,
  changed_at timestamptz not null default now()
);
create index if not exists relationship_consent_log_rater_idx on app.relationship_consent_log (rater_id, id);
create index if not exists relationship_consent_log_ratee_idx on app.relationship_consent_log (ratee_id);
alter table app.relationship_consent_log enable row level security;
revoke all on table app.relationship_consent_log from public, anon, authenticated, service_role;
revoke all on sequence app.relationship_consent_log_id_seq from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Append-only guard: UPDATE is allowed only while app.account_erase redacts
-- free text (transaction-local flag). DELETE and TRUNCATE always raise.
-- Clients have no table privileges at all, so they cannot reach this path.
-- ---------------------------------------------------------------------------
create or replace function app.forbid_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.erasure_in_progress', true) = 'on' then
    return new;
  end if;
  raise exception using errcode = 'P0001',
    message = 'invalid_state', detail = format('%s is append-only (%s blocked)', tg_table_name, tg_op);
end $$;

revoke all on function app.karma_entry_earned_guard() from public, anon, authenticated, service_role;
revoke all on function app.notification_copy(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.notify(uuid, text, jsonb) from public, anon, authenticated, service_role;

commit;
