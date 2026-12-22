# LifeOS improvement plan

**Review: December 21, 2026 · Source baseline: `e3df4cb` · Implementation status tracked below**

## Recommendation

**Fix mobile access and misleading data states before inviting more users. Then run
a limited pilot, not a broad public rollout.** The strongest reason to return is
being able to answer “What needs my attention today?” across tasks, payments and
important dates. The biggest risk is asking people to navigate a large system and
entrust it with personal records before they experience that benefit.

The desktop layout is easier to scan than the phone layout. The most important
visual problem is hierarchy, not the color palette: navigation, account identity,
filters and explanatory text often take priority over the work people came to do.
Keep the label-sized actions, stable selection highlights and responsive grids.
Spend the next iteration on visibility, trust and finishing common tasks.

**Evidence limits.** Reviewed the previous plan against the routes, components,
API handlers, jobs, tests and release workflows. Checked the local production
frontend build in Chromium with synthetic responses, not real user accounts.
Measured 14 screens at 320, 390 and 1280 CSS pixels wide, 844 high; additionally
checked header hit targets at 768. Screens: landing, sign-in, dashboard, Tasks,
Transactions, Payroll, Budgets, Immigration, Employment, Habits, Health,
Documents, Identity and Profile. Not every editor, device or state was exercised.
No production traffic, hosting configuration, backup restore, real-user analytics,
load test or user interviews were assessed. Capacity and retention are unknown.

## P0 — Fix before expanding access

### 1. Make mobile navigation and sign-out reachable — Completed locally

**Reproduced.** With a short email as the display name, the fixed header covered
the center of **Sections** at 320 and 390 px. Logout started at x=370 and was
about 95 px wide. It was entirely off-screen at 320 and mostly clipped at 390.
The document itself had no horizontal overflow, so a page-width test missed it.
The layout reserves 60 px even when the welcome text makes the header taller.

- [x] Fit the brand, search, sections and account access on one compact row.
  Move the greeting and Logout into a clearly labeled account menu on small
  screens. Let the layout follow the actual header height. Give the avatar a
  meaningful accessible name rather than just an initial.
- [x] Verify with real clicks and keyboard navigation at 320, 390, 768 and
  1280 px, including half-width reflow at DPR 2, a long email and a long preferred name. Open Sections,
  switch modules, open Profile, dismiss with Escape and sign out without
  hidden controls, accidental taps or covered focus.

Verification: frontend production build, all 32 frontend tests and
[local Chromium navigation smoke](frontend/tests/smoke-dashboard-navigation.mjs) passed.
Browser zoom was approximated by a half-width viewport at DPR 2; browser-native
zoom and production deployment were not tested.

Evidence: [Navbar](frontend/src/components/Navbar.tsx),
[header CSS](frontend/src/components/Navbar.css), [layout CSS](frontend/src/components/Layout.css).

### 2. Never imply that missing or overdue records are clear — Completed locally

**Reproduced.** Returning 503 for the checklist and case-notes requests on
Immigration → Overview produced “No documents in checklist yet” and “No case
notes yet.” Someone could recreate records or conclude no follow-up is needed.

**Source finding.** The dashboard Immigration card looks for a future deadline
before choosing its message. With overdue items only, it can say “All clear”
while the same dashboard lists overdue work. The card does not include all
status expirations and appointments shown inside Immigration.

- [x] Separate failed requests from empty results in the checklist, notes,
  uploaded files and milestones. Show a retry action and date cached results
  when refresh fails instead of presenting them as current.
- [x] Give overdue manual deadlines precedence on the dashboard. Label its
  manual-deadline scope explicitly and link to individual deadline records
  from the dashboard, expanded reminders and Immigration's overdue preview.
- [x] Verify empty notes, overdue-only, overdue + future, completed-only,
  expiring status, partial failure, stale records and retry recovery.

Verification: frontend production build, all 32 frontend tests and
[local Chromium reminder smoke](frontend/tests/smoke-immigration-reminders.mjs) passed.

Evidence: [Immigration](frontend/src/pages/Immigration.tsx),
[dashboard reminder logic](frontend/src/pages/Dashboard.tsx).

### 3. Make the investments list agree with the portfolio — Completed locally

**Source finding.** The API defaults to 100 holdings. Finance requests one page
and builds the account list and sort order from that response. A holding or an
entire account can disappear from the controls even when included in totals.

- [x] Apply type, account, currency grouping and ordering before pagination.
  Source the account choices independently of the current page. Offer a visible
  result range and page controls, and distinguish portfolio totals from filtered
  results. Keep unpriced amounts last within each currency.
- [x] Seed 101+ holdings, with the highest-value holding and a unique account
  beyond the initial page. Both must be discoverable immediately. Verify ties,
  unlinked and archived accounts, deletion on the last page and unchanged totals.

Verification: both production builds, the disposable PostgreSQL Finance suite
with 101 holdings, all 31 frontend tests and the
[mobile Chromium holdings smoke](frontend/tests/smoke-investment-pages.mjs) passed.
No database migration is needed. Deploy the backend before the updated frontend;
the existing investment list endpoint remains compatible with older clients.

Evidence: [investment API](backend/src/routes/investments.ts),
[holdings browser](frontend/src/components/InvestmentValuations.tsx).

## P1 — Make the first visit and daily use easier

### 4. Show the benefit before asking for registration — Completed locally

**Measured.** On a 390 × 844 phone the first Get Started link in the landing
call-to-action began around y=3,664. The first screen was a long introduction
and the beginning of a feature card. The sign-in submit control measured just
46 × 20 px and looked like an unstyled browser button. Sign-up uses the same
class. The public footer is also long on small screens.

- [x] Put **Sign in** and **Get started** in the first viewport. Show a small
  realistic example of today's plan, a payment and an appointment instead of
  another paragraph. Keep private data out of the example. Explain that manual
  entry works without linking a mailbox or uploading a bank statement.
- [x] Give sign-in and sign-up a deliberate primary button, visible focus,
  readable inline errors and clear progress. Make verification, resend and
  reset easy to finish after switching to an email app. Keep help and legal
  links, but replace the repeated marketing footer inside the app.
- [x] Offer an optional first task, habit or expense. People can skip setup,
  choose a starting workflow and reopen the dashboard's Getting started panel.
  Saving module visibility preferences remains part of item 6.

**Verification:** The [first-visit Chromium smoke](frontend/tests/smoke-first-visit.mjs)
verified both landing actions are clickable without scrolling at 320, 390 and
1280 px. At 390 px it covered sign-up, verification failure and resend, coming
back from another tab, skipping and reopening the starter, saving a first task,
password reset and returning to the requested page after sign-in. The frontend
build, all 31 frontend tests and the mobile dashboard navigation smoke passed.
Email was simulated; live deliverability and unaided comprehension still need
validation in staging and the pilot.

Evidence: [landing](frontend/src/pages/Landing.tsx), [sign-in](frontend/src/pages/Login.tsx),
[registration](frontend/src/pages/Register.tsx), [auth styles](frontend/src/pages/Auth.css).

### 5. Put the selected workspace before its navigation

**Completed locally.** On phones, Finance, Immigration and Employment use a
compact view picker; desktop keeps grouped navigation. Transactions put filters
behind a labeled disclosure, Payroll puts upload first and distinguishes bank
account matches from transaction links, and Budgets prioritizes period controls
and totals over report links. Tasks offers quick add with optional notes.
Immigration prioritizes overdue deadlines and links to the relevant records.
Employment offers a next action based on the user's data; it opens the oldest
open application because there is no stored follow-up date.

Verified with the [workspace browser smoke](frontend/tests/smoke-workspace-navigation.mjs)
at 320, 390 and 1280 px: first-screen actions, Finance keyboard and Back
behavior, retained filters, the exact monthly budget write after changing a
rollup year, task notes submission, and Immigration and Employment record
links. Both builds, 31 frontend tests, the Immigration and first-visit browser
smokes, and the isolated PostgreSQL Finance suite passed. Browser checks used
synthetic records and a resized viewport, not a physical phone keyboard.
The Immigration checklist links to Uploaded Files, not to an individual file
because checklist items do not store file links.

**Measured on a direct visit, 390 × 844, synthetic data:**

| Screen | Observed friction | Next change and acceptance test |
| --- | --- | --- |
| Transactions | The 13 Finance destinations remain expanded. New Transaction starts at y=659; only the list heading fits below it. | Show current view, a few common destinations and a labeled “All Finance views” control on phones. Keep all destinations within two taps. Show a transaction or useful empty state on the first screen. |
| Payroll | Preview paystub begins around y=1,071. The pay year competes with the global History year. | Put the upload control near the title; explain year scope once. Show the account match separately from an existing transaction link, including on saved cards. Show the next step for missing endings or ambiguous matches. |
| Budgets | Finance navigation is followed by budget groups, subviews, periods, date and currency. Even at 1280 × 844 the first screen ends near the selectors. | Prioritize period, currency and totals; collapse secondary reports and move specialist notes beside the relevant entries. Make the relationship between History year, editable weekly/monthly plans and quarterly/yearly summaries explicit. Verify a year switch never edits an unintended period. |
| Tasks | The full creation form pushes the first open task below the fold. The Next day control wraps onto a separate row. | Keep a one-line quick add, reveal notes on request, and put previous/date/next together. Show the first open task without scrolling. Keep Move and Delete discoverable and preserve one plan per task. |
| Immigration | Eight tabs wrap; Next up repeats parts of the deadline list. At 1280 px an empty overdue card occupies a second row. | Show overdue first when present. Replace empty cards with a short status and make each preview directly actionable. Give checklist items a clear path to their uploaded files. |
| Employment | Overview leads with an empty application follow-up panel even with no open applications. | Offer a direct next step based on state: set focus, add an application, or open the due follow-up. Preserve the selected subview on return. |

Keep desktop navigation visible when space permits. Preserve browser Back,
deep links, selected filters and keyboard access. Do not hide critical actions
behind unlabeled icons. Check the same screens with long names, real-world
record counts and the on-screen keyboard visible.

Evidence: [Finance](frontend/src/pages/Financial.tsx), [budget workspace](frontend/src/components/BudgetWorkspace.tsx),
[Payroll](frontend/src/components/PaystubImport.tsx), [Tasks](frontend/src/pages/Tasks.tsx),
[Employment](frontend/src/pages/Career.tsx), [grouped views](frontend/src/components/GroupedViews.tsx).

### 6. Make the dashboard personal and time-aware

**Completed locally.** The dashboard leads with Today, overdue reminders, and
the next known payment, manual deadline, or scheduled immigration appointment.
Module cards no longer show generic “Active” badges. Users can pin, reorder,
hide, and restore cards; settings are saved per account in the current browser
and do not sync across devices. The identity action opens the existing
statement editor directly; it does not create separate statements per quarter.
Grace Log and Quarterly Audit are available from Quick actions year-round.

The local calendar now drives Today, task week boundaries, reminder labels,
and the quarter label, progress and countdown. Financial reporting periods
remain UTC. The Grace Log API applies the selected history year before the
three-entry limit. Deploy the backend before the frontend to enable that
filter; no migration is needed.

Verified with [Chromium fixtures](frontend/tests/smoke-dashboard-personalization.mjs)
in Los Angeles and Tokyo: local and UTC midnight rollovers, week and year
boundaries, Today/Tomorrow/overdue labels without shifting dates, and a prior-year
Grace Log result behind three newer entries. Also verified settings persistence
and account isolation, the identity edit flow, and year-round link discovery.
Both builds, 31 frontend tests, the targeted stewardship/growth backend tests,
and the related navigation, first-visit, immigration, and workspace smokes passed.

### 7. Make styles, accessibility and editing predictable

**Implementation completed locally.** Shared styles replace competing button,
heading, and form rules. Error messages expose an alert, and the edited habit
calendar and email dialogs have accessible names and keyboard dismissal.
Budget editing shows labeled amounts and a visible Save action at narrow
widths. Rollups offer monthly details by category on phones; wide screens
retain the table and sticky category context.

Unsaved edits in Profile, budget plans, Tasks, health logs and goals, Identity,
growth writing, and quarterly reviews now trigger a discard prompt on scope
changes. Failed saves leave the draft available to retry. Drafts are held in
memory, not saved in browser storage, and session expiry still signs users out.
Health and habit history distinguish missing values from recorded zero or “No.”
Documents can search across folders and return from preview without losing the
current folder, filters, or launch-button focus.

The [editing smoke](frontend/tests/smoke-accessible-editing.mjs) verified
discard/cancel/retry, year changes, session expiry, a signed billion-dollar
budget amount and a 44 px Save target at 320 CSS px, sampled contrast ratios,
keyboard focus in and out of dialogs, and document search/return with fixtures.
The production build, all 31 frontend tests, and five related browser smokes
passed, including a half-width reflow simulation.

- [ ] **Before launch:** Verify on iPhone Safari and Android Chrome, at actual
  200% browser zoom, and with screen readers. Confirm announcements, touch
  targets, contrast and whether participants correctly interpret unlogged values
  and find documents outside the current folder. Chromium fixture checks are
  not a full WCAG 2.2 AA audit or a participant study.

### 7a. Show the result first; explain it on demand

**Status: Complete locally.** Payroll separates account matches from transaction
links and leads with the next action. Budget compares exact spending and plan
amounts and exposes calculation details and same-day balance readings on demand.
Insurance keeps its double-counting warning visible. Immigration shows one dated
sequence, checklist progress, and a case details panel. Growth adds a fictional
reflection; Landing keeps its existing example day and primary actions.

**Copy review:** Start with Payroll and balance entry, where repeat users read
the same rules while trying to complete a transaction. Remove filler rather
than moving every sentence into a popup. Use a visual only when it makes a
comparison, sequence or status easier to understand.

| Screen | Keep visible | Open on request |
| --- | --- | --- |
| [Payroll](frontend/src/components/PaystubImport.tsx) | Two separate statuses, e.g. **Account matched · Deposit not linked**, plus the next action. | **How matching works** explains the last four digits, unique amount/account match and three-day window. |
| [Budget balances](frontend/src/components/BudgetBalances.tsx) | **End-of-day statement balance**, date, currency and amount. For a second entry that day, show **Adds a reading; keeps the previous one.** | **View balance history** shows dated readings in order, with an explanation of how multiple readings are handled. |
| [Insurance](frontend/src/components/InsurancePolicies.tsx) | **Cash value** and **Leave blank if already counted in Accounts.** | **Which value?** compares cash value, surrender value and death benefit with a statement example. Use inline expansion inside an existing dialog. |
| [Budget planner](frontend/src/components/BudgetPlanner.tsx) | Labeled spent-versus-planned bar with exact amounts and remaining or over-budget amount. Show **No budget set** separately from zero spending. | **View breakdown** lists contributing entries, exclusions and calculation rules for the selected period and currency. |
| [Immigration](frontend/src/pages/Immigration.tsx) | One dated sequence of urgent items with type, due date, overdue label and action. Keep checklist progress as text, e.g. **3 of 5 complete**. | **View case details** opens longer notes, related documents and history without losing the selected view. |
| [Landing](frontend/src/pages/Landing.tsx) and [Growth](frontend/src/pages/GrowthPillar.tsx) | Replace repeated benefit statements with a sample day on Landing and a concrete reflection prompt in Growth. | **See an example** shows a fictional plan or reflection. Remove introductions that merely restate the heading. |

- [x] Keep errors and consequences beside the action. For example, never hide
  a [receipt currency conflict](frontend/src/components/ReceiptDrafts.tsx),
  [blocked undo conditions](frontend/src/components/StatementImportHistory.tsx),
  overdue dates or consent terms behind an info icon.
- [x] Use a labeled side panel on desktop or bottom sheet on phones for longer
  explanations. Expand brief hints inline. Avoid nested dialogs, hover-only
  help and color-only signals. Include readable values alongside charts.
- [x] **Local acceptance:** At 320, 390 and 1280 px, users can identify the status and
  next action without opening help. Details take one tap or keyboard action.
  Test named dialogs, focus containment, Escape and visible Close. Closing
  restores focus, scroll, filters and unsaved input without submitting the form.

**Verified:** Production frontend build, 31 frontend tests, and synthetic Chromium
checks at all three widths, plus workspace navigation, accessible editing,
Immigration failure/retry and onboarding regressions. Physical device and
screen-reader checks remain open for release; no deployment or live-data test.

## P1 — Production safeguards and growth

### 8. Make releases recoverable

**Status: Local implementation verified; staging and recovery drills pending.**

- [x] Both deployment workflows require full frontend/backend checks and a
  signed-in browser smoke on a disposable candidate, including separate mobile,
  failure recovery, and payroll matching coverage. GitHub-hosted execution has
  not been observed yet.
- [x] Verify migration history with a read-only command. The disposable candidate
  applies and checks all repository migrations.
- [x] Separate process liveness from bounded PostgreSQL readiness. The shutdown
  path stops scheduling jobs and drains active work with a deadline; fatal
  process errors exit nonzero instead of continuing.
- [x] Emit content-free request summaries with route templates and request IDs,
  pool wait counts, and email/job failure events.
- [ ] Run the migration check against the intended environment and rehearse
  mixed-version rollout, old-client behavior, migration failure, and rollback.
  Record an isolated database and document restore, measured recovery time,
  and acceptable data loss before user growth.
- [ ] Assign an incident owner, configure hosted readiness and alerts, add
  dedicated backlog monitoring, and exercise those signals in staging.

Evidence: [release checks](.github/workflows/release-checks.yml),
[staging smoke](.github/workflows/smoke-staging.yml),
[release and recovery checklist](README.md#release-and-recovery-checklist),
[readiness tests](backend/tests/readiness.test.js).

### 9. Establish capacity instead of guessing a user limit

- [x] **Scope Finance data requests.** Income & Spending, Recurring limits, and
  Savings Goals fetch their data only when opened. Chromium verified that
  Transactions, Payroll, and the Budget Planner skip these unrelated requests.
- [ ] **Reduce initial page cost.** Audit the dashboard's remaining requests.
  Lazy-load heavy routes and export tools; measure cold and warm launches, not
  bundle size alone.
- [ ] **Bound work per user.** Test long histories, large exports, PDF previews,
  receipts and document lists with realistic account sizes. Page large lists,
  keep totals independent of the page, stream or queue expensive work where
  measured, and expose progress, cancellation and retry. Measure memory and
  database time while multiple imports run alongside ordinary check-ins.
- [ ] **Budget connections and jobs across replicas.** The configured database
  pool maximum is 20 per process. Include workers and overlapping releases in
  capacity planning. The notification job starts per process and iterates
  verified users hourly; confirm it still serves a user-visible purpose. Retire
  unused work or coordinate batches, retries and idempotency. Test overlapping
  instances and restarts, including Gmail and market-price job recovery.
- [ ] **Run a staged capacity trial.** Model active sessions, not registrations.
  Use isolated synthetic data and representative think times. Ramp from 10 to
  50 to 100 concurrent users, then the forecast peak and twice that peak if
  safe. Include dashboard reads, edits, searches, month-end imports and background
  work. Hold forecast peak for an hour; record saturation, recovery and cost
  per active user. Stop on data inconsistency or sustained overload.

**Proposed targets, not measurements:** at forecast peak, p95 ordinary API reads
under 500 ms and writes under 1 s, unexpected failures below 1%, no duplicated
or lost records, and background queues draining after the peak. Measure imports
separately by file size. On representative mobile devices target p75 LCP ≤2.5 s,
INP ≤200 ms and CLS ≤0.1. Publish the tested ceiling and bottleneck before
increasing invitations; do not extrapolate a supported user count from this review.

Evidence: [route imports](frontend/src/App.tsx), [Finance](frontend/src/pages/Financial.tsx),
[pool](backend/src/config/db.ts), [notification scheduler](backend/src/jobs/notificationsScheduler.ts),
[notification generation](backend/src/jobs/generateNotifications.ts).

### 10. Make privacy promises and support operational

- [ ] Reconcile public copy with actual storage, backup coverage, recovery,
  optional Gmail discovery, data processors, analytics and retention. Avoid
  absolute privacy claims. Replace the Terms page's changing “Last Updated”
  date with the approved revision date. Review changes before public signup.
- [ ] Give users an accountable support channel with request confirmation and
  realistic response times. Define verification, scope, timelines and status
  for full export and deletion requests, including files, derived drafts and
  backup expiry. Test with a synthetic account. Do not label a Finance ZIP
  as a complete backup or require sensitive attachments by ordinary email.
- [ ] Before wider Gmail availability, verify provider approvals and costs,
  explain mailbox permission versus actual processing scope and historical
  scanning, and test pause, reconnect, disconnect and data removal. Keep
  broader routing to career, documents or immigration off unless separately
  approved. Obtain an independent privacy and security sign-off for public use.

Evidence: [privacy](frontend/src/pages/PrivacyPolicy.tsx), [terms](frontend/src/pages/TermsOfService.tsx),
[FAQ](frontend/src/pages/FAQ.tsx), [contact](frontend/src/pages/Contact.tsx),
[receipt integration](README.md).

## P2 — Validate demand before extending Finance

- [ ] Evaluate explicit income reversals, pending-to-posted transitions and
  stable institution transaction IDs on overlapping statements. Define how
  each affects budgets, cash flow, reconciliation and undo. Preserve legitimate
  identical purchases; test corrections without counting the same income twice.
- [ ] For users who need investment performance, distinguish contributions,
  withdrawals, dividends, brokerage cash and price changes. Do not present
  simple gain/loss as total return. Keep unsupported trades preview-only until
  accounting rules and reconciliation tests are approved.
- [ ] Test recovery when a review tab closes, a file format is unsupported or
  bank activity arrives after payroll. Explain what was retained and what to
  do next. Only consider cross-device review storage after consent, retention
  and deletion rules are agreed. Do not add bank connections, mailbox expansion,
  OCR or money movement as a substitute for fixing the core workflows.

## Pilot decision: will people return?

**Hypothesis:** people balancing several recurring responsibilities may value a
shared daily view more than separate spreadsheets and calendars. People who only
need a checklist may find the breadth and setup effort excessive. Neither claim
is validated. Test the first group and include some single-purpose users as a
comparison; do not treat registrations or time on page as retention.

1. **Observe first use.** Recruit 8–12 new participants, at least half on phones.
   Without coaching, ask them to explain the product, start a task, reschedule
   it, locate a deadline and distinguish a matched bank account from a posted
   deposit. Use fictional data. Record completion, wrong turns, time and trust
   concerns. Fix any repeated blocker before inviting the next group.
2. **Run a four-week opt-in pilot.** Invite 30–50 people after P0 and the
   release/privacy checks. Track only consented, content-free events or use
   interviews. Record activation by device, repeated use of the same workflow,
   support requests, abandons and why people returned to their previous tools.
3. **Decide with explicit criteria.** Proposed starting targets: at least 80%
   of observed participants finish the primary task unaided; median time from
   verified sign-in to first useful save under two minutes; at least 30% of
   activated participants perform another meaningful action in days 22–28.
   Report raw counts with percentages and evaluate monthly Finance users
   separately over a second pay cycle. Small cohorts are directional evidence.
4. **Expand only if** core tasks are repeatable, no unresolved access or
   data-integrity blockers remain, and staging meets the agreed capacity and
   recovery targets. If users complete onboarding but do not return, narrow the
   product around the workflow they repeat before adding more modules.

**Maintenance rule:** mark each item complete with verification before starting
the next. Archive completed items in release notes at the next roadmap review.
- [ ] Audit the remaining history lists and counters across modules for
  false-empty and unlabeled stale states. Verify a failed request never
  suggests recreating a record that may already exist.
