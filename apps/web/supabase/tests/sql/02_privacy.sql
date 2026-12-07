-- Privacy (D3/D5) and consent (D4).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

\echo '-- setup'
select test.user('ana', 'network') as ana \gset
select test.user('ben', 'network') as ben \gset
select test.user('cam', 'community') as cam \gset
select test.user('pia', 'private') as pia \gset
select test.user('tom', 'network') as tom \gset
select test.user('uma', 'network') as uma \gset
select test.user('vic', 'network') as vic \gset
select test.community('Rowing Club') as rowing \gset
select test.join(:'rowing', :'ana');
select test.join(:'rowing', :'pia');
-- Ana's private ratings.
select test.edge(:'ana', :'ben', 90, 5, 'network');
select test.edge(:'ana', :'tom', 15, 1, 'private');

\echo '-- B never sees A''s edges, comfort or balance'
select test.login(:'ben');
set role authenticated;
select test.eq(api.relationship_list(), '[]'::jsonb, 'ben has no relationships and cannot see ana''s');
select api.profile_get('ana') as p \gset
select test.ok(not test.leaks_ratings(:'p'::jsonb), 'profile_get(ana) has no balance/ratings');
select test.ok((:'p'::jsonb) ? 'lifetime_karma', 'lifetime karma is public');
select test.eq((api.karma_summary() ->> 'balance')::int, 100, 'karma_summary is the caller''s own');
select test.ok(not test.leaks_ratings(api.people_search('an')), 'people_search has no ratings');
select test.ok(not test.leaks_ratings(api.routes_find(:'tom')), 'routes_find has no ratings');
reset role;
select test.login(:'ana');
set role authenticated;
select api.relationship_list() as rl \gset
select test.eq(jsonb_array_length(:'rl'::jsonb), 2, 'ana sees her two edges');
select test.eq((select (r ->> 'comfort')::int from jsonb_array_elements(:'rl'::jsonb) r where r -> 'person' ->> 'handle' = 'ben'), 90, 'ana sees her own comfort');
select test.eq((select r ->> 'band' from jsonb_array_elements(:'rl'::jsonb) r where r -> 'person' ->> 'handle' = 'tom'), 'not_comfortable', 'band derived');
reset role;

\echo '-- profile_get / people_search respect discoverability'
select test.login(:'ben');
set role authenticated;
select test.expect_error(format('select api.profile_get(%L)', 'pia'), 'not_found');
select test.expect_error(format('select api.profile_get(%L)', 'cam'), 'not_found');
select test.expect_error(format('select api.profile_get(%L)', 'nobody-here'), 'not_found');
select test.eq(test.route_handles('[]'), '{}'::text[], 'helper sanity');
select test.eq((select count(*)::int from jsonb_array_elements(api.people_search('pia')) x), 0, 'private user not searchable');
select test.eq((select count(*)::int from jsonb_array_elements(api.people_search('cam')) x), 0, 'community user hidden from non-members');
select test.eq((select count(*)::int from jsonb_array_elements(api.people_search('ben')) x), 0, 'search excludes self');
select test.eq((select count(*)::int from jsonb_array_elements(api.people_search('ana')) x), 1, 'network user searchable');
select test.expect_error($$select api.people_search('a')$$, 'invalid_input');
select test.expect_error($$select api.people_search('ana', 500)$$, 'invalid_input');
select test.eq((select count(*)::int from jsonb_array_elements(api.people_search('%%')) x), 0, 'LIKE wildcards are escaped');
-- relationship_set on someone you cannot see does not reveal they exist.
select test.expect_error(format('select api.relationship_set(%L, 50, 3)', :'pia'), 'not_found');
select test.expect_error(format('select api.relationship_set(%L, 50, 3)', gen_random_uuid()), 'not_found');
select test.expect_error(format('select api.routes_find(%L)', :'pia'), 'not_found');
reset role;
-- cam becomes visible to ben once they share a community.
select test.join(:'rowing', :'cam');
select test.join(:'rowing', :'ben');
select test.login(:'ben');
set role authenticated;
select test.eq(api.profile_get('cam') ->> 'handle', 'cam', 'community-discoverable visible to fellow member');
select test.eq(api.profile_get('cam') -> 'shared_communities' -> 0 ->> 'name', 'Rowing Club', 'shared communities listed');
select test.expect_error(format('select api.profile_get(%L)', 'pia'), 'not_found');
select api.community_members(:'rowing', 50, 0) as m \gset
select test.eq((select array_agg(x ->> 'handle' order by x ->> 'handle') from jsonb_array_elements(:'m'::jsonb) x),
               array['ana', 'ben', 'cam'], 'community_members hides private profiles');
reset role;
select test.login(:'tom');
set role authenticated;
select test.expect_error(format('select api.community_members(%L, 50, 0)', :'rowing'), 'forbidden');
reset role;

\echo '-- consent (D4): unconsented edges never appear in another user''s route'
-- vic -> uma -> tom. uma's edge to tom is private.
select test.edge(:'vic', :'uma', 80, 4, 'private');
select test.edge(:'uma', :'tom', 85, 4, 'private');
select test.login(:'vic');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), '{}'::text[], 'uma->tom private: no route for vic');
reset role;
select test.login(:'uma');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), array['(direct)'], 'uma''s own private edge works for uma');
reset role;
-- Ownership of the FIRST hop never matters for consent: vic's own edge is private but usable by vic.
select test.edge(:'uma', :'tom', 85, 4, 'network');
select test.login(:'vic');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), array['uma'], 'network consent: route appears');
reset role;
-- Community consent: only requesters sharing a routable community with uma.
select test.edge(:'uma', :'tom', 85, 4, 'community');
select test.login(:'vic');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), '{}'::text[], 'community consent without shared community: hidden');
reset role;
select test.community('Chess') as chess \gset
select test.join(:'chess', :'vic');
select test.join(:'chess', :'uma');
select test.login(:'vic');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), array['uma'], 'community consent with shared community: visible');
reset role;
select test.login(:'uma');
set role authenticated;
select api.community_set_routable(:'chess', false);
reset role;
select test.login(:'vic');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), '{}'::text[], 'uma opted out of routing in Chess: hidden');
reset role;
select test.login(:'uma');
set role authenticated;
select api.community_set_routable(:'chess', true);
select api.community_leave(:'chess');
reset role;
select test.login(:'vic');
set role authenticated;
select test.eq(test.route_handles(api.routes_find(:'tom')), '{}'::text[], 'uma left Chess: hidden');
reset role;

\echo '-- discoverability of later intermediaries (D4: v discoverable to requester)'
-- vic -> uma -> pia -> tom with network consent everywhere; pia is private.
select test.edge(:'uma', :'pia', 80, 4, 'network');
select test.edge(:'pia', :'tom', 80, 4, 'network');
select test.login(:'vic');
set role authenticated;
select test.ok(not ('uma>pia' = any (test.route_handles(api.routes_find(:'tom')))), 'private intermediary at position 2 is never shown');
reset role;
-- ...but pia may be the FIRST intermediary of her own contact (own edge reveals nothing new).
select test.edge(:'vic', :'pia', 80, 4, 'private');
select test.login(:'vic');
set role authenticated;
select test.ok('pia' = any (test.route_handles(api.routes_find(:'tom'))), 'own contact usable as first intermediary');
reset role;

\echo '-- hidden_from_routing and remove are honoured'
select test.login(:'vic');
set role authenticated;
select api.relationship_hide(:'pia', true);
select test.ok(not ('pia' = any (test.route_handles(api.routes_find(:'tom')))), 'hidden own edge excluded');
select test.eq((select (r ->> 'hidden_from_routing')::boolean from jsonb_array_elements(api.relationship_list()) r
                where r -> 'person' ->> 'handle' = 'pia'), true, 'hidden flag stored');
select api.relationship_remove(:'pia');
select test.expect_error(format('select api.relationship_remove(%L)', :'pia'), 'not_found');
select test.expect_error(format('select api.relationship_set_consent(%L, %L)', :'pia', 'network'), 'not_found');
select test.expect_error(format('select api.relationship_set(%L, 101, 3)', :'uma'), 'invalid_input');
select test.expect_error(format('select api.relationship_set(%L, 50, 6)', :'uma'), 'invalid_input');
select test.expect_error(format('select api.relationship_set(%L, 50, 3, %L)', :'uma', 'public'), 'invalid_input');
select test.expect_error(format('select api.relationship_set(%L, 50, 3)', :'vic'), 'invalid_input');
select api.relationship_set(:'uma', null, null) as rel \gset
select test.eq(:'rel'::jsonb ->> 'band', 'unrated', 'null comfort stays unrated, never 0');
select test.eq(:'rel'::jsonb ->> 'route_consent', 'private', 'consent defaults to private');
reset role;

\echo '-- relationship writes are rate limited (fail closed)'
insert into app.economy_config (version, params)
select 2, jsonb_set(params, '{rate_limits,relationship_writes_per_hour}', '3') from app.economy_config where version = 1;
select test.login(:'tom');
set role authenticated;
select api.relationship_set(:'ana', 50, 3);
select api.relationship_set(:'ben', 50, 3);
select api.relationship_set(:'uma', 50, 3);
select test.expect_error(format('select api.relationship_set(%L, 50, 3)', :'vic'), 'rate_limited');
reset role;
