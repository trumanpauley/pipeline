-- Prints every function in the app/api schemas with its effective EXECUTE
-- privileges, the table ACLs/RLS state, and the schema ACLs. run.sh diffs this
-- against expected_privileges.txt, so a new function that is missing its
-- per-function revoke (and would inherit the stub's hostile default grants)
-- fails the test.
\pset format unaligned
\pset tuples_only on
select 'schema ' || n.nspname
       || ' anon_usage=' || has_schema_privilege('anon', n.oid, 'usage')
       || ' authenticated_usage=' || has_schema_privilege('authenticated', n.oid, 'usage')
from pg_namespace n where n.nspname in ('app', 'api') order by 1;
select 'fn ' || p.oid::regprocedure::text
       || ' secdef=' || p.prosecdef
       || ' search_path=' || coalesce(array_to_string(p.proconfig, ','), '(none)')
       || ' public=' || exists (
            select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE')
       || ' anon=' || has_function_privilege('anon', p.oid, 'execute')
       || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'execute')
       || ' service_role=' || has_function_privilege('service_role', p.oid, 'execute')
from pg_proc p
where p.pronamespace in ('app'::regnamespace, 'api'::regnamespace)
order by 1;
select 'table ' || c.oid::regclass::text
       || ' rls=' || c.relrowsecurity
       || ' policies=' || (select count(*) from pg_policy pol where pol.polrelid = c.oid)
       || ' acl=' || coalesce(c.relacl::text, '(default)')
from pg_class c
where c.relnamespace in ('app'::regnamespace, 'api'::regnamespace) and c.relkind in ('r', 'v', 'm', 'p')
order by 1;
select 'sequence ' || c.oid::regclass::text || ' acl=' || coalesce(c.relacl::text, '(default)')
from pg_class c
where c.relnamespace = 'app'::regnamespace and c.relkind = 'S'
order by 1;
