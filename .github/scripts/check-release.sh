#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

if ! node -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)'; then
  echo 'Use Node.js 24 to match the GitHub Actions release runner.' >&2
  exit 1
fi

if ! pgbin="$(pg_config --bindir)" || [[ ! -x "$pgbin/initdb" || ! -x "$pgbin/pg_ctl" ]]; then
  echo 'Install PostgreSQL server tools and put their pg_config on PATH.' >&2
  exit 1
fi

npm run lint --prefix backend
npm run lint --prefix frontend
npm run build --prefix backend
VITE_API_URL= npm run test:release --prefix frontend
bash .github/scripts/test-release-candidate.sh
