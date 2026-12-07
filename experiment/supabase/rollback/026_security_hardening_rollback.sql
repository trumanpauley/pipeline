-- Rolls back migration 026 (security hardening). Safe to run more than once.
--
-- Restores the pre-026 definitions of is_admin() (001), px_client_ip() and px_rate_limit() (002),
-- px_name_gate() (005) and submit_group_request() (025), byte-for-byte in behaviour, and removes what
-- 026 added: px_rate_key(), the landing_waitlist trigger and its function, the ten indexes, and the two
-- rate_limits keys. No research data is touched. rate_events rows written under 026 (hashes only) stay
-- and expire within two days as before.
--
-- WARNING: this re-opens the holes 026 closed, including admin access for an UNCONFIRMED account on an
-- admin email. Roll back only if 026 broke something, and fix forward as soon as possible.
--
-- DELIBERATELY NOT RESTORED: CREATE on schema public for PUBLIC/anon/authenticated. Granting it back
-- would re-enable search_path hijacking of the SECURITY DEFINER functions. If (and only if) something
-- genuinely needs it, an owner can run, for example:
--   grant create on schema public to authenticated;

begin;

-- 1. is_admin() as in 001 (no email confirmation check)
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins a
    join auth.users u on lower(u.email) = a.email
    where u.id = auth.uid()
  )
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 2. px_client_ip() and px_rate_limit() as in 002, px_name_gate() as in 005
create or replace function public.px_client_ip()
returns text language sql stable as $$
  select nullif(btrim(split_part(coalesce(
    nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip',
    nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for',
    ''), ',', 1)), '')
$$;
-- 002's px_client_ip had no search_path setting; CREATE OR REPLACE keeps 026's, so clear it.
alter function public.px_client_ip() reset search_path;

create or replace function public.px_rate_limit(p_kind text, p_key text, p_limit_key text, p_window interval)
returns void language plpgsql volatile security definer set search_path = public as $$
declare
  v_hash text := public.px_hash(p_key);
  v_limit integer := (public.px_setting('rate_limits') ->> p_limit_key)::int;
begin
  if v_hash is null or v_limit is null then return; end if;
  if (select count(*) from public.rate_events
      where kind = p_kind and key_hash = v_hash and created_at > now() - p_window) >= v_limit then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  insert into public.rate_events (kind, key_hash) values (p_kind, v_hash);
  if random() < 0.02 then
    delete from public.rate_events where created_at < now() - interval '2 days';
  end if;
end $$;

create or replace function public.px_name_gate(p text, p_key text default null)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  v_key text := public.px_hash(coalesce(p_key, public.px_client_ip()));
  v_limit integer := (public.px_setting('rate_limits') ->> 'name_rejects_per_ip_hour')::int;
begin
  if v_key is not null and v_limit is not null and (
      select count(*) from public.rate_events
      where kind = 'name_reject' and key_hash = v_key and created_at > now() - interval '1 hour') >= v_limit then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  if public.px_name_problem(p) is not null then
    if v_key is not null then insert into public.rate_events (kind, key_hash) values ('name_reject', v_key); end if;
    return null;
  end if;
  return public.px_tidy_name(p);
end $$;

revoke execute on function public.px_client_ip() from public, anon, authenticated;
revoke execute on function public.px_rate_limit(text, text, text, interval) from public, anon, authenticated;
revoke execute on function public.px_name_gate(text, text) from public, anon, authenticated;
drop function if exists public.px_rate_key(text);

-- 3a. submit_group_request() as in 025 (global cap and per-email cap only)
create or replace function public.submit_group_request(p_group_name text, p_description text, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_name  text := btrim(coalesce(p_group_name, ''));
  v_desc  text := btrim(coalesce(p_description, ''));
  v_email text := btrim(coalesce(p_email, ''));
begin
  if char_length(v_name) < 2 or char_length(v_name) > 120
     or char_length(v_desc) < 10 or char_length(v_desc) > 1500
     or char_length(v_email) > 254 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- Same request again: succeed quietly, store nothing new.
  if exists (select 1 from public.group_requests
             where lower(email) = lower(v_email) and lower(group_name) = lower(v_name)
               and created_at > now() - interval '24 hours') then
    return jsonb_build_object('ok', true);
  end if;

  if (select count(*) from public.group_requests where lower(email) = lower(v_email) and created_at > now() - interval '24 hours') >= 3
     or (select count(*) from public.group_requests where created_at > now() - interval '1 hour') >= 60 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  insert into public.group_requests (group_name, description, email) values (v_name, v_desc, v_email);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.submit_group_request(text, text, text) from public;
grant execute on function public.submit_group_request(text, text, text) to anon, authenticated;

-- 3b. landing_waitlist trigger
do $$
begin
  if to_regclass('public.landing_waitlist') is not null then
    drop trigger if exists landing_waitlist_rate_limit on public.landing_waitlist;
  end if;
end $$;
drop function if exists public.px_landing_waitlist_guard();

update public.experiment_settings
   set value = value - 'group_requests_per_ip_hour' - 'landing_waitlist_per_ip_hour'
 where key = 'rate_limits';

-- 4. Indexes
drop index if exists public.classifications_rater_idx;
drop index if exists public.invitations_accepted_by_idx;
drop index if exists public.classification_events_participant_idx;
drop index if exists public.classification_events_invitation_idx;
drop index if exists public.feedback_participant_idx;
drop index if exists public.abc_responses_invitation_idx;
drop index if exists public.abc_responses_inviter_idx;
drop index if exists public.abc_v2_responses_invitation_idx;
drop index if exists public.abc_v2_responses_intermediary_idx;
drop index if exists public.relationship_ratings_ratee_idx;

commit;
