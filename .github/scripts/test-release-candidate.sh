#!/usr/bin/env bash
set -euo pipefail

pgbin="$(pg_config --bindir)"
test -x "$pgbin/initdb" && test -x "$pgbin/pg_ctl"
cluster="$(mktemp -d "${RUNNER_TEMP:-/tmp}/lifeos-pg.XXXXXXXX")"
trap 'if [[ -f "$cluster/data/postmaster.pid" ]]; then "$pgbin/pg_ctl" -D "$cluster/data" -m fast -w stop || exit 1; fi; rm -rf -- "$cluster/data"; rm -f -- "$cluster/postgres.log"; rmdir -- "$cluster"' EXIT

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
node frontend/tests/release-candidate.mjs "$cluster"
