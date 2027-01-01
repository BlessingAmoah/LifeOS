# LifeOS

A private, cloud-hosted personal dashboard designed to help individuals intentionally manage their spiritual growth, health, habits, career development, and daily execution from a single platform.

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Local Development](#local-development)
  - [Azure Deployment](#azure-deployment)
- [Database Migrations](#database-migrations)
- [API Endpoints](#api-endpoints)
- [Troubleshooting](#troubleshooting)
- [Feature Status](#feature-status)
- [License](#license)

---

## Features

**Dashboard focus:** Home shows the latest saved Core Identity statements
for the current calendar year and quarter, in that order. Open either one
to go directly to its period in Core Identity. The undated Current statement
is separate.

### Journal

Open **Dashboard → Journal** to write a private Diary, Note, Reflection, or
Meditation entry. Add a title and subtitle, format the body with headings,
bold, italic, lists, and currency symbols, or leave it untitled. Choose **Insert
table** to add editable cells with a header row. Select a cell to add or remove
rows and columns; wide tables scroll inside the editor. Use **All
entries** to search across folders, or choose a folder to search it alone.
Change **Move to** to organize an entry, and use **Trash** to restore or
permanently delete it from the entry's ⋯ options menu. Empty a folder before deleting it; entries already
in Trash restore to **Unfiled** if their original folder has been removed.

The editor autosaves to the signed-in account. If saving fails, keep the
editor open and retry; unsaved drafts are not stored on the device. If a
newer revision exists, copy any unsaved writing before reloading the entry.
Sketches, meditation timers, and audio are not included.

Apply database migration `081_add_journal.sql` before deploying the Journal
API and dashboard tab. This creates new tables; it does not migrate or
modify existing notes, reflections, or documents.

### Manual receipt drafts (pilot)

In **Finance → Activity → Receipt drafts**, paste one receipt or bill as
plain text and review the draft. The pilot recognizes one line each for
`Merchant:`, `Amount:` (decimal), `Currency:` (supported code), and `Date:`
(`YYYY-MM-DD`). Unrecognized or conflicting fields stay blank. Correct the
draft and optionally link it to an existing expense with the same date,
amount, and currency. No transaction or balance is created or changed.

LifeOS keeps extracted fields and a fingerprint for duplicate detection, not
the original text. Discarding a draft does not delete a transaction. This
manual flow does not connect to Gmail or read attachments.

**Connect Gmail** opens Google's account chooser in the current browser.
Use **Add Gmail account** to connect additional mailboxes to the same LifeOS
account. A mailbox can be linked to one LifeOS account at a time; choosing
it again refreshes its authorization without creating a duplicate connection.
**Manage Gmail** shows the mailbox addresses and individual controls; the main
receipt queue doesn't display them. One **Sync now** checks all unpaused
mailboxes with discovery or a receipt label and explains skipped messages by
category, with up to two shortened subject examples per reason from the most
recent manual sync. The summary distinguishes an older-history batch from a
recent check, and no matches from emails already checked. Examples are not
stored. Gmail drafts default to USD when no currency is detected; detected
currencies are kept and the draft currency can be corrected during review.
Drafts that need review appear in priority groups based on whether the
name, amount, and date are available: all three is High, two is Medium,
and zero or one is Low. The groups start collapsed; select a priority
or Linked receipts to open one group at a time, with at most ten drafts per page.
Check individual drafts or use **Select this page**, then choose **Archive selected**.
Selections carry across pages and groups. You can also archive a single draft from its details.
Open Archived drafts to restore it to its previous group. Archiving only
changes the draft, not any saved reminders or transactions.
Drafts update automatically while the panel is visible.
For new connections, confirming
the Gmail disclosure enables scheduled discovery by default. For older
connections, choose **Add Gmail account** in Manage Gmail and select the same
address to authorize the broader scan without creating a duplicate connection.
Discovery checks all available Gmail history in resumable batches,
then checks for new matches about every 15 minutes while the backend is running. It
searches subjects such as “receipt”, “invoice”, “thanks for your order”,
and notices about transfers, refunds, credits, bills, statements, and payments
across Inbox, archived mail, and other labels, excluding Spam, Trash, Sent,
and Drafts from discovery. It extracts details from plain-text and supported
HTML messages without loading images, following links, or reading attachments.
Refund notices such as “You're getting a $9.92 refund” can use the amount
in the subject when the body is unreadable. When no merchant or payee is
found in the message, a non-generic sender display name can fill the name
on the draft for review. Named subscription receipts, delivery-order
confirmations, and explicit transfer-started or transfer-successful notices
can also become drafts without a readable body. Unknown amounts and dates
stay blank.
Scheduled payment drafts compare the date when a single active credit card or
loan matches the account or institution name. If it has no saved date, you
can explicitly create a one-time reminder from the draft's scheduled date
or choose to repeat it monthly.
If there is no unique match, choose an active card or loan without a saved
date to create a reminder, or choose one with a date to compare. When the draft
has an amount in the account currency, it is saved and shown for that due date
only, separately from any card minimum. Use **Override reminder** and confirm
to replace an active reminder's date and amount without changing its repeat
setting, or choose a different account. An exact date and amount match can be
marked **Already added** without changing the reminder.
Reminders never mark payments as paid or post transactions. When a draft
represents a completed purchase, **Review as new expense** prefills the
transaction form. **Save expense to Transactions** posts the expense, links the
draft, and opens Transactions. **Save draft corrections** does not post an expense.
Each check processes up to ten candidate
discovery messages. If the optional `LifeOS Receipts` label exists at connection,
a separate bounded search still checks new labeled messages. **Pause** (in the
mailbox's ⋯ actions menu) blocks both scheduled and manual sync until resumed.
**Disconnect**, also in that menu, removes the stored credential and requests Google revocation
but leaves drafts intact; **Delete Gmail drafts** removes Gmail drafts without
changing transactions or manual drafts. LifeOS stores message and normalized
body fingerprints so an exact receipt appearing in multiple connected inboxes
isn't imported twice for the same user, even after its draft is deleted. Mail
bodies are not stored.

Apply migrations `054_add_finance_receipt_drafts.sql`,
`055_add_gmail_receipt_pilot.sql`, `056_add_gmail_receipt_discovery.sql`,
`057_add_gmail_mailbox_connections.sql`, `058_add_gmail_receipt_history.sql`,
`059_expand_gmail_receipt_discovery.sql`, `060_default_gmail_receipt_currency.sql`,
`062_archive_overdue_receipt_drafts.sql`, and `063_store_draft_payment_reminder_details.sql`
before deploying this version. After the updated backend is live, apply
`061_recheck_gmail_refund_notices.sql` to restart authorized history scans
and recheck previously rejected candidates. Existing draft fingerprints are
preserved. Gmail remains
disabled until all backend settings below are configured:

- `GMAIL_INTEGRATION_ENABLED=true`: explicitly enable Gmail connections.
- `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET`: Google Web application OAuth credentials.
- `GMAIL_REDIRECT_URI`: the exact Google-authorized backend callback, e.g.
  `https://lifeos-backend.azurewebsites.net/api/integrations/gmail/callback`.
- `GMAIL_RETURN_URL`: the trusted frontend Finance page on the same origin
  users start authorization from, e.g.
  `https://lifeos-frontend.azurewebsites.net/dashboard/finance`.
- `GMAIL_TOKEN_KEY`: a stable, secret, base64-encoded random 32-byte key
  (generate with `openssl rand -base64 32`). Changing it requires reconnection.

Keep secrets in backend secret configuration. The old `GMAIL_PILOT_USER_ID`,
`GMAIL_PILOT_MAILBOX`, and `GMAIL_PILOT_RETURN_URL` are no longer used.
Use Google **External → Testing** with `gmail.readonly` and approved test
mailboxes. This restricted scope can read the entire mailbox even though
LifeOS filters imports. Testing-mode refresh tokens can expire after seven
days; choose the same account again to refresh authorization. Switching to
a new Google OAuth client requires each mailbox to authorize the new client.
Do not open access publicly until Google has verified the restricted scope
and completed the required security assessment. Migration 059 restarts the
history search for mailboxes that already approved it and preserves existing
drafts and deduplication records. SMTP settings are unchanged.

If Gmail sync stops, check **Google Auth Platform → Audience** in the project
that owns the production OAuth client. For **External → Testing**, confirm that
each mailbox is a test user, then use **Manage Gmail** in LifeOS to authorize the
same mailbox again. This renews access without deleting existing drafts.
If a freshly authorized mailbox still cannot sync, confirm that **Gmail API**
is enabled in that project and that the web client's authorized redirect URI
matches `GMAIL_REDIRECT_URI` exactly.

### Budget planner

Open **Finance → Planning → Budgets** and choose Weekly, Monthly, Quarterly,
or Yearly and a currency. Use **Plan income** or **Plan expense** to set a
category target. Enter `0` to plan zero, or use **Remove plan** to delete a
target without changing any transactions. To add a custom category, use the
same category name as the transactions it should match.

Select a category's **Planned** amount to edit it in place. **Enter** or **Tab**
saves and moves to the next amount; **Escape** cancels the unsaved edit.
Select **Actual** to see records. On phones, use the compact rows or switch
to **Cards** where there is room for two columns.

**Tax Payments** is a built-in expense row and has a report under
**Bills & obligations**. Categorize separately paid taxes as **Tax Payments**
to match the planner row. If you record net salary, do not enter its payroll
withholding again as a separate expense.

Weeks run Monday through Sunday. Quarters and years follow the calendar.
Targets for each period are independent: setting a yearly or quarterly
target does not edit or distribute monthly plans. Open **Monthly breakdown**
in a quarter or year to see monthly plans and actuals separately. Averages
skip blanks, include recorded zeros, and show how many months contributed.

On the budget **Savings** and **Investments** tabs, the yearly view shows all
12 months for each target (a 4×3 month grid on phones). Select a month to see
its contributions and withdrawals in a popover (a drawer on phones), and edit
or delete each record from its **⋯** menu. **Contributions by target** lists
each target's records with readable dates. **Roll forward** is available on
both the **Targets** and **Contributions** views. Totals are unchanged.

Actuals use recorded income and expense transactions for the selected period
and currency, including categorized refunds. Monthly manual actuals fill gaps
in a quarter or year only when the corresponding month has no matching
transactions. Transfers are excluded. Income
variance is actual minus planned; expense variance is planned minus actual.
The planner shows actual and planned totals for income, spending, and cash left.
Cash left is income minus expenses, not the ending balance in your accounts.
Existing repeating budget limits remain under **Planning → Recurring limits**.
Apply the database migrations before releasing the workspace and its Finance
export datasets. Migration 077 enables direct quarterly and yearly targets.

Every planner period also shows statement-style balances for your selected
checking, savings, and cash accounts in one currency. The beginning balance
uses the latest recorded end-of-day balance before the period plus subsequent
linked activity up to its start. Money added minus money used gives the net
change; adding it to the beginning balance gives the calculated ending balance.
Transfers between selected accounts cancel out, and transactions without an
account link do not count. The current period is shown through today (UTC).

Use **Show cash accounts** to change the selection without hiding the balance
summary. Select one account to record an opening or closing balance from a statement.
Recorded observations are preserved. A closing comparison requires a recorded
balance for each selected account on the same closing date; missing opening
information is never treated as zero.

Use **Reports → Spending & cash flow** for monthly income, expenses, and net cash
flow over a custom date range. **Needs, wants & debt** saves your expense category
assignments across currencies and dates; unclassified spending still counts.
Open a category to see the transactions behind its total.

**Finance → Financial Review** is a manual workspace with **Income**, **Needs**,
**Wants**, **Debt**, **Savings & Investments**, and **Other** sections. Start
blank and enter amounts yourself. Pick a workbook-based category suggestion
or enter your own; no workbook amounts, bank transactions, or budget figures
are imported. Use **Review section** to move an entry. One saved report holds
all sections and notes for the selected period and currency. A category may
appear once for income and once across all outflow sections. Savings and
investment allocations reduce cash left but are shown separately from
spending. The workbook-style planning and tracker views remain in **Budgets**.

In a new monthly, quarterly, or yearly manual report, choose **Build from
saved reviews** to copy totals from saved weekly, monthly, or quarterly
reviews respectively, in the same currency. A week belongs to the month of
its Monday. The draft identifies the saved periods it included; missing
periods are not counted and notes are not copied. Review and edit the totals
before saving. When editing an existing report, **Add missing categories from
saved reviews** fills only absent categories, leaving existing amounts,
groups, and notes unchanged. You can also add categories manually.

Choose a weekly, monthly, quarterly, or yearly period and any date in it to
open its report. Apply migrations 071 and 072 and deploy the backend before
releasing the review frontend.

The **Bills & obligations**, **Giving & support**, and **Savings & investments**
groups reuse recorded transactions and link to Accounts, Goals, and Investments.
Tracker subtotals use the displayed categories and exclude transfers; bank
movements stay in the linked account ledgers. **Ghana investments** shows
holdings denominated in GHS; **Personal portfolio** shows holdings across
currencies. Neither treats holdings as income. No workbook data is imported.

### Download Finance data

In **Profile → Privacy & data → Download Finance data**, the **Included** card
summarizes what the ZIP exports as JSON files: accounts (including
archived ones), balance history, transactions, budgets, weekly and monthly
plans, spending-group assignments, manual financial reviews, savings goals and
allocations, and holdings.
This is not a full LifeOS backup. It excludes other records, credentials,
and original uploads. LifeOS does not store a server copy of the archive.

### Public help and policies

Search the **FAQ** by topic or keyword and select a question to open its answer.
Use **Contact** for support or account requests. The **Privacy Policy** and
**Terms of Service** include section links above the full text.

### Session inactivity

After five minutes without activity, LifeOS shows a one-minute sign-out warning
on any page while signed in. Choose **Stay signed in** to reset the timer.
Activity and sign-out are shared by LifeOS tabs in the same browser profile.

### Christian Life and Personal Growth

`/dashboard/christian-life` and `/dashboard/personal` provide reflection-focused
pages based on the stewardship design: Rule of Life, scripture anchors,
intercession, work reflections, learning themes, book archive, relational
reflections, and character notes. They link to the relevant quarterly audit and
grace log without daily tracking, streaks, or reading progress bars.
Choose a section to open its editor. Switching sections keeps unsaved edits
on the page, and **Save reflections** saves the edits for that pillar together.

**Prayer requests** (Christian life) and **Learning log** (Personal growth)
appear near the top of their pages. They have status chips (Praying or Answered;
Planned, In progress, Completed, or Applied), keep secondary actions in each
card's **⋯** menu, and follow the List/Grid layout toggle. Requests answered and
lessons applied in earlier years are in a collapsed **Archive** at the bottom.

Reflections are saved per user and pillar through
`/api/stewardship/growth/:pillar`. Apply migration
`031_add_growth_content.sql` before deploying these pages. This migration creates
an empty table and does not alter existing user records or seed data.

### Finance reporting

Finance groups its views under **Overview**, **Activity**, and **Planning**.
Open **Activity** for transactions, receipt drafts, cash flow, and the summary.
Switching between transaction views and receipt drafts keeps transaction filters
for the current visit.

The Finance dashboard explicitly requests and labels the current UTC calendar
month. An open page switches months at the boundary, and checks again when a
sleeping tab becomes visible or focused. Each month has its own dashboard cache.
Cash Flow and the All-time Financial Summary cover all recorded transaction dates;
they do not reset monthly. Dashboard and Summary reporting notes have consistent
spacing above their cards. Account balances remain manually updated.
Missing or invalid net-worth snapshot amounts/dates are shown as N/A with an
explicit error and retry control, not NaN, Invalid Date, or a fabricated zero.
Cash-flow surplus is
positive income minus expenses, not a savings account balance; the API retains
the legacy `savings` and `savings_rate` field names for compatibility.
No recorded activity is labeled separately from genuine zero totals, and ratios
without income or active budgets are shown as N/A with explanatory hover text. Summary and latest
net-worth failures show retry controls rather than appearing as empty data.
Transaction edits refresh cash flow, budget spending, and dashboard reports;
budget and savings-goal edits refresh their dashboard sections.

### Manual financial accounts

Finance record cards show a short summary. Select a transaction, insurance
policy, budget, savings goal, holding, net-worth snapshot, or financial plan
to see more details and any available actions. Overview and Summary totals
remain visible.

Finance -> Accounts groups checking, savings, cash, credit-card, investment,
retirement, loan, and other accounts, with a curated US/Ghana institution dropdown and a custom
institution option. Discover is labeled as part of Capital One following its
[completed acquisition](https://www.capitalone.com/about/newsroom/capital-one-completes-acquisition-of-discover/). This is a manual
directory, not bank linking or a comprehensive/current provider registry.
Only an optional four-digit suffix is stored; full account/card numbers and CVVs
are not accepted fields.

Apply `046_add_retirement_account_group.sql` before deploying retirement
grouping. Edit an existing investment account and choose Retirement to move
it to that group without changing its holdings, balance history, or net-worth
treatment. Existing accounts are not moved automatically.

Apply `032_add_financial_accounts.sql` before release. It creates new account and
balance-history tables without changing existing transactions, goals, investments,
or net-worth snapshots. Account creation and its initial balance are atomic.
Balance observations are append-only: the latest balance-as-of date wins, with
the newest entry taking precedence for the same date. Archiving preserves all
history and accounts can be restored. Currency is immutable after creation;
USD, GHS (Ghanaian cedi), CAD, EUR, GBP, AUD, NZD, CHF, and JPY are supported without conversion or
combined totals. Decimal amounts are stored and returned exactly.

Balances older than 30 days or manually marked outdated are labeled. Future-dated
observations are flagged. A manual outdated flag remains until explicitly cleared
in Edit Account. Credit-card/loan values are amounts owed; a negative value means
a credit or overpayment. These balances do not update other financial modules.
Insurance policies are tracked separately from these account balances.

After `038_add_credit_card_details.sql`, credit card accounts can store optional
manual limits, APR, statement balances, minimum payments, due dates, and issuer
autopay status. Monetary details use the account currency. Utilization uses the
latest recorded amount owed and a positive limit; a credit or overpayment counts
as zero owed for utilization. Without a balance or limit, utilization is unavailable.
Select an account card to open its details, including balance history and actions.
Active credit cards above 25% utilization are red; their details suggest a
temporary issuer-side card lock or a pause on new purchases. The threshold uses
the unrounded ratio; LifeOS never locks the card itself.
The balance observation date and the manual card details' last edit date are shown
separately. Changing account type clears these card details without deleting balance
history. After applying `048_add_credit_card_reminders.sql`, Finance Overview
automatically lists active credit cards with a recorded due date, sorted by
date. No opt-in is needed. **Dismiss** is in the reminder's ⋯ actions menu;
dismissal applies to the displayed date only. Dates are compared using UTC; a passed date doesn't
mean a payment was missed. LifeOS does not email reminders, schedule payments,
or change issuer autopay.
After applying `049_add_credit_card_reminder_paid_date.sql`, use **Mark as paid**
after verifying a past payment. It clears the reminder for that due date and
notes the confirmation in the card details without recording a transaction or
changing the balance.
After `050_add_loan_payment_reminders.sql`, loan accounts also accept an optional
due date and follow the same reminder, dismissal, and **Mark as paid** rules.

After `052_add_monthly_payment_reminders.sql` and
`053_default_monthly_payment_reminders.sql`, payment reminders repeat monthly
for credit cards and loans with a due date. The migration enables this for
existing dated accounts without a schedule; previously paid or dismissed
reminders start with the following month. Set the next unpaid due date. From that date onward,
**Mark as paid** advances one month without making a payment, posting a
transaction, or changing the balance. Shorter months use their last day;
the original day returns when available. Edit the account to change or remove
its due date.

After `051_add_recurring_contributions.sql`, savings and investment accounts
(including retirement accounts) can set a recurring contribution amount in the
account currency, a next date, and a weekly, bi-weekly (every two weeks), or
monthly frequency. Confirm a due contribution in Finance Overview with
**Mark as contributed** to advance one occurrence. Monthly dates use the
original day when available and the last day in shorter months. Change the
next date or turn off the reminder in the account editor. No money moves,
transactions are posted, or balances are updated by the schedule.

The main Dashboard shows compact **Needs attention** and **Due soon** sections
beside quick actions. Open a section to see overdue items or upcoming payment
and immigration deadlines within seven days (UTC). Follow a reminder to open
its record, or expand **more** for the rest.
Finance Overview also keeps past payment and contribution dates available for
verification.

Use **History year** to browse dated activity, including Finance transactions,
Payroll, Health Logs, the Habits Calendar, employment records, immigration
history, documents, Grace Log, and quarterly audits. **Previous year** switches
to a separate view without copying records. Live balances, holdings, goals,
today's check-ins, and upcoming reminders stay current. Payroll's **Pay year**
also changes the dashboard year; its CSV includes only the selected pay year.

Open **Tasks** from the dashboard or sidebar. Pick **Daily**, **Weekly** (Monday
through Sunday), **Monthly**, **Quarterly**, or **Yearly**, then choose the date
for that plan. New tasks belong only to the selected period and don't repeat.
Check a task to move it to **Completed** below open tasks; uncheck it to reopen
it. Use **Resolutions** for longer-term commitments without a due date.
Use **To-do** for one-off tasks with optional due dates. The info button beside
**Due date** explains when the selected day ends in your local time.
Incomplete to-dos due within 48 hours appear on the Tasks page;
past-due items appear in **Overdue** until completed or rescheduled.

Apply migrations `070_add_planner_tasks.sql` and `075_add_planner_todos.sql`
before deploying the current Tasks backend.

Use **Edit** to update a task or resolution. Choose **Move**, pick a destination date or plan, and select **Move task**. Moving preserves completion status, never copies the task, and offers an **Open plan** link. Use **Delete** and confirm to remove it. The dashboard’s **Today** card shows up to three open daily tasks and links to the full plan. Task dates and History year selections are part of the current page URL. Global Search takes you to the matching task, document, transaction, habit, career goal, or skill.

On a past Daily plan, choose **Move to today** to move an unfinished task directly
to today's plan. Use **Move** for any other destination.

Immigration's **Next up** summary shows the next appointment and deadline and
previews overdue deadlines. Right below it, **Case summary** groups current
statuses, pending cases, and checklist progress. Select a status or case to
open its record, or open the checklist to review individual documents.

After building the frontend, run `node tests/smoke-card-contrast.mjs --responsive-audit`
from `frontend/` to check layout at 320px, 390px, and 1280px. The audit checks
saved plan progress and edit fields, Immigration reminders, and Employment
skill gaps in the first viewport.

To verify signed-in workflows before promoting a release, run **Signed-in staging
smoke** in GitHub Actions after deploying the candidate to staging. Configure the
`staging` environment with `LIFEOS_STAGING_URL` and `LIFEOS_SMOKE_ACCOUNT` (the
exact destination account label, including currency), and the secrets
`LIFEOS_SMOKE_EMAIL` and `LIFEOS_SMOKE_PASSWORD` for a dedicated verified test user.
Use staging data only. The test moves and deletes its own task, and previews the
sample statement without importing it.

In Receipt drafts, filter by merchant, receipt date, or type. Select drafts with the checkboxes or **Select this page**, then click **Archive selected** directly from the list. **Review selected** is optional. **Undo last archive** remains available for ten minutes in the same browser tab, even after navigation or reload. It restores only drafts still archived by that batch.

Transactions remembers type, category, account, and the date range for the selected history year in the current browser tab. **Reset filters** clears them. Description searches are not saved. Find import history and CSV/PDF exports under **More actions**.

Upcoming payments and receipt drafts use compact cards that sit side by side when space allows. Upcoming payments opens with the three earliest due items (or includes the reminder you linked to), with the rest under **Show more payments**. Holdings share one grid across accounts instead of stacking in separate account sections. Each card shows its account, name, and value; open it for pricing and other details.

**Save review for later** keeps column choices and selected row numbers for up to ten file-and-account reviews in the current browser tab. Save each account or file you want to resume, including accounts from a combined statement. **Resume review** requires the original file, verifies the destination again, and runs a fresh preview; flagged rows are not reselected. Files, transaction details, and custom category edits are not saved, and resuming never imports anything.

Institution and account type are independent: one bank or app can have separate
checking, savings, credit-card, and investment entries, each with its own history.
Ghanaian bank choices are curated from the
[Bank of Ghana register](https://www.bog.gov.gh/supervision-regulation/registered-institutions/banks/).
[MTN MoMo](https://mtn.com.gh/momo/) is listed as mobile money, not a bank.
[OnePay banking](https://www.onepay.com/help-center/articles/about-onepay-banking)
uses partner banks; its checking and savings sections share a deposit account.
Record section balances without duplicating the combined deposit balance.
[OnePay Invest](https://www.onepay.com/help-center/articles/about-onepay-invest)
is a separate investment choice. Apple Card is a credit-card choice for tracking
the amount owed, separate from its associated savings account.
Apple Savings is listed as an Apple Card savings
product, with form guidance to distinguish its balance from the Apple Card amount
owed. Apple Pay is excluded because it is a payment wallet, not a separate account.
Choose PayPal under **Financial apps and account products** to record a balance
held in PayPal separately from linked bank accounts. This is manual tracking,
not a PayPal connection.
Choose Affirm in the same list and use the **Loan** account type to track an
installment plan manually. Set a payment due date to get an in-app reminder.

### Manual investment holdings

After `039_link_investment_holdings.sql`, Finance -> Investments can group a
holding under an investment account already entered in Finance -> Accounts.
This is a manual LifeOS link, not a brokerage connection, and requires no Plaid
or live market data. A linked holding uses the account currency. New unlinked
holdings default to USD; unlinking an existing holding retains its currency.
Archiving preserves links, but archived accounts cannot receive new links.

Under **Holdings**, use **Account** to show one account or holdings without an
account. Use **Sort by** to rank holdings by market value, gain, or largest loss.
Amounts are ranked within each currency, with missing amounts last. The portfolio
overview still shows totals for all holdings.

Enter an optional per-unit purchase price for cost basis and a manual valuation
price with its UTC date. The summary keeps currencies separate and flags missing
or stale valuations (older than 30 days). Legacy undated prices are retained, but
do not count as market value until dated. Purchase price is never substituted for
current value, and gain/loss is unavailable when either valuation or cost basis
is missing. Editing a holding updates Live Net Worth, not historical snapshots
or recorded account balances.

For a 401(k) fund identified by a plan label rather than a supported U.S.
stock or ETF ticker, record its dated unit value from your plan or track the
account's reported balance. Do not substitute a similarly named public fund.

Apply `040_add_us_market_prices.sql` and `041_live_net_worth.sql` in order.
Daily U.S. closing prices are automatic for new and existing USD stocks and
ETFs with a valid U.S. ticker; no opt-in is needed. A saved dated manual price
is used until a close is available. Set `MASSIVE_API_KEY` on the backend only.
Verify your Massive plan allows the intended use before sharing market
prices with other users. This is separate from Open Exchange Rates; it does not
connect to a brokerage or update shares, cost basis, or split quantities.

The backend checks at startup and every 30 minutes. It starts requesting a
weekday's unadjusted closing prices at 8 p.m. New York time and can catch up
within the past seven days. It uses Massive's market calendar for exchange
closures and carries the most recent available trading close through weekends,
normally Friday's. Valid daily closes from delayed plans are supported. Quotes are stored
separately from manual valuations; stale quotes and manual fallbacks are labeled.
In Finance → Investments, **Price check** shows the latest session date and
which of your tickers received a close, are still awaiting one, or couldn't be
checked. A spinner appears during a running check. The report can show closes
already saved before the feature was installed. Apply migration
`068_add_us_market_price_checks.sql` before deploying this status display.
On Azure App Service, enable **Always On** before expecting updates without
traffic. No market data is fetched when there are no eligible holdings.

For automatically priced U.S. stocks and ETFs, open a holding's **Price
history** to compare split-adjusted closing prices over 30, 90, or 365 days.
The comparison shows the actual dates used and requires quotes near both ends
of the selected period. It excludes dividends and is not the holding's gain/loss
or total return. The comparison does not change the prices used for valuation.

### Live net worth

Finance -> Net Worth combines the latest recorded balances through the current
UTC date, the current value of holdings, and eligible life insurance cash
values, with separate totals for each
currency. Card and loan amounts owed reduce net worth. Archived accounts and
their linked holdings aren't counted. Undated prices do not contribute.

An investment account defaults to its recorded total when one exists, or its
linked holdings otherwise. In **What's counted**, choose holdings only or cash
plus holdings if the recorded balance represents cash alone. An unlinked holding
is counted unless a recorded brokerage total in the same currency could already
cover it. In that case, decide whether to count it separately or exclude it.

The main Dashboard's Finance tile shows the same live net worth by currency.
Only when there are no live entries does it fall back to a labeled manual snapshot.

For checking, savings, and cash, Live Net Worth estimates the current balance
from the latest dated balance plus linked activity strictly after that date
through today (UTC). Activity on the balance date is assumed to be included.
Both transfer directions count; amounts owed and investment balances still
come from their own sources. An account without a dated balance stays
unvalued. Importing, editing, or undoing transactions refreshes the estimates
without rewriting any recorded balances.
Savings allocations aren't counted as separate assets. Once there are no
missing values or unresolved overlaps, save a live snapshot once per UTC day.
Saved live snapshots and original manual snapshots remain unchanged by later edits.

### Account-linked transactions and transfers

Finance -> Transactions can link income and expenses to a manual account, or
record a transfer between two different accounts you own in the same currency.
Record a credit-card purchase as an expense and the repayment as a transfer to
that card. Transfers are records only: they do not move funds, change the
manually recorded account balances, or count as income or spending. Archiving
an account keeps its existing links but prevents new ones.

Existing transactions keep their categories and legacy account types and remain
USD. Linked transactions use their account currency. Finance Overview shows
each currency separately and defaults to the current UTC month, or the latest
month with recorded income or expenses if the current month is empty. Choose
another month to review it explicitly. The Cash Flow, Summary, and Budgets
views still aggregate USD income and expenses. Existing
transactions cannot be relabeled in another currency by changing their linked
account.

In Finance -> Transactions, combine account, inclusive date range, type,
category, and case-insensitive description search. The account filter includes
transfers both into and out of the selected account. Results show the full
matching count, 25 transactions per page. CSV and PDF export all matching
transactions, not just the current page.

Choose **Record refund** on an expense to enter a full or partial refund.
Refunds inherit the purchase category, account, and currency. They reduce
spending on their posting date rather than counting as income or changing the
purchase month. To correct a refund, remove it and record it again. Remove
linked refunds before editing or deleting the purchase or undoing its import.
Statement imports do not infer refunds. Apply `047_add_expense_refunds.sql`
before deploying refund support.

Apply `034_link_transactions_to_accounts.sql` before deploying this feature.
It requires the manual account tables from migration 032 and preserves all
existing transaction rows. Deployment workflows do not run the migration.

### Account-aware statement preview and import

In Finance -> Transactions, choose **Import statement**, select an active account,
and upload one or more CSV or PDF files. The limit is 1 MiB and 2,000 rows per file.
Review and confirm each file separately.
Setup, row review, confirmation, and the saved report appear one at a time.
Close the importer to return to the transaction list.

Choose **Combined statement** when a file contains multiple accounts or statement
periods. Save the last four digits on each destination under **Finance → Accounts**.
A CSV must have a single account number or suffix column as well as a full date
on each transaction. For supported text PDFs, LifeOS reads account endings and
statement periods from the activity pages. Review each matched account separately.
Unmatched or ambiguous sources are shown but never imported, and original
transaction dates determine the month. Combined mode supports up to 160 pages
within the same byte, row, and processing limits. If a PDF hits the single-account
25-page limit, **Switch to Combined statement** keeps the selected file. Use
original statements or CSV if a combined file still exceeds a limit or uses
unsupported tables.

If you don't have an account yet, choose **Add your first account** in Finance ->
Accounts and record its balance manually. Use **Download sample CSV** in the
import setup to try the preview with fictional rows. After reading the file,
the sample's debit, credit, and ISO date mapping is prefilled unless a single
saved mapping matches. Previewing does not save transactions or change balances;
close the importer without confirming to discard the examples.
Keyboard focus moves to the account form when opened, returns to its trigger
when canceled, and moves to the saved account card on success. The importer
focuses each step heading and returns focus to **Import statement** when closed.

After previewing a CSV with at least one valid row, use **Save or update CSV
template** to keep the mapping, date format, and amount convention for that
account. Templates do not store uploaded files or transaction rows. A single
template with the same ordered headers prefills the mapping; if multiple match,
choose one. Changed headers require a new mapping. Blank or duplicate headers
cannot be saved as templates. Open **Manage saved CSV templates** after reading
a CSV for that account to delete a template without changing previous imports.
PDF layouts are still detected independently and do not use these templates.

For CSV, use a UTF-8, comma-separated file with headers and up to 64 columns.
Map the date, description, optional category,
and either a signed amount or separate debit and credit columns. Choose the
date format and, for signed amounts, what a negative value means. Amounts
use a decimal point and optional comma thousands separators, in the account's
currency; no conversion is performed.

For PDF, use a bank-downloaded file with selectable text and up to 25 pages.
Supported layouts include:

- Date, Description (or Details), Debit, and Credit, optionally with Balance.
  Choose the date format; debit is money out and credit is money in.
- U.S. deposit statements with Eff. Date, Syst. Date, Description, and Amount
  under separate deposits and withdrawals sections. The system date is used.
- U.S. card statements with Trans Date, Post Date, Description, and Amount
  under recognized purchases and payment sections. The posting date is used;
  card payments and credits are not imported as income.
- The single-account Capital One 360 activity table with Activity, Date,
  Amount, and Balance. Only transaction amounts are imported.
- U.S. savings activity tables (including Apple Savings) with Date, Description,
  Amount, and Balance. The importer checks running balances; opening and closing
  balances and interest summaries are not imported as transactions.
- OnePay checking and savings statements in **Combined statement** mode.
  Primary Checking, Primary Savings, and Pay Autosave are matched by the
  endings saved on active USD accounts. Review ACH entries before importing;
  internal or unclassified activity is preview-only. Account summaries do
  not create transactions or update account balances.
- OnePay / DriveWealth investment statements in **Single account** mode.
  The **Activity** table can be reviewed, but wallet transfers, trades, and
  other investment activity cannot be posted. Valuation, holdings, sweep,
  and allocation summaries are not imported.
- Fidelity U.S. investment reports with an identifiable account and supported
  Deposits and Withdrawals tables. Only posted cash rows from those tables
  are previewed; trades, dividends, holdings, and totals are not included.
  Verify that the statement account matches your destination. Use a
  combined mode for supported cash activity across accounts or beyond the
  single-account 25-page limit; otherwise export activity as CSV.

The sectioned layouts need a printed statement period to resolve years.
Possible transfers are flagged for individual review, not linked automatically.
Use CSV for scans, locked PDFs, unsupported layouts, or transactions whose
rows cannot be read reliably. PDFs are processed by LifeOS, not an external
document service.

Use statements of posted transactions. The preview reports valid and rejected
records by CSV line or PDF page and extracted row. It flags similar rows in
the file or account, including matches from a previous import in another format.
Fuzzy matching runs automatically in the statement importer. It recognizes small variations in
supported PDF headings and flags near-matching descriptions at the same
account, date, amount, and transaction type. It does not infer signs, dates, or
unsupported layouts. Combined investment
reports need a single-account activity export; portfolio totals, gains, and
holdings are not transactions.
**Select all valid rows** includes uncategorized rows and rows with warnings.
**Select all without warnings** skips possible duplicates, transfers, and
repayments. Neither option selects rejected rows. Use **Only show rows that
need review** to narrow the list without changing selected rows; bulk selection
still applies to the whole statement. On phones, review rows stack into cards.
Leaving an in-progress review prompts before discarding it. If you leave while
an import is running, check **Import history** before retrying. Unmapped categories are recorded as
`Uncategorized`. PDF previews suggest categories from recognizable merchant
names or descriptions, including groceries, dining out, shopping, entertainment,
gas and fuel, and other common expenses, as well as salary and interest.
Ambiguous merchants are left uncategorized. Edit any valid row's category before confirming; leave it
blank to keep it uncategorized. Review warnings before confirming. Any selected
transfer or repayment is imported as income or an expense, not as a linked transfer.
For explicit transfer descriptions in CSV or PDF previews, LifeOS can show a
single possible match from another active account you own in the same currency:
a recorded transfer or an opposite transfer-like entry with the same amount
within three calendar days. Ambiguous matches are not suggested. If the
transfer is already recorded, leave the statement row unselected. Previewing
and skipping do not link, create, or change any other transactions.
Confirm the selection to save all selected rows together.
Import does not infer transfers, change balances, or store the raw upload.

An exact file cannot be imported again into the same account while its prior
import is active, even if some valid rows were skipped. Previewing that file
again opens its saved report. **Finance -> Transactions -> Import history**
lists saved CSV and PDF reports without needing the original file.

Open a report and confirm **Undo import** to remove only that batch's
transactions. If any are edited, linked, or already removed, the entire undo
is blocked. Recorded balances and other transactions do not change. A successful
undo keeps the report marked **Undone** and lets you import the same file again.
Open an import report to **Check statement balances** for a checking, savings,
or cash account. Enter the inclusive statement dates. The check uses exact dated
balance records (the day before the start and the last day of the statement), or
you can enter either balance for this check only. Expected closing balance is
opening balance plus all recorded money in minus money out, including transfers
in both directions. The difference is statement closing minus expected closing.
Skipped and rejected rows do not count unless recorded separately. A zero
difference means the totals match, not that every transaction is verified. Undo
recalculates the check using the remaining activity. This check does not change
transactions, recorded balances, or Net Worth.

The legacy unlinked USD import API is unchanged. Apply `043_add_statement_import_batches.sql` and
`044_add_statement_import_undo.sql` before deploying these features. Apply
`045_add_statement_csv_templates.sql` before deploying saved CSV templates.

On a phone, open **Sections** to switch between named dashboard areas. In
**Finance**, choose a destination directly under **Balances**, **Activity**, or
**Planning**. Use **Activity → Transactions** to import a bank statement and
**Activity → Payroll** to view paystubs.
Bookmark a Finance view (or a Profile, Employment, Habits, or Health tab) to
open it directly. The dashboard also links straight to statement import and
paystub upload. **Needs attention** lists overdue reminders separately from
**Due soon**; select a reminder to open its record.
Dashboard cards keep key information visible. Select cards labeled **View
details** or **View paystub details** to open more information without leaving
the current section.

Choose **Import paystub** from the statement setup to review and save a supported
text-based USD payroll advice. Use the full PDF for one pay period, including the
Advice Date, current and year-to-date totals, and the masked direct-deposit
breakdown. The deposits must add up to current-period net pay. LifeOS stores
current-period and year-to-date earnings, withholding, and deductions, plus
the current net deposit split. It does not store the original PDF or full
account numbers. Record or import the actual net
deposits from your bank statement for cash flow. Saving a paystub does not add
a second income transaction or deduct payroll taxes again. **Finance → Payroll**
compares current-period and year-to-date gross pay, taxes withheld, and net pay
from the latest saved paystub for the selected pay year. Use **Pay year** to
switch between years with saved paystubs. Paystub cards show deposit matching
status separately from reported net pay. YTD is the amount
printed on that paystub, not a sum across uploads or employers. The payroll CSV
labels YTD rows separately; these cumulative snapshots should not be added
across pay dates. Select a saved paystub card to open its details and match bank
deposits; use **Close details** or Escape to return. The CSV also includes
readable earnings, tax and deduction lines,
and masked current-period bank deposits. Readable
employee contributions (such as 401(k), HSA, FSA, or ESPP) and employer
contributions (such as matching or employer HSA deposits) are shown separately
and never create transactions. The CSV labels subtotals separately from detail rows. For an
older entry, preview and save the original PDF again to add YTD and available
detail without duplicating the paystub or replacing existing deposit links.
Payroll preview matches each masked ending to a unique active USD checking or
savings account. Set **Last four digits** in **Finance → Accounts** if the
account is missing from preview. On save, Payroll automatically links a unique
existing income transaction in that account with the same amount within three
days of payday. It leaves ambiguous matches for review and never creates a
transaction. After importing a bank statement, open the saved paystub and choose
**Check for new matches**, or use the manual transaction picker.
Apply `067_add_paystub_imports.sql` and `069_link_paystub_deposits.sql` before
deploying payroll history and deposit matching.

### Budget spending periods

In **Budgets → Planner**, use the **Budget year** dropdown in Quarterly or
Yearly view. It defaults to the current year and includes the next five years.
Quarterly view also lets you choose the quarter.

The Finance dashboard and Budgets tab use the same UTC calendar periods:
Monday through Sunday, the calendar month, a calendar quarter starting in
January, April, July, or October, or January through December. Only
budgets active on the reference date are included, and the budget's own start
and end dates can shorten the spending window. Both views show the inclusive
dates used, and only matching USD expenses count (not transfers).

The reference date is today in the Budgets tab and current-month dashboard.
For a dashboard API request for another month, it is the closest day within
that month to today. The dashboard's separate income and expenses report still
covers the selected month. Apply `036_add_quarterly_budgets.sql` before deploying
quarterly budgets; existing budget periods and rows are unchanged.

### Historical USD estimates

Finance has an optional **Show USD estimates** toggle. Transactions and
account balance observations keep their original amounts and use the rate
published for their recorded UTC date. Estimated dashboard, summary, cash
flow and budget totals exclude transfers. Budget estimates use the same
inclusive calendar spending windows as the USD-only budget cards. Estimates do
not alter recorded transactions, balances, budgets, or goal allocations.

The backend caches daily USD-base snapshots from
[Open Exchange Rates](https://docs.openexchangerates.org/reference/historical-json)
after migration `037_add_historical_usd_rates.sql`. Set the backend-only
`OPEN_EXCHANGE_RATES_APP_ID` secret before enabling provider lookups. The provider
receives a date and credential, never personal amounts or account information.
Review the provider plan's historical access and request limits before release.
No live provider key is needed for cached rates or ordinary USD-only reports.

Today’s estimate can change until the UTC day closes. A missing rate shows N/A
for an individual item; report totals are marked incomplete, and estimated net
or remaining budget is withheld. Today's or another day's rate is never used
to fill a historical gap. Each report request can fetch a limited batch of new
dates; refresh to request more. The source and effective date are shown, and
report totals are rounded once after conversion, so displayed line items can
differ by a cent when added together.

### Savings goal allocations

New savings goals can use any supported account currency. Existing goals remain
USD and keep their manually entered progress. In Finance -> Goals, use Manage
allocations to earmark recorded balances across matching checking, savings, or
cash accounts. Existing allocations on an ineligible account can be reduced or
released. Enter zero to release an allocation; deleting a goal also releases it.
Allocations remain reserved across goal status changes until released and are not
added to manual progress or deducted from account balances.

The latest observation dated on or before today (UTC) is used. If a later
observation reduces the recorded balance below total reservations, LifeOS shows
the account-wide shortfall and does not change any existing allocation. There
is no currency conversion, bank connection, or movement of funds.

Apply `035_add_savings_goal_allocations.sql` before deployment. It depends on
the account ownership/currency key created by migration 034.

### Manual insurance policies

Finance -> Insurance supports life, health, auto, home, renters, disability,
travel, and other policies. Record a nickname, insurer, optional four-character
reference suffix, premium amount/frequency, optional coverage amount and
start/end/renewal dates, status, and notes. Full policy numbers, medical fields,
beneficiary details, and uploads are not supported. Avoid putting those details
in notes.

Premiums and coverage amounts are exact non-negative decimal strings. Unknown
amounts/dates are shown as N/A rather than zero; premium amount and frequency
must either both be recorded or both be absent. Currencies include GHS and are
kept separate without totals or conversion. Changing a policy's currency
relabels its entered amounts; it does not convert them.

Filter by policy type/status and include archived policies. Archived policies
retain their details and must be restored before editing. Statuses are manually
maintained; UTC calendar-date indicators highlight renewals due within 30 days
or overdue, excluding cancelled/archived policies. These indicators do not
confirm coverage, send notifications, or automatically change policy status.
Life policies can record an optional cash value and its observation date. Use
the cash value from the policy statement, not the cash surrender value,
premiums, or the death benefit. Previously entered amounts are unchanged;
update them if you entered a surrender value instead. Use **See cash value
example** to compare the three amounts. Don't enter a value that's already
counted in an account balance. Live Net Worth counts dated values for policies marked active and not
archived. Values older than 30 days are flagged. Archiving or cancelling a
policy removes its value from the live total without rewriting saved snapshots.
Insurance does not link insurers, process payments, or change transactions.

`033_add_insurance_policies.sql` creates the owner-scoped policy table.
Apply `042_add_insurance_cash_value.sql` after `041_live_net_worth.sql` and before
deploying insurance cash values. Existing policies start without a cash value.

### Restored profile, Career, and Budget routes

The navigation avatar opens `/dashboard/profile` for account settings. The Avatar
Upload tab places a labeled Upload Photo control directly below the profile picture.
Career
and Budget APIs used by the existing pages are registered again. Their tables
come from migrations `015`, `019`, and `020`; verify these are applied before
deploying to a new database. Restoring routes does not run migrations or seed data.

Focused regression checks:

```bash
npm --prefix backend run build
node --test backend/tests/*.test.js
cd frontend
node --test tests/*.test.mjs
```

### Planner goal status and Promotion tracker

Add goals from **Planner → My goals** or from the Planner Add menu. Each goal can
be marked In progress, Partial, Completed, Not completed, or Released; Not
completed goals appear under Needs attention, while goals released in the
year-end review move to a collapsed Released group. Apply
`126_add_released_goal_status.sql` before release. **Employment → Promotion** (its own tab) tracks current
and expected level, competencies, engineering impact, feedback, accomplishments,
and compensation by review cycle. The plan summary shows current → expected
level, the target date with days left, evidence in the window, and a readiness
bar. Competencies are read-only rows with level, evidence count (one piece per
line), and status; edit or delete them from each row's ⋯ menu, which opens an
edit drawer. The current package shows base salary plus
cash bonus as one cycle total and lists the stock award separately, because
stock grants vest over several years.

The **Year** filter on My goals uses a goal's set year, or else the year of its
target date. Goals without either, and unfinished goals whose target date was in
an earlier year, appear under the current year. Released goals stay in their own
year.

My goals lists each goal as a compact row with a status chip (On track, Past
target, Partial, Not completed, Completed, Released, or Paused) and a Q1–Q4
milestone strip. Select a quarter to open a milestone drawer where you can add,
edit, clear, or set the status of each quarter's milestone. The status chips
above the list filter by status. The collapsible **Life areas** summary shows a
chip for each life area that has goals; empty areas stay hidden until you select
**Show empty areas**. Goal status, Release, Edit plan, and Open links are in each
row's ⋯ menu. Completed goals have their own visible section.

The yearly Planner review starts with a **year-end review** stepper. You first
pick 3–4 focus areas, which are remembered on this device. You then step through
Lessons, Testimonies, Achievements, Unfinished goals, and next-year preparation.
Lessons lists your focus areas as prompts, and Achievements and Unfinished goals
put them first. For each unfinished goal you can
**Carry** it into next year, **Rework** it in My goals, or **Let go**, which sets
it to Released. The preparation step shows your focus areas and any area that
already has saved priorities; **Show all 11 life areas** reveals the rest.
Preparation still saves to the annual review write-up in Journal.

Apply migration `119_add_goal_status_and_promotion_tracker.sql` before deploying
the backend. The migration only adds a column and new tables, so the current
backend keeps working after it runs. The backend deployment workflow does not
run migrations.

### Core Modules

1. **Authentication** ✅
   - Email/password registration with verification
   - Email verification (6-digit code, 5-minute expiry)
   - Password reset and email change
   - JWT-based session management
   - Profile management with avatar upload

2. **Identity & Vision** ✅
   - Card-based identity dashboard (core values, identity statement, life pillars, rules/principles, strengths, growth areas)
   - Edit mode with auto-save functionality
   - Multiple vision boards (short-term and long-term)
   - Top 3 priorities tracking

3. **Journaling** ✅
   - Rich text/Markdown support
   - Search and filtering (by category, mood, tags, date range)
   - Mood tracking visualization (distribution chart, 30-day timeline)
   - Card-based view with categories: spiritual, health, career, reflection

4. **Habit Tracker** ✅
   - Daily/weekly habit tracking with streak calculation
   - Interactive calendar view with color-coded completion status
   - 37 predefined habits and 22 categories
   - Status options: Yes, No, Partially complete, Not today's task
   - Identity-based filtering
   - Streak notifications (7, 14, 30, 50, 100 day milestones)

5. **Tasks (Sprint Style)** ✅
   - Kanban board with drag-and-drop
   - Sprint planning and daily standup views
   - Task archiving by month
   - Time-specific tasks (morning to evening)
   - Retrospective notes
   - Priority and due date tracking

6. **Reviews** ✅
   - Daily, weekly, monthly, and quarterly reviews
   - Review templates (default, minimal, detailed)
   - Goal progress and habit effectiveness analysis
   - Review comparison over time (side-by-side)
   - Life balance radar chart (6 dimensions)
   - Strategic adjustments section

7. **Health Logging** ✅
   - Exercise, sleep, energy level tracking
   - Nutrition notes (enhanced with meals, calories, macros)
   - Weight and vitals tracking (blood pressure, heart rate)
   - Mental health check-ins (score, mood, stress level)
   - Health goals with progress tracking
   - Trends visualization (sleep, energy)
   - Weekly health summary

8. **Documents** ✅
   - Rich text editor for text documents
   - Hierarchical folder organization
   - File uploads to Azure Blob Storage
   - Folder navigation with breadcrumbs

9. **Projects** ✅
   - Project CRUD with status tracking
   - GitHub and deployment links
   - Image/diagram uploads
   - Grouped by status view

10. **Spiritual Life** ✅
    - Spiritual goals with progress tracking
    - Prayer/meditation logs with duration
    - Scriptures/affirmations storage with favorites
    - Spiritual reflections with prompts
    - Reflection prompts (system-wide and user-specific)

11. **Financial** ✅
    - Income and expense tracking
    - Recurring transactions
    - Account buckets (checking, savings, credit card, cash)
    - Budget categories (weekly/monthly/quarterly/yearly)
    - Savings goals with emergency fund tracking
    - Investments portfolio (stocks, bonds, crypto, real estate)
    - Net worth snapshots with assets/liabilities breakdown
    - Financial dashboard with health indicators
    - Cash flow view (monthly income vs expenses)
    - CSV import with duplicate detection

12. **Books** ✅
    - Reading list with priority and categories
    - Currently reading with progress tracking
    - Completed books with ratings
    - Notes, highlights, quotes, and takeaways
    - Reading goals (books per year/month, category goals, streaks)
    - Dashboard view with reading progress

13. **Immigration** ✅
    - Status timeline (case type, current status, dates)
    - Document checklist with expiry tracking
    - Deadlines & reminders with critical flags
    - Case notes (lawyer advice, USCIS updates)
    - Uploaded documents (Azure Blob Storage)
    - Visa/application milestones tracking

14. **Career** ✅ (Partially Complete)
    - Career goals and skills roadmap
    - Role tracking (current, next, dream)
    - Quick role input from dashboard
    - Feedback notes and resume versions
    - Interview prep notes
    - Career milestones

15. **Technical Growth** ✅
    - Practice sessions (DSA, system design, coding challenges)
    - Engineering documentation (ADRs, design decisions)
    - Engineering wins (problems solved, features shipped)
    - Analytics endpoints for progress tracking

16. **Relational Patterns** ✅
    - Relationship journal entries
    - Conflict reflections
    - Communication patterns tracking
    - Boundaries notes
    - Lessons learned

### Additional Features

- **Dashboard**: 12 interactive widgets with grid layout
- **Global Search**: Search across all modules with clickable results
- **Notifications**: Habit streak milestones and reminders
- **Export Functionality**: PDF and CSV export for Journals, Tasks, Habits, Health, and Financial modules
- **Responsive Design**: Mobile-friendly interface

---

## Tech Stack

- **Frontend**: React + TypeScript + Vite
- **Backend**: Node.js + Express + TypeScript
- **Database**: PostgreSQL (Azure Database for PostgreSQL Flexible Server)
- **Hosting**: Azure (App Service, PostgreSQL, Blob Storage)
- **Authentication**: JWT-based
- **File Storage**: Azure Blob Storage
- **Charts**: Chart.js + react-chartjs-2
- **Drag & Drop**: @dnd-kit
- **PDF Export**: jsPDF

---

## Project Structure

```
LifeOS/
├── backend/          # Express API server
│   ├── src/
│   │   ├── app.ts           # Express app configuration
│   │   ├── server.ts        # Server entry point
│   │   ├── config/          # Configuration files
│   │   ├── modules/         # Feature modules (auth, users, etc.)
│   │   ├── middleware/      # Express middleware
│   │   ├── utils/           # Utility functions
│   │   ├── routes/          # Legacy routes (being migrated to modules)
│   │   └── jobs/            # Background jobs (notifications)
│   ├── package.json
│   └── tsconfig.json
├── frontend/         # React application
│   ├── src/
│   │   ├── pages/           # Page components
│   │   ├── components/     # Reusable components
│   │   ├── hooks/          # Custom React hooks
│   │   ├── services/       # API services
│   │   ├── context/         # State management (Zustand)
│   │   ├── utils/           # Utility functions (export, etc.)
│   │   └── data/            # Static data (predefined habits, etc.)
│   ├── package.json
│   └── vite.config.ts
├── database/         # PostgreSQL migrations and schema
│   ├── migrations/  # SQL migration files
│   ├── scripts/     # Migration scripts
│   └── package.json
└── azure/           # Azure deployment configurations
    ├── setup-resources.sh    # Automated Azure setup
    └── README.md             # Azure setup documentation
```

---

## Getting Started

### Prerequisites

- Node.js 18+ and npm
- Azure account (for PostgreSQL and deployment)
- Azure CLI installed (for deployment)
- No local database installation required

### Local Development

#### 1. Clone the Repository

```bash
git clone https://github.com/BlessingAmoah/LifeOS.git
cd LifeOS
```

#### 2. Set up Azure PostgreSQL Database

```bash
# Create Azure PostgreSQL Flexible Server (see Azure Deployment section)
# Get connection string from Azure Portal

# Set DATABASE_URL environment variable
export DATABASE_URL="postgresql://user:pass@server.postgres.database.azure.com:5432/postgres?sslmode=require"

# Run migrations
cd database
npm install
npm run migrate
```

#### 3. Set up the Backend

```bash
cd backend
npm install

# Create .env file
cat > .env << EOF
DATABASE_URL=postgresql://user:pass@server.postgres.database.azure.com:5432/postgres?sslmode=require
JWT_SECRET=your-secret-key-change-in-production
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=test;AccountKey=test;EndpointSuffix=core.windows.net
AZURE_STORAGE_CONTAINER=lifeos-documents
PORT=3001
NODE_ENV=development
EOF

# Start backend (runs on http://localhost:3001)
npm run dev
```

#### 4. Set up the Frontend

```bash
cd frontend
npm install

# Create .env file
echo "VITE_API_URL=http://localhost:3001/api" > .env

# Start frontend (runs on http://localhost:3000)
npm run dev
```

The frontend will be available at `http://localhost:3000` and the backend at `http://localhost:3001`.

---

## Azure Deployment

### Quick Setup (Automated)

Create all Azure resources (database, backend, frontend) with one command:

**Linux/macOS:**
```bash
cd azure
./setup-resources.sh
```

**Windows PowerShell:**
```powershell
cd azure
$password = Read-Host "Enter PostgreSQL password" -AsSecureString
.\setup-resources.ps1 -PostgresPassword $password
```

The script will:
- Create resource group
- Create Azure PostgreSQL Flexible Server
- Create Storage Account for documents
- Create Backend and Frontend App Services
- Configure all connection strings and environment variables
- Save all connection strings to `azure/.env` file

### After Setup

#### 1. Run Database Migrations

```bash
cd database
npm install

# Load DATABASE_URL from azure/.env
source ../azure/.env  # Linux/macOS
# Or set manually:
export DATABASE_URL="postgresql://lifeosadmin:password@lifeos-db.postgres.database.azure.com:5432/lifeos?sslmode=require"

# Run migrations
npm run migrate
```

#### 2. Deploy Applications with GitHub Actions

Push backend or frontend changes to `main` to trigger the corresponding
deployment workflow. For a manual rerun, open GitHub Actions, select
**Deploy Backend to Azure** or **Deploy Frontend to Azure**, and choose
**Run workflow** on `main`.

Both workflows use Azure OIDC with the repository secrets `AZURE_CLIENT_ID`,
`AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID`. They build and package the
applications on the runner; no local deployment ZIP is required.

Both deployments require the shared [release checks](.github/workflows/release-checks.yml):
full frontend and backend suites, mobile and error-recovery browser checks,
and real sign-in, task move/delete, and statement preview on an isolated
candidate built from the same commit with a disposable PostgreSQL database.
The check also applies the full migration history to that database. No
production credentials or records are used by the candidate.

Before pushing a release, run `bash .github/scripts/check-release.sh` from the
repository root. It runs the same gate as GitHub Actions and requires Node.js
24, installed project dependencies, Playwright Chromium, and PostgreSQL
server tools. See the [release preflight skill](.github/skills/lifeos-release-preflight/SKILL.md)
for setup and failed-run diagnosis.

After deployment, the frontend smoke verifies that `/login` serves the expected
bundle. The backend smoke checks `/health` (process liveness), `/ready`
(PostgreSQL reachable, bounded to 1.5 seconds per probe, and not draining),
and signed-out Finance export rejection. Point traffic health checks at
`/ready`, not `/health`, if the platform supports readiness-based routing.
Production smoke does not sign in, modify data, or run migrations. A failed
post-deployment check flags the deployment; it does not roll it back.

For the Journal subfolder rollout, apply migration `102` before deploying the
new backend. Leave the legacy folder name index in place until the backend
deployment and smoke check pass, then apply `103` to allow the same folder
name in different branches. The older backend requires that legacy index
when creating Planner review write-ups.

### Release and recovery checklist

1. Assign an incident owner and backup. Record the current frontend and backend
   commits, the intended database, and the agreed recovery time and data-loss
   targets before deploying.
2. With the intended database connection supplied securely in `DATABASE_URL`,
   run `npm --prefix database run migrate -- --check`. This reads migration
   history and exits nonzero if it is missing or differs from this commit. If
   the differences are expected pending migrations, review them and apply them
   separately, then repeat the check. This checks history, not schema integrity.
3. Before promotion, rehearse both rollout orders with the prior release and
   candidate, including the old client, a failed migration, and redeploying the
   last known-good artifacts. If only one order is compatible, record and
   enforce it. For rollback, prefer redeploying compatible old application
   artifacts; do not automatically reverse database migrations.
4. Restore the database and document storage to separate non-production
   destinations from the same recovery window. Confirm a synthetic user can
   sign in and open a restored document. Record the recovery point, elapsed
   time, any mismatched or missing files, and whether both targets were met.
5. In staging, exercise request 5xx and latency by route, nonzero
   `dbPoolWaiting`, upload/processing errors, backlog, and email delivery
   failures. Confirm notifications reach the owner and record recovery evidence.
   The backend emits `http_request` with a route template, status, duration,
   pool wait count and `X-Request-ID`. Email and scheduled job failures emit
   content-free event labels. Do not copy raw URLs, request bodies, account or
   document names, or personal content into alert payloads. Hosted alert rules
   and backlog dashboards are operator tasks, not installed by CI.

The [disposable release check](.github/scripts/test-release-candidate.sh) also
rehearses a failed migration and verifies that neither its schema change nor its
ledger entry remains. It takes a PostgreSQL snapshot, makes a later edit, and
restores to a second database on a private Unix socket. The signed-in browser
smoke opens the restored text document and verifies its pre-edit content. The
check records the snapshot time and elapsed restore-through-smoke time. It
does not use production credentials or validate hosted backups, uploaded blobs,
or mixed-version application rollback.

In the December 22, 2026 local rehearsal, all 72 migrations were verified;
restoring the synthetic PostgreSQL snapshot and running the signed-in smoke
took 2.2 seconds. That is not a hosted recovery-time measurement.

#### Database pools and background workers

The production pool defaults to 5 connections per Node process (`DB_POOL_MAX`
can override this). In the December 24, 2026 check, the active database allowed
50 connections, with 15 reserved by the server. Budgeting for overlap between
two releases of up to three workers each uses at most 30 of the 35 remaining
slots, assuming one Node process per worker. Keep the other five available to
operators, migrations, and monitoring. Recalculate before changing the worker
count, process count, or database tier. Count all other clients of the same
database, including any new background services. Watch `dbPoolWaiting`, request
latency, and database connection counts after releasing the change.

The release check kills separate Gmail and market workers during provider
requests. Gmail resumes after its persisted claim expires (up to 15 minutes),
and the market worker can retry after PostgreSQL releases its abandoned
transaction lock. The tests check that retry does not duplicate saved records.
Keep the legacy inbox generator off; leave its API and records available until
external consumers have been ruled out.

#### Mobile performance sampling

From `frontend/`, run `node tests/measure-mobile.mjs https://lifeos-frontend.azurewebsites.net`
to measure the signed-out sign-in page on throttled Chromium. It takes five
cold samples per network profile and reports p75 LCP, CLS, and the latency of
the password-recovery tap where Chromium reports it. The tap does not submit
an email address. These lab measurements do not establish field INP, signed-in
performance, or real-device accessibility.

#### Manual release sign-off

These checks require people, consent or physical devices. Record the release,
owner, date and outcome separately from automated results. A local browser
pass does not close them.

- [ ] **Devices and accessibility:** On iPhone Safari and Android Chrome,
  check touch-only editing, screen reader announcements, contrast, actual
  200% zoom and the on-screen keyboard. Reach every Calendar control and
  all seven Quarterly Audit pillars. Confirm sheets, focus and the bottom
  bar do not hide the last field or Save.
- [ ] **Usability:** Start five consenting first-time users on Dashboard with
  synthetic accounts. Ask each to check off a habit, add an expense, find
  a category's remaining budget, find a file outside the current folder
  and locate the next deadline. Record time, wrong turns and unaided
  completion, not personal content. Target at least four of five users
  per task within 30 seconds. Repeat after a week before changing the score.
- [ ] **Gmail pilot:** Confirm Google approvals and actual provider costs.
  With a consenting test mailbox, verify discovery, reconnection, sync
  failure reporting, revocation and removal. Provider fixtures are not approval.
- [ ] **Privacy and support:** Reconcile public claims with actual storage,
  processors, analytics, Gmail discovery, logs, drafts, retention and recovery.
  Confirm named owners and rehearse the procedure below using a synthetic
  account with real test uploads. Verify file removal and backup expiry;
  database cascade alone is insufficient. Recheck the December 24 baseline
  (seven-day database backups, private Blob access, three-day backend HTTP logs).
- [ ] **Review sync:** Record the product owner's decision under the consent
  and retention rules below. Leave cross-device review sync off by default.

#### Support requests for export and deletion

The support mailbox listed on Contact is the intake route. Assign a named
operator and backup before processing requests. Acknowledge within the
published 24–48 hour target, then give a case-specific estimate after
verification and scoping. Verify account control through the registered
address and a separate verification step approved by the support owner;
never ask for a password, one-time sign-in code, or private attachment.

- Agree which records and uploads are in scope. The Finance ZIP is not a
  full-account export. Confirm the delivery channel, exclusions, and when any
  temporary copies will be destroyed before collecting the data.
- For a deletion request, inventory both document stores, profile uploads,
  receipt drafts, and Gmail connections. Revoke Gmail access before deleting
  its credentials. Remove staged/generated exports and account files as well as
  live database rows. Verify both stores separately; deleting a database row
  does not delete its blob or revoke an OAuth grant.
- Note the seven-day production database backup window, any applicable
  retention exceptions, and what would need to be removed again after a
  restore. Do not confirm end-to-end completion until file removal and
  backup expiry have been checked. The disposable rehearsal tests export scope
  and database cascade only.

Keep cross-device review sync off until the product owner has approved a
specific use case, opt-in and revocation, retention, and deletion behavior.

#### Mixed-version rollout example

For the Financial Review savings release (`f08d3c0` → `95f4618`), promote
the compatible backend (at least `0efec40`) and verify its hosted smoke before
promoting the new frontend. A local mixed-version drill showed that the previous
backend can read but rejects saves of reports containing savings allocations.
If the UI must be reverted, roll back **only the frontend** and keep the
compatible backend so existing reports stay editable. If the backend must also
be rolled back, treat edits to those reports as unavailable until a compatible
backend is restored. Do not remove the allocations or reverse migrations to
make the old validator accept them.

#### Temporary Azure recovery staging

The [staging Bicep template](infra/main.bicep) is for a **new, disposable**
`lifeos-recovery-staging-rg` in Central US. Never target the production group
or reuse production secrets, accounts, or deploy workflows. Review an Azure
what-if before deployment and assign an owner to remove the staging group
after the drill; the expiry tag does not stop billing or delete anything.

- Use the approved public tester IP to reach both apps and their publishing
  endpoints. Publish with Microsoft Entra authentication from that network,
  not from an unlisted hosted runner. PostgreSQL has no public ingress.
- From inside the staging network, bootstrap `lifeos_app` using a staging
  administrator. Give the app role migration privileges on the staging
  database only. Verify certificate-validated TLS and apply and check the
  migrations before running the browser smoke. Do not configure the app
  with the administrator credential.
- For compatibility with both rehearsal builds, their short-lived file
  links are signed with a dedicated staging storage key. Blob containers
  are private; the storage firewall allows only the staging app subnet and
  tester IP. Restore into the separate private PostgreSQL server and restore
  container, then use an isolated app configuration to open the recovered
  file as a synthetic user. Verify its bytes and record the recovery point.
- App Service and storage are single-region, and the Basic app plan has one
  worker. This is not a production availability design. The template's
  email alert covers backend HTTP 5xx only; test both alert and resolution
  delivery. Backlog, route latency and email failures are separate checks.

### Manual Setup

For detailed manual setup instructions, see `azure/README.md`.

### Cost Estimation

**Development/Testing (Monthly)**
- PostgreSQL B1ms: ~$12/month
- App Service B1: ~$13/month
- App Service FREE: $0
- Storage Account: ~$0.02/GB
- **Total**: ~$25/month

**Production (Monthly)**
- PostgreSQL (scaled): $50-200/month
- App Service (scaled): $50-200/month
- Storage: $0.02/GB
- **Total**: $100-400/month (depending on scale)

---

## Database Migrations

All migrations are located in `database/migrations/`. To run migrations:

```bash
cd database
export DATABASE_URL="postgresql://user:pass@server.postgres.database.azure.com:5432/lifeos?sslmode=require"
npm run migrate
```

### Available Migrations

1. `001_initial_schema.sql` - Base tables (users, profiles, journals, habits, tasks, reviews, health_logs, documents)
2. `002_update_profiles_schema.sql` - Profile enhancements
3. `003_add_sprint_features.sql` - Sprint features for tasks
4. `004_add_review_enhancements.sql` - Review enhancements
5. `005_add_health_goals.sql` - Health goals table
6. `006_enhance_identity_vision.sql` - Identity and vision enhancements
7. `007_add_vision_boards.sql` - Vision boards table
8. `008_add_tasks_updated_at.sql` - Tasks updated_at field
9. `009_add_documents_folders_and_text.sql` - Documents enhancements
10. `010_add_habit_status.sql` - Habit status field
11. `011_add_task_archiving.sql` - Task archiving
12. `012_add_projects.sql` - Projects table
13. `013_add_projects_images.sql` - Project images
14. `014_add_task_time.sql` - Task time field
15. `015_add_financial_module.sql` - Financial module tables
16. `016_add_spiritual_life_module.sql` - Spiritual Life module tables
17. `017_add_investments_networth.sql` - Investments and net worth tables
18. `018_add_financial_enhancements.sql` - Financial enhancements
19. `019_add_career_module.sql` - Career module tables
20. `020_add_career_enhancements.sql` - Career enhancements
21. `021_add_technical_growth_module.sql` - Technical Growth module tables
22. `022_add_relational_patterns_module.sql` - Relational Patterns module tables
23. `023_add_books_module.sql` - Books module tables
24. `024_add_immigration_module.sql` - Immigration module tables
25. `025_add_financial_planning.sql` - Financial planning tables
26. `026_add_notifications.sql` - Notifications and reminders tables
27. `027_enhance_identity_fields_with_details.sql` - Identity fields enhancement (JSONB arrays)
28. `028_add_reviews_life_balance_and_strategic.sql` - Reviews life balance and strategic adjustments
29. `029_add_health_enhancements.sql` - Health enhancements (nutrition, vitals, mental health)

---

## API Endpoints

### Authentication
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login user
- `POST /api/auth/verify` - Verify email

### Profiles
- `GET /api/profiles` - Get user profile
- `PUT /api/profiles` - Update profile

### Journals
- `GET /api/journals` - List journal entries (with search, filter, date range)
- `GET /api/journals/:id` - Get journal entry
- `POST /api/journals` - Create journal entry
- `PUT /api/journals/:id` - Update journal entry
- `DELETE /api/journals/:id` - Delete journal entry

### Habits
The **Today** view shows daily, weekday, one-time, and due weekly check-ins. Choose **Every weekday (Mon–Fri)** for a separate check-in each weekday; weekends are not scheduled and do not break a streak. In a recurring weekly habit, use **Repeat on** to pick one day of the week. Set **Times per week** (1–7) for goals like gym 3 times a week: the habit stays in **Today** each day until that many days are checked in, shows progress such as "2 of 3 this week", and its streak counts weeks that met the target. With more than one time per week, **Repeat on** is hidden because any day counts. Apply migration `124_add_habit_weekly_target.sql` before deploying the backend. The **Weekly** tab shows upcoming check-ins for the current Monday–Sunday week; due check-ins move to **Today**. **Monthly**, **Quarterly**, and **Yearly** each have their own tab for upcoming and due check-ins in the current period. Those check-ins stay in their own tabs, even when due. Use **All habits** or **Calendar** to review or correct a check-in.

Habits and Core Identity use the same compact card width across tabs, even when only one card is shown. On phones, cards stack in one column. The Calendar date grid is separate; its saved check-ins use the compact card layout.

- `GET /api/habits` - List habits (with identity filter)
- `GET /api/habits/:id` - Get habit with logs
- `POST /api/habits` - Create habit
- `PUT /api/habits/:id` - Update habit
- `DELETE /api/habits/:id` - Delete habit
- `POST /api/habits/:id/logs` - Log habit completion
- `DELETE /api/habits/:id/logs/:logId` - Delete habit log

### Tasks
- `GET /api/tasks` - List tasks (with sprint filter)
- `GET /api/tasks/:id` - Get task
- `POST /api/tasks` - Create task
- `PUT /api/tasks/:id` - Update task
- `DELETE /api/tasks/:id` - Delete task

### Reviews
- `GET /api/reviews` - List reviews
- `GET /api/reviews/:id` - Get review
- `POST /api/reviews` - Create review
- `PUT /api/reviews/:id` - Update review
- `DELETE /api/reviews/:id` - Delete review

### Health
Use **Today** to log or edit your check-in for your local date. Nutrition, vitals, and mood are optional. **History** lets you add or edit a past log; trends, goals, and weekly summaries remain available.

If two tabs change different fields on the same date, both changes are kept. If they change the same field to different values, choose which value to keep before your current save is applied.

- `GET /api/health` - List health logs
- `GET /api/health/:id` - Get health log
- `PATCH /api/health/by-date/:date` - Save only edited fields as `changes: { field: { before, after } }`; include `log_id` for an existing log, or use `null` baselines for a new one. Returns `409` with `log_id` and `conflicts` if any field needs a choice; no changes are applied.
- `POST /api/health` - Create or replace a health log by date; pass `create_only: true` to return `409` rather than replace an existing log
- `PUT /api/health/:id` - Update health log
- `DELETE /api/health/:id` - Delete health log
- `GET /api/health/goals` - List health goals
- `POST /api/health/goals` - Create health goal
- `PUT /api/health/goals/:id` - Update health goal
- `DELETE /api/health/goals/:id` - Delete health goal

### Documents
Use **Search this folder** to find files, text documents, or subfolders by name. **Document type** filters uploaded files and text documents while leaving folders navigable. Open an uploaded file for a temporary preview or download link; PDF, text, and common images can preview in a separate tab. Upload progress and errors appear on the page.

- `GET /api/documents` - List documents (with folder filter)
- `GET /api/documents/:id` - Get document
- `GET /api/documents/:id/access` - Get a temporary read-only link for an uploaded file you own
- `POST /api/documents` - Upload document (multipart/form-data)
- `DELETE /api/documents/:id` - Delete document
- `GET /api/folders` - List folders
- `POST /api/folders` - Create folder
- `DELETE /api/folders/:id` - Delete folder

**Immigration** opens on **Deadlines**, with overdue items flagged separately, upcoming dates ordered soonest first, and completed items collapsed. In **Status Timeline**, mark the status you currently hold as `Active` and enter its effective start and end dates. While it is active, its end date appears automatically in **Deadlines** from 60 calendar days before expiration through the expiration date itself. Filing dates and other reminders still need to be added manually. **Overview** separates current statuses from pending cases, and **Appointments** tracks interviews, biometrics, and other visits separately without creating reminders. Use **Document Checklist** to track requirements and **Uploaded Files** to manage attachments. Start a STEM OPT, H-1B, or green card path from a case card's **Start a path** drawer. The path checklist then shows directly on the case card with an "N of M steps" progress bar and the next open step highlighted with a single **Mark done** button; each step's ⋯ menu holds its details and Edit, Skip, Restore, Reopen, and Delete. Case focus repeats the progress. Dated open steps stay in **Deadlines**, and each path shows its own planning disclaimer.

**Quarterly Audit** shows the period and completion count together and opens the first saved unfinished pillar, or the first unstarted one. Use **Save progress** to resume after leaving and **Mark pillar complete** to record completion. Once you save a commitment, **Saved next steps** appears below the editor so you can review commitments across pillars. A pillar-specific audit links back to that pillar. From 2027, **Hobbies & lifestyle**, **Relationships & community**, **Service & giving**, and **Life systems** are built-in pillars alongside the original seven (apply migration `125_add_life_area_audit_pillars.sql` before deploying the backend). Earlier audits keep the original seven, and a custom pillar with one of those names in a 2027-or-later audit takes the built-in pillar's place.

Empty record views in **Employment**, **Immigration**, and **Financial Planning** show a short hint and one action to add the first record. If the records cannot load, use **Retry** instead.

In **Documents**, long filenames are shortened on their cards to keep the
actions menu reachable. Open a document to see its full filename.

**Grace Log** starts a short reflection from **New entry**, with testimony optional. Open **Filters** to choose a pillar or search. The active scope stays visible, and links from Christian Life and Personal Growth preselect the pillar.

**Core identity** has tabs for Identity statement, Core values, Life pillars, Rules & principles, Strengths, and Growth areas. Use the **Period** dropdown to show only Current, Weekly, Monthly, Quarterly, or Yearly entries for the selected section. Saved entries use compact cards that sit side by side when space allows. Select a week (starting Monday), month and year, quarter and year, or year. **Show all dates** groups older entries in the selected section and period. Changing a dated entry leaves Current and other sections unchanged. **Christian Life** and **Personal Growth** show saved reflections before empty prompts. Migration `080_track_latest_growth_reflection.sql` lets new edits appear first as the latest saved reflection; older sections without a known order are not labeled latest. **Profile** groups settings under Personal details, Security, and Privacy & data. In **Health → Reports**, **Trends** and **Weekly Summary** cover the last seven calendar days; blanks are not counted as zero. Use **History → Add past log** to record an earlier check-in.

### Financial
- `GET /api/transactions` - List transactions
- `POST /api/transactions` - Create transaction
- `POST /api/transactions/import` - Import transactions from CSV
- `GET /api/budgets` - List budgets
- `POST /api/budgets` - Create budget
- `GET /api/savings-goals` - List savings goals
- `POST /api/savings-goals` - Create savings goal
- `GET /api/investments` - List investments
- `GET /api/investments/page` - Browse holdings by `type`, `account` (account ID or `unlinked`), and `sort` (`account`, `market_value`, `gain_loss`, or `largest_loss`). Returns `holdings`, the filtered `total`, the effective `offset`, and complete account choices for the selected type. Amount sorts compare values only within the same currency. Deploy this backend endpoint before the frontend that uses it.
- `POST /api/investments` - Create investment
- `GET /api/net-worth` - List net worth snapshots
- `GET /api/net-worth/latest` - Get latest net worth snapshot
- `POST /api/net-worth` - Create net worth snapshot
- `GET /api/financial/dashboard` - Get financial dashboard data

### Other Modules
- See `FEATURE_STATUS.md` for complete API endpoint documentation for all modules

---

## Troubleshooting

### Database Connection Error
- Verify Azure PostgreSQL server is running in Azure Portal
- Check DATABASE_URL format: `postgresql://user:pass@server.postgres.database.azure.com:5432/db?sslmode=require`
- Ensure firewall rules allow your IP address
- Verify SSL mode is set to `require` in connection string

### Port Already in Use
- Backend: Change PORT in `backend/.env`
- Frontend: Change port in `frontend/vite.config.ts`

### CORS Errors
- Ensure backend is running before frontend
- Check `VITE_API_URL` matches backend URL
- Verify backend CORS configuration allows frontend origin

### Azure Storage (Local Dev)
- For local development, you can use Azure Storage Emulator (Azurite)
- Or use a test storage account connection string
- File uploads will work but files won't persist locally without Azure Storage

### Frontend-Backend Connection (Production)
- Vite environment variables (`VITE_API_URL`) are only available at **build time**
- Build frontend with correct API URL:
  ```bash
  cd frontend
  VITE_API_URL=https://lifeos-backend.azurewebsites.net/api npm run build
  ```

### Data Persistence
- ✅ All data is stored in Azure PostgreSQL (persistent)
- ✅ 7-day automated backups enabled
- ✅ Database survives deployments (only code is updated)
- ✅ Documents stored in Azure Blob Storage (persistent)

### PostgreSQL Connection Issues
1. **Check firewall rules**:
   ```bash
   az postgres flexible-server firewall-rule list \
     --resource-group lifeos-rg \
     --name lifeos-db
   ```

2. **Add your IP**:
   ```bash
   MY_IP=$(curl -s https://api.ipify.org)
   az postgres flexible-server firewall-rule create \
     --resource-group lifeos-rg \
     --name lifeos-db \
     --rule-name AllowMyIP \
     --start-ip-address $MY_IP \
     --end-ip-address $MY_IP
   ```

### App Service Issues
1. **Check logs**:
   ```bash
   az webapp log tail --name lifeos-backend --resource-group lifeos-rg
   ```

2. **Check app settings**:
   ```bash
   az webapp config appsettings list \
     --name lifeos-backend \
     --resource-group lifeos-rg
   ```

3. **Restart app**:
   ```bash
   az webapp restart --name lifeos-backend --resource-group lifeos-rg
   ```

---

## Feature Status

For detailed feature status, roadmap, and implementation details, see [FEATURE_STATUS.md](./FEATURE_STATUS.md).

### Summary

- ✅ **13 core features** fully implemented and functional
- ✅ **41 major enhancements** completed
- ✅ **4 new feature modules** added (Financial, Spiritual Life, Books, Immigration)
- ✅ **Dashboard redesigned** with 12 interactive widgets
- ✅ **Export functionality** (PDF, CSV) for multiple modules
- ✅ **All planned enhancements** from original spec completed
- ✅ **Database schema** solid and extensible (36+ tables)
- ✅ **Azure infrastructure** set up and working
- ✅ **Authentication** production-ready
- ✅ **User experience** consistent and polished

### Recent Fixes

- ✅ Net worth `/latest` endpoint fixed
- ✅ Financial Snapshot widget layout fixed
- ✅ Identity card-based view with auto-save
- ✅ Task counting includes done tasks
- ✅ Career role input added
- ✅ Immigration display order fixed
- ✅ Analytics endpoints fixed
- ✅ Notifications job (streak calculation) fixed
- ✅ Books form submission fixed
- ✅ Dashboard reading progress fixed
- ✅ Habit date handling (local timezone) fixed

---

## License

MIT License - see LICENSE file for details.

---

## Additional Resources

- [Azure Setup Guide](./azure/README.md) - Detailed Azure deployment instructions
- [Feature Status](./FEATURE_STATUS.md) - Complete feature roadmap and status
- [Database Migrations](./database/migrations/) - All SQL migration files
