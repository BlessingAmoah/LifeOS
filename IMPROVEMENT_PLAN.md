# LifeOS: remaining improvements and release checks

## Usability follow-up from `11bb3dc`

The seven changes are in the local build. The following details were still
visible in populated browser captures, even though the page-width checks passed.

- [x] **Budget: keep amounts and search readable on narrow phones.** At
  320 px, `$100.00` wraps its final digit onto another line and the search
  placeholder shows only “Fin”. At 390 px the search prompt is still cut off.
  In [BudgetPlanner.css](frontend/src/components/BudgetPlanner.css), let the
  category name move above the numbers when needed. Give each amount enough
  room for the whole value, including cents. Use a labeled search button that
  expands into a full-width field when space is tight. Extend the workspace
  smoke to check the rendered text, not just button bounds, with `$100.00`
  and `$1,234.56` at both widths. Retain 44 px targets and at least two
  complete rows at 320×667 and three at 390×844 in the 12-category fixture.
- [x] **Net Worth: remove the repeated snapshot explanation.** In
  [Financial.tsx](frontend/src/pages/Financial.tsx), the paragraph below
  “New Manual Snapshot” repeats the dated snapshot's info panel. Keep one
  accessible help trigger available even before the first snapshot. Test
  empty and populated states, Escape and focus return. Keep invalid-value
  warnings visible without opening help.

Both fixes are verified locally by the workspace browser smoke; this is not a
production deployment confirmation.

Before-fix captures with synthetic data (local only, ignored by Git):

![Budget at 320 px: split cents and clipped search](docs/local-mockups/review-11bb3dc/budget-320.png)
![Net Worth at 390 px: instructions above the dated snapshot](docs/local-mockups/review-11bb3dc/snapshot-390.png)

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
