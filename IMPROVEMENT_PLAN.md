# LifeOS — remaining improvements and fixes

## Implementation review — December 24, 2026

**Status:** [Six daily-use follow-ups implemented](#daily-use-review).
The [Planner review and Journal follow-ups](#planner-reviews-and-journal)
are also complete. No product implementation items in this plan are open.
Release verification and human sign-off are tracked separately.
The local-only PNGs in `docs/local-mockups/` are excluded from Git.
Images under `review-1841/` are browser captures with synthetic records.
Other images are proposed layouts, not evidence of completion.
Checked items describe existing behavior; unchecked items are engineering
work or repeatable release checks.
Human sign-off is tracked in the [release runbook](README.md#manual-release-sign-off).

**Implemented after deployment `94b63ef` and verified locally:**

| Priority | Improvement |
|---|---|
| Medium | [Show the case name before attaching a file](#attachment-confirmation) |
| Low | [Apply today's date filter to the Immigration tile](#today-only-dashboard) |
| Low | [Suggest similar activity names for review](#similar-activity-names) |

Staging is tracked separately under [automated release checks](#automated-release-checks).

The previous usability estimate and 17-area audit are not current acceptance
scores. Passing local tests does not establish 98% coverage or hosted readiness.

**Preserve existing behavior:** the grouped, collapsible sidebar and saved
favorites, Dashboard themes and reminder status, Planner deep links and
check-ins, paginated cross-folder search, Journal folders and formatting,
and Budget editing are already in place. Combine views without silently
merging records. Keep old links working and restore filters, focus and
scroll position on return.

**Current layout:** Planner Today and Tasks use compact, wrapping
cards. The Journal browsing panel is centered horizontally and vertically
when it fits, with larger folder and file tiles that resize on narrow
screens. Tall content scrolls normally. Dashboard
history arrows stay off the home page and appear only for available
destinations elsewhere.

## Daily-use review

December 24, 2026 · `45c858c`. The three previous fixes are in place.
The responsive audit found no page overflow at 320, 390 or 1280 px, but
the captures show words breaking inside cards. Check readability as well
as page width. The following changes take precedence over older mockups.
The captures below show the earlier layouts, before these follow-ups.

**Implementation:** All six follow-ups landed in `9a80eca`. The follow-up
release at `3ccd96b` passed both hosted deployments. The Planner, Dashboard,
Documents, compact Budget and evening-review checks passed again on `875ab73`.

### High priority

- [x] **1. Make Planner overlap comparisons readable on phones.** At 390 px,
  the match label, two titles, schedules and Compare button squeeze into one
  horizontal row. In [Planner.css](frontend/src/pages/Planner.css), prevent
  the general `.planner-rows li` flex rule from overriding the comparison
  layout. Stack the two records with their types and dates, then show Compare
  and Keep both. Collapse empty automatic-merge history and move explanatory
  text into accessible help. Keep pending merges and Undo visible. At 320
  and 390 px, verify normal words and button labels do not split mid-word
  and both records are readable before a decision.

<details>
<summary>Current Planner comparison at 390 px</summary>

![Six squeezed columns break the match label, activity names and Compare button into fragments](docs/local-mockups/review-1841/screen-planner_view_overlaps.png)

</details>

### Medium priority

- [x] **2. Put daily actions ahead of history.** In [Home](frontend/src/pages/Dashboard.tsx),
  show the date once, combine quarter progress and Themes into one compact
  strip, and move pinned actions immediately after open activities, before
  Completed and Skipped. Use spare desktop space below reminders for pinned
  modules rather than leaving a blank column. With the 3/15 fixture, verify
  shortcuts precede history in visual and keyboard order, remain clear of
  mobile navigation and do not move when history expands.
- [x] **3. Keep filenames readable in Documents.** Even `Lease.pdf` wraps
  onto a second line for the final letter. Use full-width phone rows with
  a separate actions button. Group New folder, New document and Upload file
  under one labeled New menu. At 320 and 390 px, keep short names on one
  line, preserve the extension on long names, expose the full name on
  focus or tap and verify all three creation paths retain the current folder.

<details>
<summary>Current mobile Home, desktop Home and Documents</summary>

![Mobile Home repeats the date and places history before daily shortcuts](docs/local-mockups/review-1841/home-390.png)
![Desktop Home leaves space below the single reminder while modules start below the checklist](docs/local-mockups/review-1841/home-1280.png)
![Documents wraps the last letter of Lease.pdf beside the actions button](docs/local-mockups/review-1841/screen-documents.png)

</details>

### Lower priority

- [x] **4. Reduce repetition in mobile Budget.** Keep the card editor as
  default. Offer compact Category / Planned / Actual / Left rows where
  amounts fit, with tap-to-edit and a labeled stacked fallback. Summarize
  period and currency in one control. When a group has one row, show its
  variance once, including when collapsed. Verify both layouts preserve
  totals, edits and selected month, with no clipped amounts at 320 px.
- [x] **5. Explain automatic merges on Home.** Reuse Planner's pending
  merge records, not a second scan. Show one compact notice when a record
  was archived automatically: “2 activities combined · Review · Undo”.
  For multiple merges, let the user select which to undo. After confirmation
  or reversal on either page, refresh both views and today's totals. Check
  that dismissed pairs stay dismissed and restored pairs are not remerged.

<details>
<summary>Current mobile Budget</summary>

![Budget repeats the same below-plan amount on the Income group and its only Salary row](docs/local-mockups/review-1841/screen-finance_view_budgets_budget_planner.png)

</details>

### Regression coverage

- [x] **6. Stabilize the [evening-review test](frontend/tests/planner-day-review.test.mjs).**
  The first run counted a background `POST /planner-activities/auto-overlaps`
  as a review write; the rerun passed. Mock the scan separately and record
  only completion, reschedule and habit-log requests in the review assertions.
  Fail on unexpected writes. Exercise the scan before and during Save and
  verify that retry resends only failed changes, never a successful check-in.

The hosted Savings run (`c66a7ca`) later hit the same test failure before
deployment. The test now waits for the initial scan and holds the
first post-Save refresh until a second scan completes, keeping both scans
out of the review-write assertions.

### Planner reviews and Journal

- [x] **Keep reviews focused on writing.** In daily, weekly, monthly,
  quarterly and yearly reviews, the **Tasks and habits** panel shows the
  selected period's tasks, habit progress and breakdowns without putting
  them inline. Quarterly and yearly dated tasks are browsable by month.
  Guides, guided actions and saved review history remain available.
- [x] **File new review write-ups automatically.** The first save creates
  **Journal → Reflection & Review** if needed. Later write-ups reuse that
  folder. Existing reviews stay where they are, and Planner and Journal
  edit the same saved entry.
- [x] **Add Journal heading styles.** The picker has Main heading and
  Subheading 1–5. Rich paste preserves headings when the clipboard contains
  them as headings; browser fixtures also cover indented lists.

The Planner browser regressions and disposable signed-in PostgreSQL
rehearsal passed for `875ab73`, including all five review cadences, folder
creation and reuse, save retries and account isolation. No migration was required.

## Connections and duplicates

The local review used browser fixtures and source code, not a live account
inventory. A record shown on two pages is not necessarily two stored records.

| Connection | Current behavior |
|---|---|
| Home ↔ Planner | Share today's occurrences and completion state. Keep the backlog in Planner, not Home. |
| Tasks ↔ Habits | Planner → More → Review overlaps shows date- and schedule-aware exact and fuzzy matches across Planner. High-confidence Task–Habit pairs can merge automatically and are flagged for confirmation or Undo. Other pairs require an explicit choice. Streaks and logs are not combined. |
| My Goals ↔ Finance, Employment, Health | Links point to source records. A linked audit commitment annotates a matching goal rather than adding another copy. |
| Documents ↔ Immigration | A case can reference an existing file. Attachment and submission are different statuses. |
| Receipts and imports ↔ Transactions | Possible matches require review. An equal amount and date alone do not identify a purchase. |
| Journal, Grace Log and Growth | Shared writing tools do not make these interchangeable records. Keep separate unless explicitly linked. |

- [x] **Remember “Keep both”.** [Overlap review](frontend/src/pages/PlannerOverlaps.tsx)
  saves a reversible decision per account and pair of IDs. A changed schedule
  or title can bring the pair back for review; neither record is removed.
- [x] **Cover same-type duplicates.** The [overlap query](backend/src/routes/planner-activities.ts)
  supports a separate same-type review. Compare dates, schedules and history;
  never auto-merge by name or treat occurrences of one series as duplicates.
- [x] **Verify linked Finance and Immigration edits.** The signed-in rehearsal
  checks goal progress and linked expiry across views after reload and confirms
  that unlinking preserves the original document.
- [x] **Verify duplicate decisions across views.** The disposable signed-in
  rehearsal confirmed one active record across Home, Planner, Calendar and
  Search after a same-type archive, with the archived check-in still accessible
  and intact in the database.

### Similar activity names

- [x] **Scan all Planner activity types for similar names.** The
  [review queue](frontend/src/pages/PlannerOverlaps.tsx) requires a shared
  calendar day or matching repeating schedule. It tolerates punctuation and
  small typos without dropping words: “Devotion” and “Morning Devotion” are
  distinct. Completed tasks on different dates do not become suggestions.
  Keep both or explicitly choose which record to archive; histories stay separate.
- [x] **Automatically merge high-confidence Task–Habit pairs.** A unique pair
  with equivalent names on the same scheduled day keeps the recurring Habit
  when it has an occurrence that day, or keeps the Task when both records are
  one-time. Equivalent recurring schedules can also keep the Habit. If archiving
  would hide history or linked information, leave the pair for manual review.
  Flag automatic merges for confirmation or Undo; restored pairs are not suggested
  or merged again.

## Daily-use refinements

Preserve the existing daily controls while applying the
[review findings](#daily-use-review). Do not add another navigation tab.

### Morning, evening and completion

![Today-only morning checklist, evening review in Planner, and a finished day without older alerts](docs/local-mockups/today-routine.png)

- [x] **☀️ Morning overview — start with priorities.** Use Home itself,
  not a welcome dialog. Show remaining tasks, habits and reminders due
  today. Show the next appointment only if it is today.
  Recompute at local midnight and on return from sleep without clearing
  unsaved work. Keep the overview available after the first visit.
- [x] **🌙 Evening review — finish or defer deliberately.** Add Review day
  to Planner Today. Offer Complete, Reschedule or Leave open for each task;
  offer Check in or Skip for eligible habits. Preview dates and ask before
  saving. Moving one occurrence must not change its series. Cancel writes
  nothing; retry only failed changes after a partial save.
- [x] **🎉 All-done state — distinguish finished from empty.** Show “All
  done for today” only after successful loads and confirmed saves, with at
  least one completed activity and nothing outstanding today. Show “Nothing
  scheduled” for an empty day and report skips separately. Do not fill
  either state with backlog or future items. Undo restores the active list.

### Capture, personalization and reminders

![Expense capture, ordered Home shortcuts and a reminder managed outside Home in Planner](docs/local-mockups/today-controls.png)

- [x] **⚡ Universal quick capture — stay on the current page.** Task, Expense
  and Thought now open [in place](frontend/src/components/WorkspaceCapture.tsx).
  The updated [navigation smoke](frontend/tests/smoke-dashboard-navigation.mjs)
  passed capture retries and focus restoration from Documents. Preserve
  search, scroll position and open drafts when capturing from other pages.
- [x] **↩️ Undo completion — restore the previous state.** Home and Planner Today
  share [Undo](frontend/src/components/DailyActivityFeedback.tsx). Local smoke
  covers restoring partial progress and streak after a failed reversal and retry.
- [x] **Verify rapid Undo across views.** The disposable signed-in rehearsal
  completed a habit on Home and sent three rapid taps to Undo in Planner.
  One reversal restored the original partial check-in and matching counts in
  both views after reload; the database showed no duplicate logs.
- [x] **📌 Pin daily actions — make common entries faster.** Let people
  choose and reorder the Home action row independently of sidebar favorites.
  Support keyboard move controls, unpin and Restore defaults. Keep unpinned
  actions under More. Respect disabled modules and persist order per account.
- [x] **🔒 Hide financial balances — verify re-masking.** The
  [Home smoke](frontend/tests/smoke-dashboard-personalization.mjs) repeats
  the hide/reveal cycle and checks that values disappear. Mask balances,
  amounts, percentages and chart labels across Home, including previews,
  tooltips and accessible text. Apply the account preference before first
  paint. A temporary reveal ends on navigation, sign-out or tab hiding.
  Keep urgent labels and due dates visible without revealing amounts.
- [x] **💤 Snooze reminders — defer the alert, not the obligation.** Offer
  Later today, Tomorrow and a future date/time for non-urgent reminders.
  Show the wake time and allow early restoration. Key snoozes by account,
  source and occurrence. Keep overdue and critical warnings visible in
  their source modules. Waking a reminder never changes its due date or
  bypasses the Home date filter. Completion cancels the reminder.

**Automated acceptance:** Use a fixed local clock and two accounts. Exercise
midnight, daylight-saving changes, offline saves, retry, reload and account
switching. Assert one saved record per action, matching Home/Planner counts,
no cross-account preferences or drafts, and no unmasked values in the hidden
Dashboard DOM or accessibility tree. At 320 and 390 px, open the keyboard
and confirm the active field, Cancel and Save remain reachable above navigation.

## 1. 📅 Planner — Tasks and Habits

![Planner Today, full-width Tasks grouped by due date, and Habits with partial check-in and history](docs/local-mockups/planner.png)

- [x] **Use the available phone width.** Planner Today, Tasks and Habits use
  full-width cards on narrow screens, with wrapping controls and touch targets
  that do not shrink at 320 px.

![Calendar agenda, My Goals with both Finance sources, and a comparison of a possible task and habit overlap](docs/local-mockups/planner-tools.png)

- [x] **Return to the same day.** From a selected calendar date, open a
  source record and return to the same date, filters and scroll offset.
  Keep late-night appointment time zones visible. For possible overlaps,
  show both histories before conversion; don't merge solely by title.

### Desktop — Today

```text
DAILY          │ 📅 Planner                         ＋ Add
› 📅 Planner   │ [Today]   Tasks   Habits   Calendar   More ▾
  📝 Journal   │                              More → Plans, Goals
  💪 Health    │ Wed, Dec 23                3 of 5 done
               │ ██████░░░░ 60%       Tasks 1/2 · Habits 2/3
               │
               │ ⚠ Overdue (1)                  Outside today
               │ ☐ Submit tax documents           2 days late
               │
               │ Tasks
               │ ☐ Review budget                  ↻ Weekly
               │ ☑ Schedule appointment           Done
               │
               │ Habits
               │ ☑ Morning devotion               🔥 15 days
               │ ☑ Exercise                       🔥  7 days
               │ ☐ Read for 30 minutes            🔥 10 days
               │
               │ ▸ Upcoming (2)
```

### Mobile — Today and the Add sheet

```text
📅 Planner                      ＋ Add
[Today]  Tasks  Habits  Calendar  More ▾
3/5 done     Tasks 1/2 · Habits 2/3
⚠ 1 overdue · Submit tax documents  ›

☐ Review budget              ↻ Weekly
☐ Read for 30 minutes       🔥 10 days
▸ Completed (3)
──────────────────────────────────────
             Tap ＋ Add
                 ↓
╭────────────────────────────────────╮
│ Add an activity                  × │
│ ☑️ Task             Finish once     │
│ 🔁 Recurring task  Repeat on dates │
│ 🌱 Habit           Build a routine │
╰────────────────────────────────────╯
```

### One set of controls and one calendar

```text
Tasks  → [All open ▾]  Scheduled · Unscheduled · Overdue
Habits → [All ▾]       Daily · Weekdays · Weekly · Other ▾   ⋯ Export
         ☐ Read for 30 minutes                🔥 10 days    ⋯
More   → Plans (week/month/quarter/year, resolutions) · Goals

📅 Calendar     ‹ December 2026 ›    [Month ▾] [All activities ▾]
 Mo   Tu   We   Th   Fr   Sa   Su
 21   22  [23]  24   25   26   27
           ••    •
 Dec 23  ☐ Review budget · Task          ☐ Read · Habit
 Dec 24  💳 Card payment → Finance
```

- **Tasks (implemented — [finding A verified](#a-completed-task-navigation)):** All open includes to-dos due today, with
  Scheduled, Unscheduled and Overdue filters. The Today warning links to
  Overdue, and dated plans remain editable under More → Plans. Original
  dates, completion history and local midnight rollover are preserved.
- **Habits (implemented — [findings B–D verified](#b-one-time-habit-exports)):** Planner uses one frequency filter, with monthly,
  quarterly, yearly and existing one-time habits under Other. CSV/PDF export
  the filtered list from `⋯`. Titles open details; cards keep one-tap
  completion and streaks, with partial logs, skip/undo, edit and eligible
  date moves in card actions.
- **Calendar (implemented):** Planner → Calendar opens to the Month grid, with compact
  activity cards for the selected date below it. Day and filtered Habit
  history remain available. Scheduled dates and actual check-ins are labeled separately.
  Tasks and habits link to their Planner records; payment reminders,
  appointments and deadlines link to their original records without creating
  tasks. Existing Planner habit-calendar links still resolve.
- **One Add button (implemented):** Planner has one Add button for Task,
  Recurring task and Habit. Task accepts an optional date, and type, date and habit
  frequency default from the current view where applicable. Competing
  creation buttons were removed from Planner. Opening or cancelling
  creates nothing.
- **Add and repeat (implemented):** New one-time activities go to Tasks.
  Choosing a planning period does not make a task repeat. Recurring tasks
  have an explicit daily, weekly, monthly, quarterly or yearly rule with a first due
  date. Completion affects only the selected occurrence. Edit “This
  occurrence” to change its name, notes or date, or “This and future
  occurrences” to update the name and notes without changing repeat dates
  or earlier history. You can delete one occurrence or end the repeat
  without deleting completed occurrences. Tasks shows recent missed
  occurrences and the next open occurrence; Calendar shows the full
  schedule by date.
- [x] **Conversion and duplicates:** Keep existing one-time habits and logs
  readable. Preview conversion in either direction and require confirmation.
  Offer conversion from the record's `⋯` actions where applicable.
  Preserve history and dates; don't invent streaks from task completions.
  Suggest an existing match before creation, never merge on title alone.
- [x] **Optional links:** Let users explicitly link a Finance, Health or
  Journal record to a check-in. Count it once, show its source and allow
  unlinking without deleting the original record.

### Clean up the [habit presets](./frontend/src/data/predefinedHabits.ts)

Change suggestions only, not saved records. Keep custom names and schedules.

| Destination | Suggested presets |
| --- | --- |
| 🌱 Habits | Sleep, devotion, prayer, healthy eating, social media limit, hydration, exercise, reading, journaling, technical study, sermons or podcasts, engineering articles, friendship check-ins, deep work, flossing |
| ☑️ Tasks | Document a lesson, check tax documents, book a health check-up, prepare a quarterly plan |
| 🔁 Recurring tasks | Plan tomorrow, review calendar, clean room, laundry, review finances or budget, update investments, review goals, weekly/monthly/quarterly reviews |
| 💰 Finance | Record expenses, tithe and offering there; optionally link a reminder instead of entering the transaction twice |

#### Quarterly scheduling

- [x] **Quarterly review:** The preset, picker, server rule and
  [migration 088](database/migrations/088_add_quarterly_planner_repeats.sql)
  passed the local signed-in rehearsal on a migrated database: Jan 31 →
  Apr 30 → Jul 31, year rollover, one-occurrence completion and a quarterly
  plan without a repeat.

- [x] Merge Daily and Morning Devotion into **Devotion**. Use Spiritual Life
  as a category, drop generic Work, and replace the named contact preset
  with a customizable reminder. Remove duplicate Career and move frequency
  labels out of categories into the schedule picker.
- [x] **Acceptance:** Verify 3/5 above, skip/undo, midnight rollover, a
  missed recurring task, a due monthly habit and conversion with history.
  Count each occurrence once; exclude overdue tasks and skipped habits
  from today's denominator. Show “Nothing due” for an empty day. Confirm
  Dashboard, Today and Calendar agree after reload.

## 2. 💰 Finance — one destination for each job

![Finance overview, dated transaction list and compact December budget with totals above editable categories](docs/local-mockups/finance.png)

- [x] **Move Budget totals above the categories.** In the capture the
  totals followed the entire list and “Unclassified” broke mid-word.
  Distinguish cash flow ($3,200 − $2,500 = $700) from budget remaining
  ($2,720 − $2,500 = $220). Offer compact rows when values fit, otherwise
  stack labeled fields in cards. Keep the first amount visible at 320 px.
  Editing Dining must update its variance and the totals exactly once.

![Savings and debt plans, transaction-based reports and investment holdings with price freshness](docs/local-mockups/finance-details.png)

![Account balances and net worth, import exceptions, and a receipt draft matched to an existing transaction](docs/local-mockups/finance-records.png)

- [x] **Resolve matching receipts before posting.** Receipt Review and statement
  preview show side-by-side match details. A receipt can be linked, posted
  separately after review, or kept in review. The local signed-in rehearsal
  verified one expense across Transactions, Budget and Reports after link
  retries, with a later partial refund posted in the correct month.

```text
💰 Finance                                      ＋ Record
[Overview]  Transactions  Budget  Goals  More ▾
December 2026                                      USD ▾
Income $4,500    Expenses $2,350    Net cash flow +$2,150
Budget left $650                            Open Budget →
Upcoming payments    Rent · Dec 28                $1,200
Recent activity      Groceries                      −$85

More → 🏦 Accounts       📈 Investments      💎 Net Worth
       📊 Reports        🛡️ Insurance        💵 Payroll
       📥 Imports & Receipts                📝 Manual Review
```

- [x] Replace the combined Finance/Budget menu with the tabs above.
  Finance → Budget opens the monthly planner in two selections from Home.
  Group statement imports and receipt drafts without merging approval flows.
  Keep Manual Review explicitly separate from transaction-derived figures.
- [x] Give empty financial lists one creation action. Separate live net
  worth from saved manual snapshots. Keep currency, date, status, import
  exceptions and unverified coverage visible; put calculations in details.

### 🎯 Financial Goals

```text
Savings Goals ──────┐
Financial Planning ─┴→ Goals    [Active ▾] [Currency ▾]   ＋ Goal
   🛟 Emergency fund    $3,500 / $5,000   ███████░░░ 70%   ⋯
      $1,500 remaining · Jun 2027
   💳 Debt payoff       $2,000 paid of $4,000              ⋯
   ▸ Completed (3)

＋ Goal → Type · Name · Currency · Target · Date · Funding source
          ▸ Priority and details                    Cancel | Save
```

- [x] Present both existing record types in one list and editor. Keep
  allocations, currencies, priorities, history and all plan types. Show debt
  paid down separately from savings accumulated. Preview possible duplicates;
  retire the old menu item only after verifying balances and old links.

### 📊 Reports

```text
Income & Spending ─┐
Finance Cash Flow ─┼→ Reports     [This year ▾] [USD ▾] [Export ▾]
Budget Cash Flow ──┘  [Summary]  Cash Flow  Categories  Trends
                      Income $54k · Expenses $32k · Net +$22k
                      Jan  ████████     Housing  40% → Records
                      Feb  █████        Food     20% → Records
```

- [x] Share range and currency controls. Budget opens the relevant report
  with its scope intact. Reconcile refunds and transfer exclusions for
  matching scopes. Preserve USD-only, selected-currency and estimated USD
  views with clear labels; never sum unlike currencies or manual worksheets.

### 📈 Investments

```text
Portfolio | Activity | Performance | Income
[Currency: All ▾]  [Market: All ▾]            ＋ Investment
USD holdings    $12,500        GHS holdings    GH₵45,000
▸ Stocks    ▸ Fixed deposits    ▸ Funds    ▸ Treasury bills
```

- [x] Route Personal Portfolio to Investments and Ghana Investments to
  a saved **GHS holdings** filter. Currency does not establish location;
  show Market only with explicit market data. Link Budget contributions
  to activity without treating portfolio value as a contribution.

### 🧾 Budget — expandable household spreadsheet

```text
Budget     [Dec 2026 ▾] [USD ▾]   🔍 Category   Tools ▾
[Planner]  Annual sheet  Limits  Reports ↗
Category                  Planned    Actual   Left
▾ Income                    4,500     4,500      —
  Salary                    4,000     4,000      —
  Other                       500       500      —
▾ Essentials                2,000     1,750    250
  Rent                      1,200     1,200      0
  Utilities                   200       150     50
  Groceries                   600       400    200
▸ Transport                   400       250    150
▸ Giving                      450       400     50
▸ Family support              300       250     50
▸ Debt                        300       300      0
▸ Savings                     500       400    100
▸ Investments                 300       250     50
Total allocated             4,250     3,600    650
Unallocated plan              250

Phone → Compare year → Tap month → Edit target → Return to comparison
```

- [x] Replace category-specific navigation with expandable groups. Open
  the existing tracker from a row, leading with its total or “No matching
  activity”. Keep active matching overrides visible under Adjust categories.
  Preserve Needs/Wants/Debt reporting, tax, loans and car maintenance.
- [x] Count leaf rows once, never both group and child. Label allocations
  separately from spending. Don't count savings transfers, loan principal
  or investment transfers twice. Keep recurring USD limits distinct from
  targets. “Unallocated” means planned income minus planned allocations.
- [x] On the desktop annual sheet show monthly totals and “Targets only ·
  Actuals read-only ⓘ”. Put shortcuts in help. Return to the original cell
  after creating a category. Preserve sticky headers, Enter/Tab, Escape,
  blank versus zero, previous-period copy and single-period paste preview
  (up to 200 rows). Keep cards on phones. The first amount must remain
  fully visible at 320×667, 390×844 and 1280×720.

## 3. 🏠 Dashboard — only what is due today

### Proposed positioning

### Today-only Dashboard

![Desktop and mobile Home with today's tasks and habits grouped, completed rows collapsed and a link to Planner](docs/local-mockups/dashboard-today.png)

**December 24 finding:** `3 of 15 done · Tasks 3/6 · Habits 0/9` is
arithmetically consistent: three open tasks, nine open habits and three
completed tasks. It does **not** prove all 15 were due that day. The list
alone does not identify the schedules or whether matching titles share an ID.
The mockup uses illustrative schedules, not a corrected account total.

- [x] **Remove backlog and previews from the Today checklist.** In [Dashboard](frontend/src/pages/Dashboard.tsx)
  remove the separate overdue/Needs attention list, overdue counts, future
  Upcoming rows and future appointment fallback from the Today checklist.
  Keep Open Planner, Tasks →
  Overdue, Calendar and the source modules available. Do not delete,
  complete, snooze or reschedule anything just to hide it on Home.
- [x] **Apply the same date rule to the Immigration tile.** The tile links to
  Immigration without previewing expiries. Today's expiries appear once in
  Home reminders; the 60-day view stays in Immigration. The
  [Immigration smoke](frontend/tests/smoke-immigration-reminders.mjs) covers the
  date window and the transition at local midnight.
- [x] **Match the local calendar day exactly.** Include only today's dated
  tasks, daily plan entries and scheduled repeat occurrences. For habits,
  [habitCheckIn](frontend/src/utils/habitSchedule.ts) accepts earlier due
  dates in the current period. Filter its result by `dueOn === today` for
  the daily checklist; keep period catch-up in Planner outside Today totals.
  A late check-in today does not make an earlier occurrence due today.
  Preserve check-in history, streaks, exports and the actual recurrence rule.
- [x] **Show today's other items once.** Include payments, deadlines,
  expirations and appointments only on their effective date, including
  urgent items due today. Keep times and time zones visible. Do not count
  them as tasks or habits. Preserve advance warnings in the source modules.
- [x] **Compact the card.** One header (`Today · Dec 24` and `Open Planner`),
  one progress line, then **Tasks** and **Habits** with completed/total
  counts in their headings. Remove repeated Task/Habit labels and the
  redundant “9 check-ins left” link. Show three open rows per group, then
  “Show 6 more” if nine are open. Expand in place. Keep Completed collapsed,
  skips separate, and daily shortcuts before both histories in the same card.
- [x] **Count the filtered set, not the preview.** Derive progress, remaining
  rows, Completed and all-done from the same unique occurrences before
  collapsing rows. Count a source type + record ID + occurrence date once;
  exclude skipped habits from the denominator. Never merge solely by title.

### December 24 overlap review

| Reported rows | Action in Planner, not another Home card |
|---|---|
| Review Budget ×2 | If one occurrence arrived twice, render and count it once. For distinct IDs compare schedules and histories; suggest one recurring budget review only after confirmation. |
| Devotion, Morning Devotion, Daily Devotion | Suggest a single Devotion habit if these are the same routine. Compare the task and both habits; allow Keep both for distinct practices. |
| Quarterly Review | Show only on its scheduled quarterly date. Offer conversion to the quarterly task preset, never an automatic move. |
| Plan tomorrow's tasks | Offer the daily Plan tomorrow task preset instead of a second habit. Planning tomorrow can itself be due today. |
| Alpha hour, Prayer on Relationship, Prayer Life | Keep separate unless the user identifies the same activity. Related wording is not a duplicate. |
| Read 1 hour, Drink 2L Water | Keep as habits on their scheduled days. |

**Automated acceptance:** Preserve the [Home smoke](frontend/tests/smoke-dashboard-personalization.mjs)
checks for date filtering and unique activity counts. Freeze local
time on Dec 24. Start with six due tasks (three done) and nine distinct due
habits: expect 3/15 regardless of expansion. Return one habit twice using
the same ID: still 3/15. Move one habit's due date to Dec 23 and another
to Dec 25: expect 3/13. Check a quarterly occurrence due earlier in Q4,
an overdue task completed today, an unscheduled task and a future appointment
are absent. A Dec 24 deadline appears once without changing 3/13. Verify
midnight rollover, Undo, empty and completed days, and that Planner and
Calendar retain the excluded records. At 320 and 390 px check long names,
touch targets and access to shortcuts without expanding either list.

### Preserve source recovery

- [x] Show loading or a failed source with Retry alongside available items.
  Test two distinct reminders with the same name, one linked expiry and
  an unavailable source. Keep Quick Add consistent with module preferences.

## 4. 📁 Documents and Immigration — attach, don't re-upload

![Document library, Immigration deadlines and submission status, and an existing-file attachment confirmation](docs/local-mockups/documents.png)

### Attachment confirmation

- [x] **Name the case before confirming.** The [confirmation panel](frontend/src/components/ImmigrationAttachment.tsx)
  lists every linked case or says “No linked case”. It rechecks the links
  before attaching; a changed case scope clears the file selection and consent.
  Cancel leaves the file and checklist unchanged.

```text
📁 Documents      Personal / Employment / Immigration
      └─ Passport.pdf ── linked to ──┐
🛂 Immigration → Documents           ↓               ＋ Add
Passport        ✅ Attached    Not submitted   May 2028   View
Work permit     ⚠ Expiring    Submitted       Jan 2027   Renew
Receipt         Missing       Not submitted       —      Attach
2 of 3 files available

Attach → [Choose from Documents] or [Upload new]
          Stage ▾    Expiry date    Cancel | Attach
```

- [x] Replace Checklist and Uploaded Files with one tracker. Keep unlinked
  files discoverable. Link existing files by ID with explicit permission;
  don't expose private case files in a general folder by default. Keep
  attachment, submission and approval independent. Unlinking must not
  delete shared files.
- [x] Use one authoritative expiry per linked document. Ask the user to
  resolve conflicting dates before retiring duplicates. Keep case-status
  expirations separate. Verify one reminder after linking and renewal.
- [x] On Overview replace three empty Next up messages with one confirmed
  empty state. Keep deadlines, time zones and expiring status visible
  above case details; preview long case notes and milestones.

## 5. 💪 Health — combine Trends and Weekly Summary

![Health daily entry, seven-day insights with a missing measurement, and weekly goal activity](docs/local-mockups/health.png)

- [x] **Resume today's log.** Reopen a partial check-in with saved fields
  populated and label the action Update. Show the last saved time. Adding
  energy later must preserve sleep, count one logged day and leave missing
  measurements blank in Insights.

```text
Today | History | Goals | [Insights]                 ＋ Log
Last 7 days ▾                    7 days · 30 days · Custom
😴 Sleep 7.2 h    ⚡ Energy 8/10    Exercise 4 days    Logged 6/7
Sleep trend      ▅  ▆  —  ▇  ▅  ▆  ▇
▸ Daily breakdown          ▸ Notes and observations
```

- [x] Calculate both summary and daily trend from the same range.
  Show missing measurements as gaps, not zeros; average only recorded
  values. Keep one Add goal action. Test partial logs and no logs.

## 6. 📋 Quarterly Audit — turn commitments into actions

![Employment overview with next interview, Quarterly Audit with progress and Save, and financial goal selection](docs/local-mockups/review.png)

- [x] **Connect review and follow-up.** Show the next dated interview or
  follow-up in Employment with its time zone. After opening a linked goal
  from the audit, return to the same pillar and commitment, preserving
  unsaved text. If linking fails, retain the selection and offer Retry.

```text
Q4 2026 · Career · 5/7 pillars     Current prompt ⓘ    Save
Next-quarter commitments
  Complete certification → [＋ Task] [＋ Goal]
  Exercise regularly     → [＋ Habit]
  Build emergency fund   → [Link financial goal]
  Read three books       → ✅ Linked · Open goal ↗
Next audit               ← Previous commitments and progress
```

- [x] Let users select a destination, review details and link or create
  once. Store a stable link per commitment, not its list position.
  Reopening a linked action should not recreate it. Show progress in the
  next audit without rewriting the original reflection. Keep the prompt,
  progress and Save together. Exercise all seven pillars with a reduced
  viewport in the [audit smoke](frontend/tests/smoke-audit-profile-documents.mjs).

## 7. 📝 Shared writing and cross-module views

### One editor, distinct records

![Top-aligned Journal folders and recent entries, a focused editor with destination, and Grace Log filters](docs/local-mockups/writing.png)

- [x] **Remove the mobile Journal gap.** The captured empty panel started
  roughly 300 px below the header. Top-align New, search and Folders.
  Offer “Write your first entry” only when truly empty, not while loading
  or when filters hide results. Reopen the last folder after saving.

```text
＋ Entry   [Journal ▾]                       Focus mode ⛶
           Journal · Prayer · Scripture · Personal reflection
           Book notes · Grace Log · Career reflection
Title      [                                          ]
           B   I   U   List   Table   Color
           Start writing…
Link to    [Optional module ▾]          Cancel | Save
```

- [x] Reuse Journal editing controls where supported. Show the destination
  and its required fields before saving. Keep dated Journal entries,
  pillar-specific Grace Log testimonies and structured Growth fields
  distinct. Link only by choice; never overwrite a reflection with an
  entry. Show active pillar and filters beside the Grace Log result count.

### 🌱 Growth — optional grouping, not a migration

![Identity statement and collapsed groups, Christian Life reflections, and Personal Growth book notes](docs/local-mockups/growth.png)

- [x] **Resume writing in context.** Show the last edited item for the
  chosen section, not a repeated description. Restore that section after
  editing. A Christian Life draft must never appear under Personal Growth.

```text
Personal Growth → [Identity] Learning | Books | Reflections
👤 Statement preview … Read more                 ⋯
▸ Core values (5)      ▸ Life pillars (7)     ▸ Principles (4)
▸ Strengths (6)        ▸ Growth areas (3)
```

- [x] Keep Identity directly accessible by default. The grouped alternative
  above is illustrative, not a change to navigation. On phones use
  a labeled section picker instead of three rows of tabs. Keep Christian
  Life separate. Show short previews, Create and `⋯` for editing.

### 🎯 My Goals — Planner → More

```text
My Goals      [All areas ▾]     3 active · 1 at risk
💰 Emergency fund        ███████░░░ 70%       Finance →
💼 Certification         Exam booked       Employment →
💪 Exercise              3 of 4 sessions       Health →
▸ Completed (2)
```

#### My Goals sources

- [x] **Include both Finance record types.** [My Goals](frontend/src/pages/PlannerGoals.tsx)
  loads savings goals and financial plans. The navigation fixture confirmed
  distinct links even for equal names and IDs across types, separate debt
  and savings progress, completed plans and exclusion of cancelled plans.
- [x] **Recover a failed source.** Fail only the plans request, preserve
  visible savings goals and retry. Assert two open Finance records after
  recovery and reload, not three when a commitment links to one of them.

## 8. 🧭 Navigation and everyday usability

![Grouped mobile More menu, Profile preferences and module-specific search results](docs/local-mockups/settings.png)

- [x] **Keep the current location visible.** Show the selected destination
  when More is reopened. When a result is closed, restore the search query
  and focused row. If the record no longer exists, offer the remaining
  results instead of sending the user back to Home.

### Public pages and account access

![Landing page with a sample day, sign-in with recovery, and registration with password confirmation](docs/local-mockups/access.png)

![FAQ topic navigation, support choices and Privacy Policy section links](docs/local-mockups/support.png)

![Terms of Service contents, data export with exclusions, and email verification with resend and correction](docs/local-mockups/legal.png)

These are layout references, not changes to legal text or account requirements.

- [x] **Keep recovery beside the problem.** After an expired verification
  code, keep Resend and Change email next to the error. On resend, announce
  the result and focus the code field. Verify that correcting an address
  clears the old code and that no password is included in the return URL.

### Signed-in navigation

```text
LifeOS    ← →    🔍 Search anything        ＋ Add   🌙   👤
──────────────────────┬─────────────────────────────────────
📊 Dashboard          │ Workspace
⭐ Favorites          │ [Primary]   Other views   More ▾
   Budget · My Goals  │
Daily                 │ 🔍 Results grouped by module
   Planner            │    Finance → Budget → Groceries
   Journal            │    Documents → Receipts → Market.pdf
   Health             │
Management            │ ＋ Add → Task / Habit / Expense /
   Finance            │          Journal / Health log
   Employment         │
   Documents          │ 🕘 Recent → Reopen record
   Immigration        │ ✓ Task completed            Undo
Growth                │ Draft available    Resume | Discard
   Identity           │
   Christian Life     │ Settings → Compact / Comfortable
   Personal Growth    │ Editor   → Focus / Exit focus
▸ Review              │
   Grace Log          │
   Quarterly Audit    │
⚙ Settings · Collapse │

Phone:  🔍 Search                  ＋ Add   👤
        ────────────────────────────────────
        🏠 Home  📅 Planner  💰 Finance  📝 Journal  ☰ More
```

- [x] **Sidebar and shortcuts:** Add a collapsible Review group and link
  Settings to Profile. Extend per-user favorites to views and folders.
  Group search results by module with direct record links. Global Add and
  Dashboard shortcuts should open the same editors as their modules; show
  only one Add trigger per action in a workspace.
- [x] **Recovery and preferences:** Offer recent records, Undo for reversible
  changes, opt-in draft recovery where appropriate, focus mode and compact
  or comfortable spacing. Keep private drafts and recent items isolated
  by account. Test sign-out and shared devices.
- [x] **Module tabs:** Show frequent views first and group secondary views
  under More. Keep the selected view's name visible when it is in More.
  Preserve deep links, Back/Forward navigation and unsaved-change prompts.
- [x] **Mobile:** Replace Sections with the persistent bar above. Home opens Dashboard;
  More opens the remaining grouped links in a sheet. Show the active
  section, return focus on dismissal and keep the last row, editor and
  save controls clear of the bar at reduced viewport heights.
- [x] **Acceptance:** At 320, 390, 768 and 1280 CSS px and simulated 200% zoom, verify
  all destinations are reachable without horizontal page scrolling.
  Check keyboard and touch navigation, 44×44 px targets, account switching
  and restored preferences.

### Shared card and help behavior

```text
Title · value · status · date      ⓘ    Primary action    ⋯
  ⓘ → Short definition       Title → Details panel / sheet
  ⋯ → Edit · Move · Delete           Close → Return focus
```

Use [ShortHelp](./frontend/src/components/ShortHelp.tsx) for a definition
on hover, keyboard focus or tap. Use [DetailPanel](./frontend/src/components/DetailPanel.tsx)
for breakdowns and examples (side panel on desktop, bottom sheet on phones).
Give icon buttons specific accessible names and 44×44 px hit areas; test
Escape, return focus, viewport edges, touch and scroll restoration. Never
hide a primary action, amount, date, error, consent or warning behind help.

- [x] Use consistent icons with accessible names, visible focus and a
  non-color active indicator. Treat emoji in these sketches as cues,
  not replacements for labels.
- [x] **Employment:** At 390 px Overview shows six separate empty summaries
  below Next step. Show one setup action and compact links for empty areas.
  Prioritize the next interview or application follow-up over empty tiles.
  Check Goals, Skills, Milestones, Applications, Resumes, Interviews, Roles,
  Feedback and Impact with long titles; dates and actions must not collide.
- [x] **Profile / public pages:** Keep Account, Contact, Picture, Password
  and Data export clearly labeled; don't collapse export exclusions.
  On Contact, turn the introductory copy into a direct support choice.
  Verify FAQ and legal jump links land below the header and return to
  the same question. Preserve visible sign-in, registration, verification
  and recovery actions; no landing-page redesign needed.

## Engineering and automated checks

- [x] Extend existing browser checks for the cases above, especially
  partial failures, stale counts and short screens. A failed read must
  not look like zero or invite duplicate creation. Preserve drafts on retry.
- [x] Confirm whether Projects, Vision, IdentityVision and Notifications
  are still used before retiring them or replacing native dialogs. Do not
  treat these legacy files as current navigation tabs.
- [x] Review production and development dependency reports separately.
  Prioritize applicable high and critical advisories and test targeted upgrades.
- [x] Reduce nonessential Dashboard requests without delaying reminders
  or mixing accounts. Measure request count and time to first useful action.
- [x] Load-test long histories, exports, PDFs, receipts and document lists
  during concurrent imports and check-ins. Measure memory and database time;
  add pagination, progress, cancellation and retry where needed.
- [x] Size database pools for overlapping releases and replicas. Test job
  recovery after restarts, including Gmail and price updates. Prevent
  duplicate processing and decide whether to retire the legacy inbox job.

Verification for this batch:

- The [legacy workspace audit](FEATURE_STATUS.md#legacy-workspace-audit)
  distinguishes unreachable screens from retained APIs and the opt-in inbox job.
- `npm audit --omit=dev` and `npm audit` reported zero advisories across
  frontend, backend, and database. Mail delivery was verified on loopback.
- The 390 px Chromium Dashboard benchmark went from 20 to 16 initial API
  calls. Median time to the first useful action was 76 ms cold and 50 ms warm
  before, versus 81–98 ms cold and 59 ms warm after. Initial assets grew
  from 168 to 190 kB.
  These are local fixture measurements, not a production speedup claim.
- `LIFEOS_LOAD_REHEARSAL=1 bash .github/scripts/test-release-candidate.sh`
  overlapped 6,000 historical transactions, 1,500 receipts and 600 documents
  with a 1,000-row import, a 12-page PDF preview and eight check-ins. The first
  document page fell from 10.0 MB to 3.9 kB and stayed stable after an insert.
  In this run, API RSS rose from about 148 to 192 MiB during the concurrent
  phase; sample database list queries took 0.5–7.1 ms. See the rehearsal output
  for end-to-end timings. Finance export remains a complete download.

## Automated release checks

**Latest review fixes (`875ab73`):** At the December 24 check, the
[frontend](https://github.com/BlessingAmoah/LifeOS/actions/runs/51724427273)
and [backend](https://github.com/BlessingAmoah/LifeOS/actions/runs/51724427377)
deployments were still running. Confirm both finish successfully. The
preceding Journal heading release (`5e171c9`) passed its hosted
[frontend](https://github.com/BlessingAmoah/LifeOS/actions/runs/51722911746)
and [backend](https://github.com/BlessingAmoah/LifeOS/actions/runs/51722911745)
checks.

**Still open outside implementation:** The [manual release sign-off](README.md#manual-release-sign-off)
covers physical-device accessibility, first-time usability, the Gmail pilot,
privacy and support, and the review-sync decision. Hosted staging was canceled;
the partial resource group's cleanup has not been verified in this plan.

**December 24 follow-up (`45c858c`):** The live frontend bundle matched the
production build and the backend deployment succeeded. Seven public routes
loaded on mobile. Locally, 41 frontend tests passed on rerun, 50 backend
tests passed, and the disposable signed-in rehearsal and responsive audit
(85 screens at each of three widths) passed. The follow-up to the intermittent
evening-review failure is in [item 6](#regression-coverage). Signed-in checks did
not use production accounts.

**Earlier baseline (`94b63ef`).** See
[Release checks](.github/workflows/release-checks.yml) for the build order
and Node 24 runtime. These results are not a hosted run.

| Scope | Evidence |
| --- | --- |
| Frontend | Production build, 41 frontend tests and the browser release suite passed locally. Public legal navigation also passed three targeted runs at 320, 390 and 1280 CSS px. |
| Responsive layouts | [Responsive audit](frontend/tests/smoke-card-contrast.mjs): 85 screens at each of 320, 390 and 1280 CSS px. No reported overflow, undersized targets, late primary actions or render errors in those fixtures. |
| Backend and signed-in flows | [Disposable candidate](.github/scripts/test-release-candidate.sh) passed on Node 24: 48 backend tests, all 94 migrations, migration rollback, restore, signed-in workflows, linked documents, receipt retries and later-month refunds, and synthetic account deletion. The concurrent load rehearsal above was a separate run. |
| Mobile lab | Five cold Chromium samples per profile on compressed local `/login`: p75 LCP 652 ms LTE / 1,432 ms constrained 4G, CLS 0, recovery tap 40 / 32 ms. The tap is not field INP. |

**Hosted checks for `94b63ef`** (repeat for each intended release):

- [x] The [frontend](https://github.com/BlessingAmoah/LifeOS/actions/runs/51698664005)
  and [backend](https://github.com/BlessingAmoah/LifeOS/actions/runs/51698663994)
  deployments succeeded for the same commit, including expected bundle, gzip,
  liveness and readiness checks.
- **Hosted staging canceled.** Azure rejected both private PostgreSQL SKUs;
  the owner opted not to continue. The signed-in staging smoke was not run.
  Delete the partial Azure staging group to stop its charges. Do not dispatch
  the GitHub staging workflow against the old production URL. Keep production
  probes read-only.
- [x] Ran `node tests/measure-mobile.mjs <deployed-origin>` against `/login`,
  bundle `/assets/index-CBR6Wb8-.js`, with five cold Chromium samples per
  profile. p75 LCP was 1,712 ms on LTE and 2,364 ms on constrained 4G
  (target ≤2,500 ms); CLS was 0 on both (target ≤0.1). Recovery taps
  measured 40 ms and 32 ms; these lab timings are not field INP.

## Closed regression findings — December 23

The four cases below are retained as regression examples, not open fixes.

### A. Completed task navigation

**Finding — reproduced in Chromium:** Complete a to-do due today, then
choose Today → completed item → Open in Tasks. The link opens the daily
plan, which can say “No open tasks in this period” instead of showing the
completed to-do. The record still exists.

```text
📅 Today → ☑ Pay invoice → Open in Tasks
                            │
           Current          ├─ Daily plan → Open (0) ✗
           Expected         └─ To-do history
                               ▾ Completed (1)
                                 ☑ Pay invoice  ← focused
                                   Due Dec 23 · Done Dec 23
                                   [Reopen]
                                      ↓
                            Today → ☐ Pay invoice (once)
```

- **Fix verified:** In [PlannerToday](./frontend/src/pages/PlannerToday.tsx),
  route completed to-dos to their original To-do history using the task ID.
  In [Tasks](./frontend/src/pages/Tasks.tsx), expand Completed, highlight
  and focus the record. Preserve the due date and completion timestamp.
  Keep open due-today items and daily-plan tasks working.
  **Result:** Chromium followed the link before and after reload, confirmed
  the reopened item appears exactly once in Today, and verified the original
  completed-history link after local midnight.

### B. One-time habit exports

**Finding — reproduced in downloaded CSV and PDF:** Filtering to One-time
selected the right record, but both files labeled it `daily` and omitted
its scheduled date.

```text
Frequency: One-time → ⋯ Export habits → CSV / PDF

                  Name             Frequency    Scheduled date
Current       ✗   Book check-up    daily        [missing column]
Expected      ✓   Book check-up    One-time     2026-12-29

Clear filter → Both files also include:
                  Morning walk     Daily        —
```

- **Fix verified:** Use one export mapping for both formats in
  [Habits](./frontend/src/pages/Habits.tsx) and
  [exportUtils](./frontend/src/utils/exportUtils.ts). When `recurring` is
  false, show “One-time” regardless of stored frequency. Include the
  scheduled date without shifting the calendar day.
  **Result:** Inspected both downloaded formats with and without the
  One-time filter. The reminder exported as One-time on 2026-12-29, and the
  daily habit appeared only in the unfiltered exports.

### C. Habit CSV statistics

**Finding — code review; incorrect totals not yet reproduced:** The CSV
writer substitutes `0%` and `0` when statistics are missing. The
[habits route](./backend/src/routes/habits.ts) returns check-in history
but does not explicitly calculate those summary fields.

```text
Example: first week of a daily habit, after Sunday closes
 Mon     Tue     Wed      Thu      Fri     Sat     Sun
 Done    Done    Skipped  Missed   Done    Done    Skipped
   └─────────────── 7 scheduled − 2 skipped = 5 eligible
                             ↓
 CSV: Weekly Success Rate  4/5 = 80%  │ Total Completions  4

 Eligible but none completed → 0%      No eligible days → N/A
 Missing history             → Unavailable, not 0% or 0
```

- **Fix verified:** Compare exports with known logs. Derive weekly success and
  total completions from the same schedule and status rules as the app.
  Exclude skips from the denominator; distinguish unavailable data and no
  eligible occurrences from a measured zero.
  **Result:** The downloaded CSV reported 80% and 4 completions for the sample
  week. It also distinguished a partial-only 0%, no eligible check-ins
  (N/A), and unavailable history, and counted repeat logs for one
  scheduled occurrence once.

### D. Long names in PDF exports

**Finding — confirmed in the shared PDF writer:** `substring(0, 20)` cuts
off every cell after 20 characters, making similar names indistinguishable.

```text
Current PDF                    Expected PDF · Page 1
Name                 Frequency Name             Frequency
Review monthly inves Monthly   Review monthly   Monthly
Review monthly inves Monthly   investment
                               contributions
                               ───── page break ─────────
                               Name             Frequency
                               Review monthly   Monthly
                               investment
                               statements
```

- **Fix verified:** Wrap text to the column width, size each row to its tallest
  cell and repeat column headings after page breaks.
  **Result:** The downloaded multipage Habits PDF retained both long names,
  all rows, and headings on every page, with distinct in-bounds cell
  positions. A Health Logs PDF also passed.

**Closeout:** Regression checks for A–D passed in the Planner and accessible
editing browser suites. Production and real-device verification are separate.
