#!/usr/bin/env bash
# Performance smoke test for api.routes_find. Prints timings; never fails on them.
# Invoked by run.sh with PG* env vars and PSQL_CMD set (helpers.sql applied).
#   PERF_USERS (default 10000), PERF_DEGREE (default 30), PERF_QUERIES (default 60)
set -euo pipefail
PSQL=($PSQL_CMD)
USERS="${PERF_USERS:-10000}"
DEGREE="${PERF_DEGREE:-30}"
QUERIES="${PERF_QUERIES:-60}"

echo "-- perf: generating $USERS synthetic users x ~$DEGREE edges"
START=$(date +%s)
"${PSQL[@]}" >/dev/null <<SQL
set client_min_messages = warning;
select setseed(0.2026);
create temp table pu as
  select n, gen_random_uuid() as id from generate_series(1, $USERS) n;
insert into auth.users (id, email, email_confirmed_at) select id, 'perf' || n || '@example.test', now() from pu;
insert into app.profiles (user_id, handle, display_name, discoverable, onboarding_complete)
  select id, 'perf-' || n, 'Perf User ' || n,
         case when n % 10 = 0 then 'private' when n % 4 = 0 then 'community' else 'network' end, true
  from pu;
insert into app.karma_accounts (owner_kind, owner_id) select 'user', id from pu;
-- 50 communities of ~400 members each (every user in two).
insert into app.communities (name, slug, visibility, join_policy)
  select 'Perf Community ' || c, 'perf-' || c, 'public', 'open' from generate_series(1, 50) c;
insert into app.community_members (community_id, user_id, routable)
  select c.id, pu.id, true from pu
  join app.communities c on c.slug::text in ('perf-' || (pu.n % 50 + 1), 'perf-' || ((pu.n * 7) % 50 + 1))
  on conflict do nothing;
-- ~DEGREE out-edges per user: half to "nearby" users (shared community-ish), half random.
insert into app.relationship_edges (rater_id, ratee_id, comfort, closeness, route_consent, hidden_from_routing)
  select distinct on (a.id, b.id) a.id, b.id,
         case when random() < 0.1 then null else (15 + floor(random() * 86))::int end,
         (1 + floor(random() * 5))::int,
         case when random() < 0.5 then 'network' when random() < 0.6 then 'community' else 'private' end,
         random() < 0.02
  from pu a
  cross join lateral generate_series(1, $DEGREE) k
  join pu b on b.n = case when k % 2 = 0
                          then ((a.n + k * 50 - 1) % $USERS) + 1
                          else (floor(random() * $USERS) + 1)::int end
  where b.id <> a.id
  on conflict do nothing;
analyze;
SQL
EDGES=$("${PSQL[@]}" -At -c "select count(*) from app.relationship_edges")
echo "   $EDGES edges in $(( $(date +%s) - START ))s"

"${PSQL[@]}" -At <<SQL
set client_min_messages = warning;
create temp table timings (ms float8, routes int, k_max int);
do \$\$
declare
  i int;
  v_r uuid;
  v_t uuid;
  t0 timestamptz;
  v jsonb;
  v_rn int;
  v_tn int;
begin
  perform setseed(0.77);
  for i in 1 .. $QUERIES loop
    v_rn := (1 + floor(random() * $USERS))::int;     -- evaluate once, not per row
    v_tn := (1 + floor(random() * $USERS))::int;
    select user_id into v_r from app.profiles where handle = 'perf-' || v_rn;
    select user_id into v_t from app.profiles where handle = 'perf-' || v_tn and discoverable = 'network';
    continue when v_r is null or v_t is null or v_t = v_r;
    perform set_config('request.jwt.claim.sub', v_r::text, true);
    t0 := clock_timestamp();
    v := api.routes_find(v_t, null, 5);
    insert into timings values (extract(epoch from clock_timestamp() - t0) * 1000, jsonb_array_length(v),
      (select max((x ->> 'intermediaries')::int) from jsonb_array_elements(v) x));
  end loop;
end \$\$;
select format('   routes_find over %s queries: p50 %s ms, p95 %s ms, max %s ms; %s%% found >= 1 route, avg %s routes',
              count(*),
              round(percentile_cont(0.5) within group (order by ms)::numeric, 1),
              round(percentile_cont(0.95) within group (order by ms)::numeric, 1),
              round(max(ms)::numeric, 1),
              round(100.0 * count(*) filter (where routes > 0) / count(*)),
              round(avg(routes)::numeric, 1))
from timings;
SQL
echo "   (informational only; COMMERCIAL_ARCHITECTURE §6.4 targets p95 < 300 ms at 10k users)"
