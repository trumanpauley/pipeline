-- Test harness + scenario for the EXISTING link kinds. Run on a schema before and after migration 024:
-- the normalised output must be identical. (Scratch databases only.)
select setseed(0.42);
drop schema if exists qa cascade;
create schema qa;
create table qa.log (seq serial primary key, label text, out text);
create table qa.vars (k text primary key, v text);

create function qa.norm(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace($1,
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<uuid>', 'g'),
    '"token": ?"[^"]*"', '"token": "<tok>"', 'g'),
    '\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:\d{2})?|Z)?', '<ts>', 'g')
$$;
create function qa.uid(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function qa.as(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', qa.uid(n)::text, false);
  -- a normal browser on its own network address (otherwise the server treats the call as a link-preview bot)
  perform set_config('request.headers', json_build_object('user-agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
    'x-forwarded-for', '10.1.' || (n / 200) || '.' || (n % 200 + 1))::text, false);
end $$;
create function qa.nm(n int) returns text language sql immutable as $$
  select (array['Ava','Ben','Cora','Dan','Eve','Finn','Gia','Hal','Ivy','Jon','Kai','Lia','Max','Nia','Oli','Pia','Quin','Rae','Sam','Tia',
                'Uma','Vic','Wes','Xia','Yan','Zed','Abe','Bea','Cal','Dee'])[(n - 1) % 30 + 1] $$;
create function qa.exp() returns uuid language sql stable as $$ select id from public.experiments order by created_at limit 1 $$;
create function qa.keep(k text, v text) returns void language sql as $$
  insert into qa.vars values ($1, $2) on conflict (k) do update set v = excluded.v $$;
create function qa.tok(k text) returns text language sql stable as $$ select v from qa.vars where k = $1 $$;

-- Runs one statement that yields a single jsonb value; logs it (normalised); never aborts the script.
create function qa.run(label text, q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  begin
    execute q into r;
  exception when others then
    r := jsonb_build_object('EXCEPTION', sqlerrm);
  end;
  insert into qa.log (label, out) values (label, qa.norm(coalesce(r::text, 'null')));
  return r;
end $$;

-- A valid answer for whatever relationship question method an invitation was assigned.
create function qa.valid_value(method text) returns text language sql stable as $$
  select (public.px_setting('method_options') -> method) ->> 0 $$;

-- One person going through a link like the real pages do. ask=false mimics the page skipping the
-- relationship questions (Broadcast links); ask=true is the original flow.
create function qa.join(n int, tok text, category text, ask boolean) returns void language plpgsql as $$
declare o jsonb; m text; st jsonb; ab jsonb; q text;
begin
  perform qa.as(n);
  o := qa.run('u' || n || ' open', format('select public.open_invitation(%L, %L)', tok, 'dev' || n));
  m := o ->> 'method';
  if ask then
    if m is not null then
      perform qa.run('u' || n || ' answer', format('select public.answer_invitation(%L, %L, 1200)', tok, qa.valid_value(m)));
    end if;
    perform qa.run('u' || n || ' rate', format('select public.rate_relationship(%L, 3, 4)', tok));
  end if;
  perform qa.run('u' || n || ' accept', format('select public.accept_invitation(%L, %L, true, false, %L, %L, true)', tok, qa.nm(n) || ' T.', 'dev' || n, category));
  st := qa.run('u' || n || ' state', 'select public.get_my_state()');
  ab := qa.run('u' || n || ' abc', 'select public.get_abc_v2()');
  if ab ->> 'needs_classification' = 'true' then
    perform qa.run('u' || n || ' set group', $q$select public.set_abc_v2_group('student')$q$);
    ab := qa.run('u' || n || ' abc after group', 'select public.get_abc_v2()');
  end if;
  if (ab ->> 'eligible')::boolean is true then
    foreach q in array array['university', 'shared_group', 'warm'] loop
      perform qa.run('u' || n || ' answer ' || q, format('select public.answer_abc_v2(%L, 4)', q));
    end loop;
    perform qa.run('u' || n || ' abc final', 'select public.get_abc_v2()');
  end if;
end $$;

-- Sends two invitation links as participant n; remembers their tokens as <prefix>1 and <prefix>2.
create function qa.invite_two(n int, prefix text) returns void language plpgsql as $$
declare st jsonb; m text; r jsonb; i int;
begin
  perform qa.as(n);
  select (x ->> 'method') into m from (select public.get_my_state() -> 'participant' as x) s;
  for i in 1..2 loop
    r := qa.run('u' || n || ' create invitation ' || i,
      format('select public.create_invitation(%L, %L, 900)', qa.valid_value(m), (array['Zoe Z.','Yuri Y.'])[i]));
    perform qa.keep(prefix || i, r ->> 'token');
    perform qa.run('u' || n || ' share ' || i, format('select public.mark_invitation_shared(%L, %L)', r ->> 'id', 'share'));
  end loop;
end $$;

-- People: 0 = admin, 1..30 anonymous participants.
insert into auth.users (id, email) select qa.uid(0), 'admin@test.local';
insert into auth.users (id, is_anonymous) select qa.uid(g), true from generate_series(1, 30) g;
insert into public.admins (email) values ('admin@test.local');

-- ───────── Setup (admin) ─────────
select qa.as(0);
select qa.run('abc v2 on', $q$select public.admin_save_experiment_abc(qa.exp(), 'v2', 2, null, 'in the test group', 'jane')$q$) is not null as ok;
select qa.keep('t_personal',   (qa.run('create personal seed',   $q$select public.admin_create_experiment_seeds_v2(qa.exp(), 1, 'Alex', 'Label P', 'personal')$q$))   #>> '{0,token}');
select qa.keep('t_gc_named',   (qa.run('create group chat named', $q$select public.admin_create_experiment_seeds_v2(qa.exp(), 1, 'Ryan', 'Label GC', 'broadcast')$q$))  #>> '{0,token}');
select qa.keep('t_gc_unnamed', (qa.run('create group chat unnamed', $q$select public.admin_create_experiment_seeds_v2(qa.exp(), 1, '', 'Label GC2', 'broadcast')$q$))  #>> '{0,token}');

-- ───────── Existing flows ─────────
select qa.join(1, qa.tok('t_personal'),   'Current Harvard student', true);
select qa.join(2, qa.tok('t_gc_named'),   'Current Harvard student', true);
select qa.join(3, qa.tok('t_gc_named'),   'Harvard alumnus/alumna', true);
select qa.join(4, qa.tok('t_gc_unnamed'), 'Current Harvard student', true);
select qa.invite_two(1, 't_ref_a');
select qa.join(5, qa.tok('t_ref_a1'), 'Current Harvard student', true);
select qa.invite_two(2, 't_ref_b');
select qa.join(6, qa.tok('t_ref_b1'), 'Harvard alumnus/alumna', true);
-- a revisit of a used personal link, and an unknown link
select qa.as(7);
select qa.run('used link', format('select public.open_invitation(%L, %L)', qa.tok('t_personal'), 'dev')) is not null as ok;
select qa.run('unknown link', $q$select public.open_invitation('does-not-exist', 'dev')$q$) is not null as ok;

-- ───────── What the admin sees ─────────
select qa.as(0);
select qa.run('admin experiment detail', $q$select public.admin_experiment_detail(qa.exp()) - 'participants'$q$) is not null as ok;
select qa.run('admin launch analytics',  $q$select public.admin_launch_analytics(qa.exp())$q$) is not null as ok;
select qa.run('admin abc v2 stats',      $q$select public.admin_abc_v2_stats(qa.exp(), null)$q$) is not null as ok;
select qa.run('admin abc v1 stats',      $q$select public.admin_abc_stats(qa.exp(), null)$q$) is not null as ok;
select qa.run('admin overview',          $q$select public.admin_overview()$q$) is not null as ok;
select qa.run('admin method stats',      $q$select public.admin_method_stats()$q$) is not null as ok;
select qa.run('admin export abc_v2',     $q$select public.admin_export('abc_v2')$q$) is not null as ok;
select qa.run('admin export classifications', $q$select public.admin_export('classifications')$q$) is not null as ok;
select qa.run('challenge leaderboard',   $q$select jsonb_agg(to_jsonb(l)) from public.pipeline_challenge_leaderboard() l$q$) is not null as ok;
select qa.run('row counts', $q$select jsonb_build_object(
  'participants', (select count(*) from public.participants), 'invitations', (select count(*) from public.invitations),
  'classifications', (select count(*) from public.classifications), 'ratings', (select count(*) from public.relationship_ratings),
  'abc_v2', (select count(*) from public.abc_v2_responses))$q$) is not null as ok;
