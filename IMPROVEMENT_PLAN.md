# LifeOS improvement plan: remaining work

Run a limited pilot before a broad rollout. The product hypothesis is that a
shared view of today's tasks, payments and deadlines is useful enough to return
to; neither retention nor production capacity has been established.

## P1 — Accessibility and reliability

- [ ] Verify on iPhone Safari and Android Chrome (including the on-screen
  keyboard and realistic data), at actual 200% browser zoom, and with screen
  readers. Confirm announcements, touch targets, contrast and whether users
  interpret unlogged values and can find documents outside the current folder.
  Local Chromium checks are not a full WCAG 2.2 AA audit.
- [ ] Audit the remaining history lists and counters for false-empty and
  unlabeled stale states. A failed request must not suggest recreating a record
  that may already exist.

### 8. Hosted staging recovery and incident response

**Blocked:** Central US App Service B1 quota is 2 of 2; staging needs 3 total.
The staging resource group is empty. Do not provision services without separate
approval or use production resources, credentials or data for the rehearsal.

- [ ] Request the quota increase and rerun a provider-level Azure what-if with
  the [staging template](infra/main.bicep).
- [ ] In isolated staging, check migrations and rehearse mixed-version rollout,
  old-client behavior, migration failure and application rollback. Restore
  PostgreSQL and uploaded Blob files to separate targets and verify a synthetic
  user can open the restored file. Agree and verify recovery-time and
  data-loss targets before expanding access.
- [ ] Assign an incident owner and backup. Exercise hosted readiness, HTTP 5xx
  alert delivery and resolution, and live email deliverability. Add and test
  backlog monitoring, along with the remaining signals in the
  [release and recovery checklist](README.md#release-and-recovery-checklist).

### 9. Establish measured capacity

- [ ] Reduce dashboard request cost. Check whether noncritical reads can be
  deferred or profile-dependent reads can begin sooner without weakening
  reminders, unavailable states or account isolation. Measure on representative
  mobile hardware and networking.
- [ ] Test long histories, large exports, PDF previews, receipts and document
  lists. Page large lists without changing totals; stream or queue expensive
  work where measurements justify it. Check memory and database time during
  simultaneous imports and ordinary check-ins; add progress, cancellation
  and retry where warranted.
- [ ] Budget database connections across replicas and overlapping releases
  (the pool allows 20 connections per process). Verify the hourly notification
  job's purpose; retire unused work or coordinate batching, retries and
  idempotency. Test concurrent instances and restarts, including Gmail and
  market-price job recovery.
- [ ] Run an isolated staged capacity trial with synthetic data. Ramp from 10
  to 50 to 100 concurrent users, then forecast peak and twice that peak if safe.
  Include reads, edits, searches, month-end imports and jobs with realistic
  think times. Hold forecast peak for an hour. Record saturation, recovery
  and cost per active user; stop on inconsistent data or sustained overload.

Proposed targets at forecast peak: p95 ordinary reads under 500 ms, writes
under 1 s, unexpected failures below 1%, no lost or duplicate records, and
queues draining after the peak. Measure imports separately by file size.
Mobile targets: p75 LCP ≤2.5 s, INP ≤200 ms and CLS ≤0.1. Publish the tested
ceiling and bottleneck before increasing invitations.

### 10. Privacy and support

- [ ] Reconcile public copy with actual storage, backup coverage, recovery,
  optional Gmail discovery, processors, analytics and retention. Avoid
  absolute privacy claims. Replace the Terms page's changing “Last Updated”
  date with an approved revision date and review before public signup.
- [ ] Set up accountable support with confirmation and response expectations.
  Define verification, scope, timelines and status for full export and deletion,
  including files, derived drafts and backup expiry. Test with a synthetic
  account. A Finance ZIP is not a full backup; do not request sensitive
  attachments by ordinary email.
- [ ] Before wider Gmail access, verify provider approvals and costs; explain
  mailbox permission, processing scope and historical scanning. Test pause,
  reconnect, disconnect and data removal. Keep expansion into other modules
  off unless separately approved. Obtain independent privacy and security
  sign-off before public use.

## P2 — Validate demand before extending Finance

- [ ] Evaluate income reversals, pending-to-posted transitions and stable
  institution IDs across overlapping statements. Define budget, cash-flow,
  reconciliation and undo behavior. Preserve legitimate identical purchases
  and test corrections without double-counting income.
- [ ] For investment performance, distinguish contributions, withdrawals,
  dividends, brokerage cash and price changes. Do not label gain/loss as total
  return. Keep unsupported trades preview-only until rules and tests are approved.
- [ ] Test recovery after closing a review tab, using an unsupported file or
  receiving bank activity after payroll. Explain what was retained and what to
  do next. Consider cross-device review storage only after consent, retention
  and deletion rules are agreed. Do not expand bank connections, mailboxes,
  OCR or money movement as a substitute for core workflow fixes.

## Pilot and launch decision

- [ ] Observe 8–12 new participants, at least half on phones, without coaching.
  Use fictional data. Ask them to start and reschedule a task, locate a deadline
  and distinguish a matched bank account from a posted deposit. Measure task
  completion, wrong turns, time and trust concerns. Fix repeated blockers.
- [ ] After release and privacy checks, run a four-week opt-in pilot with
  30–50 participants. Use consented, content-free events or interviews to
  observe activation by device, repeat use, abandonment and support requests.
- [ ] Compare results to proposed goals: ≥80% complete the primary task unaided,
  median under two minutes from verified sign-in to first useful save, and
  ≥30% of activated users make a meaningful action in days 22–28. Report raw
  counts and evaluate monthly Finance users over a second pay cycle.
- [ ] Expand only if core tasks are repeatable, access and data-integrity
  blockers are resolved, and staging meets capacity and recovery targets.
  If users do not return, narrow the product around workflows they repeat.
