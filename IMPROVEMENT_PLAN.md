# LifeOS — remaining improvements and fixes

## Usability review — December 23, 2026

**7.5/10 for daily use** (equal-weight expert assessment: daily actions 8,
navigation 7, readability 8, mobile efficiency 7). Today puts tasks, habits
and expense capture together. The main friction is finding the right view,
seeing what is due without expanding cards, and reaching the first useful
row on a small screen. This is not a measured retention or user-study score.

Reviewed the local build in Chromium with synthetic data at 320, 390 and
1280 CSS px, including public routes, signed-in modules, grouped views and
Budget subviews. Positions below are fixture measurements, not universal
breakpoints. This was not a production account, real-device or every-state
test. Checked items are implemented and verified locally; production
verification is tracked separately below.

**Budget verdict: usable for household budgeting; spreadsheet-style on
desktop, not an Excel replacement.** Finance → Budgets → Planner is the
everyday view for planned, actual and remaining amounts. It supports cards,
previous-period copy and previewing up to 200 tab-separated target rows.
The **12-month sheet** has category rows, sticky headers, editable monthly
targets, Enter/Tab after changes and Escape to cancel. Actuals are read-only
there; use Planner to inspect records or correct a manual actual. On phones,
**Compare year** shows one category and year totals, not an editable grid.
Don't mistake single-period paste for pasting a 12-column workbook.

## Priority 1 — Find the right record and act without hunting

- [x] **Documents → All folders:** The [server](./backend/src/routes/search.ts)
  applies year/type filters before pagination.
  [Results](./frontend/src/pages/Documents.tsx) show type and folder and offer
  more results. Verified that the only match, originally hit 11, opens
  correctly and Back restores the search.
- [x] **Dashboard → Reminder counts:** Show counts in parentheses, such as
  “Immigration expirations · next 60 days (2)”. Distinguish checking,
  incomplete data and none due without opening the summaries.
- [x] **Dashboard → Next due links:** Due soon and Immigration expirations
  show the nearest item and date as a direct link, with the remaining items
  behind “Show more”. Overdue items and Today stay above these summaries.
  Verified a payment, appointment and expiring document together, including
  a failed source and retry.
- [x] **Dashboard → Year and quarter themes:** Show one Year theme and one
  Quarter theme for the displayed period. The undated Current statement
  remains editable in Core Identity but no longer repeats on Dashboard.
  Verified period rollover and links to the correct dated editor.
- [x] **Budget → Recurring limits:** Show “No recurring limits” and one
  “Add recurring limit” action. Keep USD and reset frequency visible.
  Verified that a saved monthly Planner target is separate from the empty
  recurring limits list, and that creating a weekly limit updates the list.
- [x] **Budget → Planner:** Group period, month and currency; put copy/paste
  and display options under Tools. Keep remaining/over, category search and
  edit accessible without opening Tools. With 12 expense categories, the
  [browser layout check](./frontend/tests/smoke-workspace-navigation.mjs)
  verified that the first editable amount ends at **650 / 608 / 692 px**
  at **320×667 / 390×844 / 1280×720**, with at least a 44×44 px target.
- [x] **Budget → Compare year:** Tapping a month opens that category in the
  monthly Planner. Save or cancel restores the selected year, currency,
  category, focus and scroll position. Verified a prior December in CAD,
  blank versus zero, a pending save and unchanged actuals. The desktop
  sheet retains its inline editing workflow.

## Priority 2 — 📅 Planner: one place for Tasks and Habits

**Core Planner implemented; the sketches also show proposed features.**
Combine navigation and daily check-ins, not the records. A task has a
finish line; a habit tracks consistency. A recurring task repeats without
needing a streak.

### Desktop — Today

```text
DAILY          │ 📅 Planner                         ＋ Add
› 📅 Planner   │ [Today]   Tasks   Habits   Calendar   More ▾
  📝 Journal   │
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
🏠 Home   📅 Planner   💰 Finance   📝 Journal   ☰ More

             Tap ＋ Add
                 ↓
╭────────────────────────────────────╮
│ Add an activity                  × │
│ ☑️ Task             Finish once     │
│ 🔁 Recurring task  Repeat on dates │
│ 🌱 Habit           Build a routine │
╰────────────────────────────────────╯
```

### Planner behavior

- [x] **One entry point:** Replace Tasks and Habits in Daily with Planner.
  Keep old links, dates, selected records and pinned shortcuts working.
  Dashboard shortcuts open the relevant Planner view, not a second copy.
- [x] **Today:** Show daily tasks, to-dos due today and all due check-ins,
  including monthly, quarterly and yearly habits. Use the same due rules
  on Dashboard and Planner. Show each occurrence once. Keep overdue tasks
  separate from today's progress; exclude skipped habits from the denominator.
  Show “Nothing due” rather than 0% for an empty day.
- [ ] **Compact rows:** One tap checks off an item; tapping its title opens
  notes, schedule and history in a side panel or bottom sheet. Use `…` for
  edit, move and conversion. Keep dates and overdue warnings visible. Label
  icons for keyboard and screen reader users; never require hover.
- [x] **Tasks / Habits / Calendar:** Keep To-do and Overdue shortcuts in
  Tasks; keep streaks, partial check-ins and skips in Habits. Share one
  dated calendar with type filters. Under More, offer Overdue, Plans
  (weekly through yearly), Resolutions and Habit history. Show the
  selected view when closed. Link weekly check-ins already due to Today
  and show the next upcoming to-do separately from today's progress.
- [x] **Add one-time tasks and habits:** Planner's Add menu opens the
  existing task, to-do or habit editor without creating a record on entry.
- [ ] **Add and repeat:** Route new one-time activities to Tasks. A planning
  period is not a repeat rule: a task on this week's plan must not repeat
  unless requested. Completing a recurring task closes only that occurrence.
  Offer “This occurrence” and “This and future occurrences” when editing.
- [ ] **Conversion and duplicates:** Keep existing one-time habits and logs
  readable. Preview conversion in either direction and require confirmation.
  Preserve history and dates; don't invent streaks from task completions.
  Suggest an existing match before creation, never merge on title alone.
- [ ] **Optional links:** Let users explicitly link a Finance, Health or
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

- [ ] Merge Daily and Morning Devotion into **Devotion**. Use Spiritual Life
  as a category, drop generic Work, and replace the named contact preset
  with a customizable reminder. Remove duplicate Career and move frequency
  labels out of categories into the schedule picker.
- [ ] **Acceptance:** Verify the example totals above, skip/undo, midnight
  rollover, a missed recurring task, a due monthly habit, and conversion
  with existing history. Check that Dashboard, Today and Calendar agree
  after reload and that opening a saved link never creates another record.

## Priority 2 — Hybrid navigation

Keep main destinations in the desktop sidebar. With Planner, the current
12 top-level links become 11. Use horizontal tabs within modules and a
bottom bar for frequent destinations on phones.

- [x] **Desktop sidebar:** Keep Dashboard first. Group the remaining links
  under **Daily** (Tasks, Habits, Journal, Health), **Management** (Finance,
  Employment, Documents, Immigration) and **Growth** (Identity, Christian
  Life, Personal Growth). Default to icons with labels. Keep Search, theme
  and Profile in the header and all links reachable on short screens.
- [x] **Collapse and orientation:** Add a keyboard-accessible collapse/expand
  button. In icon-only mode, show names on hover and focus, retain accessible
  names and let touch users expand the labels. Mark the current destination
  with `aria-current="page"` and a visible indicator that doesn't rely on
  color alone. Keep the parent module highlighted on nested views.
- [x] **Favorites and shortcuts:** Pin, reorder and unpin favorite links
  under Dashboard without removing destinations from their groups. Favorites
  and sidebar state are saved per user on this browser, independently of
  dashboard card visibility. Today groups tasks, habit check-ins, Log an
  expense and New journal entry; hiding the Finance card still hides Log an
  expense. Verified keyboard controls, reloads, account switching and direct
  entry to a blank Journal editor.
- [x] **Dashboard history arrows:** Use labeled Back and Forward icons in the
  sticky header on desktop and phones. Follow visited dashboard views and
  keep unsaved-change prompts. Journal's local Back actions also use an arrow.
- [ ] **Module tabs:** Show frequent views first and group secondary views
  under More. Keep the selected view's name visible when it is in More.
  Preserve deep links, Back/Forward navigation and unsaved-change prompts.
- [ ] **Finance:** Use **Overview | Transactions | Budget | Accounts | More**.
  Budget opens the Budget Planner directly. Keep Financial Review and the remaining
  views in More. Replace the combined 13 Finance and 16 Budget choices with
  a separate Budget switcher and a clear return to Finance. Show the active
  view, not just “Finance / Budget”. Distinguish Finance Cash Flow from
  Budget Spending & cash flow by scope and retain date/currency.
- [ ] **Mobile:** Replace the Sections toggle with a persistent, labeled
  **Home | Planner | Finance | Journal | More** bottom bar. Home opens Dashboard;
  More opens the remaining grouped links in a sheet. Show the active
  section, return focus on dismissal and keep the last row, editor and
  save controls clear of the bar, device safe area and on-screen keyboard.
- [ ] **Acceptance:** At 320, 390, 768 and 1280 CSS px and 200% zoom, verify
  all destinations are reachable without horizontal page scrolling.
  Check keyboard and touch navigation, 44×44 px targets, account switching
  and restored preferences. From Dashboard, Budget Planner should take at
  most two selections: Finance → Budget.

## Priority 2 — Compact cards and module details

Use [ShortHelp](./frontend/src/components/ShortHelp.tsx) for a definition
on hover, keyboard focus or tap. Use [DetailPanel](./frontend/src/components/DetailPanel.tsx)
for breakdowns and examples (side panel on desktop, bottom sheet on phones).
Give icon buttons specific accessible names and 44×44 px hit areas; test
Escape, return focus, viewport edges, touch and scroll restoration. Never
hide a primary action, amount, date, error, consent or warning behind help.

- [ ] **Budget reports and trackers:** For Needs, wants & debt, bills,
  giving, loans, savings and investment views, lead with the period total
  or “No matching activity”. Move optional category matching under
  “Adjust categories”; keep active overrides visible. On the desktop
  sheet replace the instruction paragraph with “Targets only · Actuals
  read-only” and a keyboard-help icon. Add a direct route to create a
  category and return to the same cell. Consider a monthly totals row
  before advanced spreadsheet features; never count blanks as recorded zero.
- [ ] **Finance records:** Remove duplicate creation actions on empty
  Savings Goals and manual Net Worth snapshots. Separate live balances
  from manual history. Across Overview, Accounts, Transactions, Payroll,
  Receipt Drafts, Income & Spending, Review, Investments, Insurance and
  Financial Planning, check long populated rows with amount, currency,
  date and status visible; put source history and calculation examples
  in details. Keep import exceptions and unverified coverage inline.
- [ ] **Health:** Show the selected Trends or Weekly Summary label on the
  closed Reports trigger. Remove the competing
  “New Goal” / “Create Goal” buttons on empty Health Goals.
- [x] **To-dos due today:** Show open to-dos in Today instead of the active
  To-do list on their local due date. Keep the original task and due date;
  completed tasks remain in To-do history, and unfinished tasks appear in
  Overdue after local midnight.
- [x] **Journal:** Removed the recurring introduction and added New and
  Filters menus. Compact, square folder and file tiles wrap at fixed widths
  with even gaps; the browsing panel fits its contents rather than stretching
  across the page. The Note type is labeled File without changing stored
  entries. Verified tiles at 320, 390 and 1280 px and that returning from
  the editor preserves folder, query, filter and focus.
- [x] **Journal folder navigation:** Home shows folders and loose files in
  one panel, without All entries or Unfiled shortcuts. Personal folders
  open their own pages, and Trash is in the New dropdown. Verified old
  shortcuts return home, Back to folders, browser history and folder reloads.
  New sits inside the panel and moves below the title on narrow screens.
  All folders are visible, wrapping after at most four tiles per row.
- [x] **Journal formatting and organization:** Add tables, text color,
  highlights and writing-area colors. Folder and entry actions are in
  three-dot menus. Verified formatting persistence, moves, Trash and restore.
- [x] **Card actions across tabs:** Put secondary actions such as Edit,
  Delete and Move behind three-dot menus while keeping primary actions
  visible. Verified keyboard access, mobile touch targets, and delete
  confirmation and retry.
- [ ] **Identity / Christian Life / Personal Growth:** At 390 px six
  Identity choices take three rows before the period selector. Test a
  single labeled section picker on narrow screens. Keep the current
  statement or first value near the top. For long values and reflections
  show a short preview and “Read more”; keep Create visible and Edit in the
  card's action menu.
- [ ] **Employment:** At 390 px Overview shows six separate empty summaries
  below Next step. Show one setup action and compact links for empty areas.
  Prioritize the next interview or application follow-up over empty tiles.
  Check Goals, Skills, Milestones, Applications, Resumes, Interviews, Roles,
  Feedback and Impact with long titles; dates and actions must not collide.
- [ ] **Immigration:** Overview stacks three negative “Next up” messages;
  Case Details began near y=827 at 390 px. Combine confirmed empty states
  into one line. Keep the earliest deadline, appointment time zone and
  expiring status visible. Preserve checklist/upload cross-links; use
  previews for case notes and milestones, not for critical dates.
- [ ] **Grace Log / Quarterly Audit:** Show active pillar and filter
  context beside the result count. Keep the audit's progress, current
  prompt and save action together; move repeated writing guidance to
  help. Check all seven pillars with long saved answers and a phone keyboard.
- [ ] **Profile / public pages:** Keep Account, Contact, Picture, Password
  and Data export clearly labeled; don't collapse export exclusions.
  On Contact, turn the introductory copy into a direct support choice.
  Verify FAQ and legal jump links land below the header and return to
  the same question. Preserve visible sign-in, registration, verification
  and recovery actions; no landing-page redesign needed.

## Engineering and automated checks

- [ ] Extend existing browser checks for the cases above, especially
  partial failures, stale counts and short screens. A failed read must
  not look like zero or invite duplicate creation. Preserve drafts on retry.
- [ ] Confirm whether Projects, Vision, IdentityVision and Notifications
  are still used before retiring them or replacing native dialogs. Do not
  treat these legacy files as current navigation tabs.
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
