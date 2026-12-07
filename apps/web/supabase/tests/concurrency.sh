#!/usr/bin/env bash
# Concurrency tests: many api calls in parallel psql sessions.
# Invoked by run.sh with PG* env vars and PSQL_CMD set (helpers.sql applied).
set -euo pipefail
PSQL=($PSQL_CMD)
q() { "${PSQL[@]}" -At -c "$1"; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Runs one statement as a signed-in user; prints its single-value result or ERR:<message>.
as_user() { # user_id sql
  local out err
  out="$($PSQL_CMD -At -c "select test.login('$1');" -c "set role authenticated;" -c "$2" 2>&1)" || true
  err="$(printf '%s\n' "$out" | grep -m1 'ERROR:' || true)"
  if [ -n "$err" ]; then echo "ERR:${err##*ERROR:  }"; else printf '%s\n' "$out" | tail -1; fi
}
export -f as_user
export PSQL_CMD

"${PSQL[@]}" >/dev/null <<'SQL'
set client_min_messages = warning;
-- Lift the per-day request limit for this file (config is versioned, never edited).
insert into app.economy_config (version, params)
select 2, jsonb_set(params, '{rate_limits,intro_requests_per_day}', '1000') from app.economy_config where version = 1;
select test.user('racer');
select test.user('hub');
select test.user('target');
select test.user('mid');
do $$
declare
  i int;
  v_racer uuid := (select user_id from app.profiles where handle = 'racer');
  v_hub uuid := (select user_id from app.profiles where handle = 'hub');
  v_t uuid;
begin
  perform test.edge(v_racer, v_hub, 80, 4, 'private');
  for i in 1..60 loop
    v_t := test.user('race-target-' || i);
    perform test.edge(v_hub, v_t, 80, 4, 'network');
  end loop;
end $$;
create table test.race (n int primary key, target uuid, route_id text);
grant select on test.race to authenticated;
do $$
declare
  v_racer uuid := (select user_id from app.profiles where handle = 'racer');
  i int;
  v_t uuid;
begin
  perform test.login(v_racer);
  for i in 1..60 loop
    v_t := (select user_id from app.profiles where handle = 'race-target-' || i);
    insert into test.race values (i, v_t, (api.routes_find(v_t) -> 0 ->> 'id'));
  end loop;
end $$;
SQL
RACER=$(q "select user_id from app.profiles where handle = 'racer'")
HUB=$(q "select user_id from app.profiles where handle = 'hub'")
[ "$(q "select count(*) from test.race where route_id is not null")" = "60" ] || { echo "FAIL setup: routes"; exit 1; }

echo "-- 20 parallel intro_request calls that together exceed the balance (100 karma, 25 each)"
seq 1 20 | xargs -P 20 -I{} bash -c "as_user $RACER \"select api.intro_request(target, route_id, 'Hello there', 'personal', null, 'race-{}') ->> 'status' from test.race where n = {}\"" > "$TMP/req.out"
OK=$(grep -c '^pending$' "$TMP/req.out" || true)
POOR=$(grep -c 'insufficient_karma' "$TMP/req.out" || true)
BAL=$(q "select balance from app.karma_accounts where owner_kind = 'user' and owner_id = '$RACER'")
HOLDS=$(q "select count(*) from app.karma_txns t join app.intro_requests r on r.id = t.intro_id where t.kind = 'hold' and r.requester_id = '$RACER'")
INTROS=$(q "select count(*) from app.intro_requests where requester_id = '$RACER'")
[ "$OK" = "4" ] && [ "$POOR" = "16" ] && [ "$BAL" = "0" ] && [ "$HOLDS" = "4" ] && [ "$INTROS" = "4" ] \
  || { echo "FAIL overspend: ok=$OK insufficient=$POOR balance=$BAL holds=$HOLDS intros=$INTROS"; cat "$TMP/req.out"; exit 1; }
echo "   4 held, 16 insufficient_karma, balance 0, holds = successful requests"

echo "-- 10 parallel retries with one idempotency key create one request"
q "select app.grant_karma('$RACER', 200, 'race:topup')" >/dev/null
seq 1 10 | xargs -P 10 -I{} bash -c "as_user $RACER \"select api.intro_request(target, route_id, 'Hello there', 'personal', null, 'same-key') ->> 'id' from test.race where n = 30\"" > "$TMP/same.out"
DISTINCT=$(sort -u "$TMP/same.out" | grep -c -v '^ERR' || true)
ROWS=$(q "select count(*) from app.intro_requests where idempotency_key = 'same-key'")
[ "$DISTINCT" = "1" ] && [ "$ROWS" = "1" ] && ! grep -q '^ERR' "$TMP/same.out" \
  || { echo "FAIL same-key: distinct=$DISTINCT rows=$ROWS"; cat "$TMP/same.out"; exit 1; }
echo "   1 request, every retry returned it"

# Builds an accepted 1-hop intro racer -> hub -> race-target-n and prints its id.
accepted_intro() { # n
  "${PSQL[@]}" -At <<SQL | tail -1
set client_min_messages = warning;
select app.grant_karma('$RACER', 25, 'race:fund:$1');
select test.login('$RACER');
select api.intro_request(target, route_id, 'Hello there', 'personal', null, 'acc-$1') ->> 'id' as id from test.race where n = $1 \gset
select test.login('$HUB');
select api.intro_forward(:'id');
select test.login(target) from test.race where n = $1;
select api.intro_accept(:'id');
select :'id';
SQL
}

echo "-- 10 parallel confirms pay once"
INTRO=$(accepted_intro 40)
T40=$(q "select target from test.race where n = 40")
HUB_BEFORE=$(q "select balance from app.karma_accounts where owner_kind = 'user' and owner_id = '$HUB'")
seq 1 10 | xargs -P 10 -I{} bash -c "as_user $T40 \"select api.intro_confirm('$INTRO', 'confirm-{}') ->> 'status'\"" > "$TMP/confirm.out"
DONE=$(grep -c '^completed$' "$TMP/confirm.out" || true)
SETTLES=$(q "select count(*) from app.karma_txns where intro_id = '$INTRO' and kind = 'settle'")
HUB_AFTER=$(q "select balance from app.karma_accounts where owner_kind = 'user' and owner_id = '$HUB'")
[ "$DONE" = "10" ] && [ "$SETTLES" = "1" ] && [ "$((HUB_AFTER - HUB_BEFORE))" = "25" ] \
  || { echo "FAIL confirm: completed=$DONE settles=$SETTLES paid=$((HUB_AFTER - HUB_BEFORE))"; cat "$TMP/confirm.out"; exit 1; }
echo "   10 x completed, 1 settle txn, intermediary paid 25 once"

echo "-- decline vs confirm in parallel resolves exactly one way (10 intros)"
: > "$TMP/race_ids"
for n in $(seq 41 50); do
  id=$(accepted_intro "$n"); echo "$id $(q "select target from test.race where n = $n")" >> "$TMP/race_ids"
done
while read -r id tgt; do
  ( as_user "$tgt" "select api.intro_decline('$id') ->> 'status'" > "$TMP/d.$id" ) &
  ( as_user "$tgt" "select api.intro_confirm('$id', 'k-$id') ->> 'status'" > "$TMP/c.$id" ) &
done < "$TMP/race_ids"
wait
BAD=$(q "select count(*) from app.intro_requests r where r.idempotency_key between 'acc-41' and 'acc-50' and not (
           (r.status = 'completed' and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'settle') = 1
                                   and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'refund') = 0)
        or (r.status = 'declined'  and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'refund') = 1
                                   and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'settle') = 0))")
SPLIT=$(q "select string_agg(status || '=' || c, ' ') from (select status, count(*) c from app.intro_requests
           where idempotency_key between 'acc-41' and 'acc-50' group by status order by status) x")
[ "$BAD" = "0" ] || { echo "FAIL decline-vs-confirm: $BAD intros resolved both ways or neither"; exit 1; }
echo "   each intro either settled or refunded, never both ($SPLIT)"

echo "-- 4 parallel expiry sweepers refund each due intro exactly once"
"${PSQL[@]}" -At >/dev/null <<SQL
set client_min_messages = warning;
select app.grant_karma('$RACER', 1000, 'race:sweep');
select test.login('$RACER');
select api.intro_request(target, route_id, 'Hello there', 'personal', null, 'sweep-' || n) from test.race where n between 51 and 60;
update app.intro_requests set expires_at = now() - interval '1 minute' where idempotency_key like 'sweep-%';
SQL
seq 1 4 | xargs -P 4 -I{} bash -c "$PSQL_CMD -At -c 'select app.intro_expire_due(5)' -c 'select app.intro_expire_due(5)' -c 'select app.intro_expire_due(50)'" > "$TMP/sweep.out"
EXPIRED=$(awk '{s+=$1} END {print s}' "$TMP/sweep.out")
REFUNDS=$(q "select count(*) from app.karma_txns t join app.intro_requests r on r.id = t.intro_id where r.idempotency_key like 'sweep-%' and t.kind = 'refund'")
[ "$EXPIRED" = "$(q "select count(*) from app.intro_requests where idempotency_key like 'sweep-%'")" ] && [ "$REFUNDS" = "$EXPIRED" ] \
  || { echo "FAIL sweep: expired=$EXPIRED refunds=$REFUNDS"; exit 1; }
echo "   $EXPIRED expired, $REFUNDS refunds"

echo "-- notifications under the parallel transitions above: exactly one per transition"
N_DONE=$(q "select count(*) from app.notifications where intro_id = '$INTRO' and kind = 'intro_completed'")
N_REWARD=$(q "select count(*) from app.notifications where intro_id = '$INTRO' and kind = 'intro_reward'")
N_RACE=$(q "select count(*) from app.intro_requests r where r.idempotency_key between 'acc-41' and 'acc-50' and
           (select count(*) from app.notifications n where n.intro_id = r.id and n.user_id = r.requester_id
             and n.kind in ('intro_completed', 'intro_closed')) <> 1")
N_SWEEP=$(q "select count(*) from app.intro_requests r where r.idempotency_key like 'sweep-%' and
            (select count(*) from app.notifications n where n.intro_id = r.id and n.kind = 'intro_expired') <> 1")
[ "$N_DONE" = "1" ] && [ "$N_REWARD" = "1" ] && [ "$N_RACE" = "0" ] && [ "$N_SWEEP" = "0" ] \
  || { echo "FAIL notify: completed=$N_DONE reward=$N_REWARD race_bad=$N_RACE sweep_bad=$N_SWEEP"; exit 1; }
echo "   10 confirms -> 1 completed + 1 reward notice; decline/confirm and sweep races -> 1 notice per intro"

echo "-- 8 parallel karma_correction calls for one reward post one correction"
STAFF=$(q "select test.user('race-staff')")
q "insert into app.staff (user_id, role) values ('$STAFF', 'support')" >/dev/null
SETTLE=$(q "select id from app.karma_txns where intro_id = '$INTRO' and kind = 'settle'")
LIFE_BEFORE=$(q "select lifetime_earned from app.karma_accounts where owner_kind = 'user' and owner_id = '$HUB'")
seq 1 8 | xargs -P 8 -I{} bash -c "$PSQL_CMD -At -c \"select app.karma_correction('$SETTLE', 'Review {}', '$STAFF') ->> 'txn_id'\" 2>&1" > "$TMP/cor.out"
COR_IDS=$(sort -u "$TMP/cor.out" | grep -c -v 'ERROR' || true)
COR_TXNS=$(q "select count(*) from app.karma_txns where kind = 'correction' and idempotency_key = 'correction:$SETTLE'")
LIFE_AFTER=$(q "select lifetime_earned from app.karma_accounts where owner_kind = 'user' and owner_id = '$HUB'")
[ "$COR_IDS" = "1" ] && [ "$COR_TXNS" = "1" ] && [ "$((LIFE_BEFORE - LIFE_AFTER))" = "25" ] && ! grep -q ERROR "$TMP/cor.out" \
  || { echo "FAIL correction: distinct=$COR_IDS txns=$COR_TXNS lifetime_drop=$((LIFE_BEFORE - LIFE_AFTER))"; cat "$TMP/cor.out"; exit 1; }
echo "   1 correction txn, every call returned it, lifetime reduced by 25 once"

echo "-- account_delete by the intermediary vs the target's confirm/decline (8 intros, in parallel)"
"${PSQL[@]}" -At >/dev/null <<SQL
set client_min_messages = warning;
create table test.delrace (n int primary key, mid uuid, tgt uuid, intro uuid);
grant select on test.delrace to authenticated;
select app.grant_karma('$RACER', 400, 'race:delete');
do \$\$
declare
  k int;
  v_mid uuid;
  v_tgt uuid;
  v_id uuid;
  v_racer uuid := '$RACER';
begin
  for k in 1..8 loop
    v_mid := test.user('del-mid-' || k);
    v_tgt := test.user('del-tgt-' || k);
    perform test.edge(v_racer, v_mid, 80, 4, 'private');
    perform test.edge(v_mid, v_tgt, 80, 4, 'network');
    perform test.login(v_racer);
    v_id := (api.intro_request(v_tgt, api.routes_find(v_tgt) -> 0 ->> 'id', 'Hello there', 'personal', null, 'del-' || k) ->> 'id')::uuid;
    perform test.login(v_mid);
    perform api.intro_forward(v_id);
    perform test.login(v_tgt);
    perform api.intro_accept(v_id);
    insert into test.delrace values (k, v_mid, v_tgt, v_id);
  end loop;
end \$\$;
SQL
q "select n, mid, tgt, intro from test.delrace order by n" | tr '|' ' ' > "$TMP/del_ids"
while read -r n mid tgt id; do
  ( as_user "$mid" "select api.account_delete('del-mid-$n') ->> 'deleted'" > "$TMP/del.$n" ) &
  if [ $((n % 2)) = 1 ]; then
    ( as_user "$tgt" "select api.intro_confirm('$id', 'k-del-$n') ->> 'status'" > "$TMP/act.$n" ) &
  else
    ( as_user "$tgt" "select api.intro_decline('$id') ->> 'status'" > "$TMP/act.$n" ) &
  fi
done < "$TMP/del_ids"
wait
DEL_OK=$(cat "$TMP"/del.* | grep -c '^true$' || true)
DEL_BAD=$(q "select count(*) from test.delrace d join app.profiles p on p.user_id = d.mid
             where p.deleted_at is null or exists (select 1 from auth.users u where u.id = d.mid)
                or exists (select 1 from app.relationship_edges e where e.rater_id = d.mid or e.ratee_id = d.mid)
                or (select balance from app.karma_accounts a where a.owner_kind = 'user' and a.owner_id = d.mid) <> 0")
INCONSISTENT=$(q "select count(*) from test.delrace d join app.intro_requests r on r.id = d.intro where not (
     (r.status = 'completed' and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'settle') = 1
                             and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'refund') = 0)
  or (r.status in ('declined', 'closed') and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'refund') = 1
                             and (select count(*) from app.karma_txns t where t.intro_id = r.id and t.kind = 'settle') = 0))
  or (select count(*) from app.notifications n where n.intro_id = r.id and n.user_id = r.requester_id
        and n.kind in ('intro_completed', 'intro_closed')) <> 1")
DSPLIT=$(q "select string_agg(status || '=' || c, ' ') from (select r.status, count(*) c from test.delrace d
            join app.intro_requests r on r.id = d.intro group by r.status order by r.status) x")
UNEXPECTED=$(cat "$TMP"/act.* | grep -v -E '^(completed|declined|closed)$|invalid_state' || true)
[ "$DEL_OK" = "8" ] && [ "$DEL_BAD" = "0" ] && [ "$INCONSISTENT" = "0" ] && [ -z "$UNEXPECTED" ] \
  || { echo "FAIL delete-race: deleted=$DEL_OK bad_erasure=$DEL_BAD inconsistent=$INCONSISTENT ($DSPLIT)"; cat "$TMP"/del.* "$TMP"/act.*; exit 1; }
echo "   8 accounts erased; every intro settled or refunded exactly once, 1 notice each ($DSPLIT)"

echo "-- ledger reconciles after the races"
BAD=$(q "select count(*) from app.reconcile() where not ok")
[ "$BAD" = "0" ] || { "${PSQL[@]}" -c "select * from app.reconcile()"; echo "FAIL reconcile"; exit 1; }
echo "   reconcile ok"
