-- Pipeline V1 — 0011 milestone 4 accounts: export and deletion
-- (docs/V1_API_CONTRACT.md §7, account_export / account_delete).
--
-- Deletion (app.account_erase, called by api.account_delete and by a BEFORE
-- DELETE trigger on auth.users so a dashboard/admin delete erases too):
--   1. advisory lock on the user (serialises with app.intro_create), then every
--      open or disputed intro the user takes part in, locked FOR UPDATE in id
--      order (the same "intro row first, then accounts" order as transitions);
--   2. the user's own open requests -> 'cancelled' with a refund (silent);
--      open intros where the user is an intermediary or the target -> 'closed'
--      with a refund to the funding account and an intro_closed notice to the
--      requester; disputes the user opened are withdrawn;
--   3. free text that names the user (display name and each word of it,
--      handle, headline, email)
--      is redacted from intro messages, intro events, disputes, txn reasons and
--      audit details of the user's intros; the user's own messages and notes
--      are removed;
--   4. deletes relationship edges from AND to the user, consent history,
--      community and org memberships, notifications, private profile data,
--      rate limits, staff role, pair history and helpfulness stats;
--   5. the balance is forfeited to the system account and any debt written off
--      (one 'forfeit' txn, audited);
--   6. the profile becomes a tombstone (handle 'deleted-<random>', name
--      'Deleted account', no headline/photo, private, deleted_at) so ledger and
--      intro rows stay valid;
--   7. one audit row without personal data.
-- api.account_delete then deletes the auth.users row (last). If the function
-- owner may not delete from auth.users (see README), the erasure still commits
-- and the auth user must be removed by an Edge Function using the service role.
--
-- Sessions: app.require_user now also requires the auth.users row to exist, and
-- app.require_profile a live (not deleted) profile, so a deleted user's still
-- valid JWT gets not_authenticated / forbidden everywhere.

begin;

-- ---------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------
create or replace function app.require_user()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)
     or not exists (select 1 from auth.users u where u.id = v_uid) then
    perform app.fail('not_authenticated');
  end if;
  return v_uid;
end $$;

create or replace function app.require_profile()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
begin
  if not exists (select 1 from app.profiles p where p.user_id = v_uid and p.deleted_at is null) then
    perform app.fail('forbidden', 'complete onboarding (profile_upsert) first');
  end if;
  return v_uid;
end $$;

create or replace function api.profile_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
begin
  if exists (select 1 from app.profiles p where p.user_id = v_uid and p.deleted_at is not null) then
    perform app.fail('forbidden', 'account deleted');
  end if;
  if not exists (select 1 from app.profiles p where p.user_id = v_uid) then
    perform app.fail('not_found');                    -- frontend: go to onboarding
  end if;
  return app.my_profile_json(v_uid);
end $$;

-- ---------------------------------------------------------------------------
-- Redaction helpers
-- ---------------------------------------------------------------------------
-- Case-insensitive literal patterns for the given strings (>= 3 characters).
create or replace function app.redaction_patterns(p_strings text[])
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(regexp_replace(s, '([^[:alnum:][:space:]])', '\\\1', 'g') order by char_length(s) desc), '{}')
  from (select distinct btrim(x) as s from unnest(p_strings) x where char_length(btrim(coalesce(x, ''))) >= 3) q
$$;

create or replace function app.redact_text(p text, p_patterns text[])
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := p;
  x text;
begin
  if v is null then return null; end if;
  foreach x in array coalesce(p_patterns, '{}') loop
    v := regexp_replace(v, x, '[removed]', 'gi');
  end loop;
  return v;
end $$;

-- Redacts string values only (keys are left alone).
create or replace function app.redact_jsonb(p jsonb, p_patterns text[])
returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p is null then return null; end if;
  case jsonb_typeof(p)
  when 'string' then
    return to_jsonb(app.redact_text(p #>> '{}', p_patterns));
  when 'object' then
    return coalesce((select jsonb_object_agg(e.key, app.redact_jsonb(e.value, p_patterns)) from jsonb_each(p) e), '{}'::jsonb);
  when 'array' then
    return coalesce((select jsonb_agg(app.redact_jsonb(a.value, p_patterns) order by a.ord)
                     from jsonb_array_elements(p) with ordinality a(value, ord)), '[]'::jsonb);
  else
    return p;
  end case;
end $$;

-- ---------------------------------------------------------------------------
-- Erasure
-- ---------------------------------------------------------------------------
create or replace function app.account_erase(p_user uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_prof app.profiles;
  v_email text;
  v_pats text[];
  v_intros uuid[];
  v_disputes uuid[];
  r app.intro_requests;
  d app.intro_disputes;
  v_cancelled int := 0;
  v_closed int := 0;
  v_withdrawn int := 0;
  v_bal int;
  v_debt int;
  v_lines jsonb := '[]';
  v_summary jsonb;
begin
  perform app.lock_users(array[p_user]);
  -- NO KEY UPDATE, not UPDATE: an in-flight transition that already holds an
  -- intro row takes FOR KEY SHARE on this profile (FKs from intermediary_stats,
  -- pair_history); FOR UPDATE here would deadlock with it.
  select * into v_prof from app.profiles p where p.user_id = p_user for no key update;
  if not found or v_prof.deleted_at is not null then
    return jsonb_build_object('erased', false);
  end if;
  select u.email into v_email from auth.users u where u.id = p_user;
  -- Full strings plus each word of the display name (first/last name alone).
  v_pats := app.redaction_patterns(array[v_prof.display_name, v_prof.handle, v_prof.headline, v_email]
                                   || regexp_split_to_array(coalesce(v_prof.display_name, ''), '\s+'));

  -- 1-2. Open and disputed intros: intro rows first (id order), then accounts.
  for r in
    select * from app.intro_requests i
    where (i.requester_id = p_user or i.target_id = p_user or p_user = any (i.route))
      and i.status in ('pending', 'forwarded', 'accepted', 'disputed')
    order by i.id
    for update
  loop
    if r.status = 'disputed' then
      for d in select * from app.intro_disputes x
               where x.intro_id = r.id and x.status = 'open' and x.opened_by = p_user for update loop
        update app.intro_disputes x set status = 'rejected', resolution_note = 'Withdrawn: account deleted',
               resolved_at = now() where x.id = d.id;
        update app.intro_requests i set status = d.previous_status, updated_at = now() where i.id = r.id;
        perform app.intro_log(r.id, null, 'dispute_withdrawn', jsonb_build_object('dispute_id', d.id));
        v_withdrawn := v_withdrawn + 1;
      end loop;
    elsif r.requester_id = p_user then
      update app.intro_requests i set status = 'cancelled', current_holder = null, resolved_at = now(), updated_at = now()
       where i.id = r.id;
      perform app.intro_refund(r, null, 'cancelled: requester deleted their account');
      perform app.intro_log(r.id, null, 'cancelled', jsonb_build_object('reason', 'account_deleted'));
      v_cancelled := v_cancelled + 1;
    else
      perform app.intro_close(r, null, 'participant_deleted');
      v_closed := v_closed + 1;
    end if;
  end loop;

  -- 3. Redact free text naming the user.
  select coalesce(array_agg(i.id), '{}') into v_intros from app.intro_requests i
  where i.requester_id = p_user or i.target_id = p_user or p_user = any (i.route);
  select coalesce(array_agg(x.id), '{}') into v_disputes from app.intro_disputes x where x.intro_id = any (v_intros);
  perform set_config('app.erasure_in_progress', 'on', true);

  update app.intro_requests i
     set message = case when i.requester_id = p_user then 'Message removed' else app.redact_text(i.message, v_pats) end
   where i.id = any (v_intros);
  update app.intro_events e
     set detail = app.redact_jsonb(case when e.actor_id = p_user then e.detail - 'note' else e.detail end, v_pats)
   where e.intro_id = any (v_intros);
  update app.intro_disputes x
     set reason = case when x.opened_by = p_user then 'Removed' else app.redact_text(x.reason, v_pats) end,
         resolution_note = app.redact_text(x.resolution_note, v_pats)
   where x.id = any (v_disputes);
  update app.karma_txns t set reason = app.redact_text(t.reason, v_pats)
   where (t.intro_id = any (v_intros) or t.created_by = p_user) and t.reason is not null;
  update app.audit_log a set detail = app.redact_jsonb(a.detail, v_pats)
   where a.actor_id = p_user
      or a.target_id in (select p_user::text union all select x::text from unnest(v_intros || v_disputes) x)
      or (a.detail ->> 'intro_id') in (select x::text from unnest(v_intros) x);

  perform set_config('app.erasure_in_progress', 'off', true);

  -- 4. Personal data.
  delete from app.relationship_edges e where e.rater_id = p_user or e.ratee_id = p_user;
  delete from app.relationship_consent_log l where l.rater_id = p_user or l.ratee_id = p_user;
  delete from app.community_members m where m.user_id = p_user;
  delete from app.org_members m where m.user_id = p_user;
  delete from app.notifications n where n.user_id = p_user;
  delete from app.profile_private pp where pp.user_id = p_user;
  delete from app.rate_limits rl where rl.user_id = p_user;
  delete from app.staff s where s.user_id = p_user;
  delete from app.pair_history ph where ph.a = p_user or ph.b = p_user;
  delete from app.intermediary_stats st where st.user_id = p_user;

  -- 5. Forfeit the balance; write off any debt.
  perform app.lock_user_accounts(array[p_user]);
  select a.balance into v_bal from app.karma_accounts a where a.owner_kind = 'user' and a.owner_id = p_user;
  v_debt := app.user_debt(p_user);
  if coalesce(v_bal, 0) > 0 then
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account', app.ensure_account('user', p_user), 'amount', -v_bal),
      jsonb_build_object('account', app.system_account(), 'amount', v_bal));
  end if;
  if v_debt > 0 then
    v_lines := v_lines || jsonb_build_array(
      jsonb_build_object('account', app.ensure_account('receivable', p_user), 'amount', v_debt),
      jsonb_build_object('account', app.system_account(), 'amount', -v_debt));
  end if;
  if jsonb_array_length(v_lines) >= 2 then
    perform app.post_txn('forfeit', 'forfeit:' || p_user, v_lines, null, null, null, 'account deleted');
  end if;

  -- 6. Tombstone.
  update app.profiles p
     set handle = 'deleted-' || encode(extensions.gen_random_bytes(8), 'hex'),
         display_name = 'Deleted account', headline = null, photo_url = null,
         discoverable = 'private', onboarding_complete = false,
         deleted_at = now(), updated_at = now()
   where p.user_id = p_user;

  -- 7. Audit (no personal data).
  v_summary := jsonb_build_object('intros_cancelled', v_cancelled, 'intros_closed', v_closed,
                                  'disputes_withdrawn', v_withdrawn,
                                  'karma_forfeited', coalesce(v_bal, 0), 'debt_written_off', v_debt);
  perform app.audit(null, 'account_deleted', 'profile', p_user::text, v_summary);
  return v_summary || jsonb_build_object('erased', true);
end $$;

-- A delete of auth.users from anywhere (dashboard, admin API) erases first.
create or replace function app.on_auth_user_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from app.profiles p where p.user_id = old.id and p.deleted_at is null) then
    perform app.account_erase(old.id);
  end if;
  return old;
end $$;

drop trigger if exists pipeline_v1_erase_before_delete on auth.users;
create trigger pipeline_v1_erase_before_delete before delete on auth.users
  for each row execute function app.on_auth_user_delete();

-- ---------------------------------------------------------------------------
-- API
-- ---------------------------------------------------------------------------
create or replace function api.account_delete(p_confirm_handle text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := coalesce((select (c.params #>> '{rate_limits,account_deletes_per_hour}')::int
                         from app.economy_current() c), 5);
  v_handle text;
  v_auth_deleted boolean := true;
begin
  perform app.rate_limit_hit(v_uid, 'account_delete', v_lim, interval '1 hour');
  select p.handle into v_handle from app.profiles p where p.user_id = v_uid;
  if p_confirm_handle is null or lower(btrim(p_confirm_handle)) is distinct from v_handle then
    perform app.fail('invalid_input', 'p_confirm_handle');
  end if;
  perform app.account_erase(v_uid);
  begin
    delete from auth.users u where u.id = v_uid;            -- last
  exception when insufficient_privilege then
    v_auth_deleted := false;                                -- see README: Edge Function fallback
  end;
  perform app.audit(null, 'auth_user_deleted', 'profile', v_uid::text,
                    jsonb_build_object('deleted', v_auth_deleted));
  return jsonb_build_object('deleted', true);
end $$;

-- Everything held about the caller; never anyone else's ratings (P7).
create or replace function api.account_export()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := coalesce((select (c.params #>> '{rate_limits,account_exports_per_day}')::int
                         from app.economy_current() c), 5);
begin
  perform app.rate_limit_hit(v_uid, 'account_export', v_lim, interval '1 day');
  return jsonb_build_object(
    'generated_at', now(),
    'profile', app.my_profile_json(v_uid) || (
      select jsonb_build_object('created_at', p.created_at, 'updated_at', p.updated_at, 'photo_url', p.photo_url)
      from app.profiles p where p.user_id = v_uid),
    'account', (select jsonb_build_object('email', u.email, 'email_confirmed_at', u.email_confirmed_at)
                from auth.users u where u.id = v_uid),
    'private', (select jsonb_build_object('email_verified_domains', to_jsonb(pp.email_verified_domains),
                                          'settings', pp.settings)
                from app.profile_private pp where pp.user_id = v_uid),
    'communities', coalesce((
      select jsonb_agg(jsonb_build_object('community', jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug::text),
                                          'role', m.role, 'status', m.status, 'routable', m.routable,
                                          'joined_at', m.joined_at) order by c.name, c.id)
      from app.community_members m join app.communities c on c.id = m.community_id
      where m.user_id = v_uid), '[]'::jsonb),
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object('org', jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug::text, 'kind', o.kind),
                                          'role', m.role, 'verified_via', m.verified_via, 'joined_at', m.joined_at)
                       order by o.name, o.id)
      from app.org_members m join app.organizations o on o.id = m.org_id
      where m.user_id = v_uid), '[]'::jsonb),
    -- Own outgoing edges with own ratings only. Incoming edges (other people's
    -- ratings of the caller) are never included.
    'relationships', coalesce((
      select jsonb_agg(app.relationship_json(e.rater_id, e.ratee_id)
                       || jsonb_build_object('context', e.context, 'source', e.source, 'created_at', e.created_at)
                       order by e.created_at, e.ratee_id)
      from app.relationship_edges e where e.rater_id = v_uid), '[]'::jsonb),
    'consent_history', coalesce((
      select jsonb_agg(jsonb_build_object('person_id', l.ratee_id, 'field', l.field, 'old_value', l.old_value,
                                          'new_value', l.new_value, 'changed_at', l.changed_at) order by l.id)
      from app.relationship_consent_log l where l.rater_id = v_uid), '[]'::jsonb),
    'intros', coalesce((
      select jsonb_agg(app.intro_json(r.id, v_uid) order by r.created_at, r.id)
      from app.intro_requests r
      where (r.requester_id = v_uid or r.target_id = v_uid or v_uid = any (r.route))
        and app.intro_reached(r, v_uid)), '[]'::jsonb),
    'disputes_opened', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'intro_id', x.intro_id, 'reason', x.reason, 'status', x.status,
                                          'created_at', x.created_at, 'resolved_at', x.resolved_at) order by x.created_at)
      from app.intro_disputes x where x.opened_by = v_uid), '[]'::jsonb),
    'karma', jsonb_build_object(
      'summary', api.karma_summary() - 'recent',
      'entries', coalesce((
        select jsonb_agg(jsonb_build_object('txn_id', t.id, 'kind', t.kind,
                                            'account', case a.owner_kind when 'user' then 'personal' else 'debt' end,
                                            'amount', e.amount, 'counts_as_earned', e.counts_as_earned,
                                            'created_at', e.created_at, 'reason', t.reason) order by e.id)
        from app.karma_entries e
        join app.karma_accounts a on a.id = e.account_id
        join app.karma_txns t on t.id = e.txn_id
        where a.owner_kind in ('user', 'receivable') and a.owner_id = v_uid), '[]'::jsonb)),
    'notifications', coalesce((
      select jsonb_agg(app.notification_json(n) order by n.created_at, n.id)
      from app.notifications n where n.user_id = v_uid), '[]'::jsonb),
    'staff_role', (select s.role from app.staff s where s.user_id = v_uid));
end $$;

revoke all on function app.redaction_patterns(text[]) from public, anon, authenticated, service_role;
revoke all on function app.redact_text(text, text[]) from public, anon, authenticated, service_role;
revoke all on function app.redact_jsonb(jsonb, text[]) from public, anon, authenticated, service_role;
revoke all on function app.account_erase(uuid) from public, anon, authenticated, service_role;
revoke all on function app.on_auth_user_delete() from public, anon, authenticated, service_role;

revoke all on function api.account_delete(text) from public, anon, authenticated, service_role;
grant execute on function api.account_delete(text) to authenticated;
revoke all on function api.account_export() from public, anon, authenticated, service_role;
grant execute on function api.account_export() to authenticated;

commit;
