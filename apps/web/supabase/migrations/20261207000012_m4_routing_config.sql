-- Pipeline V1 — 0012 routing diversity threshold from routing_config.
-- The diversity rule in app.routes_find_core (an alternate route is kept only if,
-- against every kept route, it has a different first intermediary or reuses at
-- most this share of intermediaries) read a hardcoded 0.5. It now reads the
-- optional routing_config key "diversity_max_shared" (0..1, validated by
-- app.routing_weights_valid); absent = 0.5, so routing_config v1 behaves exactly
-- as before. Change it by inserting a new routing_config version, never by
-- editing v1. Bodies are otherwise identical to 0001/0005.

begin;

create or replace function app.routing_weights_valid(w jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return jsonb_typeof(w) = 'object'
     and (w ->> 'w_comfort')::float8 >= 0
     and (w ->> 'w_strength')::float8 >= 0
     and (w ->> 'w_trust')::float8 >= 0
     and (w ->> 'w_help')::float8 >= 0
     and (w ->> 'w_karma')::float8 >= 0
     and (w ->> 'karma_cap')::float8 >= 0
     -- Karma guardrail: sigma' <= 0.25, so |w_karma * karma_term| <= 0.2 bounds
     -- the karma influence on hop_p to <= 0.05 (contract §4).
     and (w ->> 'w_karma')::float8 * (w ->> 'karma_cap')::float8 <= 0.2
     and (w ->> 'bias') is not null and (w ->> 'bias')::float8 is not null
     and (w ->> 'hop_penalty')::float8 between 0 and 0.9
     and (w ->> 'comfort_floor')::int between 0 and 100
     and (w ->> 'unknown_comfort')::float8 between 0 and 1
     and (w ->> 'max_intermediaries')::int between 0 and 3
     and (w ->> 'degree_cap')::int between 5 and 1000
     and (w ->> 'helpfulness_prior_a')::float8 > 0
     and (w ->> 'helpfulness_prior_b')::float8 > 0
     and (w ->> 'band_medium')::float8 > 0
     and (w ->> 'band_high')::float8 > (w ->> 'band_medium')::float8
     and (w ->> 'band_high')::float8 < 1
     -- Optional (0012): max share of a kept route's intermediaries an alternate
     -- may reuse when its first intermediary is the same. Absent = 0.5.
     and (not (w ? 'diversity_max_shared')
          or (w ->> 'diversity_max_shared')::float8 between 0 and 1);
exception when others then
  return false;
end $$;

create or replace function app.routes_find_core(
  p_requester uuid, p_target uuid, p_overrides jsonb default null,
  p_limit int default 5, p_diverse boolean default true)
returns table (route_id text, nodes uuid[], intermediaries int, route_p double precision)
language plpgsql stable set search_path = '' as $$
declare
  w jsonb := (select c.weights from app.routing_current() c);
  v_floor int := (w ->> 'comfort_floor')::int;
  v_cap int := (w ->> 'degree_cap')::int;
  v_maxk int := (w ->> 'max_intermediaries')::int;
  v_pen float8 := (w ->> 'hop_penalty')::float8;
  v_div float8 := coalesce((w ->> 'diversity_max_shared')::float8, 0.5);
  v_kept jsonb := '[]';
  v_n int := 0;
  c record;
  v_ok boolean;
begin
  if p_requester is null or p_target is null or p_requester = p_target then
    return;
  end if;

  for c in
    with
    ov as materialized (
      select o.key::uuid as person, o.value::int as comfort
      from jsonb_each_text(coalesce(p_overrides, '{}'::jsonb)) o),
    own as materialized (                       -- R's own edges, what-if applied
      select e.ratee_id as v, coalesce(ov.comfort, e.comfort::int) as comfort, e.closeness::int as closeness
      from app.relationship_edges e
      left join ov on ov.person = e.ratee_id
      where e.rater_id = p_requester and not e.hidden_from_routing
        and (coalesce(ov.comfort, e.comfort::int) is null or coalesce(ov.comfort, e.comfort::int) >= v_floor)),
    direct as (
      select app.hop_z(p_requester, o.v, o.comfort, o.closeness, true, w) as z
      from own o where o.v = p_target),
    f1 as materialized (
      select o.v as m1, app.hop_z(p_requester, o.v, o.comfort, o.closeness, false, w) as z1
      from (select * from own o where o.v <> p_target
            order by o.comfort desc nulls last, o.closeness desc nulls last, o.v limit v_cap) o
      where v_maxk >= 1),
    b1 as materialized (
      select x.u as ml, app.can_see_profile(p_requester, x.u) as vis,
             app.hop_z(x.u, p_target, x.comfort, x.closeness, true, w) as zl
      from (select e.rater_id as u, e.comfort::int as comfort, e.closeness::int as closeness
            from app.relationship_edges e
            where e.ratee_id = p_target and e.rater_id <> p_requester and not e.hidden_from_routing
              and (e.comfort is null or e.comfort >= v_floor)
              and app.edge_consented(p_requester, e.rater_id, e.route_consent)
            order by e.comfort desc nulls last, e.closeness desc nulls last, e.rater_id limit v_cap) x
      where v_maxk >= 1),
    f2 as materialized (
      select f1.m1, f1.z1, y.m2, app.hop_z(f1.m1, y.m2, y.comfort, y.closeness, false, w) as z2
      from f1
      cross join lateral (
        select e.ratee_id as m2, e.comfort::int as comfort, e.closeness::int as closeness
        from app.relationship_edges e
        where e.rater_id = f1.m1 and e.ratee_id <> p_requester and e.ratee_id <> p_target
          and not e.hidden_from_routing and (e.comfort is null or e.comfort >= v_floor)
          and app.edge_consented(p_requester, f1.m1, e.route_consent)
          and app.can_see_profile(p_requester, e.ratee_id)
        order by e.comfort desc nulls last, e.closeness desc nulls last, e.ratee_id limit v_cap) y
      where v_maxk >= 2),
    b2 as materialized (
      select b1.ml as m3, b1.zl, y.m2, app.hop_z(y.m2, b1.ml, y.comfort, y.closeness, false, w) as z3
      from b1
      cross join lateral (
        select e.rater_id as m2, e.comfort::int as comfort, e.closeness::int as closeness
        from app.relationship_edges e
        where e.ratee_id = b1.ml and e.rater_id <> p_requester and e.rater_id <> p_target
          and not e.hidden_from_routing and (e.comfort is null or e.comfort >= v_floor)
          and e.rater_id in (select f2.m2 from f2)
          and app.edge_consented(p_requester, e.rater_id, e.route_consent)
        order by e.comfort desc nulls last, e.closeness desc nulls last, e.rater_id limit v_cap) y
      where b1.vis and v_maxk >= 3),
    cands as (
      select '{}'::uuid[] as cn, array[d.z] as zs from direct d
      union all
      select array[f1.m1], array[f1.z1, b1.zl] from f1 join b1 on b1.ml = f1.m1
      union all
      select array[f2.m1, f2.m2], array[f2.z1, f2.z2, b1.zl] from f2 join b1 on b1.ml = f2.m2
      union all
      select array[f2.m1, f2.m2, b2.m3], array[f2.z1, f2.z2, b2.z3, b2.zl]
      from f2 join b2 on b2.m2 = f2.m2
      where b2.m3 <> f2.m1),
    scored as (
      select x.cn, cardinality(x.cn) as k,
             (select exp(sum(-ln(1 + exp(-z)))) from unnest(x.zs) z)
               * power(1 - v_pen, greatest(cardinality(x.cn) - 1, 0)) as p,
             left(encode(extensions.digest(
               array_to_string(array[p_requester] || x.cn || array[p_target], ','), 'sha256'), 'hex'), 32) as rid
      from cands x)
    select s.cn, s.k, s.p, s.rid from scored s
    order by s.p desc, s.k asc, s.rid asc
    limit 5000
  loop
    if p_diverse then
      select coalesce(bool_and(
               (kept ->> 0) is distinct from (c.cn[1])::text
               or (select count(*) from jsonb_array_elements_text(kept) x where x::uuid = any (c.cn))::float8
                  / greatest(jsonb_array_length(kept), cardinality(c.cn), 1) <= v_div), true)
        into v_ok
      from jsonb_array_elements(v_kept) kept;
      if not v_ok then continue; end if;
      v_kept := v_kept || jsonb_build_array(to_jsonb(c.cn));
    end if;
    route_id := c.rid; nodes := c.cn; intermediaries := c.k; route_p := c.p;
    return next;
    v_n := v_n + 1;
    exit when v_n >= p_limit;
  end loop;
end $$;

revoke all on function app.routing_weights_valid(jsonb) from public, anon, authenticated, service_role;
revoke all on function app.routes_find_core(uuid, uuid, jsonb, int, boolean) from public, anon, authenticated, service_role;

commit;
