-- Rollback for migrations/20261207000008_m4_ledger.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops what that migration added and restores, verbatim, the earlier definition of
-- every function it replaced, so the database matches "migrations up to the previous
-- one" (tests/run.sh checks this with a schema fingerprint). Apply rollbacks in reverse
-- order. Never run against a project holding real data without an explicit owner
-- decision and a backup.
begin;

-- restored from 20261207000003_ledger.sql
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

-- restored from 20261207000003_ledger.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000004_intros.sql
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

-- restored from 20261207000006_api.sql
create or replace function api.karma_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  a app.karma_accounts;
begin
  select * into a from app.karma_accounts x where x.owner_kind = 'user' and x.owner_id = v_uid;
  return jsonb_build_object(
    'balance', coalesce(a.balance, 0),
    'held', (select coalesce(sum(r.price), 0) from app.intro_requests r
             where r.requester_id = v_uid and r.funding = 'personal'
               and r.status in ('pending', 'forwarded', 'accepted')),
    'lifetime_earned', coalesce(a.lifetime_earned, 0),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'amount', s.amount,
                                          'created_at', s.created_at, 'label', s.label)
                       order by s.created_at desc, s.id)
      from (select t.id, t.kind, sum(e.amount)::int as amount, t.created_at,
                   case t.kind
                     when 'grant' then 'Welcome karma'
                     when 'hold' then 'Held for an intro request'
                     when 'refund' then 'Returned: intro not completed'
                     when 'settle' then 'Thanks for making an introduction'
                     when 'bonus' then 'Community bonus'
                     when 'adjustment' then 'Adjustment after review'
                     else 'Karma' end as label
            from app.karma_entries e join app.karma_txns t on t.id = e.txn_id
            where e.account_id = a.id
            group by t.id
            order by t.created_at desc, t.id
            limit 20) s), '[]'::jsonb));
end $$;

drop function if exists app.karma_correction(uuid, text, uuid);
drop function if exists app.lock_user_accounts(uuid[], uuid[]);
drop function if exists app.clawback_lines(uuid, int, int);
drop function if exists app.user_debt(uuid);
commit;
