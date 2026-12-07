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

# 3. Privilege snapshot: every app/api function, table and schema ACL.
"${PSQL[@]}" -d v1_template -f "$HERE/privileges_snapshot.sql" > "$WORK/privileges.txt"
"${PSQL[@]}" -d v1_reapply -f "$HERE/privileges_snapshot.sql" > "$WORK/privileges_reapply.txt"
if [ "${UPDATE_SNAPSHOT:-}" ]; then cp "$WORK/privileges.txt" "$HERE/expected_privileges.txt"; echo "  (snapshot updated)"; fi
diff -u "$HERE/expected_privileges.txt" "$WORK/privileges.txt" \
  || { echo "✗ privileges differ from expected_privileges.txt (UPDATE_SNAPSHOT=1 after review)"; exit 1; }
diff -u "$WORK/privileges.txt" "$WORK/privileges_reapply.txt" \
  || { echo "✗ re-applying migrations changed privileges"; exit 1; }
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
