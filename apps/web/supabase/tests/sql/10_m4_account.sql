-- Milestone 4 (contract §7): account_export and account_delete.
-- Export: own data only, never other people's ratings of the caller; rate limited.
-- Delete: open intros refunded/closed, every app text column scrubbed of the
-- user's name, handle, email and headline, routes no longer pass through the
-- user, ledger still reconciles, the old session is dead, no resurrection.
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
create function pg_temp.fails(p_user uuid, p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  perform test.login(p_user);
  set local role authenticated;
  perform test.expect_error(p_sql, p_pattern);
  reset role;
end $$;
create function pg_temp.request(p_req uuid, p_target uuid, p_path text, p_key text, p_msg text) returns uuid language sql as $$
  select (pg_temp.as_user(p_req, format('select api.intro_request(%L, %L, %L, %L, null, %L)', p_target,
            test.route_id(pg_temp.as_user(p_req, format('select api.routes_find(%L)', p_target)), p_path),
            p_msg, 'personal', p_key)) ->> 'id')::uuid $$;
-- Every (table.column) in schema app whose text form contains one of p_needles
-- (case-insensitive). Covers text, varchar, citext, jsonb and text[] columns.
create function pg_temp.text_hits(p_needles text[]) returns text[] language plpgsql as $$
declare
  c record;
  n text;
  v_hit boolean;
  v_out text[] := '{}';
begin
  for c in
    select col.table_name, col.column_name
    from information_schema.columns col
    join information_schema.tables t on t.table_schema = col.table_schema and t.table_name = col.table_name
    where col.table_schema = 'app' and t.table_type = 'BASE TABLE'
      and (col.data_type in ('text', 'character varying', 'jsonb', 'json')
           or col.udt_name in ('citext', '_text', '_citext', '_varchar'))
  loop
    foreach n in array p_needles loop
      execute format('select exists (select 1 from app.%I where %I::text ilike %L)',
                     c.table_name, c.column_name, '%' || n || '%') into v_hit;
      if v_hit then v_out := v_out || (c.table_name || '.' || c.column_name || ':' || n); end if;
    end loop;
  end loop;
  return v_out;
end $$;
create function pg_temp.route_people(p_viewer uuid, p_target uuid) returns uuid[] language sql as $$
  select coalesce(array_agg((p ->> 'id')::uuid), '{}')
  from jsonb_array_elements(pg_temp.as_user(p_viewer, format('select api.routes_find(%L)', p_target))) r,
       jsonb_array_elements(r -> 'people') p $$;

\echo '-- setup: Ysolde (the user who will delete) in the middle of several intros'
select test.user('ysolde-mx', 'network', 'Ysolde Marchetti') as z \gset
update app.profiles set headline = 'Cartographer of Halvorsen Fjords' where user_id = :'z';
select test.user('aria') as a \gset
select test.user('bram') as b \gset
select test.user('cato') as c \gset
select test.user('tess') as t \gset
select test.user('tova') as t2 \gset
select test.user('ops2') as ops \gset
insert into app.staff (user_id, role) values (:'ops', 'support');
select test.org('Northbay Analytics', 'enterprise') as org \gset
select test.community('Northbay Mappers', :'org') as comm \gset
select test.join(:'comm', :'z');
select test.join(:'comm', :'a');
select test.org_join(:'org', :'z');
insert into app.profile_private (user_id, settings) values (:'z', '{"note": "Ysolde Marchetti prefers mornings"}')
on conflict (user_id) do update set settings = excluded.settings;
-- Edges. c -> z is incoming only: c's private rating of Ysolde (comfort 61).
select test.edge(:'a', :'z', 85, 4);
select test.edge(:'z', :'t', 80, 4, 'community');
select test.edge(:'c', :'z', 61, 2);
select test.edge(:'z', :'b', 80, 4);
select test.edge(:'b', :'t', 80, 4);
select test.edge(:'b', :'t2', 80, 4);
select test.edge(:'a', :'b', 70, 3);
select test.edge(:'b', :'z', 75, 3);
select test.edge(:'t', :'z', 72, 3);
select app.grant_karma(:'a', 200, 'test:top-up');
select app.grant_karma(:'c', 200, 'test:top-up');
select app.grant_karma(:'z', 200, 'test:top-up');
select pg_temp.as_user(:'z', format('select api.relationship_set_consent(%L, %L)', :'t', 'network'));

-- I3: c -> z -> t completes; z forwards with a note naming themself; c disputes naming Ysolde.
select pg_temp.request(:'c', :'t', 'ysolde-mx', 'i3', 'Hi Tess, Ysolde Marchetti suggested I reach out.') as i3 \gset
select pg_temp.as_user(:'z', format('select api.intro_forward(%L, %L)', :'i3', 'Ysolde here: Cato is great.'));
select pg_temp.as_user(:'t', format('select api.intro_accept(%L)', :'i3'));
select pg_temp.as_user(:'t', format('select api.intro_confirm(%L, %L)', :'i3', 'k-i3'));
select pg_temp.as_user(:'c', format('select api.intro_dispute(%L, %L)', :'i3', 'Ysolde Marchetti (ysolde-mx) never actually replied.')) ->> 'dispute_id' as disp3 \gset
-- I4: z -> b -> t2 completes, then z disputes it (withdrawn on deletion).
select pg_temp.request(:'z', :'t2', 'bram', 'i4', 'Hello from the Halvorsen Fjords mapping team.') as i4 \gset
select pg_temp.as_user(:'b', format('select api.intro_forward(%L)', :'i4'));
select pg_temp.as_user(:'t2', format('select api.intro_accept(%L)', :'i4'));
select pg_temp.as_user(:'t2', format('select api.intro_confirm(%L, %L)', :'i4', 'k-i4'));
select pg_temp.as_user(:'z', format('select api.intro_dispute(%L, %L)', :'i4', 'Bram never contacted Tova, signed Ysolde Marchetti')) ->> 'dispute_id' as disp4 \gset
-- I1: a -> z -> t, open with z holding it; message names Ysolde.
select pg_temp.request(:'a', :'t', 'ysolde-mx', 'i1', 'Ysolde, could you introduce me to Tess?') as i1 \gset
-- I2: z -> b -> t, z's own open request.
select pg_temp.request(:'z', :'t', 'bram', 'i2', 'Tess, Ysolde Marchetti here, via Bram.') as i2 \gset
select test.eq((select status from app.intro_requests where id = :'i1'), 'pending', 'I1 open, held by Ysolde');
select test.eq((select status from app.intro_requests where id = :'i2'), 'pending', 'I2 open (Ysolde requests)');
select test.eq((select status from app.intro_requests where id = :'i3'), 'disputed', 'I3 disputed by Cato');
select test.eq((select status from app.intro_requests where id = :'i4'), 'disputed', 'I4 disputed by Ysolde');
select test.ok(:'z' = any (pg_temp.route_people(:'a', :'t')), 'before: Aria routes to Tess through Ysolde');
select test.ok((select count(*) from app.notifications where user_id = :'z') > 0, 'Ysolde has notifications');
select test.ok((select lifetime_earned from app.karma_accounts where owner_kind = 'user' and owner_id = :'z') > 0, 'Ysolde earned karma (I3)');

\echo '-- account_export: own data only, never incoming ratings'
select pg_temp.as_user(:'z', 'select api.account_export()') as ex \gset
select test.ok(:'ex'::jsonb ?& array['generated_at', 'profile', 'account', 'private', 'communities', 'organizations',
                                     'relationships', 'consent_history', 'intros', 'disputes_opened', 'karma',
                                     'notifications', 'staff_role'], 'export has every section');
select test.eq(:'ex'::jsonb #>> '{profile,handle}', 'ysolde-mx', 'own profile');
select test.eq(:'ex'::jsonb #>> '{account,email}', 'ysolde-mx@example.test', 'own account email');
select test.ok(:'ex'::jsonb #>> '{private,settings,note}' ~ 'mornings', 'own private settings');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'communities'), 1, 'own membership');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'organizations'), 1, 'own org membership');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'relationships'),
               (select count(*)::int from app.relationship_edges where rater_id = :'z'), 'only own outgoing ratings');
select test.ok(not exists (select 1 from jsonb_array_elements(:'ex'::jsonb -> 'relationships') r
                           where (r #>> '{person,id}')::uuid in (:'c', :'a')), 'incoming-only raters (Cato, Aria) absent');
select test.ok(not exists (select 1 from jsonb_array_elements(:'ex'::jsonb -> 'relationships') r
                           where (r ->> 'comfort')::int in (61, 85, 75, 72)), 'no incoming comfort value anywhere');
select test.ok(not (:'ex'::text ~ '"comfort": 61'), 'Cato''s rating of Ysolde is not in the export');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'consent_history'), 1, 'own consent history');
select test.ok((select bool_and(i ->> 'id' in (:'i1', :'i2', :'i3', :'i4')) from jsonb_array_elements(:'ex'::jsonb -> 'intros') i), 'own intros only');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'intros'), 4, 'all four intros reached');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'disputes_opened'), 1, 'only disputes Ysolde opened');
select test.ok(not (:'ex'::text ~* 'never actually replied'), 'Cato''s dispute reason is not exported');
select test.ok(:'ex'::jsonb #> '{karma,summary}' ? 'lifetime_earned', 'karma summary');
select test.ok(not (:'ex'::jsonb #> '{karma,summary}' ? 'recent'), 'entries replace recent');
select test.eq((select sum((e ->> 'amount')::int)::int from jsonb_array_elements(:'ex'::jsonb #> '{karma,entries}') e
                where e ->> 'account' = 'personal'), test.balance(:'z'), 'entries sum to the balance');
select test.eq(jsonb_array_length(:'ex'::jsonb -> 'notifications'),
               (select count(*)::int from app.notifications where user_id = :'z'), 'own notifications');
select test.ok(:'ex'::jsonb -> 'staff_role' = 'null'::jsonb, 'no staff role');
select test.ok(not ((:'ex'::jsonb - 'intros')::text ~ :'c'), 'Cato appears only as the requester of an intro Ysolde handled');
select pg_temp.as_user(:'a', 'select api.account_export()') as exa \gset
select test.ok(not (:'exa'::text ~* '(ysolde-mx@|mornings|"comfort": 61)'), 'Aria''s export holds none of Ysolde''s private data');
select test.ok(not exists (select 1 from jsonb_array_elements(:'exa'::jsonb -> 'relationships') r
                           where (r ->> 'comfort')::int = 85 and (r #>> '{person,id}')::uuid <> :'z'), 'Aria sees own ratings');
\echo '-- export rate limit (5 per day by default)'
select pg_temp.as_user(:'z', 'select api.account_export()');
select pg_temp.as_user(:'z', 'select api.account_export()');
select pg_temp.as_user(:'z', 'select api.account_export()');
select pg_temp.as_user(:'z', 'select api.account_export()');
select pg_temp.fails(:'z', 'select api.account_export()', 'rate_limited');
select pg_temp.fails(:'z', 'select app.account_erase(auth.uid())', 'permission denied');
select test.logout();
set role anon;
select test.expect_error('select api.account_export()', 'permission denied');
reset role;

\echo '-- account_delete: confirmation'
select pg_temp.fails(:'z', 'select api.account_delete(null)', 'invalid_input');
select pg_temp.fails(:'z', 'select api.account_delete(''aria'')', 'invalid_input');
select test.eq((select deleted_at from app.profiles where user_id = :'z'), null::timestamptz, 'nothing deleted yet');
select test.balance(:'a') as a_bal \gset
select test.balance(:'c') as c_bal \gset
select test.balance(:'z') as z_bal \gset
select (select count(*) from app.notifications where user_id = :'a' and kind = 'intro_closed') as a_closed0 \gset

\echo '-- account_delete: erase'
select pg_temp.as_user(:'z', 'select api.account_delete(''  Ysolde-MX '')') as del \gset
select test.eq(:'del'::jsonb, '{"deleted": true}'::jsonb, 'returns {deleted: true}');
select test.ok(not exists (select 1 from auth.users where id = :'z'), 'auth user removed (local superuser owner)');
select test.eq((select detail from app.audit_log where action = 'auth_user_deleted' and target_id = :'z'), '{"deleted": true}'::jsonb, 'auth delete audited');
select test.ok((select deleted_at is not null and display_name = 'Deleted account' and handle ~ '^deleted-[0-9a-f]{16}$'
                       and headline is null and discoverable = 'private'
                from app.profiles where user_id = :'z'), 'profile is a tombstone');

\echo '-- open intros: own request cancelled, others closed, all refunded'
select test.eq((select status from app.intro_requests where id = :'i1'), 'closed', 'I1 (Ysolde intermediary) closed');
select test.eq((select status from app.intro_requests where id = :'i2'), 'cancelled', 'I2 (Ysolde requester) cancelled');
select test.eq((select count(*)::int from app.karma_txns where intro_id = :'i1' and kind = 'refund'), 1, 'I1 refunded once');
select test.eq((select count(*)::int from app.karma_txns where intro_id = :'i2' and kind = 'refund'), 1, 'I2 refunded once');
select test.eq(test.balance(:'a'), :'a_bal'::int + (select price from app.intro_requests where id = :'i1'), 'Aria got the hold back');
select test.eq((select count(*)::int from app.notifications where user_id = :'a' and kind = 'intro_closed'), :'a_closed0'::int + 1, 'Aria told the request could not go ahead');
select test.ok((select body ~ 'refunded' and body !~* '(ysolde|deleted|marchetti)' from app.notifications
                where user_id = :'a' and kind = 'intro_closed' and intro_id = :'i1'), 'the notice does not say who or why');
select test.eq((pg_temp.as_user(:'a', format('select api.intro_history()')) -> 0 ->> 'status'), 'closed', 'Aria sees status closed');
select test.eq((select status from app.intro_disputes where id = :'disp4'), 'rejected', 'Ysolde''s dispute withdrawn');
select test.eq((select status from app.intro_requests where id = :'i4'), 'completed', 'I4 back to completed');
select test.eq((select status from app.intro_disputes where id = :'disp3'), 'open', 'Cato''s dispute stays open for staff');
select test.eq((select status from app.intro_requests where id = :'i3'), 'disputed', 'I3 still disputed');
select test.eq(test.balance(:'c'), :'c_bal'::int, 'Cato''s escrow untouched while disputed');

\echo '-- personal data gone'
select test.eq((select count(*)::int from app.relationship_edges where rater_id = :'z' or ratee_id = :'z'), 0, 'edges both ways deleted');
select test.eq((select count(*)::int from app.relationship_consent_log where rater_id = :'z' or ratee_id = :'z'), 0, 'consent history deleted');
select test.eq((select count(*)::int from app.community_members where user_id = :'z'), 0, 'memberships deleted');
select test.eq((select count(*)::int from app.org_members where user_id = :'z'), 0, 'org memberships deleted');
select test.eq((select count(*)::int from app.notifications where user_id = :'z'), 0, 'notifications deleted');
select test.eq((select count(*)::int from app.profile_private where user_id = :'z'), 0, 'private profile deleted');
select test.eq((select count(*)::int from app.rate_limits where user_id = :'z'), 0, 'rate limits deleted');
select test.eq((select count(*)::int from app.intermediary_stats where user_id = :'z'), 0, 'helpfulness stats deleted');
select test.eq((select count(*)::int from app.pair_history where a = :'z' or b = :'z'), 0, 'pair history deleted');
select test.eq((select message from app.intro_requests where id = :'i2'), 'Message removed', 'own message removed');
select test.ok((select message !~* 'ysolde' and message ~ 'introduce me to Tess' from app.intro_requests where id = :'i1'), 'others'' messages redacted, not removed');
select test.ok(not exists (select 1 from app.intro_events where intro_id = :'i3' and detail ? 'note'
                           and actor_id = :'z'), 'own forward note removed');

\echo '-- full scan: no app text/jsonb/text[] column contains the user''s strings'
select test.eq(pg_temp.text_hits(array['Ysolde', 'Marchetti', 'ysolde-mx', 'ysolde-mx@example.test', 'Halvorsen Fjords',
                                       'Cartographer of Halvorsen']), '{}'::text[], 'no name, handle, email or headline anywhere');
select test.ok(array_length(pg_temp.text_hits(array['Tess', 'Bram']), 1) > 0, 'the scan does find other users'' strings (scan works)');

\echo '-- ledger'
select test.eq(test.balance(:'z'), 0, 'balance forfeited');
select test.eq((select count(*)::int from app.karma_txns where kind = 'forfeit' and idempotency_key = 'forfeit:' || :'z'), 1, 'one forfeit txn');
select test.ok((select (detail ->> 'karma_forfeited')::int > 0 and (detail ->> 'intros_closed')::int = 1
                       and (detail ->> 'intros_cancelled')::int = 1 and (detail ->> 'disputes_withdrawn')::int = 1
                       and not (detail::text ~* 'ysolde')
                from app.audit_log where action = 'account_deleted' and target_id = :'z'), 'deletion audited with counts only');
select test.ok(test.reconcile_ok(), 'reconcile holds after deletion');
select test.eq((select count(*)::int from app.karma_accounts where owner_id = :'z' and balance <> 0), 0, 'no balance or debt left on the user');
select test.ok((select lifetime_earned from app.karma_accounts where owner_kind = 'user' and owner_id = :'z') > 0, 'history (lifetime) kept on the tombstone');

\echo '-- routes no longer pass through the user'
select test.ok(not (:'z' = any (pg_temp.route_people(:'a', :'t'))), 'Aria -> Tess avoids Ysolde');
select test.ok(not (:'z' = any (pg_temp.route_people(:'c', :'t'))), 'Cato -> Tess avoids Ysolde');
select test.ok(not (:'z' = any (pg_temp.route_people(:'b', :'t'))), 'Bram -> Tess avoids Ysolde');
select pg_temp.fails(:'a', format('select api.routes_find(%L)', :'z'), 'not_found');
select test.eq(jsonb_array_length(pg_temp.as_user(:'a', 'select api.people_search(''ysolde'')')), 0, 'not searchable by old name');
select test.eq(jsonb_array_length(pg_temp.as_user(:'a', 'select api.people_search(''deleted'')')), 0, 'tombstone not searchable');
select pg_temp.fails(:'a', 'select api.profile_get(''ysolde-mx'')', 'not_found');
select pg_temp.fails(:'a', format('select api.intro_request(%L, %L, %L, %L, null, %L)', :'z', 'x', 'hi', 'personal', 'to-dead'), '(consent_required|not_found|invalid)');
select pg_temp.fails(:'a', format('select api.relationship_set(%L, 70, 3)', :'z'), '(not_found|forbidden)');

\echo '-- the deleted session is dead'
select pg_temp.fails(:'z', 'select api.profile_me()', 'not_authenticated');
select pg_temp.fails(:'z', 'select api.routes_find(gen_random_uuid())', 'not_authenticated');
select pg_temp.fails(:'z', 'select api.account_export()', 'not_authenticated');
select pg_temp.fails(:'z', 'select api.karma_summary()', 'not_authenticated');
select pg_temp.fails(:'z', 'select api.profile_upsert(''ysolde-mx'', ''Ysolde'', null, ''network'')', 'not_authenticated');
select pg_temp.fails(:'z', 'select api.account_delete(''ysolde-mx'')', 'not_authenticated');
select test.eq((select count(*)::int from app.profiles where handle = 'ysolde-mx'), 0, 'handle not resurrected');

\echo '-- erasure when the auth row cannot be deleted: profile tombstoned, session forbidden, no resurrection'
select test.user('wren-ql', 'network', 'Wren Quillfeather') as w \gset
select test.edge(:'a', :'w', 70, 3);
select app.account_erase(:'w') as er \gset
select test.eq((:'er'::jsonb ->> 'erased')::boolean, true, 'erased');
select test.eq((app.account_erase(:'w') ->> 'erased')::boolean, false, 'erase is idempotent');
select pg_temp.fails(:'w', 'select api.profile_me()', 'forbidden');
select pg_temp.fails(:'w', 'select api.routes_find(gen_random_uuid())', 'forbidden');
select pg_temp.fails(:'w', 'select api.profile_upsert(''wren-ql'', ''Wren'', null, ''network'')', 'forbidden');
select pg_temp.fails(:'w', 'select api.profile_upsert(''wren-two'', ''Wren'', null, ''network'')', 'forbidden');
select pg_temp.fails(:'a', 'select api.profile_upsert(''deleted-0123456789abcdef'', ''Aria'', null, ''network'')', 'invalid_input');
select test.eq(pg_temp.text_hits(array['Wren', 'Quillfeather', 'wren-ql']), '{}'::text[], 'Wren scrubbed everywhere');

\echo '-- a direct delete of auth.users (dashboard/admin API) erases through the trigger'
select test.user('vale-pk', 'network', 'Valentin Pekkarinen') as v \gset
select test.edge(:'v', :'a', 80, 4);
select test.edge(:'a', :'v', 80, 4);
select test.join(:'comm', :'v');
select app.grant_karma(:'v', 40, 'test:top-up');
delete from auth.users where id = :'v';
select test.ok((select deleted_at is not null from app.profiles where user_id = :'v'), 'trigger tombstoned the profile');
select test.eq((select count(*)::int from app.relationship_edges where rater_id = :'v' or ratee_id = :'v'), 0, 'trigger deleted edges');
select test.eq(test.balance(:'v'), 0, 'trigger forfeited the balance');
select test.eq(pg_temp.text_hits(array['Valentin', 'Pekkarinen', 'vale-pk']), '{}'::text[], 'Valentin scrubbed everywhere');
select test.ok(test.reconcile_ok(), 'reconcile holds');
