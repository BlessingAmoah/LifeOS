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

Local verification, December 22: both builds and 32 frontend tests passed.
The browser checks use synthetic data, not physical phones or hosted services.
Production: [migration 073](database/migrations/073_add_budget_manual_actuals.sql)
and [migration 074](database/migrations/074_add_statement_bank_ids.sql)
were applied together. All 74 migration entries and both new tables' keys
and foreign key constraints were verified after commit.

**Next: Financial Review and statement import.** Put the decision and
the action together. Use cards to compare a few results, compact rows to scan
many records, and optional details to explain how a result was calculated.

## Usability review — December 22, 2026

Checked the local production build at `778d6be` in Chromium with synthetic
responses at 320, 390 and 1280 CSS px wide, all 844 px high. The 19 views
and states included an empty monthly review and editing a saved two-entry
review. These are layout measurements, not live account data or user testing.
Positions below are the top of each control relative to the viewport.

| Control | 320 px | 390 px | 1280 px | Where the space goes |
| --- | ---: | ---: | ---: | --- |
| Start blank report | 893 | 867 | 772 | Period controls, instructions and six section buttons before a report exists |
| Save review (editing) | 1,078 | 1,030 | 803 | Totals, fields and five rows of notes above Save |
| Read statement | 1,562 | 1,370 | 1,117 | Transaction actions, import options and format instructions |
| Mark pillar complete | 2,240 | 2,169 | 1,206 | Pillar navigation and both sets of writing prompts |
| Profile: Save Changes | 1,131 | 1,085 | 912 | Save follows the whole form |
| Add task | 410 | 410 | 371 | Short form with optional notes; use this as the quick-entry pattern |

### P0 — Budget Planner: make adding and editing obvious

**Before the redesign.** With one synthetic monthly Salary
plan and no transactions, the [planner](frontend/src/components/BudgetPlanner.tsx)
rendered 16 row-level Save buttons. At 390 × 844, the Salary input began at
y=2,030 and **Add planned category** at y=4,433. Even at 1280 px wide they
began at y=1,470 and y=2,264. Adding Salary again told the user to edit its
row, but left that row off-screen on mobile. Clearing the amount and saving
removes the plan without a visible Remove action. Save feedback follows the
entire table.

**Proposed first screen — illustrative monthly plan**

```text
Budget Planner                  Monthly · Dec 2026 · USD
[+ Plan income]  [+ Plan expense]       [Find category]

Income                                      $1,000 planned
Salary          $1,000 planned   No activity        [Edit]
Expenses                                  Nothing planned
[+ Plan expense]
```

#### 1. Simplify the existing workflow first

- [x] Place both add actions directly below the period and currency controls,
  before summary cards and reconciliation. Show saved plans and categories with
  activity first. Offer unused workbook suggestions in a searchable picker,
  not a page of empty inputs. Keep **Show all categories** available.
- [x] **Add:** choose income or expense, pick an existing suggestion or type
  a custom name, enter the planned amount and select **Save plan**. Show the
  selected week/month and currency in the editor. If a matching plan exists,
  offer **Edit Salary** with its saved amount instead of rejecting the name or
  silently overwriting it. For activity without a plan, offer **Set plan**.
- [x] **Edit:** show a labeled **Edit** action beside the formatted amount.
  Open one prefilled editor with **Save changes** and **Cancel**. Show errors
  there, preserve input on failure, and return focus to the updated row with
  confirmation and refreshed totals. Give **Remove plan** its own confirmation:
  it removes only that period's plan, never transactions. Blank is not removal;
  an explicit zero is a valid plan.
- [x] Use compact rows on desktop and stacked cards on phones. Keep actions
  visible without hover. In quarterly/yearly summaries show **Read-only · Edit
  a month** with a direct month picker. Keep weekly plans independent of
  monthly plans; never silently put an annual salary in a monthly field.

#### 2. Make Planned, Actual and Difference trustworthy

- [x] Replace unexplained dashes with **No activity** for missing actuals and
  **Not planned** for missing plans. Show no difference unless both exist.
  A recorded zero still counts. Apply this to rows, summary cards, subtotals
  and net cash flow: no activity anywhere must not create a loss or surplus.
  Show partial totals as **Recorded so far** and identify missing categories;
  do not compare partial activity to the full plan as a final result.
- [x] Use plain language: $1,000 income planned and $800 received means
  **$200 below plan**; $300 expense planned and $200 spent means **$100 left**.
  For overspending show **$X over plan**. Keep formulas in accessible help.
  Distinguish failed or stale requests from no activity.
- [x] Make **Actual** open its contributing records, dates, currency and source.
  Explain the [current calculation](backend/src/routes/budgets.ts): matching
  income/expense transactions by category, date and currency. A saved paystub
  can link to a deposit but does not create one. Offer **Record transaction**
  or **Import statement** when missing. Keep manual Financial Review separate.

#### 3. Decide before changing income sources

- [x] Decision: use recorded transactions only. No gross-pay import.
  The two comparisons considered were **take-home cash** from net deposits
  for cash flow, and optional **gross earnings** from saved paystub Salary and
  Bonus lines for gross targets. Confirm the basis and period before enabling
  payroll actuals. Never add a linked deposit to its paystub, sum cumulative
  year-to-date figures, or count bonus twice within gross pay. Use recorded
  RSU sale proceeds, not vesting. Flag ambiguous matches for review.
- [x] Approved and implemented a planner-only **Manual actual** for missing amounts.
  Label it, allow correction/removal, and prompt to reconcile when matching
  activity arrives. Never silently add both amounts or alter source records.

**Acceptance:** At 320, 390 and 1280 px wide, both planning actions must fit
in the first 844 px. Verify adding a suggested and custom category, finding
and editing Salary, duplicate recovery, cancel, failed-save retry, zero,
removal and reload. Confirm the correct period and currency after switching
views, including unsaved-change protection. Test no activity, partial activity,
recorded zero and linked payroll/deposit examples before changing calculations.

### P0 — Make the next action reachable

- [x] **[Financial Review](frontend/src/components/FinancialReview.tsx): start.**
  Show one compact period/date/currency row with a readable date range and a
  **Manual · Not linked to transactions** label. When empty, lead with **Start
  blank report** and, where applicable, **Build from saved reviews**. Do not
  show empty section navigation until a report exists. Put the Monday rule,
  source periods and an example under **How periods combine**. Keep missing
  periods and group conflicts visible on the resulting draft.
- [x] **[Review workbook](frontend/src/components/ManualFinancialReview.tsx):
  compare and edit.** Make the six section selectors compact selectable cards
  with a label, exact total and entry count. Example: **Needs · USD 500 · 1 entry**.
  Select a card to show its rows in place, not in six separate dialogs. Put
  **Add entry** beside the selected heading; move the repeated section selector
  to **Move entry**. Collapse optional notes with a “Notes added” indicator.
  Keep draft status and Save reachable while scrolling, with room for the keyboard.
- [x] Show **Income − Spending − Savings & Investments = Cash left** with
  exact values. Use labeled bars only for comparable amounts in one currency.
  Show a negative remainder explicitly; never count savings twice. Distinguish
  an empty section from zero. Link validation messages to the affected section
  and field, including duplicates across sections. Preserve manual amounts,
  notes and section assignments when adding missing categories.
- [x] **[Statement import](frontend/src/components/StatementPreview.tsx).**
  Read statement ends at 674, 627 and 707 px respectively at 320, 390 and
  1280 px widths in the [browser test](frontend/tests/smoke-statement-import.mjs).
  Replace competing transaction actions with **Choose file → Review rows →
  Import selected**. Put account, file picker and **Read statement** together.
  Show a brief accepted-format hint; put header examples, PDF recognition and
  routing rules in **Supported files**. Show selectable counts for rejected,
  duplicate and flagged rows, with one-tap access to the reason and original
  row. Keep unmatched accounts, possible transfers, selected count and the
  effect on recorded balances visible before confirmation. Preview must not write.
- [x] **[Quarterly Audit](frontend/src/pages/QuarterlyAudit.tsx) and
  [Profile](frontend/src/pages/Profile.tsx).** On phones show the current
  pillar and progress, with a picker for the others. Separate Reflect and Plan
  into resumable sections. Keep **Save progress** reachable; completion stays
  an explicit, separate decision. Show Profile Save when dirty beside a concise
  change summary. Keep failures visible and retain input on retry.

### P1 — Light and dark mode

- [x] Add **Appearance → Light / Dark / Use device setting** to the account
  menu on mobile and desktop. Default to the device setting. Apply changes
  immediately without reloading or losing an unsaved form, and remember the
  choice in this browser. Follow device changes only in automatic mode.
- [ ] Extend the [shared colors](frontend/src/index.css) to cover sign-in,
  navigation, cards, tables, form controls, charts, help and dialogs. Apply
  the selected theme before first paint to avoid a flash of the wrong theme.
- [x] Verified browser persistence, live device changes and switching with a
  draft open in the [browser test](frontend/tests/smoke-result-first.mjs).
- [ ] Check keyboard focus, selected rows, disabled controls, warnings and chart
  labels. Maintain readable contrast and never rely on red or green alone
  to explain a budget difference.

### P1 — Use the same interaction rules across screens

- [ ] **One card, one purpose.** Use a link for navigation or a button for
  details, with a visible title, value/status and clear affordance. Match hover
  highlighting with keyboard focus. Keep Edit, Delete, checkboxes and help as
  separate controls, never nested inside a clickable card. No hover-triggered
  modal or unintended edit. Keep tables for side-by-side comparison.
- [x] **Short help:** verified the recorded balance example at three widths
  with pointer, focus, Enter, Escape, click and outside dismissal in the
  [browser check](frontend/tests/smoke-result-first.mjs). For a remaining
  definition, place an accessible info button next to the term, e.g. “About
  cash left”. Hover or focus previews the definition; click, tap or Enter/Space
  keeps it open. Allow moving the pointer onto it; dismiss with Escape, another
  tap or outside click. Do not rely on the `title` attribute or hover alone.
- [ ] **Long help or a record:** reuse [DetailPanel](frontend/src/components/DetailPanel.tsx)
  for a labeled desktop drawer or phone bottom sheet. Use a visible **View
  breakdown** or **See details** trigger for substantial content. Within an
  existing dialog, expand inline rather than stacking overlays. Restore focus,
  scroll, selected filters and drafts on close. Never hide errors, consent,
  overdue dates, destructive effects, incomplete data or money movement warnings.
- [x] **Finance navigation:** compact menu with 14 destinations, Back and
  direct links. Suppress History year on accounts, insurance, receipts,
  investments, goals and statement import without clearing the URL year.
- [x] Hide History year on Health outside History, Habits Today and
  Employment Goals and Skills. Preserve the URL year when switching back.
  Health Goals no longer requests log history. Verified with the editing
  and workspace navigation browser checks.

### P1 — Screen-by-screen changes

- [x] **Christian Life and Personal Growth:** show section cards instead of
  empty editors. Create, edit, explicitly save or cancel one reflection at a
  time. Confirm deletion and keep the other sections intact. Remove the
  unrelated history filter. Verified save failure, retry, reload, edit and
  deletion with synthetic responses in the [editing smoke](frontend/tests/smoke-accessible-editing.mjs).
- [x] **Immigration:** use compact grid columns for status history, deadlines,
  appointments, documents, notes, uploads and milestones. Keep dates and
  next steps visible; expand notes and locations on demand. Checked the
  single-appointment width and reflection grid at 320, 390 and 1280 px in
  the [layout smoke](frontend/tests/smoke-result-first.mjs).
- [x] **Identity and Employment overviews:** six cards in a single grid, two
  across at 320/390 px and three at 1280 px. Removed Identity's duplicate link
  row and repeated empty-state messages. Show Employment actions in place of
  empty descriptions, with details available on demand. Verified grid geometry,
  no page overflow and opening/canceling the value and role editors in the
  [workspace browser test](frontend/tests/smoke-workspace-navigation.mjs).
- [x] Collapse the repeated scripture reading in Christian Life and Grace Log;
  consolidate the duplicate Immigration checklist links to Uploaded Files.

| Area | Show immediately | Reveal on request |
| --- | --- | --- |
| [Dashboard](frontend/src/pages/Dashboard.tsx) | Today, overdue count, next commitment and a few frequent actions. Keep existing module links. | Group the seven shortcuts under favorites and More. Replace full Grace Log descriptions and long identity text with a titled preview. Open the selected record, not a generic list. |
| [Budgets](frontend/src/components/BudgetPlanner.tsx) | Period, currency, editable/read-only state, plan vs actual and over-budget rows. At 390 px the sampled planner spanned 4,434 px. | Group categories by section with subtotals and expand edited or over-budget rows first. Keep **Show all**, category search and totals independent of visibility. |
| [Accounts](frontend/src/components/FinancialAccounts.tsx) and [Net Worth](frontend/src/components/LiveNetWorth.tsx) | Balance, currency, as-of date and stale/partial indicators. “Recorded balance · Not updated by transactions.” | Open dated readings and calculation sources. Explain same-day precedence with two readings; keep the brokerage double-count warning next to the choice. |
| [Insurance](frontend/src/components/InsurancePolicies.tsx) | Policy, renewal date, manual status and premium. “Tracking only · Coverage not verified.” | Replace introductory paragraphs with **What counts toward net worth?** Show cash value vs coverage examples there; retain the duplicate-value warning at entry. |
| [Transactions and reports](frontend/src/pages/Financial.tsx) | Date, payee, category, signed amount and currency. Replace reporting paragraphs with period and scope labels. Compare income and spending with paired monthly bars and exact values. | Open notes, linked records, exclusions and conversion assumptions. Keep filter state on return. No chart for insufficient history or mixed currencies without a stated conversion. |
| [Payroll](frontend/src/components/PaystubImport.tsx) and [receipts](frontend/src/components/ReceiptDrafts.tsx) | Pay date, net amount and separate account/deposit statuses; receipt merchant, amount and next step. | Put deductions, year-to-date values and matching examples in details. Keep mismatches, duplicate risk, permissions and the action that creates an expense visible. |
| [Tasks](frontend/src/pages/Tasks.tsx), [Habits](frontend/src/pages/Habits.tsx) and [Health](frontend/src/pages/Health.tsx) | Keep direct completion and logging. Use compact dated rows and a labeled seven-day strip for recorded outcomes. | Open notes, calendar history or trend values on demand. Distinguish missing, zero and “No”; avoid a modal for every check-in. |
| [Documents](frontend/src/pages/Documents.tsx) | One search field with an explicit **This folder / All folders** scope, folder path, type and upload status. | Open preview from a file row or tile; move metadata and secondary actions there. Keep folder, search, selection and keyboard focus on return. |
| [Employment](frontend/src/pages/Career.tsx) and [Immigration](frontend/src/pages/Immigration.tsx) | Show the next follow-up or dated deadline, stage and count. Collapse empty career panels into one relevant action. | Open application notes, milestone history or case detail from the record. Do not imply an oldest application has a scheduled follow-up. |
| [Growth](frontend/src/pages/GrowthPillar.tsx), [Identity](frontend/src/pages/Identity.tsx) and [Grace Log](frontend/src/pages/EvidenceOfGrace.tsx) | Current prompt, short saved preview and edit status. | Offer readings, examples and previous reflections as disclosures. Preserve the full original text and keep the writing area inline. |

### Acceptance checks for each change

- [ ] Recheck the measured views at all three widths. Fit the primary start
  action and import file controls fully within the first 844 px. In long forms,
  reach Save without scrolling past unrelated sections. Never cover inputs,
  errors or the last row with a fixed action bar.
- [ ] Test tap, mouse, keyboard and touch-only use. Aim for 44 × 44 CSS px
  targets, visible focus, readable contrast, reduced motion and text equivalents
  for charts. Verify Escape, Close, Back, focus return and no accidental submission.
- [ ] Exercise empty, loading, failed, stale and populated records with long
  labels, negative values and multiple currencies. Verify exact totals, saved
  edits, section changes, duplicate handling and reload against the same fixtures.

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
  absolute privacy claims. Replace the Terms page's changing “Last Updated”
  date with an approved revision date.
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
