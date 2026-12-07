-- Milestone 4 (contract §7): community moderation, organizations (aggregates
-- only, P8 policy), and isolation of every new RPC (anon, no session, no
-- profile, non-members, non-admins).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create function pg_temp.as_user(p_user uuid, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform test.login(p_user);
  set local role authenticated;
  execute p_sql into v;
  reset role;
  return v;
exception when others then
  reset role;
  raise;
end $$;
create function pg_temp.run(p_user uuid, p_sql text) returns void language plpgsql as $$
begin
  perform test.login(p_user);
  set local role authenticated;
  execute p_sql;
  reset role;
end $$;
create function pg_temp.fails(p_user uuid, p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  perform test.login(p_user);
  set local role authenticated;
  perform test.expect_error(p_sql, p_pattern);
  reset role;
end $$;

\echo '-- setup'
select test.org('Northgate', 'enterprise') as org \gset
select test.org('Elsewhere', 'enterprise') as org2 \gset
select test.community('Northgate Guild', :'org', 'public', 'request') as guild \gset
select test.community('Open Club', null, 'public', 'request') as club \gset
select test.community('Elsewhere Lab', :'org2', 'public', 'open') as lab \gset
select test.user('cowner', 'network', 'Cora Owner') as cowner \gset
select test.user('cmod', 'network', 'Cass Mod') as cmod \gset
select test.user('oadmin', 'network', 'Odin Admin') as oadmin \gset
select test.user('oowner', 'network', 'Olga Owner') as oowner \gset
select test.user('member1', 'network', 'Mona Member') as member1 \gset
select test.user('asker1', 'network', 'Asa Asker') as asker1 \gset
select test.user('asker2', 'network', 'Abe Asker') as asker2 \gset
select test.user('stranger', 'network', 'Stan Stranger') as stranger \gset
select test.user('hubby', 'network', 'Hub Person') as hubby \gset
select test.user('targ-a', 'network') as ta \gset
select test.user('targ-b', 'network') as tb \gset
insert into app.community_members (community_id, user_id, role) values (:'guild', :'cowner', 'owner'), (:'club', :'cmod', 'moderator');
insert into app.org_members (org_id, user_id, role, verified_via) values
  (:'org', :'oadmin', 'admin', 'admin'), (:'org', :'oowner', 'owner', 'admin'), (:'org', :'member1', 'member', 'admin');
select test.join(:'guild', :'member1');

\echo '-- join requests notify moderators, owners and org admins only'
select test.eq(pg_temp.as_user(:'asker1', format('select api.community_join(%L)', :'guild')) ->> 'my_status', 'pending', 'request policy: pending');
select test.eq((select array_agg(user_id order by user_id) from app.notifications where kind = 'join_request' and community_id = :'guild'),
               (select array_agg(u order by u) from unnest(array[:'cowner', :'oadmin', :'oowner']::uuid[]) u), 'owner + org admin + org owner notified');
select test.eq((select title from app.notifications where kind = 'join_request' and user_id = :'cowner'), 'New request to join Northgate Guild', 'plain copy');
select test.ok((select body !~* 'asa|asker' from app.notifications where kind = 'join_request' and user_id = :'cowner'), 'the requester is not named in the notice');

\echo '-- community_join_requests: moderators/owners of the community or admins/owners of its org'
select pg_temp.as_user(:'cowner', format('select api.community_join_requests(%L)', :'guild')) as jr \gset
select test.eq(jsonb_array_length(:'jr'::jsonb), 1, 'one pending request');
select test.eq(:'jr'::jsonb -> 0 -> 'user' ->> 'handle', 'asker1', 'requester public profile');
select test.ok(:'jr'::jsonb -> 0 ? 'requested_at', 'requested_at');
select test.ok(not test.leaks_ratings(:'jr'::jsonb), 'no ratings or balances');
select test.eq(jsonb_array_length(pg_temp.as_user(:'oadmin', format('select api.community_join_requests(%L)', :'guild'))), 1, 'org admin may list');
select test.eq(jsonb_array_length(pg_temp.as_user(:'oowner', format('select api.community_join_requests(%L)', :'guild'))), 1, 'org owner may list');
select pg_temp.fails(:'member1', format('select api.community_join_requests(%L)', :'guild'), 'forbidden');
select pg_temp.fails(:'asker1', format('select api.community_join_requests(%L)', :'guild'), 'forbidden');
select pg_temp.fails(:'stranger', format('select api.community_join_requests(%L)', :'guild'), 'forbidden');
select pg_temp.fails(:'cmod', format('select api.community_join_requests(%L)', :'guild'), 'forbidden');
select pg_temp.fails(:'oadmin', format('select api.community_join_requests(%L)', :'club'), 'forbidden');
select pg_temp.fails(:'cowner', format('select api.community_join_requests(%L)', gen_random_uuid()), 'forbidden');

\echo '-- community_join_decide: approve notifies, reject is silent'
select pg_temp.fails(:'member1', format('select api.community_join_decide(%L, %L, true)', :'guild', :'asker1'), 'forbidden');
select pg_temp.fails(:'asker1', format('select api.community_join_decide(%L, %L, true)', :'guild', :'asker1'), 'forbidden');
select pg_temp.fails(:'cowner', format('select api.community_join_decide(%L, %L, true)', :'guild', :'member1'), 'not_found');
select pg_temp.fails(:'cowner', format('select api.community_join_decide(%L, %L, null)', :'guild', :'asker1'), 'invalid_input');
select pg_temp.run(:'oadmin', format('select api.community_join_decide(%L, %L, true)', :'guild', :'asker1'));
select test.eq((select status from app.community_members where community_id = :'guild' and user_id = :'asker1'), 'active', 'approved: active');
select test.eq((select title from app.notifications where user_id = :'asker1' and kind = 'join_approved'), 'Welcome to Northgate Guild', 'approval notified');
select test.eq(jsonb_array_length(pg_temp.as_user(:'cowner', format('select api.community_join_requests(%L)', :'guild'))), 0, 'no longer pending');
select pg_temp.as_user(:'asker2', format('select api.community_join(%L)', :'club'));
select test.eq(jsonb_array_length(pg_temp.as_user(:'cmod', format('select api.community_join_requests(%L)', :'club'))), 1, 'a community moderator may list');
select pg_temp.run(:'cmod', format('select api.community_join_decide(%L, %L, false)', :'club', :'asker2'));
select test.eq((select count(*)::int from app.community_members where community_id = :'club' and user_id = :'asker2'), 0, 'rejected: request removed');
select test.eq((select count(*)::int from app.notifications where user_id = :'asker2'), 0, 'rejection is silent');
select test.eq(jsonb_array_length(pg_temp.as_user(:'asker2', 'select api.community_list_mine()')), 0, 'nothing left in their list');
select test.eq(pg_temp.as_user(:'asker2', format('select api.community_join(%L)', :'club')) ->> 'my_status', 'pending', 'they may ask again later');
select test.eq((select array_agg((detail ->> 'approved') order by id) from app.audit_log where action = 'join_request_decided'),
               array['true', 'false'], 'decisions audited');

\echo '-- org_list_mine'
select test.eq(pg_temp.as_user(:'member1', 'select api.org_list_mine()'),
               jsonb_build_array(jsonb_build_object('id', :'org'::uuid, 'name', 'Northgate', 'slug', 'northgate', 'kind', 'enterprise', 'my_role', 'member')),
               'OrgSummary for a member');
select test.eq(pg_temp.as_user(:'oowner', 'select api.org_list_mine()') -> 0 ->> 'my_role', 'owner', 'owner role');
select test.eq(pg_temp.as_user(:'stranger', 'select api.org_list_mine()'), '[]'::jsonb, 'no orgs');

\echo '-- org_policy_set: org admins/owners only, validated, audited, one policy per org'
select pg_temp.fails(:'member1', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month"}')$$, :'org'), 'forbidden');
select pg_temp.fails(:'stranger', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month"}')$$, :'org'), 'forbidden');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month"}')$$, :'org2'), 'forbidden');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month", "usd": 1}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"per_member_cap": 50, "period": "month"}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": "yes", "per_member_cap": 50, "period": "month"}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": -1, "period": "month"}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 10.5, "period": "month"}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "week"}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month", "max_price_per_request": "x"}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month", "eligible_community_ids": ["%s"]}')$$, :'org', :'lab'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 50, "period": "month", "eligible_community_ids": ["nope"]}')$$, :'org'), 'invalid_input');
select pg_temp.fails(:'oadmin', format($$select api.org_policy_set(%L, '[1]')$$, :'org'), 'invalid_input');
select pg_temp.as_user(:'oadmin', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 100, "period": "quarter", "max_price_per_request": 50, "eligible_community_ids": ["%s"]}')$$, :'org', :'guild')) as pol \gset
select test.eq(:'pol'::jsonb, jsonb_build_object('enabled', true, 'per_member_cap', 100, 'period', 'quarter', 'max_price_per_request', 50,
                                                  'eligible_community_ids', jsonb_build_array(:'guild'::uuid)), 'OrgPolicy returned');
select pg_temp.as_user(:'oowner', format($$select api.org_policy_set(%L, '{"enabled": true, "per_member_cap": 100, "period": "month", "eligible_community_ids": []}')$$, :'org')) as pol \gset
select test.eq(:'pol'::jsonb -> 'eligible_community_ids', '[]'::jsonb, 'empty list = any community');
select test.eq(:'pol'::jsonb -> 'max_price_per_request', 'null'::jsonb, 'omitted max = none');
select test.eq((select count(*)::int from app.org_karma_policies where org_id = :'org'), 1, 'one policy per org (P8)');
select test.eq((select count(*)::int from app.audit_log where action = 'org_policy_set' and target_id = :'org'), 2, 'every change audited');
select test.ok((select detail -> 'old' ->> 'period' = 'quarter' and detail -> 'new' ->> 'period' = 'month'
                from app.audit_log where action = 'org_policy_set' order by id desc limit 1), 'audit keeps old and new');

\echo '-- org-funded intros feed the aggregates'
select app.org_fund(:'org', 1000, 'fund:northgate:m4');
select test.edge(:'member1', :'hubby', 85, 4, 'private');
select test.edge(:'hubby', :'ta', 80, 4);
select test.edge(:'hubby', :'tb', 80, 4);
select test.ok(exists (select 1 from jsonb_array_elements(pg_temp.as_user(:'member1', format('select api.routes_find(%L)', :'ta')) -> 0 -> 'funding_options') f
                       where f ->> 'account' = 'organization' and (f ->> 'covers')::int = 25), 'org funding offered');
select pg_temp.as_user(:'member1', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'ta',
         pg_temp.as_user(:'member1', format('select api.routes_find(%L)', :'ta')) -> 0 ->> 'id', 'Hi there', 'organization', :'org', 'og-a')) ->> 'id' as ia \gset
select pg_temp.as_user(:'member1', format('select api.intro_request(%L, %L, %L, %L, %L, %L)', :'tb',
         pg_temp.as_user(:'member1', format('select api.routes_find(%L)', :'tb')) -> 0 ->> 'id', 'Hi there', 'organization', :'org', 'og-b')) ->> 'id' as ib \gset
select pg_temp.as_user(:'hubby', format('select api.intro_forward(%L)', :'ia'));
select pg_temp.as_user(:'ta', format('select api.intro_accept(%L)', :'ia'));
select pg_temp.as_user(:'ta', format('select api.intro_confirm(%L, %L)', :'ia', 'k'));
select pg_temp.as_user(:'hubby', format('select api.intro_decline(%L)', :'ib'));

\echo '-- org_admin_overview: org admins/owners only, aggregates only'
select pg_temp.as_user(:'oadmin', format('select api.org_admin_overview(%L)', :'org')) as ov \gset
select test.eq(:'ov'::jsonb -> 'org' ->> 'my_role', 'admin', 'org summary with my_role');
select test.eq((:'ov'::jsonb ->> 'member_count')::int, 3, 'member count');
select test.eq(:'ov'::jsonb -> 'communities', jsonb_build_array(jsonb_build_object('id', :'guild'::uuid, 'name', 'Northgate Guild',
               'member_count', 3, 'pending_requests', 0)), 'communities with counts');
select test.eq(:'ov'::jsonb -> 'budget', '{"balance": 975, "spent_this_period": 25, "period": "month"}'::jsonb, 'budget: balance and spend (refunds excluded)');
select test.eq(:'ov'::jsonb -> 'intros_this_period', '{"requested": 2, "completed": 1, "closed": 1, "expired": 0}'::jsonb, 'a decline counts as closed');
select test.eq(:'ov'::jsonb -> 'policy' ->> 'period', 'month', 'policy included');
select test.ok(test.all_keys(:'ov'::jsonb) <@ array['org', 'id', 'name', 'slug', 'kind', 'my_role', 'member_count', 'communities',
               'pending_requests', 'budget', 'balance', 'spent_this_period', 'period', 'policy', 'enabled', 'per_member_cap',
               'max_price_per_request', 'eligible_community_ids', 'intros_this_period', 'requested', 'completed', 'closed', 'expired'],
               'only aggregate keys');
select test.ok(not (test.all_keys(:'ov'::jsonb) && array['comfort', 'closeness', 'band', 'route_consent', 'karma_balance', 'held',
               'lifetime_karma', 'handle', 'display_name', 'people', 'route', 'message']), 'no member data keys');
select test.ok(not (:'ov'::text ~* (:'member1' || '|' || :'hubby' || '|' || :'ia' || '|mona|member1|hub person')), 'no member ids, names or intro ids');
select test.eq((select count(*)::int from regexp_matches(:'ov'::text, '"balance"', 'g')), 1, 'the only balance is the org budget''s');
select test.eq((:'ov'::jsonb #>> '{budget,balance}')::int, (select balance from app.karma_accounts where owner_kind = 'organization' and owner_id = :'org'),
               'and it is the org account, not a member''s');
select test.eq(pg_temp.as_user(:'oowner', format('select api.org_admin_overview(%L)', :'org')) -> 'org' ->> 'my_role', 'owner', 'owner may view');
select pg_temp.fails(:'member1', format('select api.org_admin_overview(%L)', :'org'), 'forbidden');
select pg_temp.fails(:'stranger', format('select api.org_admin_overview(%L)', :'org'), 'forbidden');
select pg_temp.fails(:'oadmin', format('select api.org_admin_overview(%L)', :'org2'), 'forbidden');
select pg_temp.fails(:'oadmin', format('select api.org_admin_overview(%L)', gen_random_uuid()), 'forbidden');
-- An org with no policy and no account has a null budget.
insert into app.org_members (org_id, user_id, role, verified_via) values (:'org2', :'stranger', 'admin', 'admin');
select test.eq(pg_temp.as_user(:'stranger', format('select api.org_admin_overview(%L)', :'org2')) -> 'budget', 'null'::jsonb, 'no budget yet');
select test.eq(pg_temp.as_user(:'stranger', format('select api.org_admin_overview(%L)', :'org2')) -> 'policy', 'null'::jsonb, 'no policy yet');

\echo '-- org_members: org admins/owners only; public profiles plus role'
select pg_temp.as_user(:'oadmin', format('select api.org_members(%L)', :'org')) as om \gset
select test.eq((select array_agg(x ->> 'handle' || ':' || (x ->> 'role') order by x ->> 'handle') from jsonb_array_elements(:'om'::jsonb) x),
               array['member1:member', 'oadmin:admin', 'oowner:owner'], 'members with roles');
select test.ok(not test.leaks_ratings(:'om'::jsonb), 'no ratings or balances');
select test.eq(jsonb_array_length(pg_temp.as_user(:'oadmin', format('select api.org_members(%L, 1, 1)', :'org'))), 1, 'paged');
select pg_temp.fails(:'oadmin', format('select api.org_members(%L, 0)', :'org'), 'invalid_input');
select pg_temp.fails(:'member1', format('select api.org_members(%L)', :'org'), 'forbidden');
select pg_temp.fails(:'stranger', format('select api.org_members(%L)', :'org'), 'forbidden');
select test.ok(test.reconcile_ok(), 'reconcile ok');

\echo '-- isolation: every new RPC denies anon, no session and no profile'
create temp table m4_calls (sql text);
insert into m4_calls values
  ('select api.profile_complete_onboarding()'),
  ('select api.intro_history()'),
  ('select api.notifications_list()'),
  ('select api.notifications_unread_count()'),
  ('select api.notifications_mark_read()'),
  ('select api.community_join_requests(''' || :'guild' || ''')'),
  ('select api.community_join_decide(''' || :'guild' || ''', ''' || :'asker2' || ''', true)'),
  ('select api.org_list_mine()'),
  ('select api.org_admin_overview(''' || :'org' || ''')'),
  ('select api.org_members(''' || :'org' || ''')'),
  ('select api.org_policy_set(''' || :'org' || ''', ''{}'')'),
  ('select api.account_export()'),
  ('select api.account_delete(''oadmin'')');
grant select on m4_calls to anon, authenticated;
select test.eq((select count(*)::int from m4_calls), (select count(*)::int from pg_proc p where p.pronamespace = 'api'::regnamespace
                and p.proname in ('profile_complete_onboarding', 'intro_history', 'notifications_list', 'notifications_unread_count',
                                  'notifications_mark_read', 'community_join_requests', 'community_join_decide', 'org_list_mine',
                                  'org_admin_overview', 'org_members', 'org_policy_set', 'account_export', 'account_delete')), 'every new RPC listed');
select test.logout();
set role anon;
select test.expect_error(sql, 'permission denied') from m4_calls;
reset role;
set role authenticated;
select test.expect_error(sql, 'not_authenticated') from m4_calls;
reset role;
insert into auth.users (email, email_confirmed_at) values ('noprofile@example.test', now()) returning id as noprof \gset
select test.login(:'noprof');
set role authenticated;
select test.expect_error(sql, 'forbidden') from m4_calls;
reset role;
select test.eq((select count(*)::int from app.profiles where user_id = :'oadmin' and deleted_at is null), 1, 'nothing was deleted by the denied calls');
