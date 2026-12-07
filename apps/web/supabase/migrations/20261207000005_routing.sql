-- Pipeline V1 — 0005 routing: server-side route finding (contract D4, D5, §4).
--
-- Graph: directed relationship edges u->v. For a requester R and target T,
-- an edge is ELIGIBLE when:
--   * it is not hidden_from_routing and its comfort is null or >= comfort_floor;
--   * u = R (R's own edges are always eligible for R), or
--     u <> R and app.edge_consented(R, u, route_consent) (D4) and, when v is an
--     intermediary at position >= 2, R can see v's profile (v discoverable to R).
-- Neither R nor T may appear as an intermediary; no node is revisited.
--
-- Search (bounded, at most max_intermediaries <= 3):
--   F1 = R's own edges (first hop)           B1 = eligible edges into T (last hop)
--   F2 = F1 extended by one eligible hop      B2 = eligible edges into B1 nodes
--   k=0: R->T   k=1: F1 ⋈ B1   k=2: F2 ⋈ B1   k=3: F2 ⋈ B2
-- Each expansion is degree-capped (degree_cap) by a cheap proxy (comfort,
-- closeness) BEFORE scoring, so hubs cannot blow up the search.
--
-- Scoring (weights from routing_config):
--   hop_p   = σ(w_c·comfort + w_s·strength + w_t·trust + w_h·helpfulness + w_k·min(cap, ln(1+lifetime)) + b)
--   route_p = Π hop_p · (1 − hop_penalty)^(k−1)
-- The karma term only applies to intermediaries and is bounded by
-- routing_weights_valid (w_k·cap <= 0.2 => at most ±0.05 on hop_p).
--
-- Diversity: candidates are taken in route_p order; an alternate is kept only
-- if, against every route already kept, it differs in the first intermediary
-- or shares at most 50% of its intermediaries.
--
-- Raw scores never leave the server: app.routes_find_core is internal, and
-- api.routes_find (0006) maps route_p to a likelihood band.

begin;

-- Per-hop logit. p_is_target = the hop ends at the target (no helpfulness or
-- karma for the target; the neutral helpfulness prior is used instead so
-- routes of different lengths stay comparable).
create or replace function app.hop_z(p_u uuid, p_v uuid, p_comfort int, p_closeness int,
                                     p_is_target boolean, p_w jsonb)
returns double precision language sql stable set search_path = '' as $$
  select
      (p_w ->> 'w_comfort')::float8
        * coalesce(p_comfort / 100.0, (p_w ->> 'unknown_comfort')::numeric)::float8
    + (p_w ->> 'w_strength')::float8 * (
          0.5 * coalesce((p_closeness - 1) / 4.0, 0.25)
        + 0.25 * (exists (select 1 from app.relationship_edges r
                          where r.rater_id = p_v and r.ratee_id = p_u and not r.hidden_from_routing))::int
        + 0.25 * least(1.0, (select count(*) from app.community_members a
                             join app.community_members b on b.community_id = a.community_id
                             where a.user_id = p_u and a.status = 'active'
                               and b.user_id = p_v and b.status = 'active') / 2.0)
      )::float8
    + (p_w ->> 'w_trust')::float8 * (
          0.5 * (exists (select 1 from app.org_members a join app.org_members b on b.org_id = a.org_id
                         where a.user_id = p_u and b.user_id = p_v))::int
        + 0.5 * least(1.0, coalesce((select ph.completed from app.pair_history ph
                                     where ph.a = least(p_u, p_v) and ph.b = greatest(p_u, p_v)), 0) / 2.0)
      )::float8
    + (p_w ->> 'w_help')::float8 * (
        case when p_is_target then
          (p_w ->> 'helpfulness_prior_a')::float8
            / ((p_w ->> 'helpfulness_prior_a')::float8 + (p_w ->> 'helpfulness_prior_b')::float8)
        else
          (coalesce((select s.completed from app.intermediary_stats s where s.user_id = p_v), 0)
             + (p_w ->> 'helpfulness_prior_a')::float8)
          / (coalesce((select s.asked from app.intermediary_stats s where s.user_id = p_v), 0)
             + (p_w ->> 'helpfulness_prior_a')::float8 + (p_w ->> 'helpfulness_prior_b')::float8)
        end)
    + case when p_is_target then 0.0 else
        (p_w ->> 'w_karma')::float8 * least((p_w ->> 'karma_cap')::float8,
          ln(1 + coalesce((select a.lifetime_earned from app.karma_accounts a
                           where a.owner_kind = 'user' and a.owner_id = p_v), 0)))
      end
    + (p_w ->> 'bias')::float8
$$;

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
                  / greatest(jsonb_array_length(kept), cardinality(c.cn), 1) <= 0.5), true)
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

-- Qualitative, non-private reasons for the hop u->v, as seen by p_viewer.
-- Uses only: communities the viewer belongs to (or the viewer's own), orgs the
-- viewer belongs to, and the viewer's OWN comfort when u is the viewer.
-- Never another person's rating.
create or replace function app.hop_reasons(p_u uuid, p_v uuid, p_viewer uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_out text[] := '{}';
  v_comfort int;
begin
  if p_u = p_viewer then
    select e.comfort into v_comfort from app.relationship_edges e where e.rater_id = p_viewer and e.ratee_id = p_v;
    v_out := v_out || case when v_comfort >= 75 then 'You feel very comfortable asking'
                           when v_comfort >= 50 then 'You feel comfortable asking'
                           else 'Someone you know' end;
  end if;

  v_out := v_out || coalesce((
    select array_agg('Both in ' || q.name order by q.name)
    from (select c.name from app.communities c
          join app.community_members a on a.community_id = c.id and a.user_id = p_u and a.status = 'active'
          join app.community_members b on b.community_id = c.id and b.user_id = p_v and b.status = 'active'
          where p_viewer in (p_u, p_v) or exists (
            select 1 from app.community_members me
            where me.community_id = c.id and me.user_id = p_viewer and me.status = 'active')
          order by c.name limit 2) q), '{}');

  v_out := v_out || coalesce((
    select array_agg('Both at ' || q.name order by q.name)
    from (select o.name from app.organizations o
          join app.org_members a on a.org_id = o.id and a.user_id = p_u
          join app.org_members b on b.org_id = o.id and b.user_id = p_v
          where p_viewer in (p_u, p_v)
             or exists (select 1 from app.org_members me where me.org_id = o.id and me.user_id = p_viewer)
          order by o.name limit 1) q), '{}');

  if cardinality(v_out) = 0 then
    v_out := array['Connected on Pipeline'];
  end if;
  return to_jsonb(v_out);
end $$;

revoke all on function app.hop_z(uuid, uuid, int, int, boolean, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.routes_find_core(uuid, uuid, jsonb, int, boolean) from public, anon, authenticated, service_role;
revoke all on function app.hop_reasons(uuid, uuid, uuid) from public, anon, authenticated, service_role;

commit;
