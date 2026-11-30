-- Scenario for the NEW Broadcast link (run after qa_common.sql on a schema with migration 024 applied).
create table qa.checks (seq serial primary key, label text, ok boolean, detail text);
create function qa.chk(label text, ok boolean, detail text default null) returns void language sql as $$
  insert into qa.checks (label, ok, detail) values ($1, coalesce($2, false), $3) $$;
create function qa.j(label text) returns jsonb language sql stable as $$
  select (out)::jsonb from qa.log where qa.log.label = $1 order by seq desc limit 1 $$;

select qa.as(0);

-- ───────── 1. Creating a Broadcast link needs ABC V2 with a shared group ─────────
select qa.run('exp2 create', $q$select public.admin_save_experiment(null, 'Second community', 'd', 'i', 2, '["Member"]'::jsonb, 'active')$q$) is not null as ok;
select qa.keep('exp2', (select id::text from public.experiments where name = 'Second community'));
select qa.run('exp2 direct, ABC off', $q$select public.admin_create_experiment_seeds_v2(qa.tok('exp2')::uuid, 1, '', 'x', 'direct_broadcast')$q$) is not null as ok;
select qa.chk('Broadcast link refused when ABC is off', qa.j('exp2 direct, ABC off') ->> 'EXCEPTION' = 'abc_v2_required', qa.j('exp2 direct, ABC off')::text);
select qa.run('exp2 abc v1', $q$select public.admin_save_experiment_abc(qa.tok('exp2')::uuid, 'v1', 2, null, null, 'random')$q$) is not null as ok;
select qa.run('exp2 direct, ABC V1', $q$select public.admin_create_experiment_seeds_v2(qa.tok('exp2')::uuid, 1, '', 'x', 'direct_broadcast')$q$) is not null as ok;
select qa.chk('Broadcast link refused when ABC is V1', qa.j('exp2 direct, ABC V1') ->> 'EXCEPTION' = 'abc_v2_required');
select qa.run('exp2 personal still fine', $q$select public.admin_create_experiment_seeds_v2(qa.tok('exp2')::uuid, 1, 'Alex', 'x', 'personal')$q$) is not null as ok;
select qa.chk('other link types unaffected by that rule', qa.j('exp2 personal still fine') #>> '{0,token}' is not null);

-- ───────── 2. Creating one in the real experiment ─────────
select qa.keep('t_direct', (qa.run('create direct seed', $q$select public.admin_create_experiment_seeds_v2(qa.exp(), 1, 'Ryan Should Be Ignored', 'Dunster list', 'direct_broadcast')$q$)) #>> '{0,token}');
select qa.chk('Broadcast link created', qa.tok('t_direct') is not null);
select qa.chk('stored with the new kind and NO sender name',
  (select kind = 'seed_direct_broadcast' and sender_name is null and admin_note = 'Dunster list' from public.invitations where token = qa.tok('t_direct')));
select qa.run('admin seed list', $q$select (public.admin_experiment_detail(qa.exp()) -> 'seeds')$q$) is not null as ok;
select qa.chk('admin list shows it as reusable, always "created", with its kind',
  (select bool_and(s ->> 'kind' = 'seed_direct_broadcast' and (s ->> 'reusable')::boolean and s ->> 'status' = 'created')
   from jsonb_array_elements(qa.j('admin seed list')) s where s ->> 'note' = 'Dunster list'));
select qa.run('set sender on direct', format($q$select public.admin_set_seed_sender(%L, 'Ryan')$q$, (select id from public.invitations where token = qa.tok('t_direct'))));
select qa.chk('a sender name can never be added to a Broadcast link', qa.j('set sender on direct') ->> 'EXCEPTION' = 'invalid_value');
select qa.run('change kind on direct', format($q$select public.admin_update_seed(%L, 'Renamed label', 'personal')$q$, (select id from public.invitations where token = qa.tok('t_direct'))));
select qa.chk('its kind cannot be changed, but its label can',
  (select kind = 'seed_direct_broadcast' and admin_note = 'Renamed label' from public.invitations where token = qa.tok('t_direct')));

-- ───────── 3. People joining directly (the page skips the relationship questions) ─────────
select qa.join(10, qa.tok('t_direct'), 'Current Harvard student', false);
select qa.join(11, qa.tok('t_direct'), 'Harvard alumnus/alumna',   false);
select qa.join(12, qa.tok('t_direct'), 'Current Harvard student', false);
-- 13 is a visitor whose browser still runs older code: it asks the relationship questions anyway.
select qa.join(13, qa.tok('t_direct'), 'Current Harvard student', true);

select qa.chk('opening the link says it is reusable and skips relationship questions',
  qa.j('u10 open') ->> 'reusable' = 'true' and qa.j('u10 open') ->> 'skip_relationship' = 'true', qa.j('u10 open')::text);
select qa.chk('every person got their own private copy (4 copies)',
  (select count(*) = 4 from public.invitations where broadcast_parent = (select id from public.invitations where token = qa.tok('t_direct'))));
select qa.chk('the copies keep the Broadcast kind',
  (select bool_and(kind = 'seed_direct_broadcast') from public.invitations where broadcast_parent = (select id from public.invitations where token = qa.tok('t_direct'))));
select qa.chk('all four joined as participants', (select count(*) = 4 from public.participants p join public.invitations i on i.id = p.invitation_id where i.kind = 'seed_direct_broadcast'));
select qa.chk('older code is refused server-side: answer skipped', qa.j('u13 answer') ->> 'skipped' = 'true', qa.j('u13 answer')::text);
select qa.chk('older code is refused server-side: rating skipped', qa.j('u13 rate') ->> 'skipped' = 'true', qa.j('u13 rate')::text);
select qa.chk('NO relationship answers or ratings exist for any Broadcast joiner',
  (select count(*) = 0 from public.classifications c join public.invitations i on i.id = c.invitation_id where i.kind = 'seed_direct_broadcast')
  and (select count(*) = 0 from public.relationship_ratings r join public.invitations i on i.id = r.invitation_id where i.kind = 'seed_direct_broadcast'));

-- ───────── 4. The ABC questions ─────────
select qa.chk('ABC is offered', qa.j('u10 abc final') ->> 'eligible' = 'true' and qa.j('u10 abc final') ->> 'completed' = 'true', qa.j('u10 abc final')::text);
select qa.chk('introducer is a community member with no name',
  qa.j('u10 abc final') #>> '{intermediary,type}' = 'community_member' and qa.j('u10 abc final') #>> '{intermediary,name}' is null, (qa.j('u10 abc final') -> 'intermediary')::text);
select qa.chk('all three situations are asked', jsonb_typeof(qa.j('u10 abc final') -> 'questions' -> 'warm') = 'object'
  and jsonb_typeof(qa.j('u10 abc final') -> 'questions' -> 'university') = 'object' and jsonb_typeof(qa.j('u10 abc final') -> 'questions' -> 'shared_group') = 'object');
select qa.chk('third situation reads naturally for this community',
  qa.j('u10 abc final') #>> '{questions,warm,contact}' = 'Someone in the test group whom you personally know introduces you to Jane.',
  qa.j('u10 abc final') #>> '{questions,warm,contact}');
select qa.chk('same hypothetical person and same request in all three situations',
  qa.j('u10 abc final') ->> 'name' = 'Jane'
  and (qa.j('u10 abc final') #>> '{questions,warm,scenario}') = (qa.j('u10 abc final') #>> '{questions,shared_group,scenario}')
  and (qa.j('u10 abc final') #>> '{questions,warm,question}') = (qa.j('u10 abc final') #>> '{questions,university,question}')
  and (qa.j('u10 abc final') #>> '{questions,warm,question}') = (qa.j('u10 abc final') #>> '{questions,shared_group,question}'));
select qa.chk('stored distinguishably and with NO strength (blank, never zero)',
  (select count(*) = 4 and bool_and(link_kind = 'seed_direct_broadcast' and intermediary_type = 'community_member'
      and connection_strength is null and strength_source is null and knows_intermediary is null
      and intermediary_name is null and intermediary_participant_id is null and warm_eligible and warm is not null)
   from public.abc_v2_responses where link_kind = 'seed_direct_broadcast'));

-- ───────── 5. Two invitations, then back to the original survey ─────────
select qa.invite_two(10, 't_dref');
select qa.chk('their invitation links are ordinary (kind standard)',
  (select count(*) = 2 and bool_and(kind = 'standard') from public.invitations where sender_id = (select id from public.participants where user_id = qa.uid(10))));
select qa.chk('sending two links completes them (counts toward karma like anyone)',
  (select reveal_level = 2 from public.participants where user_id = qa.uid(10)));
select qa.join(20, qa.tok('t_dref1'), 'Current Harvard student', true);
select qa.chk('the person they invite gets the ORIGINAL flow (no skip)', qa.j('u20 open') ->> 'skip_relationship' is null, qa.j('u20 open')::text);
select qa.chk('and is asked the relationship questions about their inviter',
  (select count(*) = 1 from public.classifications c join public.invitations i on i.id = c.invitation_id where i.sender_id is not null and c.direction = 'inbound' and i.token = qa.tok('t_dref1'))
  and (select count(*) = 1 from public.relationship_ratings r join public.invitations i on i.id = r.invitation_id where i.token = qa.tok('t_dref1') and r.direction = 'inbound'));
select qa.chk('their ABC names the inviter and carries a strength',
  qa.j('u20 abc final') #>> '{intermediary,type}' = 'inviter' and (select connection_strength is not null from public.abc_v2_responses where participant_id = (select id from public.participants where user_id = qa.uid(20))),
  (qa.j('u20 abc final') -> 'intermediary')::text);
select qa.invite_two(20, 't_dref2');

-- ───────── 6. Analytics ─────────
select qa.as(0);
select qa.run('stats after', $q$select public.admin_abc_v2_stats(qa.exp(), null)$q$) is not null as ok;
select qa.chk('Broadcast is its own row in by_link',
  (select (x ->> 'n')::int = 4 from jsonb_array_elements(qa.j('stats after') -> 'by_link') x where x ->> 'link' = 'direct_broadcast'), (qa.j('stats after') -> 'by_link')::text);
select qa.chk('and has its own block', (qa.j('stats after') #>> '{direct_broadcast,started}')::int = 4 and (qa.j('stats after') #>> '{direct_broadcast,completed}')::int = 4);
select qa.chk('strength bands leave Broadcast joiners out entirely (not even as "unrated")',
  (select coalesce(sum((x ->> 'n')::int), 0) from jsonb_array_elements(qa.j('stats after') -> 'by_strength') x)
  = (qa.j('stats after') #>> '{participation,started}')::int, (qa.j('stats after') -> 'by_strength')::text);
select qa.chk('original participation numbers exclude Broadcast joiners (6 = the existing flows)',
  (qa.j('stats after') #>> '{participation,started}')::int = (select count(*) from public.abc_v2_responses where coalesce(link_kind, '') <> 'seed_direct_broadcast'));
select qa.run('export abc_v2', $q$select public.admin_export('abc_v2')$q$) is not null as ok;
select qa.chk('export keeps them distinguishable', qa.j('export abc_v2')::text like '%seed_direct_broadcast%' and qa.j('export abc_v2')::text like '%community_member%');
select qa.chk('relationship-strength data has nothing from Broadcast joiners (counts unchanged: only the referral answers added)',
  (select count(*) from public.classifications) = (select count(*) from public.classifications c join public.invitations i on i.id = c.invitation_id where i.kind <> 'seed_direct_broadcast'));
select qa.run('launch analytics after', $q$select public.admin_launch_analytics(qa.exp())$q$) is not null as ok;
select qa.chk('launch numbers list the new kind', (qa.j('launch analytics after') -> 'by_kind')::text like '%seed_direct_broadcast%', (qa.j('launch analytics after') -> 'by_kind')::text);
select qa.run('leaderboard after', $q$select jsonb_agg(to_jsonb(l)) from public.pipeline_challenge_leaderboard() l$q$) is not null as ok;

-- ───────── 7. Same community, same karma ─────────
select qa.chk('Broadcast joiners are in the same experiment as everyone else',
  (select count(distinct experiment_id) = 1 from public.participants where user_id in (qa.uid(1), qa.uid(10), qa.uid(11), qa.uid(20))));
