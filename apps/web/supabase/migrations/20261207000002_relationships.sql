-- Pipeline V1 — 0002 relationships: private, directional relationship edges.
--
-- Contract D3: a rater may classify a relationship without the other person's
-- acknowledgement; the ratee is never notified.
-- Contract D4: an edge u->v may appear in SOMEONE ELSE's route only when u set
-- route_consent <> 'private' (and, for 'community', u and the requester share an
-- active community where u is routable). Own edges are always usable in the
-- owner's own searches.
-- Contract D5: comfort/closeness never leave the server except to the rater.

begin;

create table if not exists app.relationship_edges (
  rater_id  uuid not null references app.profiles (user_id) on delete cascade,
  ratee_id  uuid not null references app.profiles (user_id) on delete cascade,
  comfort   smallint check (comfort between 0 and 100),      -- null = not rated; never coerced to 0
  closeness smallint check (closeness between 1 and 5),       -- null = not rated
  route_consent text not null default 'private'
    check (route_consent in ('private', 'community', 'network')),
  hidden_from_routing boolean not null default false,          -- user control; excluded everywhere
  context   text check (char_length(context) <= 140),          -- private note (not exposed in v1 RPCs)
  source    text not null default 'manual' check (source in ('manual', 'import', 'intro_completed', 'community')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (rater_id, ratee_id),
  check (rater_id <> ratee_id)
);
-- Backward expansion from the target (who knows T?) and reverse-edge lookups.
create index if not exists relationship_edges_ratee_idx on app.relationship_edges (ratee_id, rater_id);

alter table app.relationship_edges enable row level security;
revoke all on table app.relationship_edges from public, anon, authenticated, service_role;

-- Contract Band: 5 word bands, never a number in the UI.
create or replace function app.comfort_band(p_comfort smallint)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_comfort is null then 'unrated'
    when p_comfort < 25 then 'not_comfortable'
    when p_comfort < 50 then 'somewhat'
    when p_comfort < 75 then 'comfortable'
    else 'very_comfortable'
  end
$$;

-- D4 consent check for an edge owned by p_rater (p_rater <> requester).
--   network   -> usable in anyone's route
--   community -> usable when the requester and the rater share an active
--                community in which the rater is routable
--   private   -> never usable by others
create or replace function app.edge_consented(p_requester uuid, p_rater uuid, p_consent text)
returns boolean language sql stable set search_path = '' as $$
  select case p_consent
    when 'network' then true
    when 'community' then exists (
      select 1
      from app.community_members cu
      join app.community_members cr on cr.community_id = cu.community_id
      where cu.user_id = p_rater and cu.status = 'active' and cu.routable
        and cr.user_id = p_requester and cr.status = 'active')
    else false
  end
$$;

revoke all on function app.comfort_band(smallint) from public, anon, authenticated, service_role;
revoke all on function app.edge_consented(uuid, uuid, text) from public, anon, authenticated, service_role;

commit;
