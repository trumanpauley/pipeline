-- Migration 025: "Submit a new group to Pipeline" requests from the main website.
--
-- ADDS: one table (public.group_requests) and three functions. Changes no existing table, column,
-- policy, grant or function. Safe to run more than once. Run after 001 (needs is_admin / px_require_admin).
-- Roll back with experiment/supabase/rollback/025_group_requests_rollback.sql
--
-- WHO CAN DO WHAT
--   Visitors (logged out):  call submit_group_request(...) and nothing else. They cannot read, change or
--                           delete any request, and the table itself has no public grants (RLS on, no policy).
--   Admins (signed in):     admin_group_requests() lists requests, admin_set_group_request_status() updates
--                           the review status and an optional private note. Both check px_require_admin().
--
-- ABUSE LIMITS (enforced here, not just in the browser)
--   length limits and an email-shape check, the honeypot lives in the page,
--   at most 3 requests per email address per 24 hours, at most 60 requests per hour in total,
--   and an identical resubmission (same email and group name, 24h) is accepted without a second row.

create table if not exists public.group_requests (
  id                 uuid primary key default gen_random_uuid(),
  group_name         text not null check (char_length(btrim(group_name)) between 2 and 120),
  description        text not null check (char_length(btrim(description)) between 10 and 1500),
  email              text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'),
  status             text not null default 'pending' check (status in ('pending', 'contacted', 'approved', 'declined')),
  admin_note         text check (admin_note is null or char_length(admin_note) <= 1000),
  created_at         timestamptz not null default now(),
  status_updated_at  timestamptz
);

create index if not exists group_requests_created_idx on public.group_requests (created_at desc);
create index if not exists group_requests_email_idx on public.group_requests (lower(email), created_at desc);

alter table public.group_requests enable row level security;
revoke all on public.group_requests from anon, authenticated;
-- No policies: only the security-definer functions below can touch the table.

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

create or replace function public.admin_group_requests()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.px_require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'group_name', r.group_name, 'description', r.description, 'email', r.email,
             'status', r.status, 'admin_note', r.admin_note,
             'created_at', r.created_at, 'status_updated_at', r.status_updated_at)
           order by r.created_at desc)
    from public.group_requests r), '[]'::jsonb);
end $$;

create or replace function public.admin_set_group_request_status(p_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.px_require_admin();
  if p_status is null or p_status not in ('pending', 'contacted', 'approved', 'declined') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.group_requests
     set status = p_status,
         admin_note = case when p_note is null then admin_note else nullif(btrim(p_note), '') end,
         status_updated_at = now()
   where id = p_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.admin_group_requests() from public, anon;
revoke all on function public.admin_set_group_request_status(uuid, text, text) from public, anon;
grant execute on function public.admin_group_requests() to authenticated;
grant execute on function public.admin_set_group_request_status(uuid, text, text) to authenticated;
