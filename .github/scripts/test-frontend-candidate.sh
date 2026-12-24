#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../../frontend"
test -f dist/index.html
node --test --test-concurrency=1 tests/*.test.mjs
for test in tests/smoke-*.mjs; do
  if [[ "$test" != tests/smoke-signed-in.mjs ]]; then node "$test"; fi
done
node tests/smoke-card-contrast.mjs --responsive-audit
