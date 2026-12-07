-- RLS, grants and session checks.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

\echo '-- catalog: RLS on every table, no policies, no client table grants'
select test.eq((select count(*)::int from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' and not c.relrowsecurity), 0, 'every app table has RLS');
select test.eq((select count(*)::int from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'r'
                and (has_table_privilege('anon', c.oid, 'select,insert,update,delete')
                     or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete'))), 0, 'no table grants to anon/authenticated');
select test.eq((select count(*)::int from pg_class c where c.relnamespace = 'api'::regnamespace), 0, 'api schema holds no tables or views');
select test.eq((select count(*)::int from pg_proc p where p.pronamespace in ('app'::regnamespace, 'api'::regnamespace)
                and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE')), 0, 'no function executable by PUBLIC');
select test.eq((select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace
                and (not p.prosecdef or p.proconfig is distinct from array['search_path=""'])), 0, 'api functions: SECURITY DEFINER + search_path=""');
select test.eq((select count(*)::int from pg_proc p where p.pronamespace in ('app'::regnamespace, 'api'::regnamespace)
                and p.proconfig is distinct from array['search_path=""']), 0, 'every app/api function pins search_path=""');
select test.eq((select count(*)::int from pg_proc p where p.pronamespace = 'app'::regnamespace
                and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 0,
               'no app function executable by clients');
select test.eq((select array_agg(p.proname::text order by p.proname) from pg_proc p where p.pronamespace = 'api'::regnamespace
                and has_function_privilege('anon', p.oid, 'execute')), array['public_config'], 'anon may execute only public_config');
select test.eq((select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace
                and not has_function_privilege('authenticated', p.oid, 'execute')), 0, 'authenticated may execute every api function');
select test.ok(not has_schema_privilege('anon', 'app', 'usage') and not has_schema_privilege('authenticated', 'app', 'usage'), 'no USAGE on app');

\echo '-- anon: only public_config'
select test.user('alice') as alice \gset
set role anon;
select test.ok((api.public_config() ->> 'economy_version')::int = 1 and (api.public_config() ->> 'routing_version')::int = 1, 'anon public_config');
select test.expect_error($$select api.profile_me()$$, 'permission denied');
select test.expect_error($$select api.people_search('ali')$$, 'permission denied');
select test.expect_error($$select api.routes_find(gen_random_uuid())$$, 'permission denied');
select test.expect_error($$select api.karma_summary()$$, 'permission denied');
select test.expect_error($$select api.profile_upsert('x-anon', 'x', null, 'network')$$, 'permission denied');
select test.expect_error($$select * from app.profiles$$, 'permission denied');
select test.expect_error($$select app.reconcile()$$, 'permission denied');
reset role;

\echo '-- authenticated: no direct table access, no internal functions'
select test.login(:'alice');
set role authenticated;
do $$
declare
  t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' order by 1 loop
    perform test.expect_error(format('select * from app.%I limit 1', t), 'permission denied');
    perform test.expect_error(format('delete from app.%I', t), 'permission denied');
  end loop;
end $$;
select test.expect_error($$select app.post_txn('grant', 'x', '[]')$$, 'permission denied');
select test.expect_error($$select app.intro_expire_due()$$, 'permission denied');
select test.expect_error($$select app.dispute_resolve(gen_random_uuid(), gen_random_uuid(), 'upheld', 'x')$$, 'permission denied');
select test.expect_error($$select * from app.routes_find_core(gen_random_uuid(), gen_random_uuid())$$, 'permission denied');
select test.ok((api.profile_me() ->> 'handle') = 'alice', 'authenticated profile_me');
reset role;

\echo '-- sessions: no session, anonymous session, no profile'
select test.logout();
set role authenticated;
select test.expect_error($$select api.profile_me()$$, 'not_authenticated');
select test.expect_error($$select api.relationship_list()$$, 'not_authenticated');
select test.expect_error($$select api.intro_inbox()$$, 'not_authenticated');
reset role;
insert into auth.users (email, is_anonymous) values (null, true) returning id as anon_user \gset
select test.login(:'anon_user');
select set_config('request.jwt.claim.is_anonymous', 'true', false);
set role authenticated;
select test.expect_error($$select api.profile_upsert('anon-user', 'Anon', null, 'network')$$, 'not_authenticated');
reset role;
select set_config('request.jwt.claim.is_anonymous', '', false);
insert into auth.users (email, email_confirmed_at) values ('fresh@example.test', now()) returning id as fresh \gset
select test.login(:'fresh');
set role authenticated;
select test.expect_error($$select api.profile_me()$$, 'not_found');
select test.expect_error($$select api.relationship_list()$$, 'forbidden');
select test.expect_error($$select api.routes_find(gen_random_uuid())$$, 'forbidden');
select test.expect_error($$select api.karma_summary()$$, 'forbidden');

\echo '-- profile_upsert: validation, signup grant once, handle uniqueness'
select test.expect_error($$select api.profile_upsert('NO', 'x', null, 'network')$$, 'invalid_input');
select test.expect_error($$select api.profile_upsert('valid-h', '', null, 'network')$$, 'invalid_input');
select test.expect_error($$select api.profile_upsert('valid-h', 'Fresh', null, 'everyone')$$, 'invalid_input');
select test.expect_error($$select api.profile_upsert('alice', 'Fresh', null, 'network')$$, 'duplicate_request');
select api.profile_upsert('Fresh-One', 'Fresh One', 'Hello', 'community') as p \gset
select test.eq(:'p'::jsonb ->> 'handle', 'fresh-one', 'handle lowercased');
select test.eq((:'p'::jsonb ->> 'karma_balance')::int, 100, 'signup grant (placeholder 100)');
select test.eq((:'p'::jsonb ->> 'lifetime_karma')::int, 0, 'signup grant is not earned karma');
select test.eq(:'p'::jsonb ->> 'discoverable', 'community', 'discoverable stored');
select test.eq((:'p'::jsonb ->> 'onboarding_complete')::boolean, false, 'onboarding not complete until profile_complete_onboarding (v0.3)');
select api.profile_upsert('fresh-one', 'Fresh Renamed', null, 'network') as p \gset
select test.eq((:'p'::jsonb ->> 'karma_balance')::int, 100, 'second upsert grants nothing');
select test.eq(:'p'::jsonb ->> 'display_name', 'Fresh Renamed', 'upsert updates');
reset role;
select test.ok(test.reconcile_ok(), 'reconcile after signups');

\echo '-- config validation rejects an unbounded karma weight'
select test.expect_error($$insert into app.routing_config (version, weights)
  select 2, weights || '{"w_karma": 1.0}' from app.routing_config where version = 1$$, 'routing_config_weights_check');
select test.expect_error($$insert into app.economy_config (version, params)
  select 2, params || '{"monetary": {"enabled": true}}' from app.economy_config where version = 1$$, 'economy_config_params_check');
