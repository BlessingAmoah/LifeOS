# LifeOS — remaining improvements and fixes

## Priority 2 — Budget and Finance

- [ ] **Transactions:** Combine the repeated heading, filter and result
  count. Aim for the first record by y=450 at 390 px, without hiding
  New Transaction or Import.
- [ ] **Investment reporting:** Separate contributions, withdrawals,
  dividends, brokerage cash and price changes. Do not present gain/loss
  as total return. Keep unsupported trades preview-only pending approval.

## Priority 2 — Compact cards and navigation

- [ ] **Help and overlays:** Use [ShortHelp](./frontend/src/components/ShortHelp.tsx)
  for short definitions and [DetailPanel](./frontend/src/components/DetailPanel.tsx)
  for longer examples, lists and breakdowns. Support hover, focus, tap,
  keyboard and Escape. Keep values, next actions, deadlines, errors,
  consent and financial warnings visible without opening help.
- [ ] **Tasks:** Put local end-of-day rules beside Due date behind ⓘ.
  Remove the redundant empty “Other open to-dos (0)” section.
- [ ] **Health:** Group Trends and Weekly Summary under Reports to avoid
  a lone second-row tab. Position the empty History message beside Add past log.
- [ ] **Identity, Christian Life and Personal Growth:** Lead with the current
  statement or latest reflection. Move secondary prompts and explanations
  into help. Compact Grace Log filters without losing the selected scope.
- [ ] **Quarterly Audit:** Combine period and progress, hide empty Saved
  next steps and remove repeated pillar status. Bring the first editable
  field higher without obscuring it behind the sticky Save bar.
- [ ] **Employment, Immigration and Financial Planning:** Remove duplicate
  creation buttons and oversized illustrations from empty views. Use
  one clear action and a short hint. Check Feedback, Goals, Notes and Plans.
- [ ] **Immigration Overview:** Bring active status, pending cases and
  checklist counts closer to Next up. Link to details without pushing
  critical or overdue reminders out of view.
- [ ] **Documents and Profile:** Test long filenames with ⋯ still reachable.
  Rename “Download my data” to “Download Finance data” to match the scope.
- [ ] **Public pages:** Add searchable FAQ topics and expandable answers.
  Put contact actions before support explanations. Add jump links to
  Privacy and Terms without hiding the full legal text.

## Engineering and automated checks

- [ ] Extend the [responsive audit](./frontend/tests/smoke-card-contrast.mjs)
  to Financial Planning. Check the first meaningful result or edit in more
  workspaces, not just the first primary button. Add separate public-page checks.
- [ ] Test empty, loading, failed, stale and populated histories and
  counters in the remaining views. Never show a failed read as zero or
  invite users to recreate records. Verify retry, long labels, negative
  values, multiple currencies, sheet focus return and draft preservation.
- [ ] Remove remaining native `alert()` and `confirm()` calls from legacy
  components or retire those components after verifying they are unused.
- [ ] Review production and development dependency reports separately.
  Prioritize applicable high and critical advisories and test targeted upgrades.
- [ ] Reduce nonessential Dashboard requests without delaying reminders
  or mixing accounts. Measure request count and time to first useful action.
- [ ] Load-test long histories, exports, PDFs, receipts and document lists
  during concurrent imports and check-ins. Measure memory and database time;
  add pagination, progress, cancellation and retry where needed.
- [ ] Size database pools for overlapping releases and replicas. Test job
  recovery after restarts, including Gmail and price updates. Prevent
  duplicate processing and decide whether to retire the legacy inbox job.

## After deployment — verification and owner decisions

- [ ] Confirm the deployed frontend serves the intended bundle and verify
  backend readiness and signed-in workflows against the intended release.
- [ ] Test iPhone Safari and Android Chrome with the keyboard open, real
  200% browser zoom and screen readers. Check announcements, contrast,
  calendar reachability, overlays and touch-only editing.
- [ ] Observe users checking off a habit, adding an expense, finding a
  category's remaining budget, locating a file outside the current folder
  and finding the next deadline. Record time, wrong turns and completion.
- [ ] Measure mobile performance on representative networks. Target p75
  LCP ≤2.5 s, INP ≤200 ms and CLS ≤0.1.
- [ ] Verify Gmail approvals, costs, reconnection, reported sync failures
  and data removal with a consenting test mailbox.
- [ ] Reconcile public privacy claims with storage, backups, recovery,
  processors, analytics, Gmail discovery and retention. Assign support
  ownership and define verification, response times, export and deletion
  scope, including files, drafts and backup expiry. Test with a synthetic account.
- [ ] Decide whether cross-device review storage is needed only after
  consent, retention and deletion rules are agreed.
