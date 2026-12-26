---
name: lifeos-release-preflight
description: Release approved LifeOS designs and authorized migration work, run the release gate, and diagnose failed GitHub Actions deployments.
---

# LifeOS release preflight

## When to commit and push automatically

- An explicit approval of a LifeOS design authorizes implementation, verification, commit, and push in the same task. Do not wait for a separate "commit & push" request. A request for a preview or review alone does not authorize implementation or release.
- When an authorized task creates or changes a database migration, include the migration and its dependent code in the validated release and commit and push them without asking again. Rehearse migrations on disposable PostgreSQL. This authorizes publishing migration files, not manually running migrations against production or changing production access settings.
- Stop before committing or pushing if a security-sensitive change or finding needs human attention, such as changes to authentication, authorization, credentials, or production access controls. Explain what needs review and wait for explicit approval to release. Respect any instruction to keep changes local, and do not bypass tool permissions, branch protection, or a failed release gate.

## Release steps

1. Confirm the branch, intended files, and release authorization under the rules above. Run `git status --short --branch` and `git diff --check`. Do not stage unrelated changes or use production credentials for testing.
2. Check both Azure deployment workflows in GitHub Actions. Match runs to their commit SHA and inspect the first failed step and its logs. If `release-checks / candidate` failed and `build-and-deploy` was skipped, fix the candidate check rather than changing Azure settings. The Employment feedback input and the Finance reporting assertions have blocked both workflows in this way. Do not retry an old SHA to test a fix on a new SHA.
3. Use Node.js 24 and PostgreSQL server tools (`pg_config`, `initdb`, and `pg_ctl`). Restore missing packages with `npm ci --prefix backend`, `npm ci --prefix database`, and `npm ci --prefix frontend` as needed. If Chromium is missing, run `npx playwright install chromium` from `frontend`; on Ubuntu CI, the workflow installs it with `--with-deps`.
4. From the repository root, run `bash .github/scripts/check-release.sh` on the exact candidate. This is the command used by both deployment workflows. It runs lint, builds, frontend regression and browser suites, and signed-in checks and migration rehearsal on a disposable PostgreSQL cluster. Targeted tests are useful for diagnosis but do not replace the gate. If any check fails, fix it and rerun the gate before pushing or deploying. If local and hosted results differ, reproduce on Linux with the CI Node and Chromium versions, or use the pull-request release check; do not lower or skip assertions.
5. Once the exact candidate passes, commit the scoped changes and push to the intended remote branch. Verify the remote SHA and inspect the workflows for that SHA. Report candidate checks, deployment and hosted smoke separately. Frontend-only pushes do not normally trigger the backend; if an earlier required backend deployment failed, call out that it still needs release. Never infer that migrations or deployment succeeded from a successful push.
