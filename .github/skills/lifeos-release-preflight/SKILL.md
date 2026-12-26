---
name: lifeos-release-preflight
description: Run the LifeOS release gate and diagnose failed GitHub Actions deployments. Use before pushing release changes, retrying a failed release, or deploying the frontend or backend.
---

# LifeOS release preflight

1. Confirm the branch, intended files, and release authorization. Run `git status --short --branch` and `git diff --check`. Do not stage unrelated changes or use production credentials for testing.
2. Check both Azure deployment workflows in GitHub Actions. Match runs to their commit SHA and inspect the first failed step and its logs. If `release-checks / candidate` failed and `build-and-deploy` was skipped, fix the candidate check rather than changing Azure settings. The Employment feedback input and the Finance reporting assertions have blocked both workflows in this way. Do not retry an old SHA to test a fix on a new SHA.
3. Use Node.js 24 and PostgreSQL server tools (`pg_config`, `initdb`, and `pg_ctl`). Restore missing packages with `npm ci --prefix backend`, `npm ci --prefix database`, and `npm ci --prefix frontend` as needed. If Chromium is missing, run `npx playwright install chromium` from `frontend`; on Ubuntu CI, the workflow installs it with `--with-deps`.
4. From the repository root, run `bash .github/scripts/check-release.sh` on the exact candidate. This is the command used by both deployment workflows. It runs lint, builds, frontend regression and browser suites, and signed-in checks and migration rehearsal on a disposable PostgreSQL cluster. Targeted tests are useful for diagnosis but do not replace the gate. If any check fails, fix it and rerun the gate before pushing or deploying. If local and hosted results differ, reproduce on Linux with the CI Node and Chromium versions, or use the pull-request release check; do not lower or skip assertions.
5. After an authorized push or deployment, verify the remote SHA and inspect the workflows for that SHA. Report candidate checks, deployment and hosted smoke separately. Frontend-only pushes do not normally trigger the backend; if an earlier required backend deployment failed, call out that it still needs release. Never infer that migrations or deployment succeeded from a successful push.
