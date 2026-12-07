-- Intro state machine, escrow, settlement, disputes, org funding (D6, D8, D10).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

\echo '-- setup: req -> ia -> ib -> tg, and req -> ic -> t2..t9 / o1..o4'
select test.user('req') as req \gset
select test.user('h-ia') as ia \gset
select test.user('h-ib') as ib \gset
select test.user('h-ic') as ic \gset
select test.user('h-ix') as ix \gset
select test.user('h-tg') as tg \gset
select test.user('str') as str \gset
select test.user('poor') as poor \gset
select test.user('ops') as ops \gset
do $$
declare
  h text;
begin
  foreach h in array array['h-t2','h-t3','h-t4','h-t5','h-t6','h-t7','h-t8','h-t9','h-o1','h-o2','h-o3','h-o4','h-o5'] loop
    perform test.user(h);
  end loop;
end $$;
select user_id as t2 from app.profiles where handle = 'h-t2' \gset
select user_id as t3 from app.profiles where handle = 'h-t3' \gset
select user_id as t4 from app.profiles where handle = 'h-t4' \gset
select user_id as t5 from app.profiles where handle = 'h-t5' \gset
select user_id as t6 from app.profiles where handle = 'h-t6' \gset
select user_id as t7 from app.profiles where handle = 'h-t7' \gset
select user_id as t8 from app.profiles where handle = 'h-t8' \gset
select user_id as t9 from app.profiles where handle = 'h-t9' \gset
select user_id as o1 from app.profiles where handle = 'h-o1' \gset
select user_id as o2 from app.profiles where handle = 'h-o2' \gset
select user_id as o3 from app.profiles where handle = 'h-o3' \gset
select user_id as o4 from app.profiles where handle = 'h-o4' \gset
select user_id as o5 from app.profiles where handle = 'h-o5' \gset
select test.edge(:'req', :'ia', 85, 4, 'private');
select test.edge(:'ia', :'ib', 80, 4);
select test.edge(:'ib', :'tg', 80, 4);
select test.edge(:'req', :'ic', 85, 4, 'private');
select test.edge(:'ib', :'ix', 80, 4);
select test.edge(:'ix', :'o4', 80, 4);
select test.edge(:'poor', :'ic', 80, 4);
select test.edge(:'str', :'ic', 80, 4);
select test.edge(:'ic', p.user_id, 80, 4) from app.profiles p where p.handle in ('h-t2','h-t3','h-t4','h-t5','h-t6','h-t7','h-t8','h-t9','h-o1','h-o2','h-o3','h-o5');
select app.grant_karma(:'req', 400, 'test:top-up');

-- Runs one api call as a user and returns its jsonb.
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
create function pg_temp.route(p_user uuid, p_target uuid, p_path text) returns text language sql as $$
  select test.route_id(pg_temp.as_user(p_user, format('select api.routes_find(%L)', p_target)), p_path) $$;
create function pg_temp.request(p_user uuid, p_target uuid, p_path text, p_key text,
                                p_funding text default 'personal', p_org uuid default null) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, format('select api.intro_request(%L, %L, %L, %L, %L, %L)', p_target,
                         pg_temp.route(p_user, p_target, p_path), 'Hi! Could you introduce me? Thank you.', p_funding, p_org, p_key)) $$;
create function pg_temp.act(p_user uuid, p_fn text, p_intro uuid) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, format('select api.%I(%L)', p_fn, p_intro)) $$;
create function pg_temp.fails(p_user uuid, p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  perform test.login(p_user);
  set local role authenticated;
  perform test.expect_error(p_sql, p_pattern);
  reset role;
end $$;

\echo '-- full lifecycle: request, forward, forward, accept, confirm'
select pg_temp.request(:'req', :'tg', 'h-ia>h-ib', 'life-1') as i \gset
select (:'i'::jsonb ->> 'id') as intro \gset
select test.eq(:'i'::jsonb ->> 'status', 'pending', 'pending');
select test.eq(:'i'::jsonb ->> 'role', 'requester', 'requester role');
select test.eq((:'i'::jsonb ->> 'price')::int, 50, 'priced from config: 2 x 25');
select test.eq(:'i'::jsonb -> 'next_person' ->> 'handle', 'h-ia', 'requester sees who holds it');
select test.eq(test.balance(:'req'), 450, 'hold debited the requester');
select test.eq((pg_temp.as_user(:'req', 'select api.karma_summary()') ->> 'held')::int, 50, 'held shown to owner');
select test.eq(pg_temp.request(:'req', :'tg', 'h-ia>h-ib', 'life-1') ->> 'id', :'intro', 'same idempotency key returns the original');
select test.eq(test.balance(:'req'), 450, 'replay holds nothing');
select test.eq(jsonb_array_length(pg_temp.as_user(:'req', 'select api.intro_sent()')), 1, 'intro_sent');
select test.ok(test.reconcile_ok(), 'reconcile ok while held');

select pg_temp.as_user(:'ia', 'select api.intro_inbox()') as inbox \gset
select test.eq(jsonb_array_length(:'inbox'::jsonb), 1, 'first intermediary inbox');
select test.eq(:'inbox'::jsonb -> 0 ->> 'role', 'intermediary', 'intermediary role');
select test.eq(:'inbox'::jsonb -> 0 -> 'position', '{"hop": 1, "of": 2}'::jsonb, 'position 1 of 2');
select test.eq(:'inbox'::jsonb -> 0 -> 'next_person' ->> 'handle', 'h-ib', 'sees only the adjacent next person');
select test.eq(:'inbox'::jsonb -> 0 -> 'requester' ->> 'handle', 'req', 'sees requester public profile');
select test.eq(:'inbox'::jsonb -> 0 ->> 'message', 'Hi! Could you introduce me? Thank you.', 'sees the message');
select test.ok(not test.leaks_ratings(:'inbox'::jsonb), 'inbox carries no ratings or balances');
select test.ok(not (test.all_keys(:'inbox'::jsonb) && array['route', 'hops', 'people', 'funding_account', 'route_id']), 'no route beyond adjacent people');
select test.eq(jsonb_array_length(pg_temp.as_user(:'ib', 'select api.intro_inbox()')), 0, 'later intermediary not yet involved');
select test.eq(jsonb_array_length(pg_temp.as_user(:'tg', 'select api.intro_inbox()')), 0, 'target not yet involved');

select pg_temp.fails(:'ib', format('select api.intro_forward(%L)', :'intro'), 'forbidden');
select pg_temp.fails(:'req', format('select api.intro_forward(%L)', :'intro'), 'forbidden');
select pg_temp.fails(:'tg', format('select api.intro_accept(%L)', :'intro'), 'invalid_state');
select pg_temp.fails(:'req', format('select api.intro_confirm(%L, %L)', :'intro', 'c'), 'forbidden');
select pg_temp.fails(:'str', format('select api.intro_forward(%L)', :'intro'), 'not_found');
select pg_temp.fails(:'str', format('select api.intro_decline(%L)', :'intro'), 'not_found');

select pg_temp.as_user(:'ia', format('select api.intro_forward(%L, %L)', :'intro', 'Happy to help')) as f \gset
select test.eq(:'f'::jsonb ->> 'status', 'forwarded', 'forwarded');
select pg_temp.fails(:'ia', format('select api.intro_forward(%L)', :'intro'), 'forbidden');
select pg_temp.fails(:'req', format('select api.intro_cancel(%L)', :'intro'), 'invalid_state');
select test.eq(pg_temp.as_user(:'ib', 'select api.intro_inbox()') -> 0 -> 'position', '{"hop": 2, "of": 2}'::jsonb, 'position 2 of 2');
select test.eq(pg_temp.as_user(:'ib', 'select api.intro_inbox()') -> 0 -> 'next_person' ->> 'handle', 'h-tg', 'last intermediary sees target next');
select pg_temp.act(:'ib', 'intro_forward', :'intro');
select pg_temp.as_user(:'tg', 'select api.intro_inbox()') as tinbox \gset
select test.eq(:'tinbox'::jsonb -> 0 ->> 'role', 'target', 'target role');
select test.eq(:'tinbox'::jsonb -> 0 -> 'next_person', 'null'::jsonb, 'target has no next person');
select pg_temp.fails(:'tg', format('select api.intro_forward(%L)', :'intro'), 'invalid_state');
select pg_temp.fails(:'tg', format('select api.intro_confirm(%L, %L)', :'intro', 'c'), 'invalid_state');
select test.eq(pg_temp.act(:'tg', 'intro_accept', :'intro') ->> 'status', 'accepted', 'target accepts');
select test.eq(jsonb_array_length(pg_temp.as_user(:'tg', 'select api.intro_inbox()')), 1, 'accepted stays in target inbox to confirm');
select pg_temp.fails(:'ia', format('select api.intro_confirm(%L, %L)', :'intro', 'c'), 'forbidden');
select test.eq(pg_temp.as_user(:'tg', format('select api.intro_confirm(%L, %L)', :'intro', 'confirm-1')) ->> 'status', 'completed', 'target confirms');
select test.eq(test.balance(:'ia'), 125, 'first intermediary paid 25');
select test.eq(test.balance(:'ib'), 125, 'second intermediary paid 25');
select test.eq(test.lifetime(:'ia'), 25, 'lifetime earned rises');
select test.eq(test.lifetime(:'tg'), 0, 'target earns nothing');
select test.eq(pg_temp.as_user(:'tg', format('select api.intro_confirm(%L, %L)', :'intro', 'confirm-2')) ->> 'status', 'completed', 'double confirm is idempotent');
select test.eq(test.balance(:'ia') + test.balance(:'ib'), 250, 'double confirm pays once');
select test.eq((select count(*)::int from app.karma_txns where intro_id = :'intro' and kind = 'settle'), 1, 'one settle txn');
select test.eq((select completed from app.pair_history where a = least(:'ia'::uuid, :'ib'::uuid) and b = greatest(:'ia'::uuid, :'ib'::uuid)), 1, 'pair history recorded');
select test.eq((select completed from app.intermediary_stats where user_id = :'ia'), 1, 'helpfulness stats recorded');
select test.ok(exists (select 1 from app.notifications where user_id = :'req' and kind = 'intro_completed'), 'requester notified');
select test.eq((select array_agg(kind order by id) from app.intro_events where intro_id = :'intro'),
               array['requested', 'forwarded', 'forwarded', 'accepted', 'completed'], 'event trail');
select test.ok(test.reconcile_ok(), 'reconcile ok after settlement');
select test.eq((select array_agg(amount order by ord) from app.intro_shares(50, array[:'ia', :'ib', :'ic']::uuid[]) with ordinality s(u, amount, ord)),
               array[18, 16, 16], 'equal split, remainder to the first intermediary');

\echo '-- decline refunds exactly once and is silent'
select (pg_temp.request(:'req', :'t2', 'h-ic', 'dec-1') ->> 'id') as d1 \gset
select test.eq(test.balance(:'req'), 425, 'held 25');
select test.eq(pg_temp.act(:'ic', 'intro_decline', :'d1') ->> 'status', 'declined', 'intermediary declines');
select test.eq(test.balance(:'req'), 450, 'refunded in full');
select pg_temp.fails(:'ic', format('select api.intro_decline(%L)', :'d1'), 'invalid_state');
select test.eq(test.balance(:'req'), 450, 'second decline refunds nothing');
select test.eq((select count(*)::int from app.karma_txns where intro_id = :'d1' and kind = 'refund'), 1, 'one refund txn');
select pg_temp.as_user(:'req', 'select api.intro_sent()') as sent \gset
select test.eq((select x -> 'next_person' from jsonb_array_elements(:'sent'::jsonb) x where x ->> 'id' = :'d1'), 'null'::jsonb, 'requester is not told who declined');
select test.eq((select x -> 'position' from jsonb_array_elements(:'sent'::jsonb) x where x ->> 'id' = :'d1'), 'null'::jsonb, 'no position after decline');
select test.ok(exists (select 1 from app.notifications where user_id = :'req' and kind = 'intro_closed'
                       and intro_id = :'d1' and not payload ? 'actor'), 'silent notification');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'t2', pg_temp.route(:'req', :'t2', 'h-ic'), 'again', 'personal', 'dec-2'), 'rate_limited');

\echo '-- cancel before forward refunds once'
select (pg_temp.request(:'req', :'t3', 'h-ic', 'can-1') ->> 'id') as c1 \gset
select pg_temp.fails(:'ic', format('select api.intro_cancel(%L)', :'c1'), 'forbidden');
select test.eq(pg_temp.act(:'req', 'intro_cancel', :'c1') ->> 'status', 'cancelled', 'cancelled');
select pg_temp.fails(:'req', format('select api.intro_cancel(%L)', :'c1'), 'invalid_state');
select test.eq(test.balance(:'req'), 450, 'cancel refunded once');

\echo '-- expiry refunds once (SKIP LOCKED sweeper)'
select (pg_temp.request(:'req', :'t4', 'h-ic', 'exp-1') ->> 'id') as e1 \gset
update app.intro_requests set expires_at = now() - interval '1 minute' where id = :'e1';
select test.eq(app.intro_expire_due(), 1, 'one intro expired');
select test.eq(app.intro_expire_due(), 0, 'sweeper is idempotent');
select test.eq((select status from app.intro_requests where id = :'e1'), 'expired', 'expired');
select test.eq(test.balance(:'req'), 450, 'expiry refunded once');
select pg_temp.fails(:'ic', format('select api.intro_forward(%L)', :'e1'), 'invalid_state');

\echo '-- target may decline after accepting (before confirming)'
select (pg_temp.request(:'req', :'t6', 'h-ic', 'tdec-1') ->> 'id') as td \gset
select pg_temp.act(:'ic', 'intro_forward', :'td');
select pg_temp.act(:'t6', 'intro_accept', :'td');
select pg_temp.fails(:'ic', format('select api.intro_decline(%L)', :'td'), 'forbidden');
select test.eq(pg_temp.act(:'t6', 'intro_decline', :'td') ->> 'status', 'declined', 'target declines after accept');
select test.eq(test.balance(:'req'), 450, 'refunded');

\echo '-- requester dispute on a completed intro, resolved by staff'
select pg_temp.fails(:'tg', format('select api.intro_dispute(%L, %L)', :'intro', 'not real'), 'forbidden');
select pg_temp.fails(:'req', format('select api.intro_dispute(%L, %L)', :'intro', ''), 'invalid_input');
select (pg_temp.as_user(:'req', format('select api.intro_dispute(%L, %L)', :'intro', 'The introduction never happened.')) ->> 'dispute_id') as disp \gset
select test.eq((select status from app.intro_requests where id = :'intro'), 'disputed', 'intro marked disputed');
select pg_temp.fails(:'req', format('select api.intro_dispute(%L, %L)', :'intro', 'again'), 'duplicate_request');
select test.expect_error(format('select app.dispute_resolve(%L, %L, %L, %L)', :'req', :'disp', 'upheld', 'self-serve'), 'forbidden');
insert into app.staff (user_id, role) values (:'ops', 'support');
select test.expect_error(format('select app.dispute_resolve(%L, %L, %L, %L)', :'ops', :'disp', 'maybe', 'x'), 'invalid_input');
select app.dispute_resolve(:'ops', :'disp', 'upheld', 'Target confirmed by mistake') as res \gset
select test.eq(:'res'::jsonb ->> 'outcome', 'upheld', 'upheld');
select test.eq(test.balance(:'req'), 500, 'requester refunded by adjustment');
select test.eq(test.balance(:'ia'), 100, 'first intermediary clawed back');
select test.eq(test.balance(:'ib'), 100, 'second intermediary clawed back');
select test.eq(test.lifetime(:'ia'), 25, 'a dispute does not reduce lifetime earned (only a correction does)');
select test.eq((select status from app.intro_requests where id = :'intro'), 'completed', 'intro back to completed');
select test.expect_error(format('select app.dispute_resolve(%L, %L, %L, %L)', :'ops', :'disp', 'upheld', 'again'), 'invalid_state');
select test.eq((select count(*)::int from app.karma_txns where intro_id = :'intro' and kind = 'adjustment'), 1, 'one adjustment txn');
select test.eq((select array_agg(action order by id) from app.audit_log where target_id = :'disp'), array['dispute_opened', 'dispute_resolved'], 'audit trail');
select test.ok((select reason ~ 'Target confirmed by mistake' and created_by = :'ops' from app.karma_txns where intro_id = :'intro' and kind = 'adjustment'), 'adjustment records actor and reason');
select test.ok(test.reconcile_ok(), 'reconcile ok after dispute');

\echo '-- intermediary dispute on an accepted-then-expired intro'
select (pg_temp.request(:'req', :'t5', 'h-ic', 'idisp-1') ->> 'id') as x5 \gset
select pg_temp.act(:'ic', 'intro_forward', :'x5');
select pg_temp.act(:'t5', 'intro_accept', :'x5');
update app.intro_requests set expires_at = now() - interval '1 minute' where id = :'x5';
select app.intro_expire_due();
select pg_temp.fails(:'req', format('select api.intro_dispute(%L, %L)', :'x5', 'x'), 'invalid_state');
select (pg_temp.as_user(:'ic', format('select api.intro_dispute(%L, %L)', :'x5', 'We met; the target never confirmed.')) ->> 'dispute_id') as disp2 \gset
select app.dispute_resolve(:'ops', :'disp2', 'upheld', 'Meeting verified');
select test.eq(test.balance(:'ic'), 125, 'intermediary paid by adjustment');
select test.eq(test.lifetime(:'ic'), 25, 'counts as earned');
select test.eq(test.balance(:'req'), 500, 'requester keeps the refund');
select test.eq((select status from app.intro_requests where id = :'x5'), 'expired', 'intro back to expired');
-- A dispute on an intro that was never accepted is refused.
select (pg_temp.request(:'req', :'t8', 'h-ic', 'nodisp-1') ->> 'id') as x8 \gset
update app.intro_requests set expires_at = now() - interval '1 minute' where id = :'x8';
select app.intro_expire_due();
select pg_temp.fails(:'ic', format('select api.intro_dispute(%L, %L)', :'x8', 'x'), 'invalid_state');

\echo '-- dispute window closes'
select (pg_temp.request(:'req', :'t7', 'h-ic', 'win-1') ->> 'id') as w7 \gset
select pg_temp.act(:'ic', 'intro_forward', :'w7');
select pg_temp.act(:'t7', 'intro_accept', :'w7');
select pg_temp.as_user(:'t7', format('select api.intro_confirm(%L, %L)', :'w7', 'k'));
update app.intro_requests set resolved_at = now() - interval '15 days' where id = :'w7';
select pg_temp.fails(:'req', format('select api.intro_dispute(%L, %L)', :'w7', 'late'), 'invalid_state');

\echo '-- validation, duplicates, consent re-check, insufficient karma'
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'t9', 'bogus-route', 'hi', 'personal', 'v1'), 'consent_required');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'t9', pg_temp.route(:'req', :'t9', 'h-ic'), '   ', 'personal', 'v2'), 'invalid_input');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'t9', pg_temp.route(:'req', :'t9', 'h-ic'), 'hi', 'bank', 'v3'), 'invalid_input');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, null)', :'t9', pg_temp.route(:'req', :'t9', 'h-ic'), 'hi', 'personal'), 'invalid_input');
select pg_temp.request(:'req', :'t9', 'h-ic', 'dup-1');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'t9', pg_temp.route(:'req', :'t9', 'h-ic'), 'hi', 'personal', 'dup-2'), 'duplicate_request');
select pg_temp.route(:'req', :'o5', 'h-ic') as o5route \gset
update app.relationship_edges set route_consent = 'private' where rater_id = :'ic' and ratee_id = :'o5';
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'o5', :'o5route', 'hi', 'personal', 'cons-1'), 'consent_required');
select app.post_txn('adjustment', 'test:drain-poor', format('[{"account":"%s","amount":-90},{"account":"%s","amount":90}]',
                    app.ensure_account('user', :'poor'), app.system_account())::jsonb);
select pg_temp.fails(:'poor', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'t2', pg_temp.route(:'poor', :'t2', 'h-ic'), 'hi', 'personal', 'poor-1'), 'insufficient_karma');
select test.eq(test.balance(:'poor'), 10, 'failed request holds nothing');
select test.eq((select count(*)::int from app.intro_requests where requester_id = :'poor'), 0, 'failed request leaves no row');

\echo '-- organization funding respects membership, per-member caps and budget'
select test.org('Harvard', 'university') as harvard \gset
select test.org_join(:'harvard', :'req');
insert into app.org_karma_policies (org_id, per_member_cap, period, max_price_per_request)
values (:'harvard', 60, 'month', 50);
select app.org_fund(:'harvard', 1000, 'fund:harvard:1');
select test.eq((select x ->> 'covers' from jsonb_array_elements(pg_temp.as_user(:'req', format('select api.routes_find(%L)', :'o1')) -> 0 -> 'funding_options') x
                where x ->> 'account' = 'organization'), '25', 'routes_find offers org funding');
select (pg_temp.request(:'req', :'o1', 'h-ic', 'org-1', 'organization', :'harvard') ->> 'id') as og1 \gset
select test.eq(test.balance(:'req'), 450, 'org funding leaves the personal balance untouched');
select test.eq((select balance from app.karma_accounts where owner_kind = 'organization' and owner_id = :'harvard'), 975, 'org account debited');
select pg_temp.request(:'req', :'o2', 'h-ic', 'org-2', 'organization', :'harvard');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'o3', pg_temp.route(:'req', :'o3', 'h-ic'), 'hi', 'organization', :'harvard', 'org-3'), 'budget_exceeded');
select pg_temp.act(:'ic', 'intro_decline', :'og1');
select test.eq((select balance from app.karma_accounts where owner_kind = 'organization' and owner_id = :'harvard'), 975, 'refund returns to the org account');
select pg_temp.request(:'req', :'o3', 'h-ic', 'org-3b', 'organization', :'harvard');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'o4', pg_temp.route(:'req', :'o4', 'h-ia>h-ib>h-ix'), 'hi', 'organization', :'harvard', 'org-4'), 'budget_exceeded');
select pg_temp.fails(:'str', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'t3', pg_temp.route(:'str', :'t3', 'h-ic'), 'hi', 'organization', :'harvard', 'org-5'), 'forbidden');
select pg_temp.fails(:'req', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'o4', pg_temp.route(:'req', :'o4', 'h-ia>h-ib>h-ix'), 'hi', 'organization', 'org-6'), 'invalid_input');
select test.org('Tiny Org', 'enterprise') as tiny \gset
select test.org_join(:'tiny', :'str');
insert into app.org_karma_policies (org_id, per_member_cap, period) values (:'tiny', 100, 'none');
select app.org_fund(:'tiny', 10, 'fund:tiny:1');
select pg_temp.fails(:'str', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'t3', pg_temp.route(:'str', :'t3', 'h-ic'), 'hi', 'organization', :'tiny', 'tiny-1'), 'budget_exceeded');
update app.org_karma_policies set enabled = false where org_id = :'tiny';
select pg_temp.fails(:'str', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'t3', pg_temp.route(:'str', :'t3', 'h-ic'), 'hi', 'organization', :'tiny', 'tiny-2'), 'forbidden');
select test.ok(test.reconcile_ok(), 'reconcile ok at the end');
select test.eq((select ok from app.reconcile() where check_name = 'escrow_equals_open_holds'), true, 'escrow = open holds');
