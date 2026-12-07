-- Pipeline V1 — 0008 milestone 4 ledger: debt, corrections, safer disputes
-- (docs/V1_API_CONTRACT.md §7 P3/P4).
--
-- Debt (P4). A clawback never takes a user below zero. The part it cannot take
-- becomes debt on the user's own 'receivable' account (owner_kind 'receivable',
-- owner_id = user). A receivable's balance is minus the debt, so every
-- clawback still sums to zero:
--     user -take   receivable -debt   system (or funding) +(take + debt)
-- Repayment: whenever app.post_txn credits a user with EARNED karma (settle,
-- bonus, an upheld expired-intro dispute) and that user has debt, the same txn
-- adds  user -repay / receivable +repay  with repay = min(earned, debt). The
-- user keeps the lifetime credit (they did the work) but only the remainder
-- becomes spendable. Refunds and grants are not earnings and do not repay.
--
-- Corrections (P3). app.karma_correction (staff only) reverses the earned
-- entries of one reward txn with NEGATIVE counts_as_earned entries, so lifetime
-- earned falls, but only through this audited path (kind 'correction', key
-- 'correction:<txn>', audit row, notification). Any part of the reward already
-- clawed back by an upheld dispute is not taken twice.
--
-- Ledger invariant 6 (amended): lifetime earned = Σ counts_as_earned entries on
-- the user's account (credits from rewards, debits only from corrections).

begin;

create or replace function app.ensure_account(p_kind text, p_owner uuid)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_kind not in ('user', 'organization', 'receivable') or p_owner is null then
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

-- The only way karma moves (see 0003). Additions in v0.3:
--   * negative earned lines are accepted only for p_kind = 'correction';
--   * receivables are balance-tracked (never above 0) and locked together with
--     the other accounts in one id-ordered statement;
--   * earned credits to an indebted user first repay the debt (P4).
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
  v_lines jsonb := p_lines;
  v_recv uuid;
  v_debt int;
  v_repay int;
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
  if p_kind <> 'correction' and exists (
       select 1 from jsonb_array_elements(p_lines) l
       where coalesce((l ->> 'earned')::boolean, false) and (l ->> 'amount')::int < 0) then
    raise exception 'post_txn: negative earned lines are only allowed in correction txns';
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

  -- Lock every balance-tracked account touched (lines + receivables of users
  -- in the lines) in one id-ordered statement: no deadlocks between posts.
  perform 1 from app.karma_accounts a
  where a.owner_kind in ('user', 'organization', 'receivable')
    and (a.id in (select (l ->> 'account')::uuid from jsonb_array_elements(p_lines) l)
         or (a.owner_kind = 'receivable' and a.owner_id in (
               select u.owner_id from app.karma_accounts u
               where u.owner_kind = 'user'
                 and u.id in (select (l ->> 'account')::uuid from jsonb_array_elements(p_lines) l))))
  order by a.id
  for update;

  -- P4: earned credits repay debt first.
  if p_kind not in ('correction', 'forfeit') then
    for r in
      select x.account_id, x.amount, x.earned, a.owner_id, a.balance
      from (select (l ->> 'account')::uuid as account_id,
                   sum((l ->> 'amount')::int) as amount,
                   sum(case when coalesce((l ->> 'earned')::boolean, false) then (l ->> 'amount')::int else 0 end) as earned
            from jsonb_array_elements(p_lines) l group by 1) x
      join app.karma_accounts a on a.id = x.account_id and a.owner_kind = 'user'
      where x.earned > 0
      order by x.account_id
    loop
      v_recv := null;
      select a.id, -a.balance into v_recv, v_debt
      from app.karma_accounts a where a.owner_kind = 'receivable' and a.owner_id = r.owner_id;
      if v_recv is not null and v_debt > 0 then
        v_repay := least(r.earned, v_debt, r.balance + r.amount);
        if v_repay > 0 then
          v_lines := v_lines || jsonb_build_array(
            jsonb_build_object('account', r.account_id, 'amount', -v_repay),
            jsonb_build_object('account', v_recv, 'amount', v_repay));
        end if;
      end if;
    end loop;
  end if;

  for r in
    select (l ->> 'account')::uuid as account_id,
           sum((l ->> 'amount')::int) as amount,
           sum(case when coalesce((l ->> 'earned')::boolean, false) then (l ->> 'amount')::int else 0 end) as earned
    from jsonb_array_elements(v_lines) l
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
    elsif v_kind = 'receivable' then
      if v_bal + r.amount > 0 or r.earned <> 0 then
        raise exception 'post_txn: a receivable can hold only debt (account %)', r.account_id;
      end if;
      update app.karma_accounts a set balance = a.balance + r.amount where a.id = r.account_id;
    elsif r.earned <> 0 then
      raise exception 'post_txn: only user accounts earn';
    end if;
  end loop;

  insert into app.karma_entries (txn_id, account_id, amount, counts_as_earned)
  select txn_id, (l ->> 'account')::uuid, (l ->> 'amount')::int, coalesce((l ->> 'earned')::boolean, false)
  from jsonb_array_elements(v_lines) l
  where (l ->> 'amount')::int <> 0;
end $$;

-- Debt a user owes (0 normally).
create or replace function app.user_debt(p_user uuid)
returns integer language sql stable set search_path = '' as $$
  select coalesce((select -a.balance from app.karma_accounts a
                   where a.owner_kind = 'receivable' and a.owner_id = p_user), 0)
$$;

-- Lines that take p_amount from a user: as much as the balance allows, the rest
-- as debt. p_balance must have been read under the account lock.
create or replace function app.clawback_lines(p_user uuid, p_amount int, p_balance int)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_take int := greatest(0, least(p_amount, p_balance));
  v_out jsonb := '[]';
begin
  if p_amount <= 0 then return v_out; end if;
  if v_take > 0 then
    v_out := v_out || jsonb_build_object('account', app.ensure_account('user', p_user), 'amount', -v_take);
  end if;
  if p_amount - v_take > 0 then
    v_out := v_out || jsonb_build_object('account', app.ensure_account('receivable', p_user), 'amount', -(p_amount - v_take));
  end if;
  return v_out;
end $$;

-- Locks the user and receivable accounts of p_users (creating receivables) plus
-- p_extra, in one id-ordered statement.
create or replace function app.lock_user_accounts(p_users uuid[], p_extra uuid[] default '{}')
returns void language plpgsql set search_path = '' as $$
declare
  u uuid;
begin
  foreach u in array coalesce(p_users, '{}') loop
    perform app.ensure_account('user', u);
    perform app.ensure_account('receivable', u);
  end loop;
  perform 1 from app.karma_accounts a
  where a.owner_kind in ('user', 'organization', 'receivable')
    and ((a.owner_kind in ('user', 'receivable') and a.owner_id = any (coalesce(p_users, '{}')))
         or a.id = any (coalesce(p_extra, '{}')))
  order by a.id
  for update;
end $$;

-- ---------------------------------------------------------------------------
-- P3/P4: staff-only correction of one reward txn.
-- ---------------------------------------------------------------------------
create or replace function app.karma_correction(p_txn_id uuid, p_reason text, p_staff uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  t app.karma_txns;
  v_key text := 'correction:' || p_txn_id;
  v_existing uuid;
  v_users uuid[];
  v_lines jsonb := '[]';
  v_sys bigint := 0;
  v_out jsonb := '[]';
  v_new uuid;
  v_created boolean;
  s record;
  v_reclaimed int;
  v_owed int;
  v_take int;
  v_bal int;
begin
  if not exists (select 1 from app.staff st where st.user_id = p_staff) then
    perform app.fail('forbidden');
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 400 then
    perform app.fail('invalid_input', 'p_reason');
  end if;
  select * into t from app.karma_txns x where x.id = p_txn_id;
  if not found then perform app.fail('not_found'); end if;
  if t.kind = 'correction' then perform app.fail('invalid_state', 'a correction cannot be corrected'); end if;

  select x.id into v_existing from app.karma_txns x where x.idempotency_key = v_key;
  if v_existing is not null then                       -- idempotent: one correction per txn
    return jsonb_build_object('txn_id', v_existing, 'corrected_txn', p_txn_id, 'created', false);
  end if;

  select array_agg(distinct a.owner_id order by a.owner_id) into v_users
  from app.karma_entries e join app.karma_accounts a on a.id = e.account_id
  where e.txn_id = t.id and e.counts_as_earned and e.amount > 0 and a.owner_kind = 'user';
  if v_users is null then perform app.fail('invalid_state', 'nothing earned to correct'); end if;

  perform app.lock_user_accounts(v_users);
  -- Re-check under the locks (a parallel correction may have just committed).
  select x.id into v_existing from app.karma_txns x where x.idempotency_key = v_key;
  if v_existing is not null then
    return jsonb_build_object('txn_id', v_existing, 'corrected_txn', p_txn_id, 'created', false);
  end if;

  for s in
    select a.owner_id as user_id, a.id as account_id, sum(e.amount)::int as earned
    from app.karma_entries e join app.karma_accounts a on a.id = e.account_id
    where e.txn_id = t.id and e.counts_as_earned and e.amount > 0 and a.owner_kind = 'user'
    group by a.owner_id, a.id
    order by a.owner_id
  loop
    -- Already clawed back by an upheld dispute on the same intro (settle only).
    v_reclaimed := 0;
    if t.kind = 'settle' and t.intro_id is not null then
      select coalesce(-sum(e.amount), 0)::int into v_reclaimed
      from app.karma_entries e join app.karma_txns x on x.id = e.txn_id
      where x.intro_id = t.intro_id and x.kind = 'adjustment' and x.idempotency_key like 'dispute:%'
        and e.amount < 0
        and e.account_id in (s.account_id, (select r.id from app.karma_accounts r
                                            where r.owner_kind = 'receivable' and r.owner_id = s.user_id));
    end if;
    v_owed := greatest(0, s.earned - v_reclaimed);
    if exists (select 1 from app.profiles p where p.user_id = s.user_id and p.deleted_at is not null) then
      v_owed := 0;                                     -- deleted account: lifetime only, no debt
    end if;
    select a.balance into v_bal from app.karma_accounts a where a.id = s.account_id;
    v_take := least(v_owed, v_bal);

    v_lines := v_lines || jsonb_build_object('account', s.account_id, 'amount', -s.earned, 'earned', true);
    if s.earned - v_take > 0 then
      v_lines := v_lines || jsonb_build_object('account', s.account_id, 'amount', s.earned - v_take);
    end if;
    if v_owed - v_take > 0 then
      v_lines := v_lines || jsonb_build_object('account', app.ensure_account('receivable', s.user_id),
                                               'amount', -(v_owed - v_take));
    end if;
    v_sys := v_sys + v_owed;
    v_out := v_out || jsonb_build_object('user_id', s.user_id, 'lifetime_reduced', s.earned,
                                         'taken', v_take, 'debt', v_owed - v_take);
  end loop;
  if v_sys <> 0 then
    v_lines := v_lines || jsonb_build_object('account', app.system_account(), 'amount', v_sys);
  end if;

  select x.txn_id, x.created into v_new, v_created
  from app.post_txn('correction', v_key, v_lines, t.intro_id, t.community_id, p_staff,
                    left('correction: ' || btrim(p_reason), 500)) x;
  if v_created then
    perform app.audit(p_staff, 'karma_correction', 'karma_txn', p_txn_id::text,
                      jsonb_build_object('correction_txn', v_new, 'lines', v_out));
    for s in select (x ->> 'user_id')::uuid as u from jsonb_array_elements(v_out) x loop
      perform app.notify(s.u, 'karma_correction', '{}'::jsonb);
    end loop;
  end if;
  return jsonb_build_object('txn_id', v_new, 'corrected_txn', p_txn_id, 'created', v_created, 'lines', v_out);
end $$;

-- ---------------------------------------------------------------------------
-- Disputes (D6), now with debt instead of a partial clawback (P4).
--   upheld on a completed intro: the funding account is refunded the price;
--     each intermediary's settle share is taken back in full: from the balance
--     as far as it goes, the rest as debt (repaid from future earnings).
--     Lifetime earned is NOT reduced (that needs app.karma_correction).
--   upheld on an expired intro: each intermediary is paid their share from the
--     system account (counts as earned; repays any debt first).
--   rejected: no karma moves.
-- Deleted (tombstoned) intermediaries are skipped; the system account absorbs
-- their part. The intro returns to its previous status either way.
-- ---------------------------------------------------------------------------
create or replace function app.dispute_resolve(p_staff uuid, p_dispute uuid, p_outcome text, p_note text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  d app.intro_disputes;
  r app.intro_requests;
  v_lines jsonb := '[]';
  v_txn uuid;
  v_sys bigint := 0;
  s record;
  v_live uuid[];
  v_bal int;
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

  select coalesce(array_agg(u order by u), '{}') into v_live
  from unnest(r.route) u
  where exists (select 1 from app.profiles p where p.user_id = u and p.deleted_at is null);

  if p_outcome = 'upheld' and r.price > 0 and cardinality(r.route) > 0 then
    if d.previous_status = 'completed' then
      perform app.lock_user_accounts(v_live, array[r.funding_account]);
      for s in
        select a.owner_id as user_id, sum(e.amount)::int as amount
        from app.karma_entries e
        join app.karma_txns t on t.id = e.txn_id
        join app.karma_accounts a on a.id = e.account_id
        where t.intro_id = r.id and t.kind = 'settle' and e.amount > 0 and a.owner_kind = 'user'
          and a.owner_id = any (v_live)
        group by a.owner_id
        order by a.owner_id
      loop
        select a.balance into v_bal from app.karma_accounts a where a.owner_kind = 'user' and a.owner_id = s.user_id;
        v_lines := v_lines || app.clawback_lines(s.user_id, s.amount, v_bal);
        v_sys := v_sys + s.amount;
      end loop;
      v_lines := v_lines || jsonb_build_object('account', r.funding_account, 'amount', r.price);
      v_sys := v_sys - r.price;
    else                                                   -- expired: pay the intermediaries
      for s in select sh.user_id, sh.amount from app.intro_shares(r.price, r.route) sh
               where sh.amount > 0 and sh.user_id = any (v_live) loop
        v_lines := v_lines || jsonb_build_object('account', app.ensure_account('user', s.user_id),
                                                 'amount', s.amount, 'earned', true);
        v_sys := v_sys - s.amount;
      end loop;
    end if;
    if v_sys <> 0 then
      v_lines := v_lines || jsonb_build_object('account', app.system_account(), 'amount', v_sys);
    end if;
    if jsonb_array_length(v_lines) >= 2 then
      select t.txn_id into v_txn from app.post_txn('adjustment', 'dispute:' || d.id, v_lines,
        r.id, r.community_id, p_staff, left('dispute upheld: ' || coalesce(p_note, ''), 500)) t;
    end if;
  end if;

  update app.intro_disputes x
     set status = p_outcome, resolved_by = p_staff, resolution_note = p_note,
         adjustment_txn = v_txn, resolved_at = now()
   where x.id = d.id;
  update app.intro_requests i set status = d.previous_status, updated_at = now() where i.id = r.id;
  perform app.intro_log(r.id, p_staff, 'dispute_' || p_outcome, jsonb_build_object('dispute_id', d.id, 'txn', v_txn));
  perform app.audit(p_staff, 'dispute_resolved', 'intro_dispute', d.id::text,
                    jsonb_build_object('outcome', p_outcome, 'note', p_note, 'txn', v_txn, 'intro_id', r.id));

  perform app.notify(d.opened_by, 'dispute_resolved', jsonb_build_object('intro_id', r.id,
    'refunded', p_outcome = 'upheld' and d.previous_status = 'completed' and r.price > 0 and d.opened_by = r.requester_id));
  if p_outcome = 'upheld' and r.price > 0 then
    for s in select u from unnest(v_live) u where u <> d.opened_by loop
      perform app.notify(s.u, 'dispute_resolved', jsonb_build_object('intro_id', r.id,
        'variant', case when d.previous_status = 'completed' then 'reward_reversed' else 'rewarded' end));
    end loop;
  end if;
  return jsonb_build_object('dispute_id', d.id, 'outcome', p_outcome, 'txn_id', v_txn);
end $$;

-- ---------------------------------------------------------------------------
-- Reconciliation (invariant 7, extended for v0.3). All rows must be ok.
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
  where a.owner_kind in ('user', 'organization', 'receivable')
    and a.balance <> (select coalesce(sum(e.amount), 0) from app.karma_entries e where e.account_id = a.id);

  -- Invariant 6 (amended, P3): Σ counts_as_earned entries, corrections included.
  return query
  select 'lifetime_matches_earned_entries', count(*) = 0, count(*) || ' accounts differ'
  from app.karma_accounts a
  where a.lifetime_earned <> (select coalesce(sum(e.amount), 0) from app.karma_entries e
                              where e.account_id = a.id and e.counts_as_earned);

  return query
  select 'no_negative_balances', count(*) = 0, count(*) || ' negative accounts'
  from app.karma_accounts a
  where a.owner_kind in ('user', 'organization', 'escrow')
    and (select coalesce(sum(e.amount), 0) from app.karma_entries e where e.account_id = a.id) < 0;

  -- P4: receivables hold only debt (<= 0), belong to a user account, never earn.
  return query
  select 'receivables_hold_only_debt', count(*) = 0, count(*) || ' bad receivables'
  from app.karma_accounts a
  where a.owner_kind = 'receivable' and (
    (select coalesce(sum(e.amount), 0) from app.karma_entries e where e.account_id = a.id) > 0
    or exists (select 1 from app.karma_entries e where e.account_id = a.id and e.counts_as_earned)
    or not exists (select 1 from app.karma_accounts u where u.owner_kind = 'user' and u.owner_id = a.owner_id));

  -- P3: lifetime falls only through corrections.
  return query
  select 'negative_earned_only_in_corrections', count(*) = 0, count(*) || ' entries'
  from app.karma_entries e join app.karma_txns t on t.id = e.txn_id
  where e.counts_as_earned and e.amount < 0 and t.kind <> 'correction';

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
    or (i.status in ('declined', 'expired', 'cancelled', 'closed')
        and not exists (select 1 from app.karma_txns t where t.intro_id = i.id and t.kind = 'refund'))
    or (i.status = 'completed' and cardinality(i.route) > 0
        and not exists (select 1 from app.karma_txns t where t.intro_id = i.id and t.kind = 'settle')));
end $$;

-- ---------------------------------------------------------------------------
-- KarmaSummary (+ debt, P4)
-- ---------------------------------------------------------------------------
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
    'debt', app.user_debt(v_uid),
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
                     when 'correction' then 'Correction after review'
                     else 'Karma' end as label
            from app.karma_entries e join app.karma_txns t on t.id = e.txn_id
            where e.account_id = a.id
            group by t.id
            order by t.created_at desc, t.id
            limit 20) s), '[]'::jsonb));
end $$;

revoke all on function app.user_debt(uuid) from public, anon, authenticated, service_role;
revoke all on function app.clawback_lines(uuid, int, int) from public, anon, authenticated, service_role;
revoke all on function app.lock_user_accounts(uuid[], uuid[]) from public, anon, authenticated, service_role;
revoke all on function app.karma_correction(uuid, text, uuid) from public, anon, authenticated, service_role;

commit;
