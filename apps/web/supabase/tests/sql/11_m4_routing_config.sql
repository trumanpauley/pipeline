-- Migration 0012: the route diversity threshold is configuration
-- (routing_config.diversity_max_shared, default 0.5, validated).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function pg_temp.paths(p_req uuid, p_target uuid) returns text[] language plpgsql as $$
declare v jsonb;
begin
  perform test.login(p_req);
  set local role authenticated;
  v := api.routes_find(p_target, null, 10);
  reset role;
  return (select array_agg(x order by x) from unnest(test.route_handles(v)) x);
end $$;

\echo '-- validation'
select test.ok(not ((select weights from app.routing_config where version = 1) ? 'diversity_max_shared'), 'v1 has no key: default applies');
select test.expect_error($$insert into app.routing_config (version, weights)
  select 2, weights || '{"diversity_max_shared": 1.5}' from app.routing_config where version = 1$$, 'routing_config_weights_check');
select test.expect_error($$insert into app.routing_config (version, weights)
  select 2, weights || '{"diversity_max_shared": -0.1}' from app.routing_config where version = 1$$, 'routing_config_weights_check');
select test.expect_error($$insert into app.routing_config (version, weights)
  select 2, weights || '{"diversity_max_shared": "half"}' from app.routing_config where version = 1$$, 'routing_config_weights_check');

\echo '-- behaviour: R > A > T, R > A > B > T (shares A, 1 of 2 = 0.5), R > C > T'
select test.user('dv-r') as r \gset
select test.user('dv-a') as a \gset
select test.user('dv-b') as b \gset
select test.user('dv-c') as c \gset
select test.user('dv-t') as t \gset
select test.edge(:'r', :'a', 90, 5, 'private');
select test.edge(:'r', :'c', 60, 3, 'private');
select test.edge(:'a', :'t', 90, 5);
select test.edge(:'a', :'b', 85, 5);
select test.edge(:'b', :'t', 85, 5);
select test.edge(:'c', :'t', 60, 3);
select test.eq(pg_temp.paths(:'r', :'t'), array['dv-a', 'dv-a>dv-b', 'dv-c'], 'default 0.5 keeps the half-overlapping alternate');

insert into app.routing_config (version, weights)
select 2, weights || '{"diversity_max_shared": 0.4}' from app.routing_config where version = 1;
select test.eq(pg_temp.paths(:'r', :'t'), array['dv-a', 'dv-c'], '0.4 drops it');
select test.eq((api.public_config() ->> 'routing_version')::int, 2, 'new routing version in effect');

insert into app.routing_config (version, weights)
select 3, weights || '{"diversity_max_shared": 0.0}' from app.routing_config where version = 1;
select test.eq(pg_temp.paths(:'r', :'t'), array['dv-a', 'dv-c'], '0 still keeps routes with a different first intermediary');
