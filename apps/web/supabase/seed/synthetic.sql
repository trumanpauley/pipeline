-- Pipeline V1 — SYNTHETIC seed data (local / throwaway dev databases only).
--
-- 60 fictional people, 2 organizations (a university and a fictional
-- enterprise), 8 communities, relationship edges with mixed consent, org
-- budgets, signup grants and a handful of completed introductions that run
-- through the real api.* functions. Every name and email is invented; email
-- domains are under example.edu / example.com. Deterministic: ids are md5-derived and edge values hashed, no random().
--
-- NEVER run this against a project with real users: it inserts directly into
-- auth.users. The guard below aborts if any non-example account exists.

begin;

do $$
begin
  if exists (select 1 from auth.users u
             where u.email is not null and u.email !~* '@([a-z0-9-]+\.)*example\.(com|edu|test)$') then
    raise exception 'Synthetic seed aborted: this database has real (non-example) auth users.';
  end if;
  if exists (select 1 from app.profiles) then
    raise exception 'Synthetic seed aborted: profiles already exist (seed an empty database).';
  end if;
end $$;

set local client_min_messages = warning;

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create temp table seed_people on commit drop as
with firsts(f, i) as (select * from unnest(array[
  'Ada','Bea','Cal','Dev','Eli','Fay','Gus','Hana','Ivo','Jun','Kai','Lux','Mira','Nico','Oona','Pax',
  'Quin','Rhea','Sol','Tess','Uri','Vera','Wren','Xan','Yara','Zed','Arlo','Bryn','Cleo','Dax']) with ordinality),
     lasts(l, j) as (select * from unnest(array[
  'Okafor','Lindqvist','Moreau','Tanaka','Haddad','Novak','Quispe','Adeyemi','Castellano','Rahimi',
  'Whitlock','Sorensen','Iyer','Kowalczyk','Delacroix','Mbeki','Fairbanks','Yilmaz','Ostrova','Penhallow']) with ordinality)
select n,
       f.f as first_name,
       l.l as last_name,
       lower(f.f || '-' || l.l) as handle,
       case when n <= 34 then 'harvard' else 'meridian' end as home_org,
       case when n % 10 = 0 then 'private' when n % 5 = 0 then 'community' else 'network' end as discoverable,
       md5('pipeline-v1-seed:person:' || n)::uuid as id
from generate_series(1, 60) n
join firsts f on f.i = ((n - 1) % 30) + 1
join lasts l on l.j = ((n * 7 - 1) % 20) + 1;

insert into auth.users (id, email, email_confirmed_at)
select id, handle || case home_org when 'harvard' then '@college.harvard.example.edu' else '@meridian.example.com' end, now()
from seed_people;

do $$
declare
  p record;
  v_headlines text[] := array['Studying computer science', 'Rowing and robotics', 'Pre-med, loves chess',
                              'Economics, startup curious', 'Product engineer', 'Data platform lead',
                              'Design systems', 'Partnerships', 'Customer success', 'Finance and strategy'];
begin
  for p in select * from seed_people order by n loop
    perform set_config('request.jwt.claim.sub', p.id::text, true);
    perform api.profile_upsert(p.handle, p.first_name || ' ' || p.last_name,
                               v_headlines[(p.n % 10) + 1], p.discoverable);
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- Organizations and communities
-- ---------------------------------------------------------------------------
insert into app.organizations (kind, name, slug, verified_domains) values
  ('university', 'Harvard', 'harvard', array['harvard.example.edu']),
  ('enterprise', 'Meridian Partners', 'meridian', array['meridian.example.com']);

insert into app.org_members (org_id, user_id, role, verified_via)
select o.id, p.id, case when p.n in (1, 35) then 'admin' else 'member' end, 'email_domain'
from seed_people p join app.organizations o on o.slug::text = p.home_org;
-- A few alumni work at Meridian too (two orgs, one account).
insert into app.org_members (org_id, user_id, role, verified_via)
select o.id, p.id, 'member', 'admin'
from seed_people p, app.organizations o
where o.slug::text = 'meridian' and p.n in (3, 9, 17, 26, 31);

insert into app.communities (org_id, name, slug, visibility, join_policy, color_hue, description)
select o.id, c.name, c.slug, c.visibility, c.policy, c.hue, c.descr
from (values
  ('harvard',  'Harvard Baseball',          'baseball',      'org',    'domain',  210, 'Players, coaches and alumni'),
  ('harvard',  'Harvard Entrepreneurs',     'entrepreneurs', 'org',    'domain',  30,  'Founders and the curious'),
  ('harvard',  'Harvard Women in Tech',     'wit',           'org',    'domain',  320, 'Mentoring and events'),
  ('harvard',  'Harvard Alumni Network',    'alumni',        'public', 'request', 260, 'Graduates who help students'),
  ('meridian', 'Meridian Engineering',      'engineering',   'org',    'domain',  150, 'Platform, data and apps'),
  ('meridian', 'Meridian Product Guild',    'product',       'org',    'domain',  45,  'PMs and designers'),
  ('meridian', 'Meridian Client Council',   'clients',       'invite', 'invite',  0,   'Invite-only client group'),
  (null,       'Boston Founders Circle',    'boston-founders','public','open',    100, 'Independent founders meetup')
) as c(org, name, slug, visibility, policy, hue, descr)
left join app.organizations o on o.slug::text = c.org;

-- Memberships: deterministic by person number.
insert into app.community_members (community_id, user_id, role, routable)
select c.id, p.id, case when p.n in (1, 2, 35, 36) then 'owner' else 'member' end, (p.n % 13) <> 0
from seed_people p
join app.communities c on c.slug::text = case
    when p.home_org = 'harvard' and p.n % 3 = 0 then 'baseball'
    when p.home_org = 'harvard' and p.n % 3 = 1 then 'entrepreneurs'
    when p.home_org = 'harvard' then 'wit'
    when p.n % 2 = 0 then 'engineering'
    else 'product' end
on conflict do nothing;
insert into app.community_members (community_id, user_id)
select c.id, p.id from seed_people p join app.communities c on c.slug::text = 'alumni'
where p.n in (3, 9, 17, 26, 31) or (p.home_org = 'harvard' and p.n % 4 = 0)
on conflict do nothing;
insert into app.community_members (community_id, user_id)
select c.id, p.id from seed_people p join app.communities c on c.slug::text = 'boston-founders'
where p.n % 6 = 1
on conflict do nothing;
insert into app.community_members (community_id, user_id)
select c.id, p.id from seed_people p join app.communities c on c.slug::text = 'clients'
where p.n in (35, 40, 45, 50)
on conflict do nothing;

-- Onboarding (v0.3): everyone with an active or pending community completes it.
do $$
declare
  p record;
begin
  for p in select distinct m.user_id from app.community_members m where m.status in ('active', 'pending') loop
    perform set_config('request.jwt.claim.sub', p.user_id::text, true);
    perform api.profile_complete_onboarding();
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- Relationship edges: mostly inside shared communities, some across.
-- Comfort 20-100 (10% unrated), consent 50% network / 30% community / 20% private.
-- ---------------------------------------------------------------------------
-- Values are hashed from (rater, ratee, salt), not random(), so the edge set does
-- not depend on row order and every run builds the same graph.
create function pg_temp.h(a uuid, b uuid, salt text) returns double precision language sql immutable as $$
  select ('x' || substr(md5(a::text || b::text || salt), 1, 8))::bit(32)::bigint / 4294967296.0 $$;
insert into app.relationship_edges (rater_id, ratee_id, comfort, closeness, route_consent, hidden_from_routing, source)
select x.rater, x.ratee,
       case when pg_temp.h(x.rater, x.ratee, 'unrated') < 0.1 then null
            else (20 + floor(pg_temp.h(x.rater, x.ratee, 'comfort') * 81))::int end,
       (1 + floor(pg_temp.h(x.rater, x.ratee, 'closeness') * 5))::int,
       case when pg_temp.h(x.rater, x.ratee, 'consent') < 0.5 then 'network'
            when pg_temp.h(x.rater, x.ratee, 'consent') < 0.8 then 'community' else 'private' end,
       pg_temp.h(x.rater, x.ratee, 'hidden') < 0.03,
       'manual'
from (
  select distinct on (a.user_id, b.user_id) a.user_id as rater, b.user_id as ratee
  from app.community_members a
  join app.community_members b on b.community_id = a.community_id and b.user_id <> a.user_id
  where pg_temp.h(a.user_id, b.user_id, 'pick') < 0.35
  union
  select a.id, b.id from seed_people a join seed_people b on b.n = ((a.n * 11) % 60) + 1 and b.id <> a.id
) x
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Karma: org budgets and policies (placeholders), plus completed intros run
-- through the real state machine so lifetime karma is non-zero.
-- ---------------------------------------------------------------------------
insert into app.org_karma_policies (org_id, per_member_cap, period, max_price_per_request)
select id, case kind when 'university' then 100 else 300 end, 'month', 75 from app.organizations;
select app.org_fund(id, case kind when 'university' then 5000 else 20000 end, 'seed:fund:' || slug, 'synthetic pilot budget')
from app.organizations;

do $$
declare
  r record;
  v_routes jsonb;
  v_route jsonb;
  v_intro uuid;
  v_done int := 0;
  v_hop jsonb;
  i int;
begin
  for r in
    select a.id as requester, b.id as target, a.n as an, b.n as bn
    from seed_people a cross join seed_people b
    where a.id <> b.id and (a.n * 31 + b.n * 17) % 23 = 0
    order by a.n, b.n
  loop
    exit when v_done >= 8;
    perform set_config('request.jwt.claim.sub', r.requester::text, true);
    if not app.can_see_profile(r.requester, r.target) then continue; end if;
    v_routes := api.routes_find(r.target);
    select x into v_route from jsonb_array_elements(v_routes) x where (x ->> 'intermediaries')::int between 1 and 2 limit 1;
    if v_route is null then continue; end if;
    -- A requester may already have spent the signup grant on an earlier intro.
    if (v_route ->> 'price')::int > (select a.balance from app.karma_accounts a
                                     where a.owner_kind = 'user' and a.owner_id = r.requester) then
      continue;
    end if;
    v_intro := (api.intro_request(r.target, v_route ->> 'id', 'Hi! Would you be open to a quick intro?',
                                  'personal', null, 'seed-intro-' || r.an || '-' || r.bn) ->> 'id')::uuid;
    for i in 0 .. jsonb_array_length(v_route -> 'people') - 1 loop
      perform set_config('request.jwt.claim.sub', v_route -> 'people' -> i ->> 'id', true);
      perform api.intro_forward(v_intro, null);
    end loop;
    perform set_config('request.jwt.claim.sub', r.target::text, true);
    perform api.intro_accept(v_intro);
    if v_done % 4 <> 3 then                     -- leave some accepted-but-unconfirmed
      perform api.intro_confirm(v_intro, 'seed-confirm-' || v_intro);
    end if;
    v_done := v_done + 1;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  if v_done < 4 then
    raise exception 'synthetic seed: expected at least 4 routable intros, got %', v_done;
  end if;
end $$;

commit;
