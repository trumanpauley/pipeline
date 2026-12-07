-- Pipeline V1 — 0004 introductions: state machine, escrow, settlement,
-- disputes, expiry, reconciliation (contract D6, D10, §3, §5).
--
--             request: hold funding -> escrow
--   pending --(current intermediary forwards)--> forwarded --> ... (hop by hop)
--      |                                               |
--      |  (target is current holder) accept ----------> accepted --(target confirms)--> completed
--      |                                                   |                     settle: escrow -> intermediaries
--      +-- decline (current holder, or target while accepted) -> declined   refund: escrow -> funding (once)
--      +-- cancel (requester, before any forward) ---------------> cancelled  refund
--      +-- expires_at passes (app.intro_expire_due) -------------> expired    refund
--   completed --(requester disputes in window)--> disputed --(staff)--> completed (+ adjustment if upheld)
--   expired (after accept) --(intermediary disputes)--> disputed --(staff)--> expired (+ adjustment if upheld)
--
-- Lock order everywhere: the intro_requests row first, then karma accounts in
-- id order (app.post_txn). intro creation locks only accounts (new row).

begin;

create table if not exists app.intro_requests (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references app.profiles (user_id),
  target_id    uuid not null references app.profiles (user_id),
  route        uuid[] not null default '{}',     -- intermediaries in order, snapshotted at request
  route_id     text not null,
  current_hop  smallint not null default 0,      -- number of forwards so far (0..k)
  current_holder uuid references app.profiles (user_id),  -- who must act next (null when resolved)
  message      text not null check (char_length(message) between 1 and 2000),
  status text not null check (status in
    ('pending', 'forwarded', 'accepted', 'completed', 'declined', 'expired', 'cancelled', 'disputed')),
  price        integer not null check (price >= 0),
  funding      text not null check (funding in ('personal', 'organization')),
  funding_account uuid not null references app.karma_accounts (id),
  funding_org  uuid references app.organizations (id),
  community_id uuid references app.communities (id) on delete set null,   -- attribution
  economy_version int not null references app.economy_config (version),
  routing_version int not null references app.routing_config (version),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  unique (requester_id, idempotency_key),
  check (requester_id <> target_id),
  check (not (requester_id = any (route)) and not (target_id = any (route))),
  check (current_hop between 0 and coalesce(array_length(route, 1), 0)),
  check ((funding = 'organization') = (funding_org is not null))
);
create index if not exists intro_requests_requester_idx on app.intro_requests (requester_id, created_at desc);
create index if not exists intro_requests_target_idx on app.intro_requests (target_id);
create index if not exists intro_requests_holder_idx on app.intro_requests (current_holder)
  where status in ('pending', 'forwarded', 'accepted');
create index if not exists intro_requests_route_gin on app.intro_requests using gin (route);
create index if not exists intro_requests_expiry_idx on app.intro_requests (expires_at)
  where status in ('pending', 'forwarded', 'accepted');
create index if not exists intro_requests_org_idx on app.intro_requests (funding_org, requester_id, created_at)
  where funding_org is not null;
-- At most one open request per (requester, target) pair.
create unique index if not exists intro_requests_one_open_per_pair
  on app.intro_requests (requester_id, target_id) where status in ('pending', 'forwarded', 'accepted');

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'karma_txns_intro_fk') then
    alter table app.karma_txns add constraint karma_txns_intro_fk
      foreign key (intro_id) references app.intro_requests (id);
  end if;
end $$;

create table if not exists app.intro_events (            -- append-only audit trail
  id         bigint generated always as identity primary key,
  intro_id   uuid not null references app.intro_requests (id),
  actor_id   uuid,
  kind       text not null,
  detail     jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists intro_events_intro_idx on app.intro_events (intro_id, id);

create table if not exists app.intro_disputes (
  id         uuid primary key default gen_random_uuid(),
  intro_id   uuid not null references app.intro_requests (id),
  opened_by  uuid not null references app.profiles (user_id),
  reason     text not null check (char_length(reason) between 1 and 1000),
  status     text not null default 'open' check (status in ('open', 'upheld', 'rejected')),
  previous_status text not null,
  resolved_by uuid,
  resolution_note text check (char_length(resolution_note) <= 1000),
  adjustment_txn uuid references app.karma_txns (id),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index if not exists intro_disputes_one_open on app.intro_disputes (intro_id) where status = 'open';

-- Routing signals derived from completed intros (server-side only).
create table if not exists app.pair_history (            -- unordered pair, a < b
  a uuid not null references app.profiles (user_id) on delete cascade,
  b uuid not null references app.profiles (user_id) on delete cascade,
  completed integer not null default 0,
  primary key (a, b),
  check (a < b)
);
create table if not exists app.intermediary_stats (
  user_id   uuid primary key references app.profiles (user_id) on delete cascade,
  asked     integer not null default 0,
  completed integer not null default 0
);

do $$
declare
  t text;
begin
  foreach t in array array['intro_requests', 'intro_events', 'intro_disputes', 'pair_history', 'intermediary_stats'] loop
    execute format('alter table app.%I enable row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
revoke all on sequence app.intro_events_id_seq from public, anon, authenticated, service_role;

drop trigger if exists intro_events_append_only on app.intro_events;
create trigger intro_events_append_only before update or delete on app.intro_events
  for each row execute function app.forbid_mutation();
drop trigger if exists intro_events_no_truncate on app.intro_events;
create trigger intro_events_no_truncate before truncate on app.intro_events
  for each statement execute function app.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function app.intro_log(p_intro uuid, p_actor uuid, p_kind text, p_detail jsonb default '{}')
returns void language sql set search_path = '' as $$
  insert into app.intro_events (intro_id, actor_id, kind, detail) values (p_intro, p_actor, p_kind, coalesce(p_detail, '{}'));
$$;

create or replace function app.notify(p_user uuid, p_kind text, p_payload jsonb)
returns void language sql set search_path = '' as $$
  insert into app.notifications (user_id, kind, payload) values (p_user, p_kind, coalesce(p_payload, '{}'));
$$;

create or replace function app.intro_is_participant(p_intro app.intro_requests, p_user uuid)
returns boolean language sql immutable set search_path = '' as $$
  select p_user = p_intro.requester_id or p_user = p_intro.target_id or p_user = any (p_intro.route)
$$;

-- Price from config: per_intermediary * k, clamped to [min, max]. The
-- per-community bonus (community_incentives) is paid by the system account on
-- settlement, so the price shown in routes_find never depends on attribution.
create or replace function app.intro_price(p_intermediaries int, p_params jsonb)
returns integer language sql immutable set search_path = '' as $$
  select least((p_params #>> '{intro_price,max}')::int,
               greatest((p_params #>> '{intro_price,min}')::int,
                        (p_params #>> '{intro_price,per_intermediary}')::int * p_intermediaries))
$$;

-- Refund the hold exactly once (idempotency key 'refund:<intro>').
create or replace function app.intro_refund(p_intro app.intro_requests, p_actor uuid, p_reason text)
returns void language plpgsql set search_path = '' as $$
begin
  if p_intro.price > 0 then
    perform app.post_txn('refund', 'refund:' || p_intro.id, jsonb_build_array(
      jsonb_build_object('account', app.escrow_account(), 'amount', -p_intro.price),
      jsonb_build_object('account', p_intro.funding_account, 'amount', p_intro.price)),
      p_intro.id, p_intro.community_id, p_actor, p_reason);
  end if;
end $$;

-- Equal split; the remainder goes to the FIRST intermediary (documented in README).
create or replace function app.intro_shares(p_price int, p_route uuid[])
returns table (user_id uuid, amount int) language sql immutable set search_path = '' as $$
  select r.u, (p_price / cardinality(p_route)) + case when r.ord = 1 then p_price % cardinality(p_route) else 0 end
  from unnest(p_route) with ordinality as r(u, ord)
  where cardinality(p_route) > 0
$$;

-- ---------------------------------------------------------------------------
-- Create (called by api.intro_request after server-side route validation)
-- ---------------------------------------------------------------------------
create or replace function app.intro_create(
  p_requester uuid, p_target uuid, p_route uuid[], p_route_id text, p_message text,
  p_funding text, p_org_id uuid, p_key text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_eco record;
  v_routing_version int := (select c.version from app.routing_current() c);
  v_k int := coalesce(cardinality(p_route), 0);
  v_price int;
  v_user_acct uuid := app.ensure_account('user', p_requester);
  v_org_acct uuid;
  v_fund_acct uuid;
  v_policy app.org_karma_policies;
  v_community uuid;
  v_spent bigint;
  v_since timestamptz;
  v_id uuid;
  v_first uuid := coalesce(p_route[1], p_target);
  v_bal int;
begin
  select * into v_eco from app.economy_current();

  select r.id into v_id from app.intro_requests r where r.requester_id = p_requester and r.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;

  if p_funding not in ('personal', 'organization') then perform app.fail('invalid_input', 'p_funding'); end if;
  if p_funding = 'personal' and p_org_id is not null then perform app.fail('invalid_input', 'p_org_id'); end if;

  if p_funding = 'organization' then
    if p_org_id is null then perform app.fail('invalid_input', 'p_org_id required'); end if;
    if not exists (select 1 from app.org_members m where m.org_id = p_org_id and m.user_id = p_requester) then
      perform app.fail('forbidden', 'not an org member');
    end if;
    select * into v_policy from app.org_karma_policies p where p.org_id = p_org_id;
    if not found or not v_policy.enabled
       or not coalesce((v_eco.params #>> '{institutional,can_fund_member_requests}')::boolean, false) then
      perform app.fail('forbidden', 'organization funding not enabled');
    end if;
    v_org_acct := app.ensure_account('organization', p_org_id);
  end if;
  v_fund_acct := coalesce(v_org_acct, v_user_acct);

  -- Serialise this requester's (and this org's) postings: deterministic order.
  perform 1 from app.karma_accounts a where a.id in (v_user_acct, v_org_acct) order by a.id for update;

  -- Replay check again under the lock (concurrent retries with the same key).
  select r.id into v_id from app.intro_requests r where r.requester_id = p_requester and r.idempotency_key = p_key;
  if v_id is not null then return v_id; end if;

  if exists (select 1 from app.intro_requests r
             where r.requester_id = p_requester and r.target_id = p_target
               and r.status in ('pending', 'forwarded', 'accepted')) then
    perform app.fail('duplicate_request');
  end if;
  if exists (select 1 from app.intro_requests r
             where r.requester_id = p_requester and r.target_id = p_target
               and r.status in ('declined', 'expired')
               and r.resolved_at > now() - make_interval(hours => (v_eco.params ->> 'retry_cooldown_hours')::int)) then
    perform app.fail('rate_limited', 'retry cooldown');
  end if;
  if (select count(*) from app.intro_requests r
      where r.requester_id = p_requester and r.created_at > now() - interval '1 day')
     >= (v_eco.params #>> '{rate_limits,intro_requests_per_day}')::int then
    perform app.fail('rate_limited');
  end if;

  v_price := app.intro_price(v_k, v_eco.params);

  if p_funding = 'organization' then
    if v_policy.max_price_per_request is not null and v_price > v_policy.max_price_per_request then
      perform app.fail('budget_exceeded', 'price above org per-request maximum');
    end if;
    if v_policy.eligible_community_ids is not null then
      select cm.community_id into v_community
      from app.community_members cm
      where cm.user_id = p_requester and cm.status = 'active'
        and cm.community_id = any (v_policy.eligible_community_ids)
      order by cm.community_id limit 1;
      if v_community is null then
        perform app.fail('forbidden', 'not a member of an eligible community');
      end if;
    end if;
    v_since := case v_policy.period
      when 'week' then date_trunc('week', now()) when 'month' then date_trunc('month', now())
      when 'year' then date_trunc('year', now()) else '-infinity'::timestamptz end;
    select coalesce(sum(r.price), 0) into v_spent
    from app.intro_requests r
    where r.funding_org = p_org_id and r.requester_id = p_requester and r.created_at >= v_since
      and r.status not in ('declined', 'expired', 'cancelled');        -- refunded holds don't count
    if v_spent + v_price > v_policy.per_member_cap then
      perform app.fail('budget_exceeded', 'per-member cap reached');
    end if;
    select a.balance into v_bal from app.karma_accounts a where a.id = v_org_acct;
    if v_bal < v_price then perform app.fail('budget_exceeded', 'organization budget exhausted'); end if;
  else
    select a.balance into v_bal from app.karma_accounts a where a.id = v_user_acct;
    if v_bal < v_price then perform app.fail('insufficient_karma'); end if;
  end if;

  -- Attribution: a community shared by the requester and the first person asked.
  if v_community is null then
    select a.community_id into v_community
    from app.community_members a
    join app.community_members b on b.community_id = a.community_id
    join app.communities c on c.id = a.community_id
    where a.user_id = p_requester and a.status = 'active'
      and b.user_id = v_first and b.status = 'active'
    order by (c.org_id is not distinct from p_org_id) desc, c.id
    limit 1;
  end if;

  insert into app.intro_requests (requester_id, target_id, route, route_id, current_hop, current_holder,
                                  message, status, price, funding, funding_account, funding_org, community_id,
                                  economy_version, routing_version, idempotency_key, expires_at)
  values (p_requester, p_target, coalesce(p_route, '{}'), p_route_id, 0, v_first,
          p_message, 'pending', v_price, p_funding, v_fund_acct, p_org_id, v_community,
          v_eco.version, v_routing_version, p_key,
          now() + make_interval(hours => (v_eco.params #>> '{expiry_hours,per_hop}')::int))
  returning id into v_id;

  if v_price > 0 then
    perform app.post_txn('hold', 'hold:' || v_id, jsonb_build_array(
      jsonb_build_object('account', v_fund_acct, 'amount', -v_price),
      jsonb_build_object('account', app.escrow_account(), 'amount', v_price)),
      v_id, v_community, p_requester, 'intro hold');
  end if;

  perform app.intro_log(v_id, p_requester, 'requested', jsonb_build_object('intermediaries', v_k, 'price', v_price,
                        'funding', p_funding, 'idempotency_key', p_key));
  if v_k > 0 then
    insert into app.intermediary_stats as s (user_id, asked) values (v_first, 1)
    on conflict (user_id) do update set asked = s.asked + 1;
  end if;
  perform app.notify(v_first, 'intro_waiting', jsonb_build_object('intro_id', v_id));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Transitions. Each locks the intro row first. Errors:
--   not_found     caller is not a participant (existence is not revealed)
--   forbidden     participant, but not the person allowed to act
--   invalid_state wrong status for this transition
-- ---------------------------------------------------------------------------
create or replace function app.intro_lock(p_intro uuid, p_actor uuid)
returns app.intro_requests language plpgsql set search_path = '' as $$
declare
  r app.intro_requests;
begin
  select * into r from app.intro_requests i where i.id = p_intro for update;
  if not found or not app.intro_is_participant(r, p_actor) then
    perform app.fail('not_found');
  end if;
  return r;
end $$;

create or replace function app.intro_forward(p_actor uuid, p_intro uuid, p_note text default null)
returns void language plpgsql set search_path = '' as $$
declare
  r app.intro_requests := app.intro_lock(p_intro, p_actor);
  v_k int := cardinality(r.route);
  v_next uuid;
  v_hours int := (select (c.params #>> '{expiry_hours,per_hop}')::int from app.economy_current() c);
begin
  if r.status not in ('pending', 'forwarded') then perform app.fail('invalid_state'); end if;
  if r.current_holder is distinct from p_actor then perform app.fail('forbidden'); end if;
  if r.current_hop >= v_k then perform app.fail('invalid_state', 'the target accepts or declines'); end if;
  if p_note is not null and char_length(p_note) > 1000 then perform app.fail('invalid_input', 'p_note'); end if;

  v_next := case when r.current_hop + 1 < v_k then r.route[r.current_hop + 2] else r.target_id end;
  update app.intro_requests i
     set current_hop = i.current_hop + 1, current_holder = v_next, status = 'forwarded',
         expires_at = now() + make_interval(hours => v_hours), updated_at = now()
   where i.id = r.id;
  perform app.intro_log(r.id, p_actor, 'forwarded', jsonb_build_object('hop', r.current_hop + 1, 'note', p_note));
  if v_next <> r.target_id then
    insert into app.intermediary_stats as s (user_id, asked) values (v_next, 1)
    on conflict (user_id) do update set asked = s.asked + 1;
  end if;
  perform app.notify(v_next, 'intro_waiting', jsonb_build_object('intro_id', r.id));
end $$;

create or replace function app.intro_decline(p_actor uuid, p_intro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  r app.intro_requests := app.intro_lock(p_intro, p_actor);
begin
  if r.status in ('pending', 'forwarded') then
    if r.current_holder is distinct from p_actor then perform app.fail('forbidden'); end if;
  elsif r.status = 'accepted' then
    if p_actor <> r.target_id then perform app.fail('forbidden'); end if;
  else
    perform app.fail('invalid_state');
  end if;
  update app.intro_requests i set status = 'declined', current_holder = null, resolved_at = now(), updated_at = now()
   where i.id = r.id;
  perform app.intro_refund(r, p_actor, 'declined');
  -- The actor is recorded for audit only; the requester is told "not available".
  perform app.intro_log(r.id, p_actor, 'declined', '{}');
  perform app.notify(r.requester_id, 'intro_unavailable', jsonb_build_object('intro_id', r.id));
end $$;

create or replace function app.intro_accept(p_actor uuid, p_intro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  r app.intro_requests := app.intro_lock(p_intro, p_actor);
  v_hours int := (select (c.params #>> '{expiry_hours,confirm}')::int from app.economy_current() c);
begin
  if p_actor <> r.target_id then perform app.fail('forbidden'); end if;
  if r.status not in ('pending', 'forwarded') or r.current_holder is distinct from p_actor then
    perform app.fail('invalid_state');
  end if;
  update app.intro_requests i
     set status = 'accepted', expires_at = now() + make_interval(hours => v_hours), updated_at = now()
   where i.id = r.id;
  perform app.intro_log(r.id, p_actor, 'accepted', '{}');
  perform app.notify(r.requester_id, 'intro_accepted', jsonb_build_object('intro_id', r.id));
end $$;

create or replace function app.intro_confirm(p_actor uuid, p_intro uuid, p_key text)
returns void language plpgsql set search_path = '' as $$
declare
  r app.intro_requests := app.intro_lock(p_intro, p_actor);
  v_lines jsonb;
  v_bonus int;
  s record;
  i int;
begin
  if p_actor <> r.target_id then perform app.fail('forbidden'); end if;
  if r.status = 'completed' then return; end if;                 -- idempotent: pays once
  if r.status <> 'accepted' then perform app.fail('invalid_state'); end if;

  update app.intro_requests i2 set status = 'completed', current_holder = null, resolved_at = now(), updated_at = now()
   where i2.id = r.id;

  if r.price > 0 and cardinality(r.route) > 0 then
    select jsonb_build_array(jsonb_build_object('account', app.escrow_account(), 'amount', -r.price))
           || jsonb_agg(jsonb_build_object('account', app.ensure_account('user', sh.user_id),
                                           'amount', sh.amount, 'earned', true))
      into v_lines
    from app.intro_shares(r.price, r.route) sh where sh.amount > 0;
    perform app.post_txn('settle', 'settle:' || r.id, v_lines, r.id, r.community_id, p_actor, 'intro completed');
  end if;

  -- Optional per-community bonus, paid by the system account.
  select (ci.params ->> 'bonus_per_intermediary')::int into v_bonus
  from app.community_incentives ci
  where ci.community_id = r.community_id and ci.version = r.economy_version
    and ci.effective_from <= now() and (ci.effective_until is null or ci.effective_until > now());
  if coalesce(v_bonus, 0) > 0 and cardinality(r.route) > 0 then
    select jsonb_build_array(jsonb_build_object('account', app.system_account(), 'amount', -v_bonus * cardinality(r.route)))
           || jsonb_agg(jsonb_build_object('account', app.ensure_account('user', u), 'amount', v_bonus, 'earned', true))
      into v_lines
    from unnest(r.route) u;
    perform app.post_txn('bonus', 'bonus:' || r.id, v_lines, r.id, r.community_id, p_actor, 'community incentive');
  end if;

  -- Routing signals.
  for i in 0 .. cardinality(r.route) loop
    insert into app.pair_history as ph (a, b, completed)
    select least(x, y), greatest(x, y), 1
    from (select case when i = 0 then r.requester_id else r.route[i] end as x,
                 case when i = cardinality(r.route) then r.target_id else r.route[i + 1] end as y) q
    on conflict (a, b) do update set completed = ph.completed + 1;
  end loop;
  insert into app.intermediary_stats as st (user_id, completed)
  select u, 1 from unnest(r.route) u
  on conflict (user_id) do update set completed = st.completed + 1;

  perform app.intro_log(r.id, p_actor, 'completed', jsonb_build_object('idempotency_key', p_key));
  perform app.notify(r.requester_id, 'intro_completed', jsonb_build_object('intro_id', r.id));
  for s in select u from unnest(r.route) u loop
    perform app.notify(s.u, 'intro_thanks', jsonb_build_object('intro_id', r.id));
  end loop;
end $$;

create or replace function app.intro_cancel(p_actor uuid, p_intro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  r app.intro_requests := app.intro_lock(p_intro, p_actor);
begin
  if p_actor <> r.requester_id then perform app.fail('forbidden'); end if;
  if r.status <> 'pending' or r.current_hop <> 0 then perform app.fail('invalid_state'); end if;
  update app.intro_requests i set status = 'cancelled', current_holder = null, resolved_at = now(), updated_at = now()
   where i.id = r.id;
  perform app.intro_refund(r, p_actor, 'cancelled');
  perform app.intro_log(r.id, p_actor, 'cancelled', '{}');
end $$;

-- pg_cron: every 5 minutes. Safe to run concurrently (SKIP LOCKED).
create or replace function app.intro_expire_due(p_limit int default 500)
returns integer language plpgsql set search_path = '' as $$
declare
  r app.intro_requests;
  n int := 0;
begin
  for r in
    select * from app.intro_requests i
    where i.status in ('pending', 'forwarded', 'accepted') and i.expires_at <= now()
    order by i.expires_at
    limit p_limit
    for update skip locked
  loop
    update app.intro_requests i set status = 'expired', current_holder = null, resolved_at = now(), updated_at = now()
     where i.id = r.id;
    perform app.intro_refund(r, null, 'expired');
    perform app.intro_log(r.id, null, 'expired', jsonb_build_object('from_status', r.status));
    perform app.notify(r.requester_id, 'intro_unavailable', jsonb_build_object('intro_id', r.id));
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Disputes (D6)
--   requester:    a 'completed' intro (claims it did not really happen)
--   intermediary: an 'expired' intro that had been accepted (target never confirmed)
--   within economy_config.dispute_window_days of resolved_at
-- ---------------------------------------------------------------------------
create or replace function app.intro_dispute(p_actor uuid, p_intro uuid, p_reason text)
returns uuid language plpgsql set search_path = '' as $$
declare
  r app.intro_requests := app.intro_lock(p_intro, p_actor);
  v_days int := (select (c.params ->> 'dispute_window_days')::int from app.economy_current() c);
  v_id uuid;
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 1000 then
    perform app.fail('invalid_input', 'p_reason');
  end if;
  if p_actor = r.target_id then perform app.fail('forbidden'); end if;
  if exists (select 1 from app.intro_disputes d where d.intro_id = r.id) then   -- one dispute per intro
    perform app.fail('duplicate_request');
  end if;
  if p_actor = r.requester_id then
    if r.status <> 'completed' then perform app.fail('invalid_state'); end if;
  else                                                    -- an intermediary
    if r.status <> 'expired' or not exists (select 1 from app.intro_events e
                                            where e.intro_id = r.id and e.kind = 'accepted') then
      perform app.fail('invalid_state');
    end if;
  end if;
  if r.resolved_at < now() - make_interval(days => v_days) then
    perform app.fail('invalid_state', 'dispute window closed');
  end if;

  insert into app.intro_disputes (intro_id, opened_by, reason, previous_status)
  values (r.id, p_actor, btrim(p_reason), r.status) returning id into v_id;
  update app.intro_requests i set status = 'disputed', updated_at = now() where i.id = r.id;
  perform app.intro_log(r.id, p_actor, 'disputed', jsonb_build_object('dispute_id', v_id));
  perform app.audit(p_actor, 'dispute_opened', 'intro_dispute', v_id::text, jsonb_build_object('intro_id', r.id));
  return v_id;
end $$;

-- Staff only (app.staff). Not granted to any client role; run from the SQL
-- editor or a service-role backend.
--   upheld on a completed intro: adjustment refunds the funding account from
--     the system account and claws back each intermediary's settle share, up to
--     their current balance (lifetime_earned is NOT reduced: invariant 6).
--   upheld on an expired intro: adjustment pays each intermediary their share
--     from the system account (counts as earned); the requester is not charged.
--   rejected: no karma moves.
-- The intro returns to its previous status either way.
create or replace function app.dispute_resolve(p_staff uuid, p_dispute uuid, p_outcome text, p_note text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  d app.intro_disputes;
  r app.intro_requests;
  v_lines jsonb := '[]';
  v_txn uuid;
  v_sys bigint := 0;
  s record;
  v_take int;
begin
  if not exists (select 1 from app.staff st where st.user_id = p_staff) then
    perform app.fail('forbidden');
  end if;
  if p_outcome not in ('upheld', 'rejected') then perform app.fail('invalid_input', 'p_outcome'); end if;

  select * into d from app.intro_disputes x where x.id = p_dispute;
  if not found then perform app.fail('not_found'); end if;
  select * into r from app.intro_requests i where i.id = d.intro_id for update;   -- intro first
  select * into d from app.intro_disputes x where x.id = p_dispute for update;
  if d.status <> 'open' then perform app.fail('invalid_state'); end if;

  if p_outcome = 'upheld' and r.price > 0 and cardinality(r.route) > 0 then
    if d.previous_status = 'completed' then
      -- Lock intermediary accounts (id order) before reading balances.
      perform 1 from app.karma_accounts a
      where a.owner_kind = 'user' and a.owner_id = any (r.route) order by a.id for update;
      for s in
        select e.account_id, e.amount, a.balance
        from app.karma_entries e
        join app.karma_txns t on t.id = e.txn_id
        join app.karma_accounts a on a.id = e.account_id
        where t.intro_id = r.id and t.kind = 'settle' and e.amount > 0
        order by e.account_id
      loop
        v_take := least(s.amount, s.balance);
        if v_take > 0 then
          v_lines := v_lines || jsonb_build_object('account', s.account_id, 'amount', -v_take);
          v_sys := v_sys + v_take;
        end if;
      end loop;
      v_lines := v_lines || jsonb_build_object('account', r.funding_account, 'amount', r.price);
      v_sys := v_sys - r.price;
    else                                                   -- expired: pay the intermediaries
      for s in select sh.user_id, sh.amount from app.intro_shares(r.price, r.route) sh where sh.amount > 0 loop
        v_lines := v_lines || jsonb_build_object('account', app.ensure_account('user', s.user_id),
                                                 'amount', s.amount, 'earned', true);
        v_sys := v_sys - s.amount;
      end loop;
    end if;
    if v_sys <> 0 then
      v_lines := v_lines || jsonb_build_object('account', app.system_account(), 'amount', v_sys);
    end if;
    select t.txn_id into v_txn from app.post_txn('adjustment', 'dispute:' || d.id, v_lines,
      r.id, r.community_id, p_staff, left('dispute upheld: ' || coalesce(p_note, ''), 500)) t;
  end if;

  update app.intro_disputes x
     set status = p_outcome, resolved_by = p_staff, resolution_note = p_note,
         adjustment_txn = v_txn, resolved_at = now()
   where x.id = d.id;
  update app.intro_requests i set status = d.previous_status, updated_at = now() where i.id = r.id;
  perform app.intro_log(r.id, p_staff, 'dispute_' || p_outcome, jsonb_build_object('dispute_id', d.id, 'txn', v_txn));
  perform app.audit(p_staff, 'dispute_resolved', 'intro_dispute', d.id::text,
                    jsonb_build_object('outcome', p_outcome, 'note', p_note, 'txn', v_txn, 'intro_id', r.id));
  return jsonb_build_object('dispute_id', d.id, 'outcome', p_outcome, 'txn_id', v_txn);
end $$;

-- ---------------------------------------------------------------------------
-- Reconciliation (invariant 7). Returns one row per check; all must be ok.
-- Run nightly (pg_cron) and in tests.
-- ---------------------------------------------------------------------------
create or replace function app.reconcile()
returns table (check_name text, ok boolean, detail text)
language plpgsql stable set search_path = '' as $$
begin
  return query
  select 'entries_sum_zero', coalesce(sum(e.amount), 0) = 0, 'sum=' || coalesce(sum(e.amount), 0)
  from app.karma_entries e;

  return query
  select 'every_txn_balanced', count(*) = 0, count(*) || ' unbalanced txns'
  from (select e.txn_id from app.karma_entries e group by e.txn_id having sum(e.amount) <> 0) x;

  return query
  select 'cached_balances_match', count(*) = 0, count(*) || ' accounts differ'
  from app.karma_accounts a
  where a.owner_kind in ('user', 'organization')
    and a.balance <> (select coalesce(sum(e.amount), 0) from app.karma_entries e where e.account_id = a.id);

  return query
  select 'lifetime_matches_earned_entries', count(*) = 0, count(*) || ' accounts differ'
  from app.karma_accounts a
  where a.lifetime_earned <> (select coalesce(sum(e.amount), 0) from app.karma_entries e
                              where e.account_id = a.id and e.counts_as_earned and e.amount > 0);

  return query
  select 'no_negative_balances', count(*) = 0, count(*) || ' negative accounts'
  from app.karma_accounts a
  where a.owner_kind in ('user', 'organization', 'escrow')
    and (select coalesce(sum(e.amount), 0) from app.karma_entries e where e.account_id = a.id) < 0;

  return query
  select 'escrow_equals_open_holds', x.escrow = x.open_holds, 'escrow=' || x.escrow || ' open_holds=' || x.open_holds
  from (select app.account_balance(app.escrow_account()) as escrow,
               (select coalesce(sum(i.price), 0) from app.intro_requests i
                where i.status in ('pending', 'forwarded', 'accepted')) as open_holds) x;

  return query
  select 'holds_settled_or_refunded_once', count(*) = 0, count(*) || ' intros with bad hold/settle/refund counts'
  from app.intro_requests i
  where i.price > 0 and (
    (select count(*) from app.karma_txns t where t.intro_id = i.id and t.kind = 'hold') <> 1
    or (select count(*) from app.karma_txns t where t.intro_id = i.id and t.kind in ('settle', 'refund'))
       <> case when i.status in ('pending', 'forwarded', 'accepted') then 0 else 1 end
    or (i.status in ('declined', 'expired', 'cancelled')
        and not exists (select 1 from app.karma_txns t where t.intro_id = i.id and t.kind = 'refund'))
    or (i.status = 'completed' and cardinality(i.route) > 0
        and not exists (select 1 from app.karma_txns t where t.intro_id = i.id and t.kind = 'settle')));
end $$;

revoke all on function app.intro_log(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.notify(uuid, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.intro_is_participant(app.intro_requests, uuid) from public, anon, authenticated, service_role;
revoke all on function app.intro_price(int, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.intro_refund(app.intro_requests, uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.intro_shares(int, uuid[]) from public, anon, authenticated, service_role;
revoke all on function app.intro_create(uuid, uuid, uuid[], text, text, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.intro_lock(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.intro_forward(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.intro_decline(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.intro_accept(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.intro_confirm(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.intro_cancel(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.intro_expire_due(int) from public, anon, authenticated, service_role;
revoke all on function app.intro_dispute(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function app.dispute_resolve(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function app.reconcile() from public, anon, authenticated, service_role;

commit;
