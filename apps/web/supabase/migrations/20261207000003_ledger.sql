-- Pipeline V1 — 0003 karma ledger: one currency, double entry (contract D8, §5).
--
-- Invariants (tested in tests/ledger.sql and tests/concurrency.sh):
--   1. Every txn's entries sum to 0 (deferred constraint trigger).
--   2. User and organization accounts never go below 0 (posting check under
--      SELECT ... FOR UPDATE, plus a CHECK constraint as a backstop).
--   3. idempotency_key is unique per txn: a retried post is a no-op.
--   5. karma_txns and karma_entries are append-only (triggers + no grants).
--   6. lifetime_earned = sum of positive counts_as_earned entries; never decreases.
--   7. app.reconcile() (migration 0004) checks all of the above plus escrow.
--
-- Balance caching: karma_accounts.balance and lifetime_earned are maintained
-- by app.post_txn for 'user' and 'organization' accounts only. The 'escrow' and
-- 'system' singletons are NOT cached (their balance column stays 0) so that
-- they never become a hot row that serialises every intro in the system; their
-- balances are derived from entries by app.account_balance().

begin;

create table if not exists app.karma_accounts (
  id         uuid primary key default gen_random_uuid(),
  owner_kind text not null check (owner_kind in ('user', 'organization', 'escrow', 'system')),
  owner_id   uuid,                                -- profiles.user_id or organizations.id; null for singletons
  balance    integer not null default 0,
  lifetime_earned integer not null default 0 check (lifetime_earned >= 0),
  created_at timestamptz not null default now(),
  unique nulls not distinct (owner_kind, owner_id),
  check ((owner_kind in ('user', 'organization')) = (owner_id is not null)),
  check (owner_kind not in ('user', 'organization') or balance >= 0),
  check (owner_kind in ('user', 'organization') or (balance = 0 and lifetime_earned = 0))
);

create table if not exists app.karma_txns (
  id   uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('grant', 'org_fund', 'hold', 'refund', 'settle', 'bonus', 'adjustment')),
  idempotency_key text not null unique check (char_length(idempotency_key) between 1 and 200),
  intro_id     uuid,                               -- FK added in 0004
  community_id uuid references app.communities (id) on delete set null,
  economy_version int not null references app.economy_config (version),
  created_by uuid,
  reason     text check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists karma_txns_intro_idx on app.karma_txns (intro_id) where intro_id is not null;

create table if not exists app.karma_entries (
  id         bigint generated always as identity primary key,
  txn_id     uuid not null references app.karma_txns (id),
  account_id uuid not null references app.karma_accounts (id),
  amount     integer not null check (amount <> 0),
  counts_as_earned boolean not null default false,
  created_at timestamptz not null default now(),
  check (not counts_as_earned or amount > 0)        -- earned entries are credits only
);
create index if not exists karma_entries_account_idx on app.karma_entries (account_id, id);
create index if not exists karma_entries_txn_idx on app.karma_entries (txn_id);

do $$
declare
  t text;
begin
  foreach t in array array['karma_accounts', 'karma_txns', 'karma_entries'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
revoke all on sequence app.karma_entries_id_seq from public, anon, authenticated, service_role;

-- Append-only.
drop trigger if exists karma_entries_append_only on app.karma_entries;
create trigger karma_entries_append_only before update or delete on app.karma_entries
  for each row execute function app.forbid_mutation();
drop trigger if exists karma_entries_no_truncate on app.karma_entries;
create trigger karma_entries_no_truncate before truncate on app.karma_entries
  for each statement execute function app.forbid_mutation();
drop trigger if exists karma_txns_append_only on app.karma_txns;
create trigger karma_txns_append_only before update or delete on app.karma_txns
  for each row execute function app.forbid_mutation();
drop trigger if exists karma_txns_no_truncate on app.karma_txns;
create trigger karma_txns_no_truncate before truncate on app.karma_txns
  for each statement execute function app.forbid_mutation();

-- Invariant 1: deferred until commit, so a txn's lines can be inserted in any order.
-- SECURITY DEFINER because a deferred trigger fires at COMMIT, outside the
-- api.* definer context, i.e. as the client role (which has no access to app).
create or replace function app.karma_txn_balanced()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sum bigint;
begin
  select coalesce(sum(e.amount), 0) into v_sum from app.karma_entries e where e.txn_id = new.txn_id;
  if v_sum <> 0 then
    raise exception 'karma txn % is unbalanced (sum %)', new.txn_id, v_sum using errcode = '23514';
  end if;
  return null;
end $$;

drop trigger if exists karma_entries_balanced on app.karma_entries;
create constraint trigger karma_entries_balanced after insert on app.karma_entries
  deferrable initially deferred for each row execute function app.karma_txn_balanced();

-- Singleton accounts.
insert into app.karma_accounts (owner_kind, owner_id) values ('system', null), ('escrow', null)
on conflict do nothing;

create or replace function app.system_account() returns uuid
language sql stable set search_path = '' as $$
  select a.id from app.karma_accounts a where a.owner_kind = 'system'
$$;
create or replace function app.escrow_account() returns uuid
language sql stable set search_path = '' as $$
  select a.id from app.karma_accounts a where a.owner_kind = 'escrow'
$$;

create or replace function app.ensure_account(p_kind text, p_owner uuid)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_kind not in ('user', 'organization') or p_owner is null then
    raise exception 'ensure_account: bad owner % %', p_kind, p_owner;
  end if;
  select a.id into v_id from app.karma_accounts a where a.owner_kind = p_kind and a.owner_id = p_owner;
  if v_id is null then
    insert into app.karma_accounts (owner_kind, owner_id) values (p_kind, p_owner)
    on conflict do nothing returning id into v_id;
    if v_id is null then
      select a.id into v_id from app.karma_accounts a where a.owner_kind = p_kind and a.owner_id = p_owner;
    end if;
  end if;
  return v_id;
end $$;

-- Derived balance from entries (used for escrow/system and by reconcile).
create or replace function app.account_balance(p_account uuid) returns bigint
language sql stable set search_path = '' as $$
  select coalesce(sum(e.amount), 0) from app.karma_entries e where e.account_id = p_account
$$;

-- The only way karma moves.
--   p_lines: [{"account": uuid, "amount": int, "earned": bool}, ...], sum = 0.
-- Idempotent on p_key: a repeat returns the original txn with created = false
-- and posts nothing. Locks every balance-tracked account it touches in id order
-- (deterministic, so concurrent posts cannot deadlock on each other), then
-- rejects the post if a user account would go negative (insufficient_karma) or
-- an organization account would (budget_exceeded).
create or replace function app.post_txn(
  p_kind text, p_key text, p_lines jsonb,
  p_intro uuid default null, p_community uuid default null,
  p_actor uuid default null, p_reason text default null,
  out txn_id uuid, out created boolean)
language plpgsql set search_path = '' as $$
declare
  v_sum bigint;
  v_n int;
  r record;
  v_bal int;
  v_kind text;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
    raise exception 'post_txn: at least two lines required';
  end if;
  select coalesce(sum((l ->> 'amount')::int), 0), count(*) filter (where (l ->> 'amount')::int <> 0)
    into v_sum, v_n
  from jsonb_array_elements(p_lines) l;
  if v_sum <> 0 or v_n < 2 then
    raise exception 'post_txn: lines must have >= 2 non-zero amounts summing to 0 (sum %)', v_sum;
  end if;

  insert into app.karma_txns (kind, idempotency_key, intro_id, community_id, economy_version, created_by, reason)
  values (p_kind, p_key, p_intro, p_community, (select c.version from app.economy_current() c), p_actor, p_reason)
  on conflict (idempotency_key) do nothing
  returning id into txn_id;

  if txn_id is null then                          -- replay: no new effect
    select t.id into txn_id from app.karma_txns t where t.idempotency_key = p_key;
    created := false;
    return;
  end if;
  created := true;

  -- Lock balance-tracked accounts in a deterministic order.
  perform 1 from app.karma_accounts a
  where a.id in (select (l ->> 'account')::uuid from jsonb_array_elements(p_lines) l)
    and a.owner_kind in ('user', 'organization')
  order by a.id
  for update;

  for r in
    select (l ->> 'account')::uuid as account_id,
           sum((l ->> 'amount')::int) as amount,
           sum(case when coalesce((l ->> 'earned')::boolean, false) and (l ->> 'amount')::int > 0
                    then (l ->> 'amount')::int else 0 end) as earned
    from jsonb_array_elements(p_lines) l
    group by 1
    order by 1
  loop
    select a.owner_kind, a.balance into v_kind, v_bal from app.karma_accounts a where a.id = r.account_id;
    if v_kind is null then
      raise exception 'post_txn: unknown account %', r.account_id;
    end if;
    if v_kind in ('user', 'organization') then
      if v_bal + r.amount < 0 then
        perform app.fail(case v_kind when 'user' then 'insufficient_karma' else 'budget_exceeded' end);
      end if;
      update app.karma_accounts a
         set balance = a.balance + r.amount,
             lifetime_earned = a.lifetime_earned + r.earned
       where a.id = r.account_id;
    end if;
  end loop;

  insert into app.karma_entries (txn_id, account_id, amount, counts_as_earned)
  select txn_id, (l ->> 'account')::uuid, (l ->> 'amount')::int, coalesce((l ->> 'earned')::boolean, false)
  from jsonb_array_elements(p_lines) l
  where (l ->> 'amount')::int <> 0;
end $$;

-- System -> user grant (signup grant, staff grants). Not counted as earned.
create or replace function app.grant_karma(p_user uuid, p_amount int, p_key text,
                                           p_reason text default null, p_actor uuid default null)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_txn uuid;
begin
  if p_amount <= 0 then return null; end if;
  select t.txn_id into v_txn from app.post_txn('grant', p_key, jsonb_build_array(
    jsonb_build_object('account', app.system_account(), 'amount', -p_amount),
    jsonb_build_object('account', app.ensure_account('user', p_user), 'amount', p_amount)),
    null, null, p_actor, p_reason) t;
  return v_txn;
end $$;

-- System -> organization budget allocation (owner/staff operation).
create or replace function app.org_fund(p_org uuid, p_amount int, p_key text,
                                        p_reason text default null, p_actor uuid default null)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_txn uuid;
  v_created boolean;
begin
  if p_amount <= 0 then raise exception 'org_fund: amount must be positive'; end if;
  select t.txn_id, t.created into v_txn, v_created from app.post_txn('org_fund', p_key, jsonb_build_array(
    jsonb_build_object('account', app.system_account(), 'amount', -p_amount),
    jsonb_build_object('account', app.ensure_account('organization', p_org), 'amount', p_amount)),
    null, null, p_actor, p_reason) t;
  if v_created then
    perform app.audit(p_actor, 'org_fund', 'organization', p_org::text,
                      jsonb_build_object('amount', p_amount, 'txn', v_txn));
  end if;
  return v_txn;
end $$;

revoke all on function app.karma_txn_balanced() from public, anon, authenticated, service_role;
revoke all on function app.system_account() from public, anon, authenticated, service_role;
revoke all on function app.escrow_account() from public, anon, authenticated, service_role;
revoke all on function app.ensure_account(text, uuid) from public, anon, authenticated, service_role;
revoke all on function app.account_balance(uuid) from public, anon, authenticated, service_role;
revoke all on function app.post_txn(text, text, jsonb, uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.grant_karma(uuid, int, text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function app.org_fund(uuid, int, text, text, uuid) from public, anon, authenticated, service_role;

commit;
