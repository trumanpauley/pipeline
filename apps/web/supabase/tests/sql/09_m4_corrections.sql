-- Milestone 4 (contract §7 P3/P4): karma corrections, debt and repayment,
-- disputes with debt, and the amended ledger invariants.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function pg_temp.as_user(p_user uuid, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform test.login(p_user);
  set local role authenticated;
  execute p_sql into v;
  reset role;
  return v;
exception when others then
  reset role;
  raise;
end $$;
create function pg_temp.complete(p_req uuid, p_target uuid, p_path text, p_key text, p_route uuid[]) returns uuid language plpgsql as $$
declare
  v_id uuid;
  u uuid;
begin
  v_id := (pg_temp.as_user(p_req, format('select api.intro_request(%L, %L, %L, %L, null, %L)', p_target,
             test.route_id(pg_temp.as_user(p_req, format('select api.routes_find(%L)', p_target)), p_path),
             'Hello, could you help?', 'personal', p_key)) ->> 'id')::uuid;
  foreach u in array p_route loop
    perform pg_temp.as_user(u, format('select api.intro_forward(%L)', v_id));
  end loop;
  perform pg_temp.as_user(p_target, format('select api.intro_accept(%L)', v_id));
  perform pg_temp.as_user(p_target, format('select api.intro_confirm(%L, %L)', v_id, 'k-' || p_key));
  return v_id;
end $$;
create function pg_temp.drain(p_user uuid, p_to int, p_key text) returns void language sql as $$
  select app.post_txn('adjustment', p_key, jsonb_build_array(
    jsonb_build_object('account', app.ensure_account('user', p_user), 'amount', -(test.balance(p_user) - p_to)),
    jsonb_build_object('account', app.system_account(), 'amount', test.balance(p_user) - p_to)));
  select null::void $$;
create function pg_temp.debt(p_user uuid) returns int language sql as $$
  select (pg_temp.as_user(p_user, 'select api.karma_summary()') ->> 'debt')::int $$;

\echo '-- setup: req -> ia -> ib -> tg completes (25 each)'
select test.user('req') as req \gset
select test.user('h-ia') as ia \gset
select test.user('h-ib') as ib \gset
select test.user('h-tg') as tg \gset
select test.user('h-t2') as t2 \gset
select test.user('h-t3') as t3 \gset
select test.user('h-t4') as t4 \gset
select test.user('ops') as ops \gset
insert into app.staff (user_id, role) values (:'ops', 'support');
select test.edge(:'req', :'ia', 85, 4, 'private');
select test.edge(:'ia', :'ib', 80, 4);
select test.edge(:'ib', :'tg', 80, 4);
select test.edge(:'req', :'ib', 85, 4, 'private');
select test.edge(:'ib', :'t2', 80, 4);
select test.edge(:'ia', :'t3', 80, 4);
select test.edge(:'ia', :'t4', 80, 4);
select app.grant_karma(:'req', 400, 'test:top-up');
select pg_temp.complete(:'req', :'tg', 'h-ia>h-ib', 'c1', array[:'ia', :'ib']::uuid[]) as i1 \gset
select id as settle1 from app.karma_txns where intro_id = :'i1' and kind = 'settle' \gset
select test.eq(test.lifetime(:'ia'), 25, 'ia earned 25');
select test.eq(pg_temp.debt(:'ia'), 0, 'KarmaSummary.debt is 0 normally');
select test.ok(pg_temp.as_user(:'ia', 'select api.karma_summary()') ? 'debt', 'debt key present');
select pg_temp.drain(:'ia', 10, 'test:spend-ia');
select test.eq(test.balance(:'ia'), 10, 'ia spent down to 10');

\echo '-- karma_correction: staff only, validated, reverses a reward'
select test.expect_error(format('select app.karma_correction(%L, %L, %L)', :'settle1', 'fraud', :'req'), 'forbidden');
select test.expect_error(format('select app.karma_correction(%L, %L, %L)', :'settle1', '  ', :'ops'), 'invalid_input');
select test.expect_error(format('select app.karma_correction(%L, %L, %L)', gen_random_uuid(), 'fraud', :'ops'), 'not_found');
select test.expect_error(format('select app.karma_correction(%L, %L, %L)', (select id from app.karma_txns where intro_id = :'i1' and kind = 'hold'), 'x', :'ops'), 'invalid_state');
select test.login(:'ops');
set role authenticated;
select test.expect_error(format('select app.karma_correction(%L, %L, %L)', :'settle1', 'fraud', :'ops'), 'permission denied');
reset role;
select app.karma_correction(:'settle1', 'Self-dealing ring confirmed by review', :'ops') as cor \gset
select test.eq((:'cor'::jsonb ->> 'created')::boolean, true, 'correction posted');
select test.eq(test.lifetime(:'ia'), 0, 'P3: lifetime earned falls through a correction');
select test.eq(test.lifetime(:'ib'), 0, 'for every rewarded intermediary');
select test.eq((pg_temp.as_user(:'req', 'select api.profile_get(''h-ia'')') ->> 'lifetime_karma')::int, 0, 'public lifetime reflects it');
select test.eq(test.balance(:'ia'), 0, 'P4: takes at most the available balance');
select test.eq(pg_temp.debt(:'ia'), 15, 'the shortfall is debt');
select test.eq(test.balance(:'ib'), 100, 'ib could cover it: balance 125 -> 100');
select test.eq(pg_temp.debt(:'ib'), 0, 'no debt for ib');
select test.eq((select sum(amount)::int from app.karma_entries where txn_id = (:'cor'::jsonb ->> 'txn_id')::uuid), 0, 'the correction sums to zero');
select test.eq((select kind from app.karma_txns where id = (:'cor'::jsonb ->> 'txn_id')::uuid), 'correction', 'kind correction');
select test.ok((select reason ~ 'Self-dealing' and created_by = :'ops' from app.karma_txns where id = (:'cor'::jsonb ->> 'txn_id')::uuid), 'actor and reason recorded');
select test.eq((select count(*)::int from app.audit_log where action = 'karma_correction' and target_id = :'settle1'), 1, 'audited');
select test.eq((select count(*)::int from app.notifications where kind = 'karma_correction' and user_id in (:'ia', :'ib')), 2, 'both notified');
select test.ok((select body !~* '(fraud|self-dealing|req)' from app.notifications where kind = 'karma_correction' and user_id = :'ia'), 'notice carries no reason or names');
select test.eq(pg_temp.as_user(:'ia', 'select api.karma_summary()') -> 'recent' -> 0 ->> 'label', 'Correction after review', 'labelled in recent activity');
select test.ok(test.reconcile_ok(), 'reconcile ok after correction');

\echo '-- corrections are idempotent and cannot be corrected'
select app.karma_correction(:'settle1', 'again', :'ops') as cor2 \gset
select test.eq((:'cor2'::jsonb ->> 'created')::boolean, false, 'second call has no effect');
select test.eq(:'cor2'::jsonb ->> 'txn_id', :'cor'::jsonb ->> 'txn_id', 'returns the original correction');
select test.eq(pg_temp.debt(:'ia'), 15, 'debt unchanged');
select test.eq(test.lifetime(:'ia'), 0, 'lifetime unchanged');
select test.expect_error(format('select app.karma_correction(%L, %L, %L)', :'cor'::jsonb ->> 'txn_id', 'x', :'ops'), 'invalid_state');

\echo '-- debt is repaid from future earnings first; grants and refunds do not repay'
select app.grant_karma(:'ia', 50, 'test:grant-ia');
select test.eq(test.balance(:'ia'), 50, 'a grant is spendable');
select test.eq(pg_temp.debt(:'ia'), 15, 'a grant does not repay debt');
select pg_temp.complete(:'req', :'t3', 'h-ia', 'c2', array[:'ia']::uuid[]) as i2 \gset
select test.eq(test.lifetime(:'ia'), 25, 'new earnings count in full towards lifetime');
select test.eq(pg_temp.debt(:'ia'), 0, 'debt repaid first');
select test.eq(test.balance(:'ia'), 60, 'only the remainder (25 - 15) became spendable');
select test.eq((select sum(amount)::int from app.karma_entries e join app.karma_accounts a on a.id = e.account_id
                where e.txn_id = (select id from app.karma_txns where intro_id = :'i2' and kind = 'settle') and a.owner_kind = 'receivable'), 15,
               'the repayment is part of the settle txn (double entry)');
select test.eq(pg_temp.as_user(:'ia', 'select api.karma_summary()') -> 'recent' -> 0 ->> 'amount', '10', 'recent shows the net amount');
select pg_temp.complete(:'req', :'t4', 'h-ia', 'c3', array[:'ia']::uuid[]);
select test.eq(test.balance(:'ia'), 85, 'no debt: the full reward is spendable');
select test.ok(test.reconcile_ok(), 'reconcile ok after repayment');

\echo '-- an upheld dispute uses debt too, never a negative balance'
select pg_temp.complete(:'req', :'t2', 'h-ib', 'c4', array[:'ib']::uuid[]) as i4 \gset
select pg_temp.drain(:'ib', 5, 'test:spend-ib');
select test.eq(test.balance(:'ib'), 5, 'ib spent down to 5');
select test.balance(:'req') as req_before \gset
select (pg_temp.as_user(:'req', format('select api.intro_dispute(%L, %L)', :'i4', 'The introduction never happened.')) ->> 'dispute_id') as disp \gset
select app.dispute_resolve(:'ops', :'disp', 'upheld', 'Verified');
select test.eq(test.balance(:'ib'), 0, 'clawback took the available 5');
select test.eq(pg_temp.debt(:'ib'), 20, 'and recorded the other 20 as debt');
select test.eq(test.balance(:'req'), :req_before + 25, 'the requester is refunded the full price');
select test.eq(test.lifetime(:'ib'), 25, 'a dispute does not reduce lifetime');
select test.eq((select coalesce(sum(e.amount), 0)::int from app.karma_entries e join app.karma_txns t on t.id = e.txn_id
                where t.idempotency_key = 'dispute:' || :'disp' and e.account_id = app.system_account()), 0,
               'no unaccounted karma: the clawback (taken + debt) exactly funds the refund');
select test.ok(exists (select 1 from app.notifications where user_id = :'ib' and kind = 'dispute_resolved'
                       and title = 'A reward was reviewed'), 'intermediary told the reward was reversed');
select test.ok(exists (select 1 from app.notifications where user_id = :'req' and kind = 'dispute_opened'), 'opener: report received');
select test.ok((select body ~ 'your karma was refunded' from app.notifications where user_id = :'req' and kind = 'dispute_resolved'), 'opener: refunded');
-- Correcting the same reward afterwards lowers lifetime but takes nothing twice.
select app.karma_correction((select id from app.karma_txns where intro_id = :'i4' and kind = 'settle'), 'Fraud ring', :'ops') as cor3 \gset
select test.eq(test.lifetime(:'ib'), 0, 'lifetime falls');
select test.eq(pg_temp.debt(:'ib'), 20, 'debt not doubled: the dispute already reclaimed the share');
select test.eq(:'cor3'::jsonb -> 'lines' -> 0 ->> 'taken', '0', 'nothing taken twice');
select test.ok(test.reconcile_ok(), 'reconcile ok after dispute + correction');

\echo '-- invariants: zero-sum, receivables, negative earned only in corrections'
select test.eq((select sum(amount)::int from app.karma_entries), 0, 'all entries sum to zero');
select test.eq((select count(*)::int from app.karma_accounts a where a.owner_kind in ('user', 'organization') and a.balance < 0), 0, 'no negative user/org balance');
select test.eq((select count(*)::int from app.karma_accounts a where a.owner_kind = 'receivable' and a.balance > 0), 0, 'receivables hold only debt');
select test.eq((select count(*)::int from app.karma_entries e join app.karma_txns t on t.id = e.txn_id
                where e.counts_as_earned and e.amount < 0 and t.kind <> 'correction'), 0, 'negative earned only in corrections');
select test.ok((select bool_and(ok) from app.reconcile() where check_name in ('receivables_hold_only_debt', 'negative_earned_only_in_corrections',
                'lifetime_matches_earned_entries', 'cached_balances_match')), 'new reconcile checks pass');
select test.expect_error(format($$select app.post_txn('settle', 'neg-earned', '[{"account":"%s","amount":-5,"earned":true},{"account":"%s","amount":5}]')$$,
                                app.ensure_account('user', :'ia'), app.system_account()), 'only allowed in correction');
select test.expect_error(format($$select app.post_txn('adjustment', 'recv-positive', '[{"account":"%s","amount":5},{"account":"%s","amount":-5}]')$$,
                                app.ensure_account('receivable', :'ia'), app.system_account()), 'receivable can hold only debt');
select test.expect_error(format($$update app.karma_accounts set balance = 1 where id = '%s'$$, app.ensure_account('receivable', :'ia')), 'check');
begin;
update app.karma_accounts set balance = balance - 1 where id = app.ensure_account('receivable', :'ib');
select test.eq((select ok from app.reconcile() where check_name = 'cached_balances_match'), false, 'tampered receivable detected');
rollback;
select test.ok(test.reconcile_ok(), 'reconcile ok at the end');
