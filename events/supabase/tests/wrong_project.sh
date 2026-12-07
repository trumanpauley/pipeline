#!/usr/bin/env bash
# Simulates running 0001 by mistake in the experiment/landing project: a
# database with public.participants and an RPC granted to anon. The migration
# must abort with the guard error and leave that database exactly as it was.
# Invoked by run.sh with PG* env vars set and MIGRATION / HERE exported.
set -euo pipefail
DB=wrong_project
q() { psql -X -q -At -d "$DB" -c "$1"; }

psql -X -q -v ON_ERROR_STOP=1 -c "create database $DB" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$HERE/supabase_stub.sql" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null <<'SQL'
create table public.participants (id uuid primary key);
create function public.experiment_rpc() returns int language sql as $$ select 1 $$;
grant execute on function public.experiment_rpc() to anon, authenticated;
SQL

BEFORE="$(psql -X -q -d "$DB" -f "$HERE/privileges_snapshot.sql")"

fail() { echo "FAIL wrong-project: $*" >&2; exit 1; }
check_untouched() { # label
  [ "$(q "select to_regclass('public.events') is null")" = t ] || fail "$1: public.events was created"
  [ "$(q "select count(*) from pg_extension where extname = 'pgcrypto'")" = 0 ] || fail "$1: pgcrypto installed"
  [ "$(q "select has_function_privilege('anon', 'public.experiment_rpc()', 'execute')")" = t ] \
    || fail "$1: anon lost execute on experiment_rpc"
  [ "$(psql -X -q -d "$DB" -f "$HERE/privileges_snapshot.sql")" = "$BEFORE" ] || fail "$1: privileges changed"
}

# 1. As the Supabase SQL editor / CI would run it (stop on first error).
if OUT="$(psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$MIGRATION" 2>&1)"; then
  fail "migration succeeded in the wrong project"
fi
grep -q "Pipeline Events migration aborted: found public.participants" <<<"$OUT" || fail "guard error missing: $OUT"
check_untouched "ON_ERROR_STOP=1"

# 2. Plain psql without ON_ERROR_STOP keeps going after errors; the single
#    transaction must still roll everything back.
OUT="$(psql -X -q -d "$DB" -f "$MIGRATION" 2>&1 || true)"
grep -q "Pipeline Events migration aborted" <<<"$OUT" || fail "guard error missing (no ON_ERROR_STOP)"
check_untouched "no ON_ERROR_STOP"

psql -X -q -c "drop database $DB" >/dev/null
echo "-- wrong project: guard aborted, experiment_rpc still granted to anon, nothing created"
