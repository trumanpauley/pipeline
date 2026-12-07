-- Prints every public-schema function with its effective EXECUTE privileges,
-- plus the default ACLs for functions. run.sh diffs this against
-- expected_privileges.txt, which was captured from the original 0001 (before
-- the global revoke was scoped to the events functions), so any drift in
-- grants fails the test.
\pset format unaligned
\pset tuples_only on
select 'fn ' || p.oid::regprocedure::text
       || ' public=' || exists (
            select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE')
       || ' anon=' || has_function_privilege('anon', p.oid, 'execute')
       || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'execute')
       || ' service_role=' || has_function_privilege('service_role', p.oid, 'execute')
       || ' acl=' || coalesce(p.proacl::text, '(default)')
from pg_proc p
where p.pronamespace = 'public'::regnamespace
order by 1;
select 'default_acl role=' || d.defaclrole::regrole::text
       || ' schema=' || coalesce(d.defaclnamespace::regnamespace::text, '(global)')
       || ' type=' || d.defaclobjtype::text
       || ' acl=' || d.defaclacl::text
from pg_default_acl d
where d.defaclobjtype = 'f'
order by 1;
