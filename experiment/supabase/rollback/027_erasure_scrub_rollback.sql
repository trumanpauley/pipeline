-- Rolls back migration 027 (erasure scrub). Safe to run more than once.
--
-- Restores delete_my_data() to the pre-027 version (021's chain) and drops the scrub helper.
-- It CANNOT restore names that 027 scrubbed (that was the point of it). To get them back, restore the
-- backup taken before applying 027; see supabase/MIGRATION_026_RUNBOOK.md.

begin;

do $$ begin
  if to_regprocedure('public.px_delete_my_data_v27()') is not null then
    drop function if exists public.delete_my_data();
    alter function public.px_delete_my_data_v27() rename to delete_my_data;
  end if;
end $$;

revoke execute on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

drop function if exists public.px_scrub_intermediary_names(uuid[]);

commit;
