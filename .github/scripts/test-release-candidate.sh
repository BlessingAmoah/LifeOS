#!/usr/bin/env bash
set -euo pipefail

pgbin="$(pg_config --bindir)"
test -x "$pgbin/initdb" && test -x "$pgbin/pg_ctl"
cluster="$(mktemp -d "${RUNNER_TEMP:-/tmp}/lifeos-pg.XXXXXXXX")"
trap 'if [[ -f "$cluster/data/postmaster.pid" ]]; then "$pgbin/pg_ctl" -D "$cluster/data" -m fast -w stop || exit 1; fi; rm -rf -- "$cluster/data" "$cluster/migration-fixture"; rm -f -- "$cluster/postgres.log" "$cluster/candidate.dump"; rmdir -- "$cluster"' EXIT

"$pgbin/initdb" -D "$cluster/data" -A trust --no-locale -E UTF8
"$pgbin/pg_ctl" -D "$cluster/data" -l "$cluster/postgres.log" \
  -o "-k $cluster -p 55434 -c listen_addresses=''" -w start

(cd backend && DATABASE_URL= LIFEOS_TEST_PG_SOCKET="$cluster" node --test tests/*.test.js)
"$pgbin/createdb" -h "$cluster" -p 55434 lifeos_candidate
export DATABASE_URL="postgresql:///lifeos_candidate?host=$cluster&port=55434&sslmode=disable"
(cd database && if npm run migrate -- --check; then
  echo "::error::Migration check accepted a database with no migration history"
  exit 1
fi)
(cd database && npm run migrate && npm run migrate -- --check)

fixture="$cluster/migration-fixture"
mkdir -p "$fixture/scripts"
cp database/scripts/migrate.js "$fixture/scripts/"
cp -R database/migrations "$fixture/migrations"
ln -s "$PWD/database/node_modules" "$fixture/node_modules"
printf 'CREATE TABLE release_rehearsal_rollback (id integer);\nSELECT 1 / 0;\n' \
  > "$fixture/migrations/999_release_rehearsal.sql"
if output=$(node "$fixture/scripts/migrate.js" 2>&1) || [[ "$output" != *"division by zero"* ]]; then
  printf 'Expected the synthetic migration to fail at division by zero.\n%s\n' "$output" >&2
  exit 1
fi
rollback=$("$pgbin/psql" -XAt -v ON_ERROR_STOP=1 "$DATABASE_URL" -c "
  SELECT to_regclass('release_rehearsal_rollback') IS NULL
    AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '999_release_rehearsal')")
if [[ "$rollback" != t ]]; then
  printf '%s\n' 'Failed migration left behind a schema change or history entry.' >&2
  exit 1
fi
echo 'Migration failure rehearsal passed: both schema changes and ledger insert are absent.'
node frontend/tests/release-candidate.mjs "$cluster" "$pgbin"
