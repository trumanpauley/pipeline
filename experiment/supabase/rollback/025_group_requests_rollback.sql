-- Rolls back migration 025 (group requests from the main website).
-- WARNING: this deletes the group_requests table and every request in it. Export them first
-- (Supabase → Table editor → group_requests → Export) if you want to keep them.
begin;
drop function if exists public.admin_set_group_request_status(uuid, text, text);
drop function if exists public.admin_group_requests();
drop function if exists public.submit_group_request(text, text, text);
drop table if exists public.group_requests;
commit;
