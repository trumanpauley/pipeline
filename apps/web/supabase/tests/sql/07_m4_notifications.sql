-- Milestone 4 (contract §7): notifications at every transition, P6 status
-- mapping in every payload, intro_history (D10 + keyset pagination).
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
create function pg_temp.fails(p_user uuid, p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  perform test.login(p_user);
  set local role authenticated;
  perform test.expect_error(p_sql, p_pattern);
  reset role;
end $$;
create function pg_temp.request(p_user uuid, p_target uuid, p_path text, p_key text) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, format('select api.intro_request(%L, %L, %L, %L, null, %L)', p_target,
           test.route_id(pg_temp.as_user(p_user, format('select api.routes_find(%L)', p_target)), p_path),
           'Hello, could you help?', 'personal', p_key)) $$;
create function pg_temp.act(p_user uuid, p_fn text, p_intro uuid) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, format('select api.%I(%L)', p_fn, p_intro)) $$;
create function pg_temp.notes(p_user uuid) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, 'select api.notifications_list()') $$;
create function pg_temp.kinds(p_user uuid, p_intro uuid) returns text[] language sql as $$
  select coalesce(array_agg(n ->> 'kind' order by n ->> 'created_at'), '{}')
  from jsonb_array_elements(pg_temp.notes(p_user)) n where n ->> 'intro_id' = p_intro::text $$;
create function pg_temp.status_in(p_list jsonb, p_intro uuid) returns text language sql as $$
  select x ->> 'status' from jsonb_array_elements(p_list) x where x ->> 'id' = p_intro::text $$;

\echo '-- setup: req -> mia -> moe -> tia; req -> mia -> moe -> tob; req -> dee (direct)'
select test.user('req', 'network', 'Rina Quartermaine') as req \gset
select test.user('mia', 'network', 'Mia Okonkwo') as mia \gset
select test.user('moe', 'network', 'Moe Vantablack') as moe \gset
select test.user('tia', 'network', 'Tia Lindgren') as tia \gset
select test.user('tob', 'network', 'Tob Ferreira') as tob \gset
select test.user('dee', 'network', 'Dee Abara') as dee \gset
select test.user('out', 'network', 'Otto Outsider') as outsider \gset
select test.user('tez', 'network', 'Tez Example') as tez \gset
select test.edge(:'req', :'mia', 85, 4, 'private');
select test.edge(:'mia', :'moe', 80, 4);
select test.edge(:'moe', :'tia', 80, 4);
select test.edge(:'moe', :'tob', 80, 4);
select test.edge(:'moe', :'tez', 80, 4);
select test.edge(:'req', :'dee', 80, 4, 'private');
select test.edge(:'req', :'outsider', 80, 4, 'private');
select test.edge(:'outsider', :'tia', 80, 4);
select app.grant_karma(:'req', 300, 'test:top-up');

\echo '-- every transition notifies the right person, with plain copy'
select (pg_temp.request(:'req', :'tia', 'mia>moe', 'n-1') ->> 'id') as i1 \gset
select pg_temp.notes(:'mia') -> 0 as n \gset
select test.eq(:'n'::jsonb ->> 'kind', 'intro_received', 'first intermediary: intro_received');
select test.eq(:'n'::jsonb ->> 'intro_id', :'i1', 'linked to the intro');
select test.ok((:'n'::jsonb ->> 'id') ~ '^[0-9a-f-]{36}$', 'notification id is a uuid');
select test.eq((select array_agg(k order by k) from jsonb_object_keys(:'n'::jsonb) k),
               array['body', 'community_id', 'created_at', 'id', 'intro_id', 'kind', 'org_id', 'read_at', 'title'],
               'notification keys are exactly the contract''s');
select test.ok((:'n'::jsonb ->> 'body') !~* '(rina|quartermaine|tia|lindgren|comfort|karma balance)', 'no names or private data in the copy');
select pg_temp.act(:'mia', 'intro_forward', :'i1');
select test.eq(pg_temp.kinds(:'moe', :'i1'), array['intro_forwarded_to_you'], 'next intermediary: intro_forwarded_to_you');
select pg_temp.act(:'moe', 'intro_forward', :'i1');
select test.eq(pg_temp.kinds(:'tia', :'i1'), array['intro_forwarded_to_you'], 'target: intro_forwarded_to_you');
select test.ok((pg_temp.notes(:'tia') -> 0 ->> 'body') ~ 'introduced to you', 'target copy is written for the target');
select pg_temp.act(:'tia', 'intro_accept', :'i1');
select pg_temp.as_user(:'tia', format('select api.intro_confirm(%L, %L)', :'i1', 'c-1'));
select test.eq(pg_temp.kinds(:'req', :'i1'), array['intro_accepted', 'intro_completed'], 'requester: accepted, completed');
select test.eq(pg_temp.kinds(:'mia', :'i1'), array['intro_received', 'intro_reward'], 'intermediary thanked');
select test.eq(pg_temp.kinds(:'moe', :'i1'), array['intro_forwarded_to_you', 'intro_reward'], 'second intermediary thanked');
select test.eq(cardinality(pg_temp.kinds(:'outsider', :'i1')), 0, 'outsiders get nothing');

\echo '-- P6: a decline is "closed" for everyone except the decliner'
select (pg_temp.request(:'req', :'tob', 'mia>moe', 'n-2') ->> 'id') as i2 \gset
select pg_temp.act(:'mia', 'intro_forward', :'i2');
select test.eq(pg_temp.act(:'moe', 'intro_decline', :'i2') ->> 'status', 'declined', 'the decliner sees declined');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'moe', 'select api.intro_history()'), :'i2'), 'declined', 'decliner history: declined');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'req', 'select api.intro_sent()'), :'i2'), 'closed', 'requester intro_sent: closed');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'req', 'select api.intro_history()'), :'i2'), 'closed', 'requester history: closed');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'mia', 'select api.intro_history()'), :'i2'), 'closed', 'earlier intermediary history: closed');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'tob', 'select api.intro_history()'), :'i2'), null, 'an unreached target never sees it');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'moe', 'select api.intro_inbox()'), :'i2'), null, 'gone from the decliner''s inbox');
select test.eq(pg_temp.kinds(:'req', :'i2'), array['intro_closed'], 'requester: intro_closed');
select pg_temp.notes(:'req') -> 0 as n \gset
select test.eq(:'n'::jsonb ->> 'title', 'Your request couldn''t go ahead', 'closed title');
select test.eq(:'n'::jsonb ->> 'body', 'This introduction couldn''t go ahead · your karma was refunded.', 'closed body says karma was refunded');
select test.ok(not (pg_temp.notes(:'req')::text ~* '(moe|vantablack|declin)'), 'requester notifications never name the decliner or say declined');
select test.ok(not (pg_temp.notes(:'req')::text ~* :'moe'), 'nor carry the decliner''s id');
select test.ok(not (pg_temp.notes(:'mia')::text ~* '(declin|vantablack)'), 'nor the other intermediaries''');
select test.eq((select count(*)::int from app.notifications where kind ~ 'declin' or title ~* 'declin' or body ~* 'declin'), 0,
               'no notification anywhere says declined');
select test.ok(not (pg_temp.as_user(:'req', 'select api.intro_history()')::text ~* 'declined'), 'requester history never says declined');
select test.eq(pg_temp.as_user(:'req', 'select api.intro_sent()') -> 0 -> 'next_person', 'null'::jsonb, 'nor who held it last');

\echo '-- direct route (free): closed copy without a refund line; cancel and expiry'
select (pg_temp.request(:'req', :'dee', '(direct)', 'n-3') ->> 'id') as i3 \gset
select test.eq(pg_temp.notes(:'dee') -> 0 ->> 'kind', 'intro_received', 'direct: the target is asked first');
select test.ok((pg_temp.notes(:'dee') -> 0 ->> 'body') ~ 'introduced to you', 'target copy');
select pg_temp.act(:'dee', 'intro_decline', :'i3');
select test.eq(pg_temp.notes(:'req') -> 0 ->> 'body', 'This introduction couldn''t go ahead.', 'nothing was held, so no refund line');
select (pg_temp.request(:'req', :'tia', 'out', 'n-4') ->> 'id') as i4 \gset
select pg_temp.act(:'req', 'intro_cancel', :'i4');
select test.eq(pg_temp.kinds(:'req', :'i4'), array['intro_refund'], 'cancel: intro_refund');
select (pg_temp.request(:'req', :'tez', 'mia>moe', 'n-5') ->> 'id') as i5 \gset
update app.intro_requests set expires_at = now() - interval '1 minute' where id = :'i5';
select app.intro_expire_due();
select test.eq(pg_temp.kinds(:'req', :'i5'), array['intro_expired'], 'expiry: intro_expired');
select test.ok((pg_temp.notes(:'req') -> 0 ->> 'body') ~ 'your karma was refunded', 'expiry copy mentions the refund');

\echo '-- intro_history: D10 redaction, every role, keyset pagination'
select pg_temp.as_user(:'mia', 'select api.intro_history()') as mh \gset
select test.eq(jsonb_array_length(:'mh'::jsonb), 3, 'intermediary history includes intros already forwarded');
select test.eq((select x -> 'position' from jsonb_array_elements(:'mh'::jsonb) x where x ->> 'id' = :'i1'), '{"hop": 1, "of": 2}'::jsonb, 'position kept');
select test.eq((select x -> 'next_person' ->> 'handle' from jsonb_array_elements(:'mh'::jsonb) x where x ->> 'id' = :'i1'), 'moe', 'only the adjacent next person');
select test.ok(not test.leaks_ratings(:'mh'::jsonb), 'history carries no ratings or balances');
select test.ok(not (test.all_keys(:'mh'::jsonb) && array['route', 'hops', 'people', 'funding_account', 'route_id']), 'no route beyond adjacent people');
select test.eq((select x ->> 'role' from jsonb_array_elements(pg_temp.as_user(:'tia', 'select api.intro_history()')) x where x ->> 'id' = :'i1'), 'target', 'target history');
select test.eq(pg_temp.status_in(pg_temp.as_user(:'outsider', 'select api.intro_history()'), :'i4'), 'cancelled', 'a first intermediary was asked, so a cancelled request stays in their history');
select test.eq(jsonb_array_length(pg_temp.as_user(:'outsider', 'select api.intro_history()')), 1, 'and nothing else');
select pg_temp.as_user(:'req', 'select api.intro_history()') as all_h \gset
select test.eq(jsonb_array_length(:'all_h'::jsonb), 5, 'requester: all five');
select test.ok((select bool_and((a ->> 'created_at')::timestamptz >= (b ->> 'created_at')::timestamptz)
                from jsonb_array_elements(:'all_h'::jsonb) with ordinality x(a, i)
                join jsonb_array_elements(:'all_h'::jsonb) with ordinality y(b, j) on j = i + 1), 'newest first');
select pg_temp.as_user(:'req', 'select api.intro_history(2)') as p1 \gset
select pg_temp.as_user(:'req', format('select api.intro_history(2, %L)', :'p1'::jsonb -> 1 ->> 'created_at')) as p2 \gset
select pg_temp.as_user(:'req', format('select api.intro_history(2, %L)', :'p2'::jsonb -> 1 ->> 'created_at')) as p3 \gset
select test.eq(jsonb_array_length(:'p1'::jsonb) + jsonb_array_length(:'p2'::jsonb) + jsonb_array_length(:'p3'::jsonb), 5, 'pages cover everything');
select test.eq((select array_agg(x ->> 'id' order by o) from jsonb_array_elements(:'p1'::jsonb || :'p2'::jsonb || :'p3'::jsonb) with ordinality t(x, o)),
               (select array_agg(x ->> 'id' order by o) from jsonb_array_elements(:'all_h'::jsonb) with ordinality t(x, o)), 'pages in order, no overlap');
select pg_temp.fails(:'req', 'select api.intro_history(0)', 'invalid_input');
select pg_temp.fails(:'req', 'select api.intro_history(101)', 'invalid_input');

\echo '-- notification RPCs: own rows only, unread counts, mark read, pagination'
select (pg_temp.as_user(:'req', 'select api.notifications_unread_count()') ->> 'unread')::int as unread \gset
select test.eq(:unread, (select count(*)::int from app.notifications where user_id = :'req' and read_at is null), 'unread count');
select test.ok(:unread >= 6, 'requester has several notices');
select pg_temp.notes(:'req') -> 0 ->> 'id' as first_id \gset
select pg_temp.notes(:'mia') -> 0 ->> 'id' as mia_note \gset
select test.eq((pg_temp.as_user(:'req', format('select api.notifications_mark_read(array[%L, %L]::uuid[])', :'first_id', :'mia_note')) ->> 'unread')::int,
               :unread - 1, 'mark_read marks the caller''s own id');
select test.eq((select read_at is null from app.notifications where public_id = :'mia_note'), true, 'someone else''s id is ignored silently');
select test.ok((pg_temp.notes(:'req') -> 0 ->> 'read_at') is not null, 'read_at set');
select test.eq((pg_temp.as_user(:'req', 'select api.notifications_mark_read()') ->> 'unread')::int, 0, 'null marks all');
select test.ok((pg_temp.as_user(:'mia', 'select api.notifications_unread_count()') ->> 'unread')::int > 0, 'other users unaffected');
select test.ok(not exists (select 1 from jsonb_array_elements(pg_temp.notes(:'mia')) n
                           where n ->> 'id' in (select public_id::text from app.notifications where user_id = :'req')), 'lists only the caller''s notifications');
select pg_temp.as_user(:'req', 'select api.notifications_list(3)') as np1 \gset
select pg_temp.as_user(:'req', format('select api.notifications_list(50, %L)', :'np1'::jsonb -> 2 ->> 'created_at')) as np2 \gset
select test.eq(jsonb_array_length(:'np1'::jsonb) + jsonb_array_length(:'np2'::jsonb), (select count(*)::int from app.notifications where user_id = :'req'), 'keyset pages cover all');
select test.eq((select count(*)::int from jsonb_array_elements(:'np1'::jsonb) a join jsonb_array_elements(:'np2'::jsonb) b on a ->> 'id' = b ->> 'id'), 0, 'no overlap');
select pg_temp.fails(:'req', 'select api.notifications_list(0)', 'invalid_input');
select test.ok(test.reconcile_ok(), 'reconcile ok');
