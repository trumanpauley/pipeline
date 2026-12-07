-- Routing on hand-built graphs (contract §4). Everyone is network-discoverable
-- and every non-requester edge is network-consented unless stated.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

\echo '-- setup: requester r and targets t1..t12'
do $$
declare
  h text;
begin
  foreach h in array array['r','t1','t2','t3','t4','t5','t6','t7','t8','t9','t10','t11','t12',
                           'a1','b1','b2','c1','c2','c3','d1','d2','d3','d4','y1','y2',
                           'e1','e2','x1','x2','h1','h2','h3','f1','f2','f3','f4',
                           'ka','kb','kc','kd','m1','m2','m3','m4','n1','n2','n3','w1','w2','w3','z1'] loop
    perform test.user('p-' || h);
  end loop;
end $$;
create temp table u as select substr(p.handle, 3) as handle, p.user_id as id from app.profiles p;
create function pg_temp.id(p_handle text) returns uuid language sql as $$ select id from u where handle = p_handle $$;
create function pg_temp.e(a text, b text, c int, cl int default 3, consent text default 'network', hidden boolean default false)
returns void language sql as $$ select test.edge(pg_temp.id(a), pg_temp.id(b), c, cl, consent, hidden) $$;
create function pg_temp.routes(t text, ov jsonb default null, lim int default 5) returns jsonb language plpgsql as $$
declare v jsonb; v_r uuid := pg_temp.id('r'); v_t uuid := pg_temp.id(t);
begin
  perform test.login(v_r);
  set local role authenticated;
  v := api.routes_find(v_t, ov, lim);
  reset role;
  return v;
end $$;
create function pg_temp.paths(t text, ov jsonb default null, lim int default 5) returns text[] language sql as $$
  select coalesce(array_agg(replace(substr(x, case when x like 'p-%' then 3 else 1 end), '>p-', '>') order by o), '{}')
  from unnest(test.route_handles(pg_temp.routes(t, ov, lim))) with ordinality q(x, o) $$;

\echo '-- direct and 1 hop'
select pg_temp.e('r', 't1', 80, 4);
select pg_temp.e('r', 'a1', 80, 4);
select pg_temp.e('a1', 't1', 80, 4);
select test.eq(pg_temp.paths('t1'), array['(direct)', 'a1'], 'direct first, then 1-hop');
select pg_temp.routes('t1') as rt \gset
select test.eq((:'rt'::jsonb -> 0 ->> 'recommended')::boolean, true, 'first is recommended');
select test.eq((:'rt'::jsonb -> 1 ->> 'recommended')::boolean, false, 'alternate not recommended');
select test.eq((:'rt'::jsonb -> 0 ->> 'intermediaries')::int, 0, 'direct has 0 intermediaries');
select test.eq((:'rt'::jsonb -> 0 ->> 'price')::int, 0, 'direct route is free');
select test.eq((:'rt'::jsonb -> 1 ->> 'price')::int, 25, '1 intermediary = per_intermediary placeholder');
select test.eq(jsonb_array_length(:'rt'::jsonb -> 1 -> 'hops'), 2, '1-hop route has 2 hops');
select test.eq(:'rt'::jsonb -> 1 -> 'hops' -> 0 ->> 'from', pg_temp.id('r')::text, 'hops start at requester');
select test.eq(:'rt'::jsonb -> 1 -> 'hops' -> 1 ->> 'to', pg_temp.id('t1')::text, 'hops end at target');
select test.ok(:'rt'::jsonb -> 1 -> 'hops' -> 0 -> 'reasons' ? 'You feel very comfortable asking', 'own comfort reason (qualitative)');
select test.eq(:'rt'::jsonb -> 1 -> 'funding_options' -> 0 ->> 'account', 'personal', 'personal funding option');
select test.eq((:'rt'::jsonb -> 1 -> 'funding_options' -> 0 ->> 'covers')::int, 25, 'personal covers price');
select test.ok(:'rt'::jsonb -> 0 ->> 'likelihood_band' in ('high', 'medium', 'low'), 'band present');
select test.eq(length(:'rt'::jsonb -> 0 ->> 'id'), 32, 'route id is a stable 32-hex hash');
select test.eq(pg_temp.routes('t1') -> 1 ->> 'id', :'rt'::jsonb -> 1 ->> 'id', 'route id stable across calls');
select test.ok(not test.leaks_ratings(:'rt'::jsonb), 'route payload carries no ratings or scores');
select test.ok(test.all_keys(:'rt'::jsonb) <@ array['id','people','hops','intermediaries','likelihood_band','recommended',
  'price','funding_options','handle','display_name','headline','photo_url','lifetime_karma','shared_communities',
  'name','from','to','reasons','account','label','covers','org_id'], 'route payload uses only contract keys');

\echo '-- 2 and 3 intermediaries; none beyond 3'
select pg_temp.e('r', 'b1', 80, 4);  select pg_temp.e('b1', 'b2', 80, 4);  select pg_temp.e('b2', 't2', 80, 4);
select test.eq(pg_temp.paths('t2'), array['b1>b2'], '2 intermediaries');
select pg_temp.e('r', 'c1', 80, 4);  select pg_temp.e('c1', 'c2', 80, 4);  select pg_temp.e('c2', 'c3', 80, 4);
select pg_temp.e('c3', 't3', 80, 4);
select test.eq(pg_temp.paths('t3'), array['c1>c2>c3'], '3 intermediaries');
select test.eq((pg_temp.routes('t3') -> 0 ->> 'price')::int, 75, '3 intermediaries price');
select pg_temp.e('r', 'd1', 80, 4);  select pg_temp.e('d1', 'd2', 80, 4);  select pg_temp.e('d2', 'd3', 80, 4);
select pg_temp.e('d3', 'd4', 80, 4); select pg_temp.e('d4', 't4', 80, 4);
select test.eq(pg_temp.paths('t4'), '{}'::text[], '4 intermediaries: no route');

\echo '-- cycles and revisits'
-- r -> e1 -> e2 -> t5 with back edges e2->e1, e1->r, t5->e2, e2->r.
select pg_temp.e('r', 'e1', 80, 4);  select pg_temp.e('e1', 'e2', 80, 4);  select pg_temp.e('e2', 't5', 80, 4);
select pg_temp.e('e2', 'e1', 90, 5); select pg_temp.e('e1', 'r', 90, 5);   select pg_temp.e('t5', 'e2', 90, 5);
select pg_temp.e('e2', 'r', 90, 5);  select pg_temp.e('t5', 'e1', 90, 5);
select test.eq(pg_temp.paths('t5'), array['e1>e2'], 'cycle: single simple path');
-- property: across all targets, no route repeats a node or contains r/target.
select test.eq((select count(*)::int
  from (values ('t1'),('t2'),('t3'),('t5')) v(t)
  cross join lateral jsonb_array_elements(pg_temp.routes(v.t, null, 10)) rt
  where (select count(*) from jsonb_array_elements(rt -> 'people') p) <>
        (select count(distinct p ->> 'id') from jsonb_array_elements(rt -> 'people') p)
     or exists (select 1 from jsonb_array_elements(rt -> 'people') p
                where p ->> 'id' in (pg_temp.id('r')::text, pg_temp.id(v.t)::text))), 0, 'no revisits, no requester/target as intermediary');

\echo '-- ties are deterministic'
select pg_temp.e('r', 'x1', 70, 3);  select pg_temp.e('x1', 't6', 70, 3);
select pg_temp.e('r', 'x2', 70, 3);  select pg_temp.e('x2', 't6', 70, 3);
select pg_temp.paths('t6') as tie \gset
select test.eq(cardinality(:'tie'::text[]), 2, 'both tied routes returned');
select test.eq(pg_temp.paths('t6'), :'tie'::text[], 'tie order is stable');
select test.eq((select array_agg(x ->> 'id' order by x ->> 'id') = array_agg(x ->> 'id' order by o)
                from jsonb_array_elements(pg_temp.routes('t6')) with ordinality q(x, o)), true, 'ties broken by route id');

\echo '-- hidden edges'
select pg_temp.e('r', 'h1', 90, 5, 'network', true);  select pg_temp.e('h1', 't7', 90, 5);
select pg_temp.e('r', 'h2', 90, 5);  select pg_temp.e('h2', 't7', 90, 5, 'network', true);
select pg_temp.e('r', 'h3', 40, 2);  select pg_temp.e('h3', 't7', 40, 2);
select test.eq(pg_temp.paths('t7'), array['h3'], 'hidden edges (own or others) excluded');

\echo '-- comfort floor (placeholder 25); unknown comfort allowed with penalty'
select pg_temp.e('r', 'f1', 10, 5);  select pg_temp.e('f1', 't8', 90, 5);
select pg_temp.e('r', 'f2', 90, 5);  select pg_temp.e('f2', 't8', 20, 5);
select pg_temp.e('r', 'f3', null, 3);  select pg_temp.e('f3', 't8', null, 3);
select pg_temp.e('r', 'f4', 60, 3);  select pg_temp.e('f4', 't8', 60, 3);
select test.eq(pg_temp.paths('t8'), array['f4', 'f3'], 'below-floor hops excluded; unknown ranks below known comfort');

\echo '-- karma is bounded: it cannot flip a route that is clearly better on comfort'
select pg_temp.e('r', 'ka', 90, 4);  select pg_temp.e('ka', 't9', 85, 4);
select pg_temp.e('r', 'kb', 45, 4);  select pg_temp.e('kb', 't9', 85, 4);
select app.post_txn('adjustment', 'test:kb-lifetime', jsonb_build_array(
  jsonb_build_object('account', app.system_account(), 'amount', -1000000),
  jsonb_build_object('account', app.ensure_account('user', pg_temp.id('kb')), 'amount', 1000000, 'earned', true)));
select test.eq(pg_temp.paths('t9'), array['ka', 'kb'], 'comfortable route beats the high-karma route');
-- ...but it does break a genuine tie.
select pg_temp.e('r', 'kc', 70, 3);  select pg_temp.e('kc', 't10', 70, 3);
select pg_temp.e('r', 'kd', 70, 3);  select pg_temp.e('kd', 't10', 70, 3);
select app.post_txn('adjustment', 'test:kd-lifetime', jsonb_build_array(
  jsonb_build_object('account', app.system_account(), 'amount', -500),
  jsonb_build_object('account', app.ensure_account('user', pg_temp.id('kd')), 'amount', 500, 'earned', true)));
select test.eq((pg_temp.paths('t10'))[1], 'kd', 'karma breaks an otherwise exact tie');
-- Numeric bound: the karma term moves hop_p by at most 0.05.
select test.ok((select max(abs(1 / (1 + exp(-q.z)) - 1 / (1 + exp(-(q.z - q.k)))))
                from (select app.hop_z(pg_temp.id('r'), pg_temp.id('kb'), c, 3, false, cfg.w) as z,
                             (cfg.w ->> 'w_karma')::float8 * least((cfg.w ->> 'karma_cap')::float8, ln(1 + 1000000)) as k
                      from generate_series(0, 100, 5) c,
                           (select weights as w from app.routing_config where version = 1) cfg) q) <= 0.05,
               'karma moves hop_p by <= 0.05 at any comfort');

\echo '-- alternates are diverse'
-- m-routes share m1>m2 (overlap 2/3 > 50%): only the best one is kept.
select pg_temp.e('r', 'm1', 95, 5);  select pg_temp.e('m1', 'm2', 95, 5);
select pg_temp.e('m2', 'm3', 95, 5); select pg_temp.e('m3', 't11', 95, 5);
select pg_temp.e('m2', 'm4', 90, 5); select pg_temp.e('m4', 't11', 90, 5);
select pg_temp.e('r', 'n1', 60, 3);  select pg_temp.e('n1', 'n2', 60, 3);
select pg_temp.e('n2', 'n3', 60, 3); select pg_temp.e('n3', 't11', 60, 3);
select test.eq(pg_temp.paths('t11'), array['m1>m2>m3', 'n1>n2>n3'], 'near-duplicate alternate dropped');
select test.eq((select count(*)::int from app.routes_find_core(pg_temp.id('r'), pg_temp.id('t11'), null, 10, false)), 3,
               'without the diversity filter there are 3 candidates');

\echo '-- what-if overrides change ranking without persisting'
select pg_temp.e('r', 'w1', 30, 3);  select pg_temp.e('w1', 't12', 80, 3);
select pg_temp.e('r', 'w2', 90, 3);  select pg_temp.e('w2', 't12', 80, 3);
select test.eq(pg_temp.paths('t12'), array['w2', 'w1'], 'baseline ranking');
select test.eq(pg_temp.paths('t12', jsonb_build_object(pg_temp.id('w1'), 100, pg_temp.id('w2'), 26)), array['w1', 'w2'], 'override flips ranking');
select test.eq(pg_temp.paths('t12', jsonb_build_object(pg_temp.id('w2'), 10)), array['w1'], 'override below floor excludes the hop');
select test.eq(pg_temp.paths('t12'), array['w2', 'w1'], 'overrides were not saved');
select test.eq((select e.comfort::int from app.relationship_edges e where e.rater_id = pg_temp.id('r') and e.ratee_id = pg_temp.id('w1')), 30, 'stored comfort unchanged');
select pg_temp.id('r') as rid, pg_temp.id('t12') as t12, pg_temp.id('w1') as w1, pg_temp.id('w3') as w3 \gset
select test.login(:'rid');
set role authenticated;
-- w3 is someone r has no edge to; w1 -> t12 is someone else's edge.
select test.expect_error(format('select api.routes_find(%L, %L)', :'t12', jsonb_build_object(:'w3'::uuid, 50)), 'forbidden');
select test.expect_error(format('select api.routes_find(%L, %L)', :'t12', jsonb_build_object(:'t12'::uuid, 50)), 'forbidden');
select test.expect_error(format('select api.routes_find(%L, %L)', :'t12', jsonb_build_object(:'w1'::uuid, 101)), 'invalid_input');
select test.expect_error(format('select api.routes_find(%L, %L)', :'t12', jsonb_build_object(:'w1'::uuid, 50.5)), 'invalid_input');
select test.expect_error(format('select api.routes_find(%L, %L)', :'t12', '{"not-a-uuid": 50}'), 'invalid_input');
select test.expect_error(format('select api.routes_find(%L, %L)', :'t12', '[1,2]'), 'invalid_input');
select test.expect_error(format('select api.routes_find(%L)', :'rid'), 'invalid_input');
select test.expect_error(format('select api.routes_find(%L, null, 0)', :'t12'), 'invalid_input');
reset role;

\echo '-- p_limit and recommended'
select test.eq(cardinality(pg_temp.paths('t1', null, 1)), 1, 'p_limit respected');
select test.eq((select count(*)::int from jsonb_array_elements(pg_temp.routes('t11')) x where (x ->> 'recommended')::boolean), 1, 'exactly one recommended');

\echo '-- karma weight is configuration: with w_karma = 0 the tie is broken by route id only'
insert into app.routing_config (version, weights)
select 2, weights || '{"w_karma": 0.0}' from app.routing_config where version = 1;
select test.eq((select array_agg(x ->> 'id' order by x ->> 'id') = array_agg(x ->> 'id' order by o)
                from jsonb_array_elements(pg_temp.routes('t10')) with ordinality q(x, o)), true, 'w_karma = 0: pure tie');
