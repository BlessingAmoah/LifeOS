# LifeOS improvement plan: remaining work

## What still needs a person

- **Devices:** iPhone Safari and Android Chrome with the keyboard open,
  real browser zoom and screen-reader announcements. Responsive Chromium
  checks do not establish accessibility compliance.
- **Provider access:** confirm Gmail approval and costs; test reconnection
  and removal with a consenting test mailbox, not a personal inbox.
- **Owner decisions:** confirm support ownership, identity verification,
  export/deletion scope and retention obligations.

The remaining theme, history, import, reconciliation, performance and
job-recovery work also needs engineering and automated tests; it is not
blocked entirely on manual review.

Production database: migrations 001–079 are applied and verified, including
073 (manual budget actuals), 074 (statement bank IDs), 075 (to-do due dates),
076 (habit schedules), 077 (quarterly and yearly budgets), 078 (Core Identity
records), and 079 (Gmail reconnect status).

## Daily-use audit — December 22, 2026 (after release `1fdc0ba`)

**Method.** Local production build in Chromium with synthetic data (no
personal records), 65 views and subviews at 390 × 844 and 1280 × 844:
Dashboard, Tasks (8), Habits (3), Health (5), Identity, Christian Life,
Personal Growth, Employment (10), Finance (13 + 9 budget tools), Immigration
(8), Documents, Grace Log, Quarterly Audit and Profile (5). All views
rendered without errors. Measured page height, small (< 36 px) and crowded
(< 4 px apart) controls, horizontal clipping, long text, emoji headings and
hard-coded colors. Layout measurements only; not usability testing with
real people or real account volumes.

**Overall.** The card grids added to Identity, Employment, Christian Life,
Immigration, Transactions and Receipts work well. The main remaining issues
are **duplicate date filters, tall Finance and Budget pages, the phone habit
calendar, native browser pop-ups and explanatory text that should sit behind
an info icon.**

### Pattern to apply everywhere: short label + ⓘ + overlay

- [ ] **One line visible, detail on demand.** Keep the value, status and next
  action on the card. Move explanations into the existing
  [ShortHelp](frontend/src/components/ShortHelp.tsx) ⓘ button: hover or focus
  previews it, tap/click/Enter keeps it open, Escape or outside click closes it.
  Use [DetailPanel](frontend/src/components/DetailPanel.tsx) (desktop drawer /
  phone bottom sheet) for longer content, record history or breakdowns.
  Never hide errors, overdue dates, money-movement warnings or consent.
  Christian Life uses this panel for seven card-specific fictional examples.
  Opening an example leaves the reflection editor and saved entries unchanged.
- [x] **Move these texts behind ⓘ:**

  | Screen | Text to move |
  | --- | --- |
  | Finance Overview (done) | Reporting dates, all four metric definitions, and the payment reminder window are behind ⓘ. Amounts, transaction counts, and due-date warnings stay visible. |
  | Budget tools (done) | Recurring limit reset rules and Cash Flow calculations are behind ⓘ. USD scope and reported values stay visible. |
  | Payroll (done) | Keep the USD PDF requirement and “No transactions are created” visible. Put what is retained and how deposits link behind ⓘ. |
  | Cash Flow / Summary (done) | Keep the date, grouping, and USD scope in a visible chip. Put transfer exclusions and currency-conversion rules behind ⓘ. |
  | Net Worth, Insurance, Immigration deadlines (done) | Move calculation and deadline-source explanations behind ⓘ. Keep source settings, double-counting warnings, coverage status, and deadline records accessible in place. |
  | Habits calendar (done) | Show compact status chips above the calendar. Use ⓘ to explain the codes, how to check in, and why unscheduled dates are plain. |

### P0 — Fix before adding features

- [x] **P0.1 One date scope per screen.** Removed the global year bar.
  Transactions, Cash Flow, Income & Spending, Health History, Habits
  list/calendar, Employment history and Grace Log have a compact year picker.
  Quarterly Audit keeps its archive controls together. Finance Overview uses
  its month picker, Payroll has an independent pay year, and Tasks uses its
  date navigator. Existing year links (including previous-year links) still
  work; the sidebar no longer carries an unrelated workspace's year forward.
- [x] **P0.2 Transaction amounts.** Transaction cards use `financeMoney`
  on the original decimal string, without floating-point conversion.
  The [reporting regression test](frontend/tests/financial-reporting.test.mjs)
  covers grouped amounts, currencies, and signs for income, expenses,
  transfers and refunds.
- [x] **P0.3 Habits calendar on phones.** The habit picker defaults to the
  first habit. All seven weekdays fit at 320 and 390 px with day targets
  at least 44 × 44 px. Day status uses a theme-colored label, with the
  legend behind ⓘ. Tapping a date opens a bottom sheet for that habit and
  date. The multi-habit grid remains available at widths of 900 px and up.
  Covered by the [accessible editing browser check](frontend/tests/smoke-accessible-editing.mjs).
- [x] **P0.4 Compact Finance Overview on phones.** A 2 × 2 grid shows Income,
  Expenses, Net Cash Flow, and Cash-flow Surplus, with formulas and reporting
  details behind ⓘ. Financial health fits in one row. The scope button contains
  the month, currency, and USD estimate controls. Receipt review appears only
  when drafts need attention; an empty payment list takes one line without
  hiding warnings or errors. Budgets and savings goals expand on demand.
  The [browser check](frontend/tests/smoke-card-contrast.mjs) measured 1,215 px
  with six transactions at 390 px in both themes (target ≤ 1,400 px) and
  verified no horizontal overflow at 320 px.
- [x] **P0.5 Compact Budget Planner on phones.** Weekly and monthly plans
  have one heading, a compact row per category, and a progress bar when
  recorded activity can be compared with a positive plan. The ⋯ button opens
  Edit plan, Remove plan, and View records, including manual actuals. Income
  and expense totals sit in their section headers; Net cash flow is one
  footer row. The desktop planner retains its table layout.
  The [browser check](frontend/tests/smoke-card-contrast.mjs) measured 1,322 px
  with two categories at 390 px in both themes and verified no horizontal
  overflow at 320 px.
- [x] **Set independent budget targets for all four periods.** Quarterly and
  yearly targets are editable without altering weekly or monthly plans.
  The monthly breakdown remains available separately with monthly plans and
  actuals. Migration 077 was applied and verified in production before
  releasing the updated planner.
- [x] **P0.6 Replace native browser pop-ups.** `confirm()`/`alert()` calls:
  original audit found calls in Career, Finance, Immigration, Projects,
  Documents, Habits, Vision, Profile, Health and Statement preview. They look different on
  every browser, cannot be styled for dark mode and errors disappear after
  dismissal. Use the shared [confirmation dialog](frontend/src/components/ConfirmButton.tsx)
  (title, consequence, destructive action, Cancel, Escape, focus return) and
  inline errors instead of `alert`.
  Prefer **Undo** for reversible actions, as Receipt archive already does.
  - [x] **First rollout:** Documents and folders, All habits, Health goals,
    Identity entries, Growth reflections, Budget Planner removals, and
    saved statement templates use the shared confirmation dialog. Document
    request errors stay near the relevant form or action. Habit Today
    retains its existing inline confirmation.
  - [x] **Immigration and Tasks:** Replace destructive-action prompts with
    the shared dialog. Immigration writes report errors and deletion
    results in the current view. Cancelling task deletion preserves any
    unsaved edits; confirming warns when it will discard them.
  - [x] **Employment:** Record deletions use named confirmation dialogs.
    Write errors and deletion results stay in the originating view.
  - [x] **Finance records:** Confirm transaction, refund, budget, savings goal,
    holding, manual net worth snapshot, and plan removals in-app. Failed
    removals stay visible next to their action, including in record details.
  - [x] **Profile security and avatar:** Reset passwords in a masked
    in-app form. Keep verification and upload errors visible. After a
    successful email change or password reset, clear the session and show
    the matching confirmation on Sign In.
  - [x] **Shared exports:** Report CSV and PDF export failures in-app
    in Habits, Health, and Finance without interrupting the current view.
  - [x] **In-app draft prompts:** Use the shared dialog before discarding
    unsaved changes in an editor or navigating within the app. Preserve
    browser-controlled warnings on reload or when leaving the site.
    Review prompts on inactive legacy screens only if those screens are restored.
- [x] **P0.7 Make Budget Planner spreadsheet-fast.**
  - [x] **Edit in place.** Select the Planned amount or “Set amount” to edit
    in the row. Enter and Tab save and advance; Escape discards the edit.
    Errors and retry remain in the cell. Select Actual for transaction
    details; ⋯ contains removal.
  - [x] **Put the budget first.** Group period, date, and currency controls,
    show compact totals, and search Income and Expenses categories. Phones
    have editable rows by default, with optional two-column cards where
    space allows. Calculations and reconciliation are below the editing grid.
  - [x] **Preview bulk edits.** Copy planned amounts from the previous period or
    paste spreadsheet rows. Preview new and replacement targets before saving
    them together. Skip blank pasted amounts, preserve planned zero, and leave
    actuals and transactions unchanged.
  - [x] **Desktop Monthly Sheet.** Compare all 12 months for one year and currency.
    Edit monthly targets only; quarterly and yearly targets remain independent.
    Actuals are read-only and distinguish no activity from a recorded zero.
    A blank target is shown separately from a planned zero.
  - **Inline acceptance:** The [workspace browser check](frontend/tests/smoke-workspace-navigation.mjs)
    found the first editable amount at y = 768 px at 390 × 844 with 12 sample
    categories and verified five consecutive keyboard edits, in-cell
    errors, and focus return.

### P1 — Compact, consistent cards

- [x] **Quarter-first stewardship Home.** Based on the local dashboard
  mockups (pages 11–12), put the quarterly identity statement and progress
  first, followed by urgent reminders and a compact seven-pillar grid:
  three columns on desktop, two on tablet and one on phones. Show focus,
  status and insight where real data is available; preserve pin/hide/reorder,
  direct links, reminder errors, upcoming commitments and onboarding.
  Keep Quarterly Audit and Grace Log easy to reach. The first phase changes
  signed-in Home only, not pillar workspaces or Budget Planner editing.
  The [Dashboard browser check](frontend/tests/smoke-dashboard-personalization.mjs)
  measured 1,580 px at 390 px in both themes with seven cards, a long
  identity statement and an overdue reminder (target ≤ 1,600 px). It also
  verified no horizontal overflow at 320 px and keyboard access to overdue
  reminders. The [contrast audit](frontend/tests/smoke-card-contrast.mjs)
  passed in light and dark mode. Recent Grace Log entries expand on demand.
- [x] **Live Home summaries.** Employment, Health, Christian Life, and
  Personal Growth read current data through existing workspace APIs. Visible
  cards load independently and distinguish missing data from unavailable
  data, without showing private health or reflection notes. Finance and
  Immigration keep their existing live summaries.
- [x] **Home finance and expiration clarity.** Home net worth omits the
  estimate label without changing the amount. The USD savings rate uses
  this month's recorded USD income and expenses, not transfers or savings
  goal balances. Home and Immigration show upcoming expirations in the
  next 60 days for active statuses and saved Immigration documents with
  expiry dates, with links back to the source records. On Home, open the
  60-day expiration list separately from the seven-day payment and manual
  deadline reminders.
- [x] **Core Identity history.** Save a full weekly, monthly, quarterly, or
  yearly record starting from the current profile or a previous record.
  Add or edit the statement in the same card as record history. New records
  ask for a period and statement, not a date.
  Saving opens the new record; earlier records stay available for reference
  and do not change when the profile is edited.
- [x] **Dashboard branding and onboarding.** Keep one LifeOS brand link in
  the dashboard header. Remember “Skip for now” per account on this browser,
  while leaving Getting started available to reopen.
- [ ] **Summary-first pillar workspaces.** Apply the Home pattern inside
  pillar workspaces separately without replacing workflow-specific tools.
  - [x] **Employment:** Keep the application follow-up first and surface
    career focus and current role above the secondary summaries. Cards
    show their own loading, empty, and unavailable states.
- [x] **Tasks.** One row for **Today · To-do · Overdue (n) · Plans ▾**.
  Weekly, Monthly, Quarterly, Yearly, and Resolutions remain available under
  Plans. Edit, Move, and Delete are in each task’s ⋯ panel; completion stays
  visible. Add notes, Notes, and Completed have 44 px minimum targets.
- [x] **Habits list.** Cards fill the available grid; Edit and Delete are
  under ⋯, Identity Link is under Filter, and Log Today has a 44 px target.
  The seven-day strip uses saved check-in dates, ending today or on the
  last day of the selected past year. The streak counts consecutive
  completed schedule periods; an unfinished current period stays open.
- [x] **Habits Today.** Compact horizontal card grid with Daily, Weekly,
  Monthly, Quarterly and Yearly sections, period-specific completion,
  editable cards and inline delete confirmation. “Morning Devotion” is
  available in the preset list. Implemented in `0c87667`; that commit did not
  deploy because its frontend build failed. Covered by the
  [workspace smoke test](frontend/tests/smoke-workspace-navigation.mjs) and
  [habit status regression test](frontend/tests/daily-check-in.test.mjs).
- [x] **Scheduled habit check-ins.** Daily habits appear each day; weekly,
  monthly, quarterly and yearly habits appear only on scheduled dates.
  Defaults are Monday, the first of the month or quarter, and January 1.
  A custom start date anchors the repeat pattern; a shorter month uses its
  last day. One-time habits require a date. Overdue recurring habits remain
  in Today through the current period; late check-ins show on their scheduled
  calendar date without changing stored history. Migration 076 was applied
  and verified in production before the updated API was pushed.
- [x] **Habits across views.** Today and All habits show the same current
  period status and link to that habit in Calendar. Saved check-ins under
  Calendar show the original dates for the displayed month, even after
  schedule edits. A check-in before the new due date does not complete the
  newly scheduled occurrence. Browser coverage verifies the weekly crossover
  and monthly, quarterly, and yearly resets at the new year.
- [x] **Employment overview.** Plain-text headings, clearly labeled edit
  actions beside summary titles, bottom links to detailed views, and readable
  follow-up dates (“Dec 1”). Other workspaces are outside this change.
- [x] **Transactions.** Card metadata reads “Dec 20 · Groceries”. Signed,
  colored amounts retain their currency unit; the metadata adds a currency
  code only for a known account mismatch. Screen readers announce the type,
  and the opened record still shows full details.
- [x] **Payroll.** One keyboard-accessible “Choose paystub PDF” drop zone,
  one ⓘ for what is saved, and Preview enabled when one PDF is selected.
  The USD-only requirement and the notice that no transactions are created
  remain visible.
- [x] **Profile.** A 48 px avatar sits next to the name. Account, Contact,
  Picture, Password, and Data export use a desktop side list and a phone
  select. Change Email is a 44 px button; draft and security flows remain.
- [x] **Documents.** Search, This folder / All folders, and the Type filter
  share one toolbar row. Folder and document tiles have non-overlapping ⋯
  actions with delete confirmation. The **All files** breadcrumb is 44 px tall.
- [x] **Immigration.** Appointment times use a 12-hour clock in both views
  (e.g., “1:00 PM PT”). Custom zone labels are preserved. The title is “Immigration”.
- [x] **Quarterly Audit.** The sticky **Save progress** bar uses an opaque
  surface, and phones reserve space based on its actual height so fields
  can scroll clear. A failed quarter request shows “Current quarter” with
  a retry action and leaves editing unavailable until the period loads.
- [x] **Navigation pills.** Finance, Employment and Immigration have an
  8 px gap between the compact view pills and the “All … views” disclosure,
  which has a minimum 44 px touch target.

### P1 — Theme and target size

- [x] **Card visibility in both themes.** Light-mode borders and page
  background now separate white cards; every card type has a 1 px theme border
  (shadows alone disappear in dark mode). Tinted cards, status badges, metric
  tiles and habit states use theme tokens, so none stay white in dark mode.
  Low-contrast green values (`#10b981` on light green, about 2.2:1) now use
  `--positive`. Fixed undefined color variables that fell back to white.
  [Card contrast check](frontend/tests/smoke-card-contrast.mjs): 63 screens,
  light and dark, card edge ≥ 1.25:1 and text ≥ 4.5:1 (3:1 large); also
  passed at 390 px. Remaining hex values are progress fills and white-text
  badges that meet contrast in both themes.
- [x] **Quarterly budget rollup.** The sticky Category column now uses the
  theme surface and text tokens; the contrast check includes the rollup.
- [x] Sign-in, landing, footer, progress visuals, and legacy Projects and
  Vision use theme tokens for controls and status colors. The contrast
  check now covers landing, sign-in, and their footers in both themes.
- [x] Disclosure summaries have a shared 44 × 44 px minimum, with 8 px
  clearance for adjacent controls in disclosure stacks and compact toolbars.
- [x] Checked focus rings, selected controls, disabled actions, and budget
  progress labels in both themes. Budget progress spells out near-limit,
  at-limit, and over-budget results without relying on color.

### Acceptance checks

- [ ] Re-run the audit at 320, 390 and 1280 px with the same fixtures:
  no horizontal clipping; no control under 44 × 44 px except inline text
  links; ≤ 1,600 px Dashboard and ≤ 1,400 px Finance Overview at 390 px;
  primary action within the first 844 px; zero `confirm()`/`alert()`; zero
  inline hex colors; no emoji headings.
  - **Latest run:** `node tests/smoke-card-contrast.mjs --responsive-audit`
    from `frontend` after the production build. Uses the maintained synthetic
    contrast fixtures; the original audit artifact contains measurements,
    not replayable fixtures. Chromium measured 67 views at each width with
    no route render errors. At 390 px, Dashboard was 1,593 px and Finance
    Overview was 1,193 px; both passed. No horizontal page overflow, late
    first styled primary actions, visible emoji headings, or inline hex
    colors were found. Release checks now run the responsive audit and fail
    on these regressions, undersized controls, or exceeded height budgets.
    The separate workspace check confirmed the first
    44 px editable Budget Planner amount fits within 844 px at 390 px with
    12 categories.
  - **Target size passed:** Zero undersized controls at all three widths.
    The audit measures the visible avatar upload label instead of its
    clipped input and verifies the label opens the file chooser at 390 px.
    Visible clickable checkbox and radio labels also count as targets.
  - **Native dialogs:** None opened during rendering; the source scan
    still found calls in unrouted legacy components. The full acceptance
    check remains open.
- [ ] Test tap, mouse, keyboard and touch-only use, including ⓘ (hover,
  focus, tap, Escape) and bottom sheets (focus return, scroll position,
  unsaved drafts). Exercise empty, loading, failed, stale and populated
  states with long labels, negative values and multiple currencies.
  - **Chromium coverage:** [Result-first checks](frontend/tests/smoke-result-first.mjs)
    verified help on mouse hover and keyboard focus, Escape and outside
    dismissal, and detail-sheet focus and scroll restoration at 320, 390
    and 1280 px. [Accessible editing checks](frontend/tests/smoke-accessible-editing.mjs)
    verified opening and closing help by touch, closing a habit check-in
    by touch without saving or losing focus or scroll position, and
    preserving unsaved edits after canceling a discard. The full state
    matrix and real-device checks remain open.

## P1 — Accessibility and reliability

- [ ] Verify on iPhone Safari and Android Chrome (including the on-screen
  keyboard and realistic data), at actual 200% browser zoom, and with screen
  readers. Confirm announcements, touch targets, contrast and whether users
  interpret unlogged values and can find documents outside the current folder.
  Local Chromium checks are not a full WCAG 2.2 AA audit.
- [x] Payroll: do not show stale totals as current, export an outdated CSV,
  or allow editing failed deposit matches. Tested initial failure, cached
  refresh failure and retry at three widths in the [browser check](frontend/tests/smoke-result-first.mjs).
- [x] Health history: nutrition, vitals and mental health use theme surfaces.
  [Mobile editing checks](frontend/tests/smoke-accessible-editing.mjs)
  verified at least 4.5:1 text contrast on all three in light and dark mode.
- [ ] Audit the remaining history lists and counters for false-empty and
  unlabeled stale states. A failed request must not suggest recreating a record
  that may already exist.
  - [x] Grace Log: show an error and Retry on initial failure, keep matching
    cached entries visible with a stale-data warning after a failed refresh,
    and only show an empty state after a successful read.
  - [x] Employment lists: label previously loaded records after a failed
    refresh and suppress new-record prompts until the list can be read.
    Verified failed loads, a genuinely empty year, cached feedback, and retry.
  - [x] Immigration: retain and label cached timeline and deadline records,
    surface failed expiration sources in Next up, and avoid prompting for a
    new status or manual deadline when that list failed to load.

### Release regression prevention

- [ ] **Build before pushing release changes.** Run `npm run build --prefix frontend`
  and the affected tests before pushing. The `0c87667` release was blocked by
  an ES2022 array method in an ES2020 TypeScript project. Treat a passing
  browser suite as separate from a passing type check. Keep the existing
  [release checks](.github/workflows/release-checks.yml) and confirm the
  [deployment probe](.github/scripts/smoke-deployment.mjs) serves the new bundle;
  a successful build or an HTTP 200 from the previous release is not enough.
- [ ] **Triage dependency audit reports.** Review production and development
  dependencies separately, prioritize applicable high and critical advisories,
  and verify targeted upgrades through release checks. The install warnings
  were not the cause of the failed frontend release.

### Performance and background work

- [x] Start dashboard deadline and appointment reads alongside profile loading.
  The legacy hourly inbox generator is now opt-in; only enable
  `ENABLE_LEGACY_NOTIFICATION_JOB=true` for clients using that inbox, on one
  worker. Current dashboard reminders read source records directly.
- [x] Added `DB_POOL_MAX` (2–20, default 20). Divide available connections
  after administrative, migration and other client reserves by peak process
  count including overlapping releases. Round down and cap at 20. If below
  two, reduce concurrency or increase capacity before starting more processes.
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
- [x] Local CSV parse and normalization, 10 runs per size: p75 0.4 ms for
  100 rows (4,720 bytes), 4.3 ms for 1,000 (127,920 bytes), 26.6 ms for
  2,000 (1,016,920 bytes). Each run retained all distinct synthetic rows.
- [x] [Statement recovery test](backend/tests/statement-recovery.test.js):
  multipart upload through the import handler into disposable PostgreSQL.
  Concurrent pairs took 16.8, 21.9 and 28.9 ms for 100, 1,000 and 2,000
  rows respectively in one local run. Each pair produced one successful
  import and one conflict; subsequent retries added nothing. All 3,100
  distinct rows and exact income and expense totals were verified. Not
  representative of hosted latency, uploads over a network or PDF parsing.
- [ ] Measure on mobile hardware and representative networks.
  Mobile targets: p75 LCP ≤2.5 s, INP ≤200 ms and CLS ≤0.1.

### Privacy and support

- [x] Set the approved December 22, 2026 revision date on Terms and Privacy.
  Describe read-only Gmail permission, historical scanning and separate draft
  removal, and distinguish support acknowledgements from resolution.
- [ ] Reconcile public copy with actual storage, backup coverage, recovery,
  optional Gmail discovery, processors, analytics and retention. Avoid
  absolute privacy claims.
- [ ] Set up accountable support with confirmation and response expectations.
  Define verification, scope, timelines and status for full export and deletion,
  including files, derived drafts and backup expiry. Test with a synthetic
  account. A Finance ZIP is not a full backup; do not request sensitive
  attachments by ordinary email.
- [x] Verified Gmail pause, resume, disconnect and separate draft deletion
  controls with a simulated mailbox at three widths. Disconnecting the last
  mailbox now hides the redundant management controls.
- [ ] Verify Gmail provider approvals, costs, reconnection and actual data
  removal with an authorized test account. Keep expansion into other modules
  off unless separately approved.
- [x] **Make failed Gmail sync recoverable.** A Google `invalid_grant` on
  refresh marks only that mailbox as needing **Reconnect**. Temporary failures
  remain retryable. Reconnect requires the same Gmail address and retains
  drafts and mailbox settings. Simulated provider and browser tests verified
  that another mailbox can sync. Requires migration `079` before deploying
  the new backend. Live behavior and the reported 502s still need confirmation
  with an authorized test mailbox.

## P2 — Finance accuracy and recovery

- [x] CSV statement import excludes explicit Pending and Reversed statuses
  in Status, Transaction Status, Posting Status and Payment Status columns.
  Posted entries remain eligible, including legitimate identical purchases.
  Reversal credits require individual selection and show the effect on income.
  [Parser tests](backend/tests/statement-status.test.js) and
  [browser checks](frontend/tests/smoke-statement-import.mjs) passed. Files
  without status fields still require manual review. No retroactive changes.
- [x] Reject unsupported files before replacing a preview. Explain tab-only
  recovery and checking import history before retrying.
- [x] **Overlapping statements:** preserve one transaction per user, original
  account and stable CSV FITID / Transaction ID / Bank Transaction ID. Compare
  saved and incoming values, block duplicates and edit only by explicit save
  in the transaction editor. Rejected uploads do not change budget actuals,
  cash flow or recorded balances. Edits affect transaction-based reports,
  not bank readings; recheck reconciliation after editing. Edited batches
  cannot be undone. Undo of an unchanged batch releases its IDs. Files and
  historical transactions without IDs still need manual duplicate review.
  See [concurrency checks](backend/tests/statement-recovery.test.js).
- [x] Show missing purchase-cost counts and unavailable gain/loss instead of
  a dash. Verified against a [101-holding fixture](frontend/tests/smoke-investment-pages.mjs).
- [ ] For investment performance, distinguish contributions, withdrawals,
  dividends, brokerage cash and price changes. Do not label gain/loss as total
  return. Keep unsupported trades preview-only until rules and tests are approved.
- [x] Tested statement review availability after same-tab navigation and
  its absence in a new tab after closing the original, at three widths.
- [x] Verified a saved paystub without a match, then a late imported deposit
  and two simultaneous matching attempts. One link, one income record.
  The paystub panel explains what was retained and how to retry.
- [ ] Consider cross-device review storage only after consent, retention
  and deletion rules are agreed. Do not expand bank connections, mailboxes,
  OCR or money movement as a substitute for core workflow fixes.
