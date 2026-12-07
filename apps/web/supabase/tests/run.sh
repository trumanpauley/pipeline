#!/usr/bin/env bash
# Runs the Pipeline V1 database tests against a throwaway local Postgres.
# No network, no Supabase project: a Supabase stub + the migrations + SQL tests.
#
#   bash apps/web/supabase/tests/run.sh            # everything (perf smoke test included)
#   SKIP_PERF=1 bash apps/web/supabase/tests/run.sh
#   PERF_USERS=2000 bash apps/web/supabase/tests/run.sh
#   ONLY=03_routing bash apps/web/supabase/tests/run.sh   # one SQL file, then stop
#
# Requires PostgreSQL 15+ binaries (initdb, pg_ctl, psql); defaults to the
# newest /usr/lib/postgresql/*/bin.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
PGBIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | sort -V | tail -1)")"
WORK="$(mktemp -d)"
PORT="${PGTEST_PORT:-55442}"
RUN_AS=()
cleanup() { [ -f "$WORK/log" ] && [ "${KEEP_LOG:-}" ] && cat "$WORK/log"; "${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

if [ "$(id -u)" = "0" ]; then
  chown -R postgres "$WORK" 2>/dev/null || { useradd -r postgres; chown -R postgres "$WORK"; }
  RUN_AS=(runuser -u postgres --)
fi
chmod 755 "$WORK"

"${RUN_AS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c max_connections=200 -c listen_addresses= -c fsync=off" -l "$WORK/log" start -w >/dev/null

export PGHOST="$WORK" PGPORT="$PORT" PGUSER=postgres PGDATABASE=postgres
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
MIGRATIONS=("$ROOT"/migrations/*.sql)

# 1. Template database: stub + migrations.
createdb v1_template
"${PSQL[@]}" -d v1_template -f "$HERE/supabase_stub.sql" >/dev/null
for m in "${MIGRATIONS[@]}"; do
  "${PSQL[@]}" -d v1_template -f "$m" >/dev/null 2>"$WORK/mig.err" || { cat "$WORK/mig.err"; echo "✗ $(basename "$m")"; exit 1; }
done
echo "✓ ${#MIGRATIONS[@]} migrations applied"

# 2. Idempotency: re-applying every migration on top must succeed and change no privileges.
createdb -T v1_template v1_reapply
for m in "${MIGRATIONS[@]}"; do
  "${PSQL[@]}" -d v1_reapply -f "$m" >/dev/null 2>"$WORK/mig.err" || { cat "$WORK/mig.err"; echo "✗ re-apply $(basename "$m")"; exit 1; }
done
echo "✓ migrations re-apply cleanly (idempotent)"

# 2b. Rollbacks: down in reverse order leaves no app/api objects; up again works.
# After rolling back migration k, the schema must match "migrations 1..k-1 only"
# (fingerprint: function bodies, columns, constraints, indexes, triggers, ACLs).
createdb v1_up_0
"${PSQL[@]}" -d v1_up_0 -f "$HERE/supabase_stub.sql" >/dev/null
for ((k=1; k<${#MIGRATIONS[@]}; k++)); do
  createdb -T "v1_up_$((k-1))" "v1_up_$k"
  "${PSQL[@]}" -d "v1_up_$k" -f "${MIGRATIONS[$((k-1))]}" >/dev/null 2>"$WORK/mig.err" || { cat "$WORK/mig.err"; exit 1; }
  "${PSQL[@]}" -d "v1_up_$k" -f "$HERE/schema_fingerprint.sql" > "$WORK/fp_up_$k.txt"
done
createdb -T v1_template v1_rollback
for ((i=${#MIGRATIONS[@]}-1; i>=0; i--)); do
  down="$ROOT/rollbacks/$(basename "${MIGRATIONS[$i]}" .sql).down.sql"
  [ -f "$down" ] || { echo "✗ missing rollback for $(basename "${MIGRATIONS[$i]}")"; exit 1; }
  "${PSQL[@]}" -d v1_rollback -f "$down" >/dev/null 2>"$WORK/mig.err" || { cat "$WORK/mig.err"; echo "✗ rollback $(basename "$down")"; exit 1; }
  if [ "$i" -ge 1 ]; then
    "${PSQL[@]}" -d v1_rollback -f "$HERE/schema_fingerprint.sql" > "$WORK/fp_down.txt"
    diff -u "$WORK/fp_up_$i.txt" "$WORK/fp_down.txt" > "$WORK/fp.diff" \
      || { head -40 "$WORK/fp.diff"; echo "✗ $(basename "$down") does not restore the state after migration $i"; exit 1; }
  fi
done
LEFT="$("${PSQL[@]}" -At -d v1_rollback -c "select count(*) from pg_namespace where nspname in ('app', 'api')")"
[ "$LEFT" = "0" ] || { echo "✗ rollbacks left the app/api schemas behind"; exit 1; }
for m in "${MIGRATIONS[@]}"; do
  "${PSQL[@]}" -d v1_rollback -f "$m" >/dev/null 2>"$WORK/mig.err" || { cat "$WORK/mig.err"; echo "✗ re-apply after rollback $(basename "$m")"; exit 1; }
done
echo "✓ rollbacks drop everything in reverse order; migrations apply again afterwards"

# 3. Privilege snapshot: every app/api function, table and schema ACL.
"${PSQL[@]}" -d v1_template -f "$HERE/privileges_snapshot.sql" > "$WORK/privileges.txt"
"${PSQL[@]}" -d v1_reapply -f "$HERE/privileges_snapshot.sql" > "$WORK/privileges_reapply.txt"
if [ "${UPDATE_SNAPSHOT:-}" ]; then cp "$WORK/privileges.txt" "$HERE/expected_privileges.txt"; echo "  (snapshot updated)"; fi
diff -u "$HERE/expected_privileges.txt" "$WORK/privileges.txt" \
  || { echo "✗ privileges differ from expected_privileges.txt (UPDATE_SNAPSHOT=1 after review)"; exit 1; }
diff -u "$WORK/privileges.txt" "$WORK/privileges_reapply.txt" \
  || { echo "✗ re-applying migrations changed privileges"; exit 1; }
"${PSQL[@]}" -d v1_rollback -f "$HERE/privileges_snapshot.sql" > "$WORK/privileges_rollback.txt"
diff -u "$WORK/privileges.txt" "$WORK/privileges_rollback.txt" \
  || { echo "✗ privileges differ after rollback + re-apply"; exit 1; }
echo "✓ privileges match snapshot ($(grep -c '^fn ' "$WORK/privileges.txt") functions)"

# 4. SQL test files, each in a fresh copy of the template.
TOTAL=0
for t in "$HERE"/sql/${ONLY:-*}.sql; do
  name="$(basename "$t" .sql)"
  createdb -T v1_template "t_$name"
  "${PSQL[@]}" -d "t_$name" -f "$HERE/helpers.sql" >/dev/null
  OUT="$("${PSQL[@]}" -d "t_$name" -f "$t" 2>&1)" || { echo "$OUT" | tail -30; echo "✗ $name"; exit 1; }
  echo "$OUT" | grep '^-- ' || true
  N="$("${PSQL[@]}" -At -d "t_$name" -c "select case when is_called then last_value else 0 end from test.assertions")"
  TOTAL=$((TOTAL + N))
  echo "✓ $name ($N assertions)"
done

[ "${ONLY:-}" ] && { echo "✓ ONLY=$ONLY done ($TOTAL assertions)"; exit 0; }

# 5. Synthetic seed loads and reconciles.
createdb -T v1_template v1_seed
"${PSQL[@]}" -d v1_seed -f "$ROOT/seed/synthetic.sql" >/dev/null
BAD="$("${PSQL[@]}" -At -d v1_seed -c "select count(*) from app.reconcile() where not ok")"
[ "$BAD" = "0" ] || { "${PSQL[@]}" -d v1_seed -c "select * from app.reconcile()"; echo "✗ seed reconcile"; exit 1; }
echo "✓ synthetic seed: $("${PSQL[@]}" -At -d v1_seed -c "select count(*) || ' people, ' || (select count(*) from app.relationship_edges) || ' edges, ' || (select count(*) from app.communities) || ' communities' from app.profiles"), reconcile ok"

# 6. Concurrency (parallel psql sessions).
createdb -T v1_template v1_conc
"${PSQL[@]}" -d v1_conc -f "$HERE/helpers.sql" >/dev/null
export PSQL_CMD="${PSQL[*]} -d v1_conc"
bash "$HERE/concurrency.sh"
echo "✓ concurrency tests passed"

# 7. Performance smoke test (prints timings, never fails on them).
if [ -z "${SKIP_PERF:-}" ]; then
  createdb -T v1_template v1_perf
  "${PSQL[@]}" -d v1_perf -f "$HERE/helpers.sql" >/dev/null
  PSQL_CMD="${PSQL[*]} -d v1_perf" bash "$HERE/perf.sh"
fi

echo "✓ all Pipeline V1 database tests passed ($TOTAL SQL assertions)"
