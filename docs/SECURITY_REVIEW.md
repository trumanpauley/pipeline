# Pipeline security review: Supabase schemas, auth and dashboard checks

*Reviewed 2026-12-07 against branch `claude/intelligent-feynman-pign49`. Repo only: nobody touched production Supabase or Vercel, and no keys or personal data were read.*

Tags: **[V]** means verified, by reading the code at the cited line or by running the SQL locally (PGlite or the events Postgres harness, synthetic data only). **[A]** means assumed: it depends on live dashboard settings or on Supabase behaviour that wasn't tested. Severity runs from P0 (fix before anything else) to P3.

There are three schemas:
- **A**, experiment plus landing: `experiment/supabase/migrations/001–025` and `supabase/migrations/003_landing_waitlist.sql`. **This holds real participant data.**
- **B**, events: `events/supabase/migrations/0001_pipeline_events.sql`.
- **C**, legacy Beta 1.1: `supabase/migrations/001–002`, `supabase-service.js` and `app.js`.

---

## 1a. Revised priorities after the owner's clarification (2026-12-07)

The owner confirmed four facts that override earlier assumptions in this document:
- **Pipeline Experiment** (schema A) is the **only** Supabase project in the account. It holds the real research data.
- Beta 1.1 is a local prototype with **no real personal data**.
- The investor demo has **no** persistent database.
- PitchIQ is a separate Supabase account, unrelated to Pipeline.

The commercial app will use a new project, **Pipeline V1**.

**Consequences:**
- **B (events) has no live database.** No dedicated events project exists. P0 candidate 4 (host takeover) is therefore **not an active risk**. The events migration is now also guarded against being run in Pipeline Experiment (it aborts, and a test proves this).
- **C (Beta 1.1) has no database of its own.** P0 candidate 3 is **not an active risk**, with **one exception that must be checked**, described next.

**New check, high priority: is Beta 1.1's schema inside Pipeline Experiment?**
Pipeline Experiment is the only project, so if anyone ever pasted Beta's `001_initial_schema.sql` into a cloud database, it went there. That would add:
- **`public.public_profiles`, granted `select` to `anon`** (`supabase/migrations/001_initial_schema.sql:167-186`). Anyone holding the publishable key, which is public in `landing/config.js`, could list it.
- **The trigger `on_auth_user_created` on `auth.users`** (`:146-165`). It inserts a `profiles` row for **every** new auth user, including every anonymous experiment participant and admin.
  - The row holds the user id, a generated username `user_<first 12 hex of id>`, `full_name` from sign-up metadata, and `created_at`.
  - The experiment never sends name metadata [V]: `signInAnonymously` carries no `data`, and `sendCode()` is always called without `data`. So `full_name` would be empty.
  - `is_public` defaults to true.
- **Net exposure if present:**
  - Anyone could enumerate the number of experiment accounts and their exact sign-up times. This is research-timing metadata linked to auth user ids.
  - The trigger could also **break experiment sign-ups** if it ever errors, for example on a username collision. A failing `after insert` trigger aborts the whole sign-up.
  - Severity: **P1 if present, nothing if absent.**
- **How to check:** run the read-only fingerprint query in §2.1 in Pipeline Experiment. `has_beta11_C` must be `false`. To check the trigger directly:

  ```sql
  select count(*) as beta_trigger_present
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'auth' and c.relname = 'users' and t.tgname = 'on_auth_user_created';
  ```

- **If it is present,** do not fix it ad hoc. Report back. The remedy is a reviewed migration, approved by the owner, that drops the trigger and the view after confirming nothing depends on them.

**Priority order now (all in Pipeline Experiment):**
1. **`is_admin()` ignores email confirmation** (P0 candidate 1). Owner action: §2.2 #1 and the §2.4 admin query. Then an approved hardening migration (§6).
2. **Redirect URL allowlist** (P0 candidate 2). Owner action: §2.2 #7.
3. **Beta 1.1 schema present?** The check above.
4. **Leaderboard allowlist and 025 state** (P0 candidate 5). Owner action: the §2.4 query. Never re-run 023 or `setup.sql` in production.
5. **Schema `public` CREATE privilege.** 155 of 156 SECURITY DEFINER functions pin `search_path = public` rather than `''` [V]. That is safe only if `anon` and `authenticated` cannot CREATE objects in `public`. Owner check, read-only:

   ```sql
   select has_schema_privilege('anon','public','CREATE') as anon_can_create,
          has_schema_privilege('authenticated','public','CREATE') as authenticated_can_create;
   ```

   Both must be `false`. If either is `true`, report back. The fix is a one-line `revoke create on schema public from anon, authenticated` in an approved migration.
6. P2 items (§6): rate limits fail open on an unknown IP; global caps on `submit_group_request` and the waitlist let one person block them; the "opened link" karma can be farmed; the erasure gap in `abc_v2_responses`.

Sections below that discuss B and C are kept for completeness and future reuse. **No development time should go into them now**, per the owner.

---

## 1. Executive summary

**Verified good.**
- In A, every table has RLS on [V]. `anon` can read no table at all; it can only insert two columns into `landing_waitlist` [V].
- In A, all 30 `admin_*` RPCs refuse a signed-in non-admin, and `anon` can execute none of them [V, PGlite probe].
- In A, relationship ratings, ABC answers and other sensitive tables have no API grants and no policies. Admins and the SECURITY DEFINER code are the only ways in [V]. At the database level, nobody can see who rated whom, admins excepted [V].
- B passes its own harness, including the RLS, "unverified email cannot accept" and concurrency tests (`npm run test:db`, run for this review) [V].

**P0 candidates.** Each one becomes a P0 or not depending on a dashboard setting or on whether there are live users.

| # | Finding | Becomes P0 if… |
|---|---|---|
| 1 | **A: `is_admin()` ignores email confirmation** (`experiment/supabase/migrations/001_experiment_schema.sql:137-143`). In PGlite, an auth user with an *unconfirmed* email that matches an `admins` row passed `is_admin()` and ran `admin_overview()` successfully [V]. Admin RPCs expose every participant's name, email, referral tree and relationship answers. | "Confirm email" is OFF in A, **or** any `admins` email has no confirmed account yet. A is known to have the email/password provider on, because admins sign in with a password (`experiment/README.md:180`, `EmailAuth.tsx:167`), and signups are on for anonymous auth. Either condition lets a stranger register an admin's email and get a session [A]. |
| 2 | **Wildcard redirect URLs, in any project.** The experiment uses the implicit flow (`experiment/src/lib/supabase.ts:25`), so the magic-link access token lands in the redirect URL. | The allowlist contains a pattern such as `https://*.vercel.app/**`. An attacker requests a magic link for the victim's email with `redirect_to` set to the attacker's own preview deployment. The victim clicks a genuine Pipeline email and the attacker receives the session [A]. |
| 3 | **C: `public_profiles` is readable by `anon`.** The view is not `security_invoker`, so it bypasses RLS (`supabase/migrations/001_initial_schema.sql:167-186`). `is_public` defaults to true (`:20`), and the UI has no way to turn it off (`is_public` appears nowhere in `app.js`) [V]. Anyone holding the publishable key can list every user's name, username, school, major, graduation year, location, bio and signup date [V, PGlite]. | C has real users. The count query in §2.4 answers this without exposing anyone. |
| 4 | **B: event host takeover.** Hosts are linked by email (`0001_pipeline_events.sql:203-225`), which is safe only while email ownership is proven [V]. | "Confirm email" is OFF, or password signup is enabled and an attacker pre-registers a host's email before the host first signs in [A]. |
| 5 | **A: leaderboard allowlist and migration 025.** The repo copy of 023 has an empty allowlist (`023_pipeline_challenge.sql:52`), and `setup.sql` lacks 023–025 [V]. | Someone re-runs 023 or `setup.sql` in production, or 025 isn't applied. Check with the read-only SQL in §2.4. |

---

## 2. Manual dashboard checks (owner, step by step)

Supabase docs could not be fetched from this session: the network policy returned 403 for supabase.com. The menu paths below come from the repo READMEs and recent Supabase UI. Each is marked **(high)**, **(medium)** or **(low)** for confidence that the menu name is current. If a page isn't where it says, use the dashboard search (Cmd/Ctrl-K) and search for the setting name.

### 2.1 Identify each project

1. **A (experiment + landing).** Open `landing/config.js`. The project ref is the subdomain of `supabaseUrl` and starts `pkvc…`. In the Supabase dashboard, pick the project whose URL starts with the same ref. Check under **Project Settings → General** (or **Data API**) **(high)**.
2. **B (events).** In Vercel, open the events project and go to **Settings → Environment Variables**. Read the *Production* value of `VITE_SUPABASE_URL`, but don't copy it anywhere. In Supabase, open **Project Settings → Data API** (formerly **API**) **(medium)**. The matching project is the one whose **Project URL** is the same.
3. **C (Beta 1.1).** Do the same with the Vercel project whose Root Directory is the repo root (it builds with `generate-supabase-config.js`). The variable is `SUPABASE_URL` or `VITE_SUPABASE_URL`.
4. **Confirm by fingerprint.** In each project, open **SQL Editor** and run the query below. It is read-only. If two of A, B and C turn out to be the **same project**, note it, because §3.3 then gets worse: anonymous experiment users would count as `authenticated` in Beta tables.

```sql
select to_regclass('public.participants')     is not null as has_experiment_A,
       to_regclass('public.landing_waitlist') is not null as has_landing_A,
       to_regclass('public.event_guests')     is not null as has_events_B,
       to_regclass('public.public_profiles')  is not null as has_beta11_C;
```

### 2.2 Authentication settings

Do these checks for each project. "Rec." is the recommended value.

1. **Confirm email.** Path: **Authentication → Sign In / Providers → Email → "Confirm email"** **(medium; older UIs put it under Providers → Email)**. Rec.: **ON in A, B and C.**
   - **Why (A).** `is_admin()` joins `auth.users.email` to `admins` without checking `email_confirmed_at` [V].
     - With Confirm email OFF, a password signup gets a session immediately.
     - An anonymous participant's `updateUser({ email })` (`Waitlist.tsx:50`) may also apply without a code [A].
     - Either way, anyone can claim an admin email that has no account yet and read all participant data.
   - **Why (B).** `event_verified_email()` does check confirmation (`0001_pipeline_events.sql:187-199`). With Confirm email OFF, though, Supabase marks every new address as confirmed. Whoever registers a host's address first then becomes host through `event_link_my_guest_rows()`.
   - While you're on this page, also check that **"Secure email change"** is ON.
2. **Email + password at all.**
   - A uses anonymous auth and OTP for participants, plus a **password for admins** (`EmailAuth.tsx:167`). B uses OTP only (`events/src/lib/auth.ts:22-24`). C uses passwords (`supabase-service.js:43-62`).
   - Rec.: if your plan offers a separate switch to turn off password sign-in, turn it off in **B**. In **A**, keep passwords only if the admins need them **(low: Supabase may not offer a password-only switch)**.
   - If you can't separate passwords from OTP, the compensating controls are: Confirm email ON, the admin-account check in §2.4, and the `is_admin()` migration in §6.
3. **Allow new users to sign up.** Same page, *User Signups* section **(medium)**.
   - **A** needs this ON for anonymous sign-ins [A].
   - **B** needs it ON, because guests are created on first OTP (`shouldCreateUser: true`).
   - **C**: turn it **OFF** now unless Beta 1.1 is still meant to take new users. That stops new exposure without deleting anything.
4. **Allow anonymous sign-ins.** Same section **(medium)**. Rec.: **ON for A** (it's required, `InvitePage.tsx:176,257`). **OFF for B, C** and the future product project.
   - Anonymous users carry the `authenticated` role. Every `to authenticated` policy in C therefore becomes "anyone".
5. **Phone provider.** **Authentication → Sign In / Providers → Phone** **(medium)**.
   - A: ON only if `VITE_PHONE_AUTH=1` is set in Vercel. If it's ON, set an SMS rate limit and turn on CAPTCHA, because SMS pumping costs money.
   - B and C: **OFF**.
6. **Allow manual linking.** *User Signups* section **(medium)**. Rec.: **OFF everywhere**. The experiment upgrades anonymous users with `updateUser`, not `linkIdentity`, so it doesn't need this.
7. **Site URL and Redirect URLs.** **Authentication → URL Configuration** **(high)**.
   - Rec.: Site URL is the production domain. Add only the exact production origins, followed by `/**`.
     - A: experiments.pipeline-networking.com.
     - B: the events domain.
     - C: the Beta domain.
   - Allow **no** `*.vercel.app` wildcards and no `**` host patterns.
   - Remove `http://localhost:*` from production projects. The README recommended adding it (`experiment/README.md:189`). It's low risk but unnecessary.
   - **Why:** see P0 candidate 2. C's reset email uses `redirectTo: window.location.href` (`supabase-service.js:74`). Beta preview URLs therefore only work if they are allowlisted, and allowlisting them by wildcard is exactly the hole.
8. **Rate limits.** **Authentication → Rate Limits** **(high)**.
   - Rec.: keep the anonymous sign-ins limit at about 30/hour/IP. Raise it only for a known event (`experiment/README.md:204`).
   - Set emails per hour to the lowest level your sends allow. This needs custom SMTP.
   - Keep the defaults for token verifications and refreshes.
   - Why: anonymous signup is A's main abuse surface.
9. **CAPTCHA.** **Authentication → Attack Protection → Enable CAPTCHA protection**, provider Turnstile **(medium-high)**.
   - Rec.: **ON in A**, with `VITE_TURNSTILE_SITE_KEY` set in Vercel. Set both or neither: the client already sends `captchaToken`.
   - B: ON only after the events client sends tokens. It doesn't today, and turning it on would break sign-in.
10. **Leaked-password protection.** **Authentication → Attack Protection** **(medium; may require a paid plan)**. Rec.: ON in A (admin passwords) and C.
11. **Sessions and JWT expiry.** Look under **Authentication → Sessions**, or **Project Settings → JWT Keys** / *Access token expiry* **(low)**.
    - Rec.: access-token expiry of **3600 s or less**.
    - In A, consider an inactivity timeout if your plan offers one. Admin sessions sit in `localStorage` (§4).
12. **Email templates.** **Authentication → Emails → Templates** **(high)**. Check that no template contains the site name or links you don't recognise. A tampered template is a phishing vector.

### 2.3 Database, API and storage

13. **RLS on every table.** **Table Editor**, or **Database → Tables** **(high)**. Every public table should have no "RLS disabled" badge. Also run the advisor SQL in §2.5.
14. **Advisors.** **Advisors → Security Advisor**, then **Performance Advisor** **(high)**.
    - Screenshot or export both for A, B and C, and send them to the reviewer.
    - Expect WARN "function search_path mutable" for 12 small helper functions in A [V].
    - Expect INFO "RLS enabled, no policy" on A's deny-all tables. That one is intended.
15. **Exposed schemas.** **Project Settings → Data API → Exposed schemas** (may also appear under **Integrations → Data API**) **(medium)**. Rec.: `public` and `graphql_public` only. Never `auth`, `storage` or `extensions`.
16. **Storage buckets.** **Storage → Buckets** **(high)**.
    - **C:** `profile-photos` must be **private**.
    - **A:** `experiment-previews` is **public by design** (`016_invitation_sharing.sql:221-236`, admin-only upload). Confirm it holds only preview images and no participant uploads.
    - Look for any other bucket.

### 2.4 Read-only SQL for the owner (counts and booleans only)

Run each query in **SQL Editor**. Each returns no names or emails. To be extra safe, wrap them in `begin read only;` … `rollback;`.

**A: admin accounts.**
```sql
select
  (select count(*) from public.admins)                                           as admin_rows,
  count(distinct a.email) filter (where u.email_confirmed_at is not null)        as admin_emails_confirmed,
  count(distinct a.email) filter (where u.id is null)                            as admin_emails_without_account,
  count(*) filter (where u.id is not null and u.email_confirmed_at is null)      as unconfirmed_accounts_on_admin_email,
  count(*) filter (where coalesce(u.encrypted_password, '') <> '')               as admin_accounts_with_password
from public.admins a
left join auth.users u on lower(u.email) = a.email;
```
How to read the result:
- `admin_emails_without_account > 0` or `unconfirmed_accounts_on_admin_email > 0` makes P0 candidate 1 live. Either create and confirm those accounts, or delete the stale `admins` rows (that's a write, so do it yourself).
- `admin_rows` should equal the number of people you meant to make admin.

**A and B: is unconfirmed or password signup happening at all?**
```sql
select count(*) filter (where is_anonymous)                                       as anonymous_users,
       count(*) filter (where email is not null and email_confirmed_at is null)    as unconfirmed_email_users,
       count(*) filter (where coalesce(encrypted_password, '') <> '')             as password_users
from auth.users;
```
In B, `password_users` should be 0.

**B: hosts not yet linked.** These are the takeover window.
```sql
select count(*) as host_rows, count(*) filter (where user_id is null) as hosts_not_yet_signed_in
from public.event_guests where role = 'host';
```

**A: migrations 023 and 025, and the allowlist length.**
```sql
with d as (select pg_get_functiondef('public.pipeline_challenge_leaderboard()'::regprocedure) as def)
select
  (select count(*) from d, regexp_matches(d.def,
     '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})', 'g') m
   where m[1] <> '00000000-0000-0000-0000-000000000000')                           as allowlist_length,
  position('v_allowed uuid[] := array[]::uuid[]' in (select def from d)) > 0     as allowlist_is_empty,
  to_regclass('public.group_requests') is not null                               as has_025_table,
  to_regprocedure('public.submit_group_request(text,text,text)') is not null     as has_025_submit,
  to_regprocedure('public.admin_group_requests()') is not null                   as has_025_admin_list,
  coalesce(has_function_privilege('anon',
    to_regprocedure('public.submit_group_request(text,text,text)'), 'execute'), false) as anon_can_submit;
```
- If `pipeline_challenge_leaderboard` doesn't exist, the query errors, which means 023 isn't applied.
- Against the repo copy this returned `0, true, true, true, true, true` [V, PGlite]. Production should show `allowlist_length` ≥ 1.

**C: does Beta 1.1 have real users?**
```sql
select
  (select count(*) from auth.users)                                              as auth_users,
  (select count(*) from auth.users where email_confirmed_at is not null)         as confirmed_users,
  (select count(*) from public.profiles where onboarding_completed_at is not null) as onboarded_profiles,
  (select count(*) from public.profiles where is_public)                         as public_profiles,
  (select count(*) from public.group_memberships)                                as group_memberships,
  (select count(*) from public.group_memberships where status = 'self_reported') as self_reported,
  (select count(*) from public.profile_entries
     where visibility = 'public' and approval_state = 'approved')                as public_entries,
  (select count(*) from storage.objects where bucket_id = 'profile-photos')      as stored_photos,
  (select max(last_sign_in_at)::date from auth.users)                            as last_sign_in_date,
  (select max(created_at)::date from auth.users)                                 as last_signup_date;
```
If `onboarded_profiles` is above about 0–3 (founder test accounts), treat P0 candidate 3 as live.

### 2.5 Advisor-equivalent SQL (all projects, read-only)

```sql
-- 1. Tables in public without RLS (should be empty)
select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity;

-- 2. Functions without a pinned search_path (SECURITY DEFINER ones are the dangerous ones)
select p.proname, p.prosecdef as security_definer
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
left join pg_depend d on d.objid = p.oid and d.deptype = 'e'
where n.nspname = 'public' and d.objid is null
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
order by 2 desc, 1;

-- 3. SECURITY DEFINER functions that anon can execute (each one is a public endpoint)
select p.proname, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
order by 1;

-- 4. Views that bypass RLS (no security_invoker) and are readable by API roles
select c.relname, has_table_privilege('anon', c.oid, 'select') as anon_read,
       has_table_privilege('authenticated', c.oid, 'select') as auth_read
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('v','m')
  and not coalesce(c.reloptions && array['security_invoker=true','security_invoker=on'], false);

-- 5. Policies that trust user-editable metadata
select schemaname, tablename, policyname from pg_policies
where coalesce(qual, '') || coalesce(with_check, '') ilike '%user_metadata%';

-- 6. Buckets
select id, public from storage.buckets;
```

Expected results:
- **A:** query 1 empty. Query 2 lists 12 non-definer helpers. Query 3 lists exactly `answer_invitation`, `check_name`, `experiment_share_meta`, `log_classification_event`, `open_invitation`, `pipeline_challenge_leaderboard`, `rate_relationship`, `report_wrong_recipient` and `submit_group_request`. Query 4 empty [V, PGlite]. **Anything extra means production has drifted from the repo.**
- **B:** query 3 returns only `get_invitation`.
- **C:** query 4 returns `public_profiles` with `anon_read = true`.

---

## 3. RLS and permission review

### 3.1 A: experiment and landing (real data)

- **[V] Tables.**
  - All 20 tables have RLS on.
  - **SELECT for `authenticated`**, own row or `is_admin()`: `participants`, `invitations` (sender's own), `classifications` (rater's own), `feedback`, `waitlist`.
  - **SELECT, admin-only:** `admins`, `experiments`, `experiment_settings` (excludes `hash_salt`, `002_anonymous_onboarding.sql:70-72`), `invitation_events`, `classification_events`, `moderation_*`.
  - **No grants and no policies (deny-all):** `relationship_ratings`, `abc_responses`, `abc_v2_responses`, `community_signups`, `experiment_feedback`, `group_requests`, `rate_events`.
  - `landing_waitlist`: anon INSERT of `email` and `source` only (`supabase/migrations/003_landing_waitlist.sql:23-31`).
  - The two views, `connections` and `relationship_strength`, are `security_invoker` and revoked from the API roles (`010_multi_experiment.sql:562`, `012_connection_strength_abc.sql:66-76`).
- **[V] Functions.** There are 156 SECURITY DEFINER functions. 155 pin `search_path=public`; 023 pins `''`. None lacks a search_path.
  - The nine anon-callable functions are listed in §2.5. They take an invitation token or nothing.
  - `open_invitation` reveals the sender's display name to the token holder, by design.
  - `experiment_share_meta` returns only public experiment fields.
  - `pipeline_challenge_leaderboard` returns community-level counts and hides groups with fewer than 3 contributors.
  - None returns emails, phones or ratings.
- **P1 [V] `is_admin()` has no `email_confirmed_at` check** (P0 candidate 1). Fixing `is_admin()` (`001:137-143`) also fixes `px_require_admin()` (`001:146-152`), which calls it.
- **P2 [V] Anonymous users are `authenticated`.** About 25 non-admin RPCs, such as `join_waitlist`, `submit_experiment_feedback` and `create_invitation`, are callable by anyone who completes an anonymous sign-in. They are scoped to the caller's own participant row, so this is acceptable, but CAPTCHA and the anonymous rate limit are the only brakes on scripted signups.
- **P2 [V] Rate limiting fails open.**
  - `px_rate_limit` returns early when the IP hash is null (`002:99`).
  - `px_client_ip` falls back to a client-settable `x-forwarded-for` (`002:85-91`). It is safe only if Supabase always sets `cf-connecting-ip` [A].
- **P2 [V] Global caps let anyone block a form.**
  - `submit_group_request` has a global cap of 60 per hour (`025_group_requests.sql:57`), so one attacker can block every group submission.
  - `landing_waitlist` has no rate limit at all, and its 409 on duplicates reveals whether an email is already on the list (P3).
- **P2 [V] Erasure gap.** `delete_my_data` leaves `abc_v2_responses.intermediary_name` in other people's rows.
- **P3 [V] Storage.** `experiment-previews` is public; only admins can insert.

### 3.2 B: events

- **[V] Tables.** All 7 tables have RLS on and SELECT-only policies, either your own rows or `event_is_host()` (`0001_pipeline_events.sql:759-795`).
  - `authenticated` gets SELECT only; `anon` reads only `event_consent_texts` (`:801-806`).
  - Hosts can read guest **emails** directly over REST. That matches the consent text, which says the organizer stores emails. Co-hosts get the same access.
- **[V] Functions.** All pin `search_path=''`. Execute is revoked globally and granted back per function (`:808-826`). Only `get_invitation` is anon-callable; it returns event fields and the inviter's full name to the token holder (18-byte random tokens).
- **P2 [V]** `guest_dashboard` returns `private_details` (address, door code) even when a guest has declined (`:463`).
- **P1 [V] Migration hazard.** The global `revoke execute … in schema public` (`:808`) would break every RPC in A if this file were run there.

### 3.3 C: Beta 1.1

All findings below were verified with synthetic users in PGlite.
- **P0-candidate [V] `public_profiles`.** The view (`001_initial_schema.sql:167-186`) uses `security_barrier` without `security_invoker`, so it runs with owner rights and bypasses RLS. It is granted to `anon` (`:186`).
  - Exposed columns: `id`, `username`, `full_name`, `headline`, `location`, `school_or_organization`, `graduation_year`, `major`, `bio`, `photo_path`, `created_at`, `updated_at`.
  - **No email or phone column exists in `public.profiles`.** Emails live only in `auth.users`, which nothing exposes.
  - Every signup gets a profile automatically (trigger `:146-165`), which is public by default.
- **P1 [V] Self-reported memberships are readable by any `authenticated` user** (`002_onboarding_and_groups.sql:56-58`).
  - Anyone can claim membership of any seeded group, such as "Harvard Football", and see who else claims it, then join that list to the profiles view.
  - `anon` can't read memberships. But if anonymous sign-ins are ON in C's project, `authenticated` means anyone.
- **P2 [V] "Approved" entries aren't really approved.** Users can set `approval_state='approved'` on their own entries (`001:208-213`), and onboarding defaults new entries to approved and public (`supabase-service.js:314-315`). Currently these are only skills (`app.js:4446-4452`). The resume parse stays in `localStorage`.
- **P3 [V]** Any authenticated user can create groups and read all groups and opportunities (`001:215-253`).
- **P3 [V]** `create_profile_for_user` uses `search_path=public`, not `''` (`:150`).
- **P3 [V] Declines are visible.** A requester can see a `declined` acquaintance, which breaks the "declines are silent" principle (`:240-248`).
- **P3 [V] `follows` table.** It is a follower graph, which goes against the product principles. Retire it with the app.
- **Storage [V].** `profile-photos` is private, with owner-folder policies only (`:259-271`). Other users can't load photos, so `photo_path` in the view is a dead reference rather than a leak.

---

## 4. Auth flow review

- **A: anonymous → OTP upgrade.**
  - The flow is: `signInAnonymously` (with Turnstile) → optional `updateUser({ email })` → `verifyOtp(type:'email_change')` (`Waitlist.tsx:50-67`). Same user id, so data carries over.
  - Risk: under autoconfirm, the email change may apply without a code [A]. Combined with `is_admin()`, that becomes an admin takeover.
- **A: implicit flow and `localStorage`** (`supabase.ts:20-26`).
  - Tokens arrive in the URL fragment and are stored in `localStorage`. Any XSS steals the session, including an **admin's**, which unlocks `admin_export`.
  - The experiment's `vercel.json` sets **no security headers** (no CSP and no Referrer-Policy).
  - `emailRedirectTo` is the current page URL including the invite path (`EmailAuth.tsx:47,100`), so the redirect allowlist must cover `/**` on the exact domain.
  - Implicit flow is a deliberate choice (links opened in in-app browsers). Keep it, but tighten the allowlist and add a CSP.
- **A: admin sign-in.** Admins sign in with a password (`EmailAuth.tsx:167`) on the unprotected `/admin` route. Data access is gated server-side [V]. Leaked-password protection and strong passwords matter here.
- **B: OTP** (`events/src/lib/auth.ts:22-30`). Sign-in creates users on first OTP. `detectSessionInUrl` is on. Headers: nosniff, DENY, no-referrer, but no CSP. Host linking is correct as long as email confirmation can't be skipped (§2.2 item 1).
- **C: password.**
  - `signUp` stores `username` and `full_name` in user metadata, which is used only to seed the user's own profile (fine).
  - **The reset flow is incomplete [V].** `resetPasswordForEmail` redirects to `window.location.href` (`supabase-service.js:74`). `app.js` never handles `PASSWORD_RECOVERY` and never calls `updateUser({ password })`, so a recovery link just logs the user in without letting them set a new password.
  - `supabase-js@2` loads from jsDelivr unpinned and without SRI (`index.html:15`). A compromised CDN could read every session in `localStorage`.
  - `generate-supabase-config.js` has no secret-key guard. Reuse the one in `events/src/lib/supabase.ts`.

---

## 5. Sensitive data inventory

| Project | Data | Where | Who can read via API |
|---|---|---|---|
| A | Emails, phones | `auth.users`, `participants.email`, `waitlist`, `community_signups`, `landing_waitlist`, `group_requests`, `experiment_feedback.contact_email` | Owner (own row), admins (RPCs) |
| A | Names | `participants.display_name/invited_name/confirmed_name`, `invitations.recipient_label/invited_name/sender_name`, `abc_v2_responses.intermediary_name`, `moderation_actions` | Owner, sender (own invitations), admins; inviter's name to the token holder |
| A | Referral structure | `participants.parent_id/depth`, `invitations.accepted_by` | Owner (an anonymised branch shape), admins |
| A | Relationship strength and comfort | `classifications`, `relationship_ratings`, `classification_events`, ABC tables | Rater (own classifications), admins only. Never the person rated. |
| A | Network fingerprints | `ip_hash`, `device_hash`, `rate_events`, `invitation_events.visitor_hash` (salted) | Admins |
| B | Name, email, RSVP, referral tree, consents | `event_guests`, `event_referrals`, `event_consents` | Guest (own row), hosts (whole event) |
| B | Private event details | `events.private_details` | Every guest of the event, including those who declined |
| C | Profile, school, major, year, bio | `profiles` via `public_profiles` | **Anyone (anon)** |
| C | Group memberships | `group_memberships` | Any authenticated user (self-reported and verified) |
| C | Emails, passwords (hashed) | `auth.users` | Nobody via the API |

---

## 6. Remediation plan

Nothing here has been written or applied.

**Safe now (repo-only, dev branches; no deploy until approved):**
1. Add a PGlite test asserting that an unconfirmed email can't pass `is_admin()`. It will fail today; that is the point.
2. Regenerate `experiment/supabase/setup.sql` so it includes 023–025.
3. Scope the events global `revoke execute` to `event_*` functions only.
4. Add the secret-key guard to `generate-supabase-config.js`. Pin `supabase-js` and add SRI hashes in `index.html`.
5. Draft security headers (CSP, HSTS, Referrer-Policy) for every `vercel.json`. Merging to `main` deploys, so that merge needs owner approval.
6. Document the required auth settings (§2.2) in each app's README as hard requirements.

**Needs owner dashboard action (in order):**
1. Run §2.1 to identify the projects, then the counts in §2.4.
2. Confirm email ON in A, B and C. Remove redirect wildcards and localhost.
3. **C:** if the counts show real users, turn OFF "Allow new users to sign up" and anonymous sign-ins in C now.
4. Anonymous sign-ins OFF in B. Manual linking OFF everywhere. Phone OFF unless it's in use.
5. CAPTCHA ON in A. Leaked-password protection ON. Review rate limits.
6. Make sure every `admins` email has a confirmed account; remove stale rows.
7. Send the Security Advisor and Performance Advisor exports for all three projects.

**Needs an approved production migration** (additive, numbered, each with a rollback file). Check for collisions with `022` on `feature/group-competition`.
1. **A-026:** `is_admin()` requires `u.email_confirmed_at is not null`.
2. **A:** move the leaderboard allowlist into a table, so that re-running 023 can't wipe it.
3. **A:** make `px_rate_limit` fail closed for anonymous endpoints when the IP is unknown. Drop the `x-forwarded-for` fallback.
4. **A:** replace the global cap on `submit_group_request` with a per-IP limit or Turnstile check. Route `landing_waitlist` inserts through a rate-limited RPC.
5. **A:** make `delete_my_data` scrub `intermediary_name`. Pin the 12 helper functions' `search_path`.
6. **B:** return `private_details` only when `rsvp_status = 'attending'`.
7. **C, if it stays up:**
   - `revoke select on public.public_profiles from anon`;
   - recreate the view `with (security_invoker = true)` behind an authenticated policy;
   - `alter table profiles alter is_public set default false`;
   - limit membership reads to `verified`;
   - stop users from setting `approval_state`.

  The better option is to retire Beta 1.1: take the Vercel project offline, export what you want to keep, then delete the project.
