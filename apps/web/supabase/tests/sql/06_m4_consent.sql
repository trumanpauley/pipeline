-- Milestone 4 (contract §7): P1 consent default, consent revocation (immediate
-- for routes/requests; in-flight intros close with a refund), stored onboarding,
-- Community.my_routable and distinct route reasons.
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
create function pg_temp.run(p_user uuid, p_sql text) returns void language plpgsql as $$
begin
  perform test.login(p_user);
  set local role authenticated;
  execute p_sql;
  reset role;
end $$;
create function pg_temp.routes(p_user uuid, p_target uuid) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, format('select api.routes_find(%L)', p_target)) $$;
create function pg_temp.request(p_user uuid, p_target uuid, p_path text, p_key text) returns jsonb language sql as $$
  select pg_temp.as_user(p_user, format('select api.intro_request(%L, %L, %L, %L, null, %L)', p_target,
                         test.route_id(pg_temp.routes(p_user, p_target), p_path), 'Hello, could you help?', 'personal', p_key)) $$;

\echo '-- setup'
select test.user('ana') as ana \gset
select test.user('bob') as bob \gset
select test.user('cat') as cat \gset
select test.user('dan') as dan \gset
select test.user('eve') as eve \gset
select test.user('fay') as fay \gset
select test.user('gil') as gil \gset

\echo '-- P1: a null consent keeps the current one; a new edge starts private'
select pg_temp.as_user(:'ana', format('select api.relationship_set(%L, 80, 4, %L)', :'bob', 'network')) as r \gset
select test.eq(:'r'::jsonb ->> 'route_consent', 'network', 'explicit consent stored');
select pg_temp.as_user(:'ana', format('select api.relationship_set(%L, 55, 3)', :'bob')) as r \gset
select test.eq(:'r'::jsonb ->> 'route_consent', 'network', 'editing comfort keeps consent (null = keep)');
select test.eq((:'r'::jsonb ->> 'comfort')::int, 55, 'comfort updated');
select pg_temp.as_user(:'ana', format('select api.relationship_set(%L, 55, 3, null)', :'bob')) as r \gset
select test.eq(:'r'::jsonb ->> 'route_consent', 'network', 'explicit null also keeps consent');
select pg_temp.as_user(:'ana', format('select api.relationship_set(%L, 70, 3)', :'cat')) as r \gset
select test.eq(:'r'::jsonb ->> 'route_consent', 'private', 'a brand-new edge with null consent starts private');
select pg_temp.as_user(:'ana', format('select api.relationship_set(%L, 70, 3, %L)', :'cat', 'community')) as r \gset
select test.eq(:'r'::jsonb ->> 'route_consent', 'community', 'explicit change applies');
select pg_temp.fails(:'ana', format('select api.relationship_set(%L, 70, 3, %L)', :'cat', 'everyone'), 'invalid_input');
select pg_temp.as_user(:'ana', format('select api.relationship_set_consent(%L, %L)', :'cat', 'private'));
select pg_temp.as_user(:'ana', format('select api.relationship_hide(%L, true)', :'cat'));
select test.eq((select array_agg(field || ':' || coalesce(old_value, '-') || '>' || coalesce(new_value, '-') order by id)
                from app.relationship_consent_log where rater_id = :'ana'),
               array['route_consent:->network', 'route_consent:->private', 'route_consent:private>community',
                     'route_consent:community>private', 'hidden_from_routing:false>true'],
               'consent history records only real changes, in order');
select test.eq((select count(*)::int from app.relationship_consent_log where rater_id = :'bob'), 0, 'nothing logged for others');

\echo '-- revocation takes effect immediately for another user''s routes and requests'
select test.edge(:'eve', :'bob', 85, 4, 'private');      -- eve's own edge
select test.edge(:'bob', :'dan', 80, 4, 'network');
select pg_temp.routes(:'eve', :'dan') as before \gset
select test.ok('bob' = any (test.route_handles(:'before'::jsonb)), 'eve has a route through bob');
select test.route_id(:'before'::jsonb, 'bob') as eve_route \gset
select pg_temp.as_user(:'bob', format('select api.relationship_set_consent(%L, %L)', :'dan', 'private'));
select test.ok(not ('bob' = any (test.route_handles(pg_temp.routes(:'eve', :'dan')))), 'revoked edge disappears from eve''s routes at once');
select pg_temp.fails(:'eve', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'dan', :'eve_route', 'hi', 'personal', 'rev-1'), 'consent_required');
select test.eq((select count(*)::int from app.intro_requests where requester_id = :'eve'), 0, 'no request row, nothing held');
-- Hidden and removed edges behave the same.
select pg_temp.as_user(:'bob', format('select api.relationship_set_consent(%L, %L)', :'dan', 'network'));
select test.ok('bob' = any (test.route_handles(pg_temp.routes(:'eve', :'dan'))), 'consent restored');
select pg_temp.as_user(:'bob', format('select api.relationship_hide(%L, true)', :'dan'));
select test.ok(not ('bob' = any (test.route_handles(pg_temp.routes(:'eve', :'dan')))), 'hidden edge disappears at once');
select pg_temp.as_user(:'bob', format('select api.relationship_hide(%L, false)', :'dan'));

\echo '-- in-flight: the holder''s revoked next hop closes the intro at the next transition, with a refund'
select (pg_temp.request(:'eve', :'dan', 'bob', 'fl-1') ->> 'id') as i1 \gset
select test.eq(test.balance(:'eve'), 75, 'held 25');
select pg_temp.as_user(:'bob', format('select api.relationship_set_consent(%L, %L)', :'dan', 'private'));
select pg_temp.as_user(:'bob', format('select api.intro_forward(%L)', :'i1')) as f \gset
select test.eq(:'f'::jsonb ->> 'status', 'closed', 'forward over a revoked hop closes instead');
select test.eq((select status from app.intro_requests where id = :'i1'), 'closed', 'stored as closed');
select test.eq(test.balance(:'eve'), 100, 'requester refunded in full');
select test.eq((select count(*)::int from app.karma_txns where intro_id = :'i1' and kind = 'refund'), 1, 'one refund');
select test.eq(jsonb_array_length(pg_temp.as_user(:'dan', 'select api.intro_inbox()')), 0, 'never reaches the target');
select test.eq(pg_temp.as_user(:'eve', 'select api.intro_sent()') -> 0 ->> 'status', 'closed', 'requester sees closed');
select test.eq(pg_temp.as_user(:'eve', 'select api.intro_sent()') -> 0 -> 'next_person', 'null'::jsonb, 'requester not told who');
select test.ok(exists (select 1 from app.notifications where user_id = :'eve' and kind = 'intro_closed' and intro_id = :'i1'), 'requester notified');
select pg_temp.fails(:'bob', format('select api.intro_forward(%L)', :'i1'), 'invalid_state');
select test.ok(test.reconcile_ok(), 'reconcile ok after consent closure');

\echo '-- in-flight: a later hop hidden/removed closes the intro at the next sweep'
select test.edge(:'ana', :'cat', 85, 4, 'private');
select test.edge(:'cat', :'fay', 80, 4, 'network');
select test.edge(:'fay', :'gil', 80, 4, 'network');
select (pg_temp.request(:'ana', :'gil', 'cat>fay', 'fl-2') ->> 'id') as i2 \gset
select test.eq(test.balance(:'ana'), 50, 'held 50');
select pg_temp.as_user(:'fay', format('select api.relationship_hide(%L, true)', :'gil'));
select test.eq(app.intro_expire_due(), 0, 'nothing expired');
select test.eq((select status from app.intro_requests where id = :'i2'), 'closed', 'sweep closed the intro');
select test.eq(test.balance(:'ana'), 100, 'refunded');
select test.eq((select detail ->> 'reason' from app.intro_events where intro_id = :'i2' and kind = 'closed'), 'route_unavailable', 'reason in the audit trail');
-- Removing the edge outright: same outcome.
select pg_temp.as_user(:'fay', format('select api.relationship_hide(%L, false)', :'gil'));
select (pg_temp.request(:'ana', :'gil', 'cat>fay', 'fl-3') ->> 'id') as i3 \gset
select pg_temp.run(:'fay', format('select api.relationship_remove(%L)', :'gil'));
select test.eq(app.intro_close_unroutable(), 1, 'sweep closes one');
select test.eq(app.intro_close_unroutable(), 0, 'sweep is idempotent');
select test.eq((select status from app.intro_requests where id = :'i3'), 'closed', 'removed edge closes the intro');
select test.eq((select array_agg(field order by id) from app.relationship_consent_log where rater_id = :'fay'),
               array['hidden_from_routing', 'hidden_from_routing', 'removed'], 'remove is logged');

\echo '-- in-flight: hops already crossed are unaffected'
select pg_temp.as_user(:'bob', format('select api.relationship_set_consent(%L, %L)', :'dan', 'network'));
select (pg_temp.request(:'eve', :'dan', 'bob', 'fl-4') ->> 'id') as i4 \gset
select pg_temp.as_user(:'bob', format('select api.intro_forward(%L)', :'i4'));
select pg_temp.as_user(:'bob', format('select api.relationship_set_consent(%L, %L)', :'dan', 'private'));
select app.intro_expire_due();
select test.eq((select status from app.intro_requests where id = :'i4'), 'forwarded', 'already crossed: still open');
select test.eq(pg_temp.as_user(:'dan', format('select api.intro_accept(%L)', :'i4')) ->> 'status', 'accepted', 'target can still accept');
select test.ok(test.reconcile_ok(), 'reconcile ok');

\echo '-- onboarding is stored; profile_complete_onboarding needs a community'
select test.user('newbie') as newbie \gset
select test.eq((pg_temp.as_user(:'newbie', 'select api.profile_me()') ->> 'onboarding_complete')::boolean, false, 'new profile: not onboarded');
select pg_temp.fails(:'newbie', 'select api.profile_complete_onboarding()', 'invalid_state');
select test.community('Open Circle') as open_c \gset
select test.community('Ask First', null, 'public', 'request') as ask_c \gset
select pg_temp.as_user(:'newbie', format('select api.community_join(%L)', :'ask_c'));
select test.eq((pg_temp.as_user(:'newbie', 'select api.profile_complete_onboarding()') ->> 'onboarding_complete')::boolean, true, 'a pending community is enough');
select test.eq((pg_temp.as_user(:'newbie', 'select api.profile_me()') ->> 'onboarding_complete')::boolean, true, 'profile_me returns the stored value');
select test.eq((pg_temp.as_user(:'newbie', 'select api.profile_complete_onboarding()') ->> 'onboarding_complete')::boolean, true, 'idempotent');
select pg_temp.as_user(:'newbie', format('select api.profile_upsert(%L, %L, null, %L)', 'newbie', 'New Bie', 'network')) as p \gset
select test.eq((:'p'::jsonb ->> 'onboarding_complete')::boolean, true, 'profile_upsert never resets it');
insert into auth.users (email, email_confirmed_at) values ('noprof@example.test', now()) returning id as noprof \gset
select pg_temp.fails(:'noprof', 'select api.profile_complete_onboarding()', 'forbidden');

\echo '-- Community.my_routable in every Community payload'
select pg_temp.as_user(:'newbie', format('select api.community_join(%L)', :'open_c')) as c \gset
select test.eq((:'c'::jsonb ->> 'my_routable')::boolean, true, 'join payload: routable by default');
select test.ok((select bool_and(x ? 'my_routable') from jsonb_array_elements(pg_temp.as_user(:'newbie', 'select api.community_list_mine()')) x), 'list_mine carries my_routable');
select pg_temp.run(:'newbie', format('select api.community_set_routable(%L, false)', :'open_c'));
select test.eq((select (x ->> 'my_routable')::boolean from jsonb_array_elements(pg_temp.as_user(:'newbie', 'select api.community_list_mine()')) x
                where x ->> 'id' = :'open_c'), false, 'reflects community_set_routable');
select test.eq((select x -> 'my_routable' from jsonb_array_elements(pg_temp.as_user(:'eve', 'select api.community_discover()')) x
                where x ->> 'id' = :'open_c'), 'null'::jsonb, 'null when not a member');
select test.eq((select x -> 'my_routable' from jsonb_array_elements(pg_temp.as_user(:'newbie', 'select api.community_list_mine()')) x
                where x ->> 'id' = :'ask_c'), 'true'::jsonb, 'pending members see their setting');

\echo '-- route reasons: distinct per hop, no community repeated across hops'
select test.org('Halden University') as halden_org \gset
select test.community('Halden University', :'halden_org') as halden \gset
select test.community('Halden Rowing', :'halden_org') as rowing \gset
select test.user('rqr') as rq \gset
select test.user('mid') as mid \gset
select test.user('tg1') as tg1 \gset
select test.user('tg2') as tg2 \gset
select test.join(:'halden', u) from unnest(array[:'rq', :'mid', :'tg1', :'tg2']::uuid[]) u;
select test.org_join(:'halden_org', u) from unnest(array[:'rq', :'mid', :'tg1']::uuid[]) u;
select test.join(:'rowing', u) from unnest(array[:'rq', :'mid', :'tg2']::uuid[]) u;
select test.edge(:'rq', :'mid', 90, 5, 'private');
select test.edge(:'mid', :'tg1', 80, 4, 'network');
select test.edge(:'mid', :'tg2', 80, 4, 'network');
select pg_temp.routes(:'rq', :'tg1') -> 0 -> 'hops' as h1 \gset
select test.eq(:'h1'::jsonb -> 0 -> 'reasons', '["You feel very comfortable asking", "Both in Halden Rowing", "Both in Halden University"]'::jsonb,
               'first hop: own comfort, then shared communities (org of the same name dropped)');
select test.eq(:'h1'::jsonb -> 1 -> 'reasons', '["Connected on Pipeline"]'::jsonb,
               'second hop shares only Halden University: not repeated, not restated as the org');
select pg_temp.routes(:'rq', :'tg2') -> 0 -> 'hops' as h2 \gset
select test.eq(:'h2'::jsonb -> 0 -> 'reasons', '["You feel very comfortable asking", "Both in Halden Rowing", "Both in Halden University"]'::jsonb,
               'first hop unchanged');
select test.eq(:'h2'::jsonb -> 1 -> 'reasons', '["Connected on Pipeline"]'::jsonb, 'both communities already named on hop 1');
-- A community not yet named is used on the later hop (hop 1 names at most two).
select test.community('Halden Chess', :'halden_org') as chess \gset
select test.community('Halden Zeta', :'halden_org') as zeta \gset
select test.join(:'chess', u) from unnest(array[:'rq', :'mid', :'tg1']::uuid[]) u;
select test.join(:'zeta', u) from unnest(array[:'rq', :'mid', :'tg1']::uuid[]) u;
select pg_temp.routes(:'rq', :'tg1') -> 0 -> 'hops' as h3 \gset
select test.eq(:'h3'::jsonb -> 0 -> 'reasons', '["You feel very comfortable asking", "Both in Halden Chess", "Both in Halden Rowing", "Both at Halden University"]'::jsonb,
               'hop 1: two communities, then the org (its name is not yet used)');
select test.eq(:'h3'::jsonb -> 1 -> 'reasons', '["Both in Halden Zeta"]'::jsonb,
               'hop 2: the first shared community not already named on this route');
select test.ok((select bool_and(jsonb_array_length(h -> 'reasons') = (select count(distinct x) from jsonb_array_elements_text(h -> 'reasons') x))
                from jsonb_array_elements(:'h3'::jsonb) h), 'no duplicate reason within a hop');
select test.ok(not exists (select 1 from jsonb_array_elements(pg_temp.routes(:'rq', :'tg1')) r,
                           jsonb_array_elements(r -> 'hops') h, jsonb_array_elements_text(h -> 'reasons') x
                           where x like 'Both %' group by r ->> 'id', x having count(*) > 1), 'no community repeated across a route''s hops');
select test.ok((select bool_and(x ~ '^(Both in |Both at |You feel |Someone you know$|Connected on Pipeline$)')
                from jsonb_array_elements(pg_temp.routes(:'rq', :'tg1')) r, jsonb_array_elements(r -> 'hops') h,
                     jsonb_array_elements_text(h -> 'reasons') x), 'reasons keep the documented formats');
