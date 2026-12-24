# LifeOS — remaining improvements and fixes

## Usability review — December 23, 2026

**Goal: enter information once, find it quickly and act from the right
screen.** Phases 1–4 address the biggest overlaps, 5–7 connect related
workflows, and 8 covers navigation and everyday usability. Checkboxes
track outstanding work only. Diagrams show proposed layouts with example data.

Local Chromium review with synthetic data, not a production user study:
**7.6/10 overall** (navigation and daily use 8; compactness, Finance and
mobile 7.5; organization 7). Validate improvements with the tasks at the end.

**Preserve existing behavior:** the grouped, collapsible sidebar and saved
favorites, Dashboard themes and reminder status, Planner deep links and
check-ins, paginated cross-folder search, Journal folders and formatting,
and Budget editing are already in place. Combine views without silently
merging records. Keep old links working and restore filters, focus and
scroll position on return.

**Completed layout fixes:** Planner Today and Tasks use compact, wrapping
cards. The Journal browsing panel is centered horizontally and vertically
when it fits, with larger folder and file tiles that resize on narrow
screens. Tall content scrolls normally. Dashboard
history arrows stay off the home page and appear only for available
destinations elsewhere.

## 1. 📅 Planner — finish consolidating Tasks and Habits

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
  date moves in card actions. Conversion remains open below.
- **Calendar (implemented):** Planner opens to the Month grid, with compact
  activity cards for the selected date below it. Day and filtered Habit
  history remain available. Scheduled dates and actual check-ins are labeled separately.
  Tasks and habits link to their Planner records; payment reminders,
  appointments and deadlines link to their original records without creating
  tasks. Existing Planner habit-calendar links still resolve.
- **One Add button (implemented):** Planner has one Add button for Task
  and Habit. Task accepts an optional date, and type, date and habit
  frequency default from the current view where applicable. Competing
  creation buttons were removed from Planner. Opening or cancelling
  creates nothing.
- **Add and repeat (implemented):** New one-time activities go to Tasks.
  Choosing a planning period does not make a task repeat. Recurring tasks
  have an explicit daily, weekly, monthly or yearly rule with a first due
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

## 3. 🏠 Dashboard — one timeline, not repeated reminders

```text
Wed, Dec 23      Today  ██████░░░░ 3/5     Open Planner →
☐ Review budget                  ☐ Read for 30 minutes
⚠ Needs attention (1)     Submit tax documents · 2 days late
📅 Upcoming (4)
  💳 Card payment         Tomorrow                  Finance →
  🛂 Appointment          Dec 28 · 10:00 PST    Immigration →
  🏠 Rent                 Jan 1                     Finance →
  ▸ Show 1 more                               View Calendar →
＋ Task    ＋ Expense    ＋ Journal    ＋ Health
```

- [x] Combine Next commitment, Due soon, appointments and expirations in
  date order. Show the nearest 3–4 with source links, time zones and a
  total. Keep urgent/overdue items first and outside progress. Preserve
  expiration lead times. Deduplicate by linked record and occurrence, not
  title. Don't repeat a Today item in Upcoming.
- [x] Show loading or a failed source with Retry alongside available items.
  Test two distinct reminders with the same name, one linked expiry and
  an unavailable source. Keep Quick Add consistent with module preferences.

## 4. 📁 Documents and Immigration — attach, don't re-upload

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
  progress and Save together; test all seven pillars with a phone keyboard.

## 7. 📝 Shared writing and cross-module views

### One editor, distinct records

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

```text
Personal Growth → [Identity] Learning | Books | Reflections
👤 Statement preview … Read more                 ⋯
▸ Core values (5)      ▸ Life pillars (7)     ▸ Principles (4)
▸ Strengths (6)        ▸ Growth areas (3)
```

- [x] Keep Identity directly accessible by default. Test the grouped
  alternative above before removing a sidebar shortcut. On phones use
  a labeled section picker instead of three rows of tabs. Keep Christian
  Life separate. Show short previews, Create and `⋯` for editing.

### 🎯 My Goals — optional overview under Planner → More

```text
My Goals      [All areas ▾]     3 active · 1 at risk
💰 Emergency fund        ███████░░░ 70%       Finance →
💼 Certification         Exam booked       Employment →
💪 Exercise              3 of 4 sessions       Health →
▸ Completed (2)
```

- [x] Read linked goals, resolutions and audit commitments from their
  owning modules. Show each goal once, edit at the source and use milestones
  instead of invented percentages for nonnumeric goals. No extra sidebar tab.

## 8. 🧭 Navigation and everyday usability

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
  save controls clear of the bar, device safe area and on-screen keyboard.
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

## After deployment — verification and owner decisions

- [ ] Confirm the deployed frontend serves the intended bundle and verify
  backend readiness and signed-in workflows against the intended release.
- [ ] Test iPhone Safari and Android Chrome with the keyboard open, real
  200% browser zoom and screen readers. Check announcements, contrast,
  calendar reachability, overlays and touch-only editing.
- [ ] Observe users checking off a habit, adding an expense, finding a
  category's remaining budget, locating a file outside the current folder
  and finding the next deadline. Record time, wrong turns and completion.
  Aim for at least 4 of 5 first-time users completing each task unaided
  within 30 seconds. Repeat after a week before revising the daily-use score.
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

December 24, 2026 verification:

| Check | Evidence and what remains |
| --- | --- |
| Database and jobs | Production database: 50 connections, 15 reserved. Candidate default: 5 per Node process, allowing six overlapping workers with five ordinary connections left for other clients. Disposable tests killed Gmail and price workers during provider requests and verified recovery without duplicate results. Leave the unused legacy inbox generator off; retain its API and data. No live pool setting was changed. |
| Production release | Both workflows passed for `7c03014`; CI verified the served frontend bundle (`index-CQikZ2l9.js`) and the live backend reported ready. Unauthenticated export and report reads returned 401. A disposable production account is still needed for signed-in verification; local release-candidate sign-in is not a substitute. |
| Real devices | No iPhone or Android device was available. Chromium checks do not cover real Safari, on-screen keyboards, native zoom or assistive technology. |
| Usability | Recruit five consenting first-time participants with synthetic accounts. Start from Dashboard for each task; record elapsed time, wrong turns and unaided completion without recording personal content. Repeat after a week. |
| Mobile performance | Five cold signed-out production samples per network on `7c03014`: p75 LCP 1.92 s on LTE and 3.91 s on constrained 4G; the recovery tap was 32 ms and CLS was 0 on both. Production JavaScript was served uncompressed. The candidate enables gzip and splits Profile from the public entry without deferring Dashboard. Remeasure after deployment; these lab taps are not field INP. |
| Gmail pilot | Disposable provider fixtures cover discovery, conflicts, reconnect, retries and removal. Google approval status, actual provider costs and consented live-mailbox behavior are unverified. |
| Privacy and support | Azure reports seven-day PostgreSQL backup retention, no public Blob access, and three-day backend filesystem HTTP logs. The support runbook distinguishes live database rows, Blob files, OAuth grants and backups. An isolated account test verified Finance export exclusions, database cascade and login denial after deletion. A supported deletion run with real Blob files and backup expiry, and named support ownership, are still required. |
| Cross-device review | No sync added. Leave off until the product owner agrees to scope, consent, retention and deletion rules. |

## Completion audit — findings and required fixes

**December 23, 2026 · 15 of 17 reviewed areas passed (88.2%).** The 98%
acceptance target was not met. This measures the reviewed completion claims,
not overall app completion. With 17 equally weighted areas, all 17 must pass.
The layout fixes passed. This was the initial audit result; the four findings
below have since passed their targeted local regression checks.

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
