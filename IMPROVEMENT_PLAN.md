# LifeOS: remaining improvements and release checks

## 30-day personal trial

- [ ] Keep the existing budget spreadsheet for the first month and reconcile
  totals weekly before relying on LifeOS alone. A personal trial is not
  approval for a broader rollout.

## Release sign-off

- [ ] Complete the [manual release sign-off](README.md#manual-release-sign-off):
  physical-device accessibility, first-time usability, the Gmail pilot,
  privacy and support, and the review-sync decision.
- [ ] Confirm the partial Azure staging resource group was removed so it
  cannot continue accruing charges. Hosted staging was canceled after both
  private PostgreSQL SKUs were rejected, and its signed-in smoke did not run.
  Do not dispatch the staging workflow against the old production URL.
  Keep production probes read-only.
- [ ] For the next release, confirm the hosted frontend serves the expected
  build with compression and the backend passes liveness and readiness.
  Repeat the mobile `/login` lab check (p75 LCP at most 2.5 s and CLS at most
  0.1); lab recovery tap timing is not field INP.
