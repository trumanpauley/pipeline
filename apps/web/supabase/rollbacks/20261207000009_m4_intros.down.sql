-- Rollback for migrations/20261207000009_m4_intros.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops what that migration added and restores, verbatim, the earlier definition of
-- every function it replaced, so the database matches "migrations up to the previous
-- one" (tests/run.sh checks this with a schema fingerprint). Apply rollbacks in reverse
-- order. Never run against a project holding real data without an explicit owner
-- decision and a backup.
begin;
drop function if exists api.notifications_mark_read(uuid[]);
drop function if exists api.notifications_unread_count();
drop function if exists api.notifications_list(int, timestamptz);
drop function if exists api.intro_history(int, timestamptz);

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000006_api.sql
create or replace function app.intro_json(p_intro uuid, p_viewer uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  r app.intro_requests;
  v_k int;
  v_role text;
  v_pos int;
  v_next uuid;
  v_position jsonb;
  v_reasons jsonb;
  v_open boolean;
begin
  select * into r from app.intro_requests i where i.id = p_intro;
  if not found then return null; end if;
  v_k := cardinality(r.route);
  v_open := r.status in ('pending', 'forwarded', 'accepted');

  if p_viewer = r.requester_id then
    v_role := 'requester';
    v_next := case when v_open then r.current_holder end;
    v_position := case when v_open then jsonb_build_object('hop', r.current_hop + 1, 'of', v_k + 1) end;
    v_reasons := app.hop_reasons(r.requester_id, coalesce(r.route[1], r.target_id), p_viewer);
  elsif p_viewer = r.target_id then
    v_role := 'target';
    v_reasons := app.hop_reasons(r.requester_id, r.target_id, p_viewer);
  else
    v_pos := array_position(r.route, p_viewer);
    if v_pos is null then return null; end if;
    v_role := 'intermediary';
    v_next := case when v_pos < v_k then r.route[v_pos + 1] else r.target_id end;
    v_position := jsonb_build_object('hop', v_pos, 'of', v_k);
    v_reasons := app.hop_reasons(p_viewer, v_next, p_viewer);
  end if;

  return jsonb_build_object(
    'id', r.id,
    'status', r.status,
    'role', v_role,
    'requester', app.profile_json(r.requester_id, p_viewer),
    'target', app.profile_json(r.target_id, p_viewer),
    'next_person', case when v_next is not null then app.profile_json(v_next, p_viewer) end,
    'position', v_position,
    'message', r.message,
    'reasons', v_reasons,
    'price', r.price,
    'expires_at', r.expires_at,
    'created_at', r.created_at,
    'resolved_at', r.resolved_at);
end $$;

-- restored from 20261207000006_api.sql
create or replace function app.funding_options(p_user uuid, p_price int)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_out jsonb;
  v_bal int := coalesce((select a.balance from app.karma_accounts a
                         where a.owner_kind = 'user' and a.owner_id = p_user), 0);
  v_can boolean := coalesce((select (c.params #>> '{institutional,can_fund_member_requests}')::boolean
                             from app.economy_current() c), false);
begin
  v_out := jsonb_build_array(jsonb_build_object('account', 'personal', 'label', 'Your karma',
                                                'covers', least(p_price, v_bal)));
  if not v_can then return v_out; end if;
  return v_out || coalesce((
    select jsonb_agg(jsonb_build_object(
             'account', 'organization', 'org_id', o.id, 'label', o.name || ' budget',
             'covers', case when p.max_price_per_request is not null and p_price > p.max_price_per_request then 0
                            else greatest(0, least(p_price, coalesce(a.balance, 0),
                                   p.per_member_cap - coalesce((
                                     select sum(r.price) from app.intro_requests r
                                     where r.funding_org = o.id and r.requester_id = p_user
                                       and r.status not in ('declined', 'expired', 'cancelled')
                                       and r.created_at >= case p.period
                                         when 'week' then date_trunc('week', now())
                                         when 'month' then date_trunc('month', now())
                                         when 'year' then date_trunc('year', now())
                                         else '-infinity'::timestamptz end), 0))) end)
           order by o.name)
    from app.org_members m
    join app.organizations o on o.id = m.org_id
    join app.org_karma_policies p on p.org_id = o.id and p.enabled
    left join app.karma_accounts a on a.owner_kind = 'organization' and a.owner_id = o.id
    where m.user_id = p_user
      and (p.eligible_community_ids is null or exists (
             select 1 from app.community_members cm
             where cm.user_id = p_user and cm.status = 'active'
               and cm.community_id = any (p.eligible_community_ids)))), '[]'::jsonb);
end $$;

drop function if exists app.notification_json(app.notifications);
drop function if exists app.intro_close_unroutable(int);
drop function if exists app.intro_reached(app.intro_requests, uuid);
drop function if exists app.intro_status_for(app.intro_requests, uuid);
drop function if exists app.intro_close(app.intro_requests, uuid, text);
drop function if exists app.intro_route_usable(app.intro_requests);
drop function if exists app.lock_users(uuid[]);
drop function if exists app.policy_period_start(text);
commit;
