import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'UTC', hasTouch: width < 768 });
      page.setDefaultTimeout(5000);
      await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
          lastActivityAt: Date.now() },
        version: 0,
      })));
      const writes = [];
      const checking = { id: 'bank', name: 'Checking', account_type: 'checking', currency: 'USD', is_archived: false,
        account_suffix: '0924', balance: '73.00', balance_as_of: '2026-11-30' };
      const creditCard = { id: 'card', name: 'Example card', account_type: 'credit_card', currency: 'CAD', is_archived: false,
        balance: '840.00', balance_as_of: '2026-11-20', credit_limit: '3000.00', credit_utilization: '28.00', credit_utilization_over_target: true };
      const cardHistory = [{ id: 'last', balance: '840.00', balance_as_of: '2026-11-20', recorded_at: '2026-11-20T10:00:00Z' }];
      const former = { ...checking, id: 'archived', name: 'Former checking', is_archived: true };
      let payrollUnavailable = false;
      const paystub = { id: 'pay', pay_date: '2026-12-10', gross: '100.00', taxes: '20.00', net: '80.00', deductions: [],
        deposits: [{ suffix: '0123', amount: '80.00' }], matched_accounts: 1, linked_deposits: 0 };
      await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace(/^\/api/, '');
        if (payrollUnavailable && path === '/transactions-import/paystubs') {
          return route.fulfill({ status: 503, json: { error: 'Payroll unavailable' } });
        }
        if (path === '/financial-accounts/card/balances' && request.method() === 'POST') {
          const observation = request.postDataJSON();
          assert.deepEqual(observation, { balance: '810.00', balance_as_of: '2026-12-21' });
          const saved = { ...observation, id: 'new', recorded_at: '2026-12-21T12:00:00Z' };
          cardHistory.unshift(saved);
          Object.assign(creditCard, { ...observation, credit_utilization: '27.00' });
          return route.fulfill({ status: 201, json: saved });
        }
        if (path === '/financial-accounts/archived' && request.method() === 'PATCH') {
          former.is_archived = request.postDataJSON().is_archived;
          return route.fulfill({ json: former });
        }
        if (request.method() !== 'GET') writes.push(path);
        const currency = url.searchParams.get('currency');
        const fixtures = {
          '/profiles': {},
          '/financial-accounts': [checking, creditCard, former],
          '/financial-accounts/bank': { account: checking, balance_history: [
            { id: 2, balance: '73.00', balance_as_of: '2026-11-30', recorded_at: '2026-12-02T10:00:00Z' },
            { id: 1, balance: '70.00', balance_as_of: '2026-11-30', recorded_at: '2026-12-01T10:00:00Z' },
          ] },
          '/financial-accounts/card': { account: creditCard, balance_history: cardHistory },
          '/net-worth/live': { as_of: '2026-12-21', currencies: [
            { currency: 'USD', assets: '73.00', liabilities: '0.00', net: '73.00', missing: 0, review: 1, stale: 0 },
            { currency: 'CAD', assets: '0.00', liabilities: '810.00', net: '-810.00', missing: 0, review: 0, stale: 0 },
          ], lines: [
            { id: 'holding', name: 'Sample holding', kind: 'holding', currency: 'USD', source: 'manual_price',
              value: '73.00', status: 'review', stale: false, unlinked: true, standalone: null },
            { id: 'savings', name: 'Sample savings', kind: 'account', account_type: 'savings', currency: 'USD', source: 'balance',
              value: '73.00', status: 'included', stale: false },
            { id: 'card', name: 'Sample card', kind: 'account', account_type: 'credit_card', currency: 'CAD', source: 'amount_owed',
              value: '-810.00', status: 'included', stale: false },
          ] },
          '/insurance-policies': [
            { id: 'auto', name: 'Example auto', insurer_name: 'Northstar Mutual', policy_type: 'auto', currency: 'USD', status: 'active',
              premium_amount: '96.00', premium_frequency: 'monthly', coverage_amount: null, policy_suffix: '4821',
              renewal_date: '2026-12-31', end_date: null, is_archived: false },
            { id: 'renters', name: 'Example renters', insurer_name: 'Harbor Mutual', policy_type: 'renters', currency: 'CAD', status: 'active',
              premium_amount: '18.00', premium_frequency: 'monthly', coverage_amount: null, renewal_date: null, is_archived: false },
          ],
          '/budgets/planner': [{ period_start: '2026-12-01', entry_type: 'expense', category_key: 'groceries', category: 'Groceries',
            planned: currency === 'USD' ? '10.00' : currency === 'EUR' ? '0.00' : null,
            actual: currency === 'USD' ? '12.25' : null }],
          '/budgets/planner/balances': { start_date: '2026-12-01', opening_date: '2026-11-30', end_date: '2026-12-21',
            period_end: '2026-12-31', missing_opening: 0, missing_closing: 1, beginning_balance: '73', money_in: '0',
            money_out: '0', net_change: '0', ending_balance: '73', recorded_ending: null, difference: null },
          '/transactions-import/paystubs/years': [2026, 2025],
          '/transactions-import/paystubs': [paystub],
          '/transactions-import/paystubs/pay/deposits': [{ index: 0, account_match_count: 1, matched_account: 'Checking', linked_id: null, candidates: [] }],
          '/deadlines-reminders': [{ id: 'past', title: 'Send renewal', deadline_calendar_date: '2026-12-20', completed: false }],
          '/immigration-appointments': [
            { id: 'visit', title: 'Case interview', appointment_date: '2026-12-24', status: 'scheduled',
              appointment_time: '13:00', time_zone: 'America/Los_Angeles' },
            { id: 'check-in', title: 'Online check-in', appointment_date: '2026-12-25', status: 'scheduled',
              appointment_time: '00:05', time_zone: 'Local office time' },
          ],
          '/case-notes': [{ id: 'note', title: 'Call summary', content: 'Full fictional notes from the call.', note_date: '2026-12-18' }],
          // Keep both names absent to cover the case-step sort that blocked deployment.
          '/document-checklist': [
            { id: 'doc', status: 'submitted', document_id: 'attached' },
            { id: 'other', status: 'missing' },
          ],
          '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
          '/stewardship/growth/christian_life/reflections': [{ id: 'faith-1', field: 'upward', body: 'Kept the morning Psalm before messages.',
            created_at: '2026-12-21T08:00:00Z', updated_at: '2026-12-21T08:00:00Z', version: '1', legacy: false }],
          '/stewardship/growth/personal_growth/reflections': [],
        };
        await route.fulfill({ json: fixtures[path] ?? [] });
      });

      const open = path => page.goto(`${origin}/dashboard/${path}`);
      const checkPanel = async (trigger, title, check, viaEscape = true) => {
        await trigger.scrollIntoViewIfNeeded();
        await trigger.focus();
        const before = await page.evaluate(() => [scrollY, location.href]);
        await page.keyboard.press('Enter');
        const panel = page.getByRole('dialog', { name: title });
        const close = panel.getByRole('button', { name: 'Close details' });
        await close.waitFor();
        assert.ok(await close.evaluate(el => el === document.activeElement));
        const box = await panel.boundingBox();
        assert.ok(Math.abs(width - box.x - box.width) < 2, 'Panel should attach to the right edge');
        if (width < 768) assert.ok(Math.abs(844 - box.y - box.height) < 2, 'Mobile sheet should attach to the bottom');
        else assert.ok(box.x > 0 && box.y === 0, 'Desktop panel should leave context visible');
        await check(panel);
        await close.focus();
        for (const key of ['Tab', 'Shift+Tab']) {
          await page.keyboard.press(key);
          assert.ok(await panel.evaluate(el => el.contains(document.activeElement) || document.activeElement === document.body));
        }
        await close.focus();
        if (viaEscape) await page.keyboard.press('Escape');
        else await close.click();
        await panel.waitFor({ state: 'hidden' });
        assert.ok(await trigger.evaluate(el => el === document.activeElement));
        assert.deepEqual(await page.evaluate(() => [scrollY, location.href]), before);
      };

      await open('finance?view=budgets&budget=planner');
      const breakdown = page.getByText('Spending breakdown and calculations', { exact: true });
      await page.getByRole('button', { name: 'About spending remaining' }).focus();
      const remainingHelp = page.getByRole('tooltip').filter({ hasText: 'Remaining is the group' });
      await remainingHelp.waitFor();
      const [helpBox, breakdownBox] = await Promise.all([remainingHelp.boundingBox(), breakdown.boundingBox()]);
      assert.ok(helpBox.y + helpBox.height <= breakdownBox.y, `Spending help should not cover the breakdown at ${width}px`);
      await breakdown.click();
      const spending = page.getByRole('region', { name: 'Spent versus planned' });
      await spending.getByText('over budget', { exact: false }).waitFor();
      assert.match(await spending.innerText(), /Spent \$12\.25.*Planned \$10\.00.*\$2\.25 over budget/s);
      const budgetScope = page.locator('.budget-scope-picker > summary');
      const budgetCurrency = page.getByLabel('Budget currency');
      const changeCurrency = async (currency) => {
        await budgetScope.click();
        await budgetCurrency.selectOption(currency);
        await budgetScope.click();
      };
      await changeCurrency('GHS');
      await page.getByText('Spending breakdown and calculations', { exact: true }).click();
      await spending.getByText('No budget set.').waitFor();
      await changeCurrency('EUR');
      await page.getByText('Spending breakdown and calculations', { exact: true }).click();
      await spending.getByText('No activity', { exact: true }).waitFor();
      assert.doesNotMatch(await spending.innerText(), /remaining/);
      assert.doesNotMatch(await spending.innerText(), /No budget set/);
      await changeCurrency('USD');
      await page.getByText('Spending breakdown and calculations', { exact: true }).click();
      await page.getByRole('button', { name: /Groceries planned expense:/ }).click();
      const planned = page.getByRole('textbox', { name: 'Groceries planned expense' });
      await planned.fill('15.00');
      await checkPanel(page.getByRole('button', { name: 'View breakdown' }), 'Budget breakdown', async panel => {
        await panel.getByText('Transfers and other currencies are excluded.', { exact: false }).waitFor();
        await panel.getByText('Groceries', { exact: true }).waitFor();
      });
      assert.equal(await planned.inputValue(), '15.00');
      assert.equal(await budgetCurrency.inputValue(), 'USD');
      await page.getByText('Reconcile statement balances', { exact: true }).click();
      await page.getByText('Record a statement balance', { exact: true }).click();
      await page.getByText('Adds a reading; keeps the previous one.').waitFor();
      const balance = page.getByLabel('End-of-day statement balance (USD)');
      await balance.fill('74.50');
      await checkPanel(page.getByRole('button', { name: 'View balance history' }), 'Statement balance history', async panel => {
        const readings = await panel.getByRole('listitem').allTextContents();
        assert.match(readings[0], /2026-11-30.*\$73\.00/);
        assert.match(readings[1], /2026-11-30.*\$70\.00/);
      }, false);
      assert.equal(await balance.inputValue(), '74.50');
      await planned.fill('10.00');
      await open('finance?view=payroll');
      await page.getByText('Bank accounts matched: 1 of 1 deposits').waitFor();
      await page.getByText('Transactions linked: 0 of 1').waitFor();
      const payUpload = page.getByRole('region', { name: 'Upload a paystub' });
      const latestPay = page.getByRole('region', { name: 'Latest paystub for 2026' });
      await latestPay.getByRole('region', { name: 'Current pay period' }).getByText('$80.00', { exact: true }).waitFor();
      await latestPay.getByRole('region', { name: 'Reported year to date' }).getByText(/Not available/).waitFor();
      const [latestBox, uploadBox] = await Promise.all([latestPay.boundingBox(), payUpload.boundingBox()]);
      if (width === 1280) assert.ok(latestBox.x + latestBox.width <= uploadBox.x, 'Paystub upload is beside the summary on desktop');
      else assert.ok(uploadBox.y + uploadBox.height <= latestBox.y, 'On mobile, the upload comes before saved paystubs');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Payroll does not overflow');
      await checkPanel(page.getByRole('button', { name: /Review deposit matches/ }), 'Paystub: 2026-12-10', async panel => {
        const actionHint = panel.getByText('Import or record the bank deposit, then check for new matches.');
        await actionHint.waitFor();
        await checkPanel(panel.getByRole('button', { name: 'How matching works' }), 'How payroll deposit matching works', async help => {
          await help.getByText('It never adds a transaction', { exact: false }).waitFor();
        });
        assert.ok(await panel.isVisible());
        assert.ok(await actionHint.isVisible());
      });
      payrollUnavailable = true;
      await page.getByLabel('Pay year', { exact: true }).selectOption('2025');
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.has('year'), false);
      assert.equal(await page.getByText(/No saved paystubs/).count(), 0);
      assert.ok(await page.getByRole('button', { name: 'Download payroll CSV' }).isDisabled());
      await page.getByLabel('Pay year', { exact: true }).selectOption('2026');
      await page.getByText(/Could not refresh payroll/).waitFor();
      assert.ok(await page.getByRole('button', { name: 'Download payroll CSV' }).isDisabled());
      assert.equal(await page.getByRole('region', { name: /Latest paystub/ }).count(), 0);
      payrollUnavailable = false;
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      await page.getByText('Transactions linked: 0 of 1').waitFor();

      await open('finance?view=accounts&year=2025');
      const help = page.getByRole('button', { name: 'About account balances' });
      await help.hover();
      const hint = page.getByRole('tooltip');
      await hint.waitFor();
      await hint.hover();
      assert.ok(await hint.isVisible());
      await page.mouse.move(0, 0);
      await hint.waitFor({ state: 'hidden' });
      await help.focus();
      await hint.waitFor();
      await help.press('Enter');
      await page.mouse.move(0, 0);
      assert.ok(await hint.isVisible());
      await help.press('Escape');
      await hint.waitFor({ state: 'hidden' });
      await help.click();
      await hint.waitFor();
      await page.getByRole('heading', { name: 'Finance', exact: true }).click();
      await hint.waitFor({ state: 'hidden' });
      assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
      assert.equal(new URL(page.url()).searchParams.get('year'), '2025');
      const accountFilters = page.getByRole('group', { name: 'Account filters' });
      const accountCurrency = accountFilters.getByLabel('Account currency');
      const accountType = accountFilters.getByLabel('Account type');
      await accountCurrency.selectOption('CAD');
      assert.equal(await page.getByRole('heading', { name: 'Checking accounts' }).count(), 0);
      await accountType.selectOption('checking');
      await page.getByRole('heading', { name: 'No matching accounts' }).waitFor();
      await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
      const layoutToggle = accountFilters.getByRole('button', { name: 'Grid', exact: true });
      assert.equal(await layoutToggle.getAttribute('aria-pressed'), 'false');
      await layoutToggle.press('Enter');
      const accountGrid = page.getByRole('group', { name: 'Accounts grid' });
      const tiles = accountGrid.locator('.account-card');
      assert.equal(await tiles.count(), 2);
      if (width >= 390) {
        const boxes = await tiles.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
        assert.ok(boxes[0].x < boxes[1].x && boxes[0].y === boxes[1].y, `Accounts should fit side by side at ${width}px`);
      }
      await accountCurrency.selectOption('CAD');
      assert.equal(await tiles.count(), 1);
      assert.equal(await layoutToggle.getAttribute('aria-pressed'), 'true');
      await accountCurrency.selectOption('all');
      await page.reload();
      await layoutToggle.and(page.locator('[aria-pressed=true]')).waitFor();
      const scope = accountFilters.getByRole('combobox', { name: 'Show', exact: true });
      await scope.selectOption('archived');
      const formerRow = page.getByRole('button', { name: /^Former checking/ });
      await formerRow.waitFor();
      const formerActions = page.getByRole('button', { name: 'Actions for Former checking' });
      await formerActions.click();
      await page.getByRole('button', { name: 'Restore account', exact: true }).click();
      const confirmation = page.getByRole('alertdialog');
      await confirmation.getByRole('button', { name: 'Cancel' }).click();
      await formerActions.and(page.locator(':focus')).waitFor();
      assert.equal(former.is_archived, true);
      await formerActions.click();
      await page.getByRole('button', { name: 'Restore account', exact: true }).click();
      await confirmation.getByRole('button', { name: 'Restore account' }).click();
      await formerRow.waitFor({ state: 'detached' });
      await scope.selectOption('active');
      await formerActions.click();
      await page.getByRole('button', { name: 'Archive account', exact: true }).click();
      await confirmation.getByRole('button', { name: 'Archive account' }).click();
      await formerRow.waitFor({ state: 'detached' });
      const accountSearch = accountFilters.getByRole('searchbox', { name: 'Search accounts' });
      await accountSearch.fill('0924');
      assert.equal(await tiles.count(), 1);
      await accountSearch.clear();
      const cardRow = page.getByRole('button', { name: /^Example card/ });
      await page.getByRole('button', { name: 'Hide balances', exact: true }).click();
      await cardRow.press('Enter');
      const cardDetail = page.getByRole(width === 1280 ? 'region' : 'dialog', { name: 'Example card', exact: true });
      const history = cardDetail.getByRole('table', { name: 'Balance observations' });
      await history.getByRole('cell', { name: 'Balance hidden', exact: true }).waitFor();
      assert.equal(await cardDetail.getByText('CAD 840.00', { exact: true }).count(), 0);
      await page.keyboard.press('Escape');
      await cardRow.and(page.locator(':focus')).waitFor();
      await page.getByRole('button', { name: 'Show balances', exact: true }).click();
      await page.getByRole('button', { name: 'Show accounts to review' }).click();
      assert.equal(await scope.inputValue(), 'review');
      assert.equal(await tiles.count(), 1);
      await page.getByRole('button', { name: 'Actions for Example card', exact: true }).click();
      await page.getByRole('dialog', { name: 'Actions for Example card', exact: true }).getByRole('button', { name: 'Record balance', exact: true }).click();
      const utilization = cardDetail.getByRole('progressbar', { name: 'Credit utilization' });
      assert.equal(await utilization.getAttribute('aria-valuetext'), '28% used, 25% target');
      await history.getByRole('cell', { name: 'CAD 840.00', exact: true }).waitFor();
      const recordBalance = cardDetail.getByRole('button', { name: 'Record balance', exact: true });
      assert.equal(await recordBalance.getAttribute('aria-expanded'), 'true');
      const balanceInput = cardDetail.getByLabel('New balance / amount owed (CAD)');
      await balanceInput.and(page.locator(':focus')).waitFor();
      await balanceInput.fill('810.00');
      await cardDetail.getByLabel('Observation date').fill('2026-12-21');
      await cardDetail.getByRole('button', { name: 'Save balance observation' }).click();
      await history.getByRole('cell', { name: 'CAD 810.00', exact: true }).waitFor();
      assert.equal(await utilization.getAttribute('aria-valuetext'), '27% used, 25% target');
      await page.getByText('No accounts need review', { exact: true }).waitFor();
      await cardDetail.getByRole('button', { name: 'Close details', exact: true }).and(page.locator(':enabled')).press('Escape');
      await cardDetail.waitFor({ state: 'hidden' });
      await scope.and(page.locator(':focus')).waitFor();
      await page.getByRole('heading', { name: 'No accounts need review' }).waitFor();
      await scope.selectOption('active');
      await accountFilters.getByRole('button', { name: 'List', exact: true }).click();
      await page.getByRole('heading', { name: 'Checking accounts' }).waitFor();
      assert.equal(await layoutToggle.getAttribute('aria-pressed'), 'false');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await open('finance?view=networth');
      await page.getByText('Known net worth', { exact: true }).waitFor();
      const countHolding = page.getByLabel('How to count Sample holding');
      await countHolding.waitFor();
      await page.getByText(/Only choose cash plus holdings/).waitFor();
      const netWorthHelp = page.getByRole('button', { name: 'About what live net worth counts' });
      await netWorthHelp.click();
      await page.getByRole('tooltip').getByText(/insurance cash values, minus amounts owed/).waitFor();
      await netWorthHelp.press('Escape');
      await page.getByRole('tooltip').waitFor({ state: 'hidden' });
      assert.ok(await countHolding.isVisible());
      const balances = page.getByRole('region', { name: 'Balance breakdown' });
      await balances.getByText('Savings accounts', { exact: true }).waitFor();
      assert.match(await balances.innerText(), /Savings accounts\s+\$73\.00/);
      const savingsHelp = balances.getByRole('button', { name: 'About how savings are counted' });
      await savingsHelp.press('Enter');
      await page.getByRole('tooltip').getByText(/not investments.*not counted separately/).waitFor();
      await savingsHelp.press('Escape');
      await page.getByRole('tooltip').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'CAD', exact: true }).click();
      await balances.getByText('Credit cards', { exact: true }).waitFor();
      assert.equal(await balances.getByText('Savings accounts', { exact: true }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

      await open('finance?view=insurance');
      await page.getByText(/Coverage not verified.*no automatic alerts/).waitFor();
      const search = page.getByRole('searchbox', { name: 'Search policies' });
      await search.fill('Northstar');
      const usPolicies = page.getByRole('region', { name: 'USD insurance policies' });
      await usPolicies.getByText('$96.00 / Monthly', { exact: true }).waitFor();
      assert.equal(await page.getByRole('region', { name: 'CAD insurance policies' }).count(), 0);
      const renewal = page.getByRole('button', { name: 'View policy' });
      await renewal.click();
      const policyDetails = page.getByRole(width === 1280 ? 'complementary' : 'dialog', { name: 'Example auto' });
      await policyDetails.getByText('Ending in 4821', { exact: true }).waitFor();
      await policyDetails.getByRole('button', { name: 'Close policy details' }).and(page.locator(':focus')).waitFor();
      await page.keyboard.press('Escape');
      await policyDetails.waitFor({ state: 'hidden' });
      await renewal.and(page.locator(':focus')).waitFor();
      await usPolicies.getByRole('button', { name: /^Example auto/ }).click();
      await policyDetails.getByRole('button', { name: 'Edit policy' }).click();
      const policyName = page.getByLabel('Policy nickname');
      await policyName.and(page.locator(':focus')).waitFor();
      assert.equal(await policyName.inputValue(), 'Example auto');
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const insuranceHelp = page.getByRole('button', { name: 'About what insurance counts toward net worth' });
      await insuranceHelp.click();
      await page.getByRole('tooltip').getByText(/adds \$2,000, not \$50,000/).waitFor();
      await page.getByRole('button', { name: 'Add policy' }).click();
      await page.getByRole('combobox', { name: 'Policy type', exact: true }).selectOption('life');
      const cashValueWarning = page.getByText('Leave blank if already counted in Accounts.', { exact: true });
      await cashValueWarning.waitFor();
      const cashValue = page.getByLabel('Cash value (optional)');
      await cashValue.fill('10000');
      await checkPanel(page.getByRole('button', { name: 'See cash value example' }), 'Which policy value should I enter?', async panel => {
        await panel.getByText(/enter 10,000 in the policy currency/).waitFor();
      });
      assert.equal(await cashValue.inputValue(), '10000');
      assert.ok(await cashValueWarning.isVisible());

      await open('immigration?view=dashboard');
      await page.getByRole('heading', { name: 'Immigration', level: 1, exact: true }).waitFor();
      await page.getByText('1 of 2 files attached').waitFor();
      const events = page.locator('.immigration-event-list');
      await events.getByText('Overdue', { exact: true }).waitFor();
      assert.deepEqual(await events.getByRole('link').allTextContents(), ['Send renewal', 'Case interview']);
      await events.getByText('1:00 PM PT', { exact: false }).waitFor();
      assert.equal(await page.getByText('Full fictional notes from the call.').count(), 0);
      await checkPanel(page.getByRole('button', { name: 'Recent case notes', exact: true }), 'Recent case notes', async panel => {
        await panel.getByText('Full fictional notes from the call.').waitFor();
      });

      await open('immigration?view=appointments');
      const visit = page.getByRole('article').filter({ hasText: 'Case interview' });
      await visit.getByText(/1:00 PM PT/).waitFor();
      await page.getByRole('article').filter({ hasText: 'Online check-in' }).getByText(/12:05 AM Local office time/).waitFor();
      const visitBox = await visit.boundingBox();
      assert.ok(visitBox.x >= 0 && visitBox.x + visitBox.width <= width);
      await open('christian-life');
      const verse = page.getByRole('region', { name: 'Isaiah 43:19 (WEB)' });
      await verse.getByText(/Behold, I will do a new thing.*rivers in the desert/).waitFor();
      const faithWorkspace = page.getByRole('region', { name: 'Reflection archive' });
      assert.ok((await verse.boundingBox()).y < (await faithWorkspace.boundingBox()).y);
      const faithTabs = page.getByRole('navigation', { name: 'Faith sections' });
      const faithTab = name => faithTabs.getByRole('link', { name, exact: true });
      assert.ok((await faithTabs.boundingBox()).y < (await verse.boundingBox()).y);
      assert.equal(await faithTab('Overview').getAttribute('aria-current'), 'page');
      for (const name of ['Prayer', 'Rule of life', 'Faith notes', 'Grace Log']) await faithTab(name).waitFor();
      const faithLayout = page.getByRole('group', { name: 'Reflection layout' });
      const readLatest = page.getByRole('button', { name: 'Read latest reflection', exact: true });
      const entry = faithWorkspace.getByRole('button', { name: /^Read reflection: Upward,/ });
      const entryItem = faithWorkspace.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Read reflection: Upward,/ }) });
      const emptyCard = faithWorkspace.getByRole('article', { name: 'Withward' });
      if (width <= 600) {
        assert.ok((await readLatest.locator('.growth-label-extra').boundingBox()).width <= 1, `Phone labels stay short at ${width}px`);
        const [entryBox, itemBox, emptyBox] = await Promise.all([entry.boundingBox(), entryItem.boundingBox(), emptyCard.boundingBox()]);
        assert.ok(Math.abs(entryBox.width - itemBox.width) <= 1 && entryBox.height >= 44,
          `The whole entry row should open the reflection at ${width}px`);
        assert.equal(await emptyCard.getByText('No entries in this view.').isVisible(), false);
        await emptyCard.getByText('No entries yet', { exact: true }).waitFor();
        assert.ok(emptyBox.height <= 70, `Empty cards should take one row at ${width}px; got ${emptyBox.height}px`);
      } else {
        assert.equal((await readLatest.innerText()).replace(/\n/g, ''), 'Read latest reflection', `Labels keep their spaces at ${width}px`);
        await emptyCard.getByText('No entries in this view.').waitFor();
      }
      await faithTab('Faith notes').click();
      await faithWorkspace.getByRole('heading', { name: 'Scripture anchors' }).waitFor();
      assert.equal(await page.getByRole('region', { name: 'Prayer requests' }).count(), 0, 'Faith notes keep their focused view');
      assert.equal(await faithWorkspace.getByRole('heading', { name: 'Upward' }).count(), 0);
      assert.equal(new URL(page.url()).searchParams.get('section'), 'notes');
      await page.reload();
      assert.equal(await faithTab('Faith notes').getAttribute('aria-current'), 'page');
      assert.equal(await faithWorkspace.getByRole('heading', { name: 'Upward' }).count(), 0);
      await faithTab('Prayer').click();
      await page.getByRole('region', { name: 'Prayer requests' }).waitFor();
      assert.equal(await faithWorkspace.count(), 0, 'The Prayer tab shows only prayer requests');
      await faithTab('Overview').click();
      await faithWorkspace.getByRole('heading', { name: 'Upward' }).waitFor();
      await faithLayout.getByRole('button', { name: 'Grid', exact: true }).click();
      await page.reload();
      await faithLayout.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
      await faithLayout.getByRole('button', { name: 'List', exact: true }).click();
      const faithExamples = [
        ['Upward', /read one Psalm/],
        ['Inward', /what I am grateful for/],
        ['Withward', /meet with my small group/],
        ['Outward', /volunteer at the food pantry/],
        ['Scripture anchors', /James 1:19/],
        ['Intercession & legacy log', /Legacy: I want to be someone who follows through/],
        ['Work-altar note (Avodah)', /wrote a checklist/],
      ];
      for (const [title, example] of faithExamples) {
        await page.getByRole('button', { name: `Write new: ${title}`, exact: true }).click();
        await page.getByRole('textbox', { name: title, exact: true }).and(page.locator(':focus')).waitFor();
        await checkPanel(page.getByRole('button', { name: 'See an example' }), `Example: ${title}`, async panel => {
          await panel.getByText('Fictional example', { exact: true }).waitFor();
          await panel.getByText(example).waitFor();
        });
        assert.equal(await page.getByRole('textbox', { name: title, exact: true }).inputValue(), '');
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      }
      await open('personal');
      const cards = page.locator('.growth-card');
      await cards.first().waitFor();
      assert.equal(await cards.count(), 4);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const personalLayout = page.getByRole('group', { name: 'Reflection layout' });
      await personalLayout.getByRole('button', { name: 'List', exact: true }).click();
      await page.reload();
      await personalLayout.getByRole('button', { name: 'List', exact: true, pressed: true }).waitFor();
      const account = page.getByRole('button', { name: 'Account options' });
      const appearance = page.getByLabel('Appearance');
      const background = () => page.locator('body').evaluate(node => getComputedStyle(node).backgroundColor);
      await account.click();
      await appearance.selectOption('dark');
      const dark = await background();
      await page.emulateMedia({ colorScheme: 'light' });
      assert.equal(await background(), dark);
      await appearance.selectOption('light');
      const light = await background();
      assert.notEqual(light, dark);
      await appearance.selectOption('dark');
      await appearance.press('Escape');
      for (const [title, example] of [
        ['Learning themes', /ask clearer questions/], ['Book archive', /The Quiet Morning/],
        ['Relational pattern reflections', /before I commit/], ['Character formation notes', /practicing patience/],
      ]) {
        await page.getByRole('button', { name: `Write new: ${title}`, exact: true }).click();
        const reflection = page.getByRole('textbox', { name: title, exact: true });
        await reflection.fill('Keep this draft');
        await checkPanel(page.getByRole('button', { name: 'See an example' }), `Example: ${title}`, async panel => {
          await panel.getByText(/Fictional example/).waitFor();
          await panel.getByText(example).waitFor();
        });
        assert.equal(await reflection.inputValue(), 'Keep this draft');
        await reflection.clear();
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      }
      assert.deepEqual(writes, []);
      const mailbox = { id: 'fixture', mailbox: 'fixture@example.test', paused: false, autoDiscovery: true, fullHistory: true };
      let connected = true;
      const archiveStamp = new Date().toISOString();
      const receipts = ['North Shop', 'South Shop', 'West Shop'].map((merchant, index) => ({
        id: `receipt-${index}`, merchant, amount: '10.00', currency: 'USD', receipt_date: '2026-11-29',
        transaction_id: null, gmail_source: index !== 1, archived_at: null, reminder_added_at: null,
        gmail_kind: index === 2 ? 'bill' : index === 0 ? 'purchase' : null,
        can_remember: index === 2,
      }));
      const schedules = [];
      const routedWrites = [];
      await page.route('**/api/finance-receipts**', async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (path.endsWith('/schedules')) return route.fulfill({ json: schedules });
        if (path.endsWith('/schedule-matches')) return route.fulfill({ json: [] });
        if (path.endsWith('/classification')) {
          const fields = request.postDataJSON();
          routedWrites.push(fields);
          const row = receipts.find(receipt => path.includes(`/${receipt.id}/`));
          Object.assign(row, { review_kind: fields.kind, review_category_kind: fields.category_kind,
            review_category: fields.category, review_frequency: fields.frequency });
          return route.fulfill({ json: row });
        }
        if (path.endsWith('/keep-schedule')) {
          const row = receipts.find(receipt => path.includes(`/${receipt.id}/`));
          row.reminder_added_at = archiveStamp;
          schedules.push({ id: 'confirmed-west-shop', label: row.merchant, kind: row.review_kind, due_on: row.receipt_date,
            frequency: row.review_frequency, category: row.review_category, amount: row.amount, currency: row.currency, completed_at: null });
          return route.fulfill({ json: { schedule_id: schedules[0].id } });
        }
        if (request.method() === 'GET') return route.fulfill({ json: path.endsWith('/matches')
          ? [{ id: 'existing-expense', description: 'Earlier import', category: 'Food', date: '2026-11-29',
            amount: '10.00', currency: 'USD', account: 'Checking' }] : receipts });
        if (request.method() === 'PUT') {
          assert.ok(path.endsWith('/receipt-0'));
          Object.assign(receipts[0], request.postDataJSON());
          return route.fulfill({ json: receipts[0] });
        }
        const { ids } = request.postDataJSON();
        assert.ok([['receipt-0', 'receipt-1'], ['receipt-followup']].some(expected => JSON.stringify(ids) === JSON.stringify(expected)));
        const restore = new URL(request.url()).pathname.endsWith('/restore-archive');
        const changed = receipts.filter(row => ids.includes(row.id));
        for (const row of changed) row.archived_at = restore ? null : archiveStamp;
        return route.fulfill({ json: restore ? { restored: changed, skipped: 0 }
          : { archived: changed, skipped: 0, archiveStamp } });
      });
      await page.route('**/api/integrations/gmail**', async route => {
        const request = route.request();
        if (request.method() === 'POST') {
          const action = new URL(request.url()).pathname.split('/').at(-1);
          writes.push(action);
          if (action === 'pause' || action === 'resume') mailbox.paused = action === 'pause';
          if (action === 'disconnect') connected = false;
          return route.fulfill({ json: {} });
        }
        await route.fulfill({ json: { available: true, connections: connected ? [mailbox] : [] } });
      });
      await open('finance?view=receipts');
      const gmail = page.getByRole('region', { name: 'Gmail receipt connections' });
      const queue = page.getByRole('region', { name: /^Needs review/ });
      await gmail.waitFor();
      const [queueBox, gmailBox] = await Promise.all([queue.boundingBox(), gmail.boundingBox()]);
      if (width === 1280) assert.ok(queueBox.x + queueBox.width <= gmailBox.x, 'Gmail sits beside the receipt queue on desktop');
      else assert.ok(queueBox.y + queueBox.height <= gmailBox.y, 'The receipt queue comes before intake tools on mobile');
      const gmailButton = name => gmail.getByRole('button', { name, exact: true });
      await gmailButton('Manage Gmail (1)').click();
      const mailboxAction = async name => {
        await gmail.getByRole('button', { name: /^Actions for / }).click();
        await page.getByRole('dialog', { name: /^Actions for / }).getByRole('button', { name, exact: true }).click();
      };
      await mailboxAction('Pause');
      await gmail.getByText('Paused', { exact: true }).waitFor();
      assert.ok(await gmailButton('Sync now').isDisabled());
      await mailboxAction('Resume');
      await gmail.getByText('Paused', { exact: true }).waitFor({ state: 'detached' });
      await mailboxAction('Disconnect');
      await gmail.getByText(/Existing drafts will stay/).waitFor();
      await gmailButton('Confirm').click();
      await gmailButton('Connect Gmail').waitFor();
      const settings = gmail.getByText('Gmail draft settings', { exact: true });
      const paste = page.getByText('Paste manually', { exact: true });
      for (const summary of [settings, paste]) {
        await summary.waitFor();
        const box = await summary.boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44, `${summary} needs a 44 px tap target at ${width}px`);
      }
      await settings.press('Enter');
      const deleteDrafts = gmailButton('Delete Gmail drafts');
      await deleteDrafts.waitFor();
      const settingsBox = await settings.boundingBox();
      assert.ok((await deleteDrafts.boundingBox()).y - settingsBox.y - settingsBox.height >= 8);
      await deleteDrafts.click();
      await gmail.getByText(/Manual drafts and transactions will stay/).waitFor();
      await gmailButton('Confirm').click();
      await gmailButton('Confirm').waitFor({ state: 'hidden' });
      assert.deepEqual(writes, ['pause', 'resume', 'disconnect', 'delete-drafts']);
      const needsReconnect = { ...mailbox, reconnectRequired: false };
      const healthyMailbox = { ...mailbox, id: 'healthy-mailbox', mailbox: 'healthy@example.test' };
      const syncAttempts = [];
      await page.route('**/api/integrations/gmail**', route => {
        const segments = new URL(route.request().url()).pathname.split('/');
        if (segments.at(-1) !== 'sync') {
          return route.fulfill({ json: { available: true, connections: [needsReconnect, healthyMailbox] } });
        }
        const id = segments.at(-2);
        syncAttempts.push(id);
        if (id === needsReconnect.id) {
          needsReconnect.reconnectRequired = true;
          return route.fulfill({ status: 409, json: { code: 'GMAIL_RECONNECT_REQUIRED' } });
        }
        return route.fulfill({ json: { created: 1, skipped: 0, more: false } });
      });
      await open('finance?view=receipts');
      await gmailButton('Sync now').click();
      await gmail.getByRole('status').getByText(/Reconnect the affected mailbox/).waitFor();
      await gmail.getByRole('status').getByText('Drafts added: 1.').waitFor();
      await gmailButton('Manage Gmail (2)').click();
      await gmailButton('Reconnect').click();
      await gmail.getByText(`Reconnect ${needsReconnect.mailbox} by choosing the same Gmail address.`, { exact: false }).waitFor();
      await gmailButton('Cancel').click();
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/healthy-mailbox/sync') && response.ok()),
        gmailButton('Sync now').click(),
      ]);
      await gmail.getByText('Drafts added: 1.').waitFor();
      assert.deepEqual(syncAttempts, [needsReconnect.id, healthyMailbox.id, healthyMailbox.id]);
      const groups = page.getByRole('group', { name: 'Receipt draft groups' });
      await groups.getByRole('button', { name: 'High priority (3)' }).click();
      const addExpense = page.getByRole('button', { name: 'Add expense: North Shop' });
      assert.equal(await page.getByRole('button', { name: 'Add expense: West Shop' }).count(), 0);
      await page.getByRole('button', { name: 'Review receipt: West Shop' }).click();
      await page.getByText(/won’t create a transaction unless you classify it as an expense/).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Review expense options' }).count(), 0);
      await page.getByRole('button', { name: 'Back to receipt drafts' }).click();
      await addExpense.waitFor();
      assert.ok((await addExpense.boundingBox()).height >= 44);
      const beforeShortcut = writes.length;
      let matchesUnavailable = true;
      await page.route(`**/api/finance-receipts/${receipts[0].id}/matches`, route => matchesUnavailable
        ? route.fulfill({ status: 503, json: { error: 'Synthetic match check failure' } }) : route.fallback());
      await addExpense.click();
      await page.getByRole('heading', { name: 'Review new expense' }).waitFor();
      await page.getByText('Could not check for matching expenses.', { exact: true }).waitFor();
      assert.ok(await page.getByRole('button', { name: 'Save expense to Transactions' }).isDisabled());
      matchesUnavailable = false;
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      const match = page.getByRole('region', { name: 'Possible matching expense' });
      await match.getByLabel('Existing transaction').selectOption('existing-expense');
      await match.getByText('Description Differs', { exact: true }).waitFor();
      await match.getByText('Saved: Earlier import', { exact: true }).waitFor();
      await match.getByText('Saved: Checking', { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await page.getByRole('button', { name: 'Save expense to Transactions' }).isDisabled());
      assert.equal(Number(await page.locator('input[name="amount"]').inputValue()), 10);
      assert.equal(await page.getByPlaceholder('Transaction description...').inputValue(), 'North Shop');
      assert.equal(await page.locator('input[name="transaction_date"]').inputValue(), '2026-11-29');
      assert.equal(writes.length, beforeShortcut);
      await page.getByRole('button', { name: 'Keep in review', exact: true }).click();
      const highPriority = groups.getByRole('button', { name: 'High priority (3)' });
      if (await highPriority.getAttribute('aria-pressed') !== 'true') await highPriority.click();
      await addExpense.waitFor();
      assert.ok(await groups.getByRole('button').evaluateAll(buttons => buttons.every((button, index) => {
        const box = button.getBoundingClientRect();
        return box.height >= 44 && buttons.slice(index + 1).every(other => {
          const next = other.getBoundingClientRect();
          return next.left - box.right >= 8 || next.top - box.bottom >= 8;
        });
      })), `Receipt group touch targets need clearance at ${width}px`);
      assert.ok(await page.getByRole('button', { name: 'Archive selected (0)', exact: true }).isDisabled());
      await queue.getByRole('searchbox', { name: 'Merchant' }).fill('North');
      await addExpense.waitFor();
      assert.equal(await queue.getByRole('button', { name: 'Review receipt: West Shop' }).count(), 0);
      await queue.getByRole('button', { name: 'Clear filters', exact: true }).click();
      await page.getByRole('checkbox', { name: /Select receipt: North Shop/ }).check();
      await page.getByRole('checkbox', { name: /Select receipt: South Shop/ }).check();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Receipt drafts does not overflow');
      await page.getByRole('button', { name: 'Archive selected (2)', exact: true }).click();
      await page.getByRole('status').getByText('Archived 2 receipt drafts.').waitFor();
      await groups.getByRole('button', { name: 'Archived drafts (2)' }).waitFor();
      await page.getByRole('button', { name: 'Undo last archive' }).click();
      await groups.getByRole('button', { name: 'High priority (3)' }).waitFor();
      let transaction = null;
      let saveAttempts = 0;
      await page.route('**/api/transactions?*', route => route.fulfill({
        json: { rows: transaction ? [transaction] : [], total: transaction ? 1 : 0, categories: ['Groceries & Food Essentials'] },
      }));
      await page.route('**/api/transactions', async route => {
        const request = route.request();
        assert.equal(request.method(), 'POST');
        const data = request.postDataJSON();
        assert.equal(data.receipt_draft_id, receipts[0].id);
        assert.equal(data.keep_receipt_separate, true);
        assert.equal(data.description, 'North Market');
        assert.equal(data.category, 'Groceries & Food Essentials');
        if (++saveAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Could not save expense.' } });
        transaction = { ...data, id: 'receipt-expense', currency: 'USD', transaction_date: receipts[0].receipt_date };
        receipts[0].transaction_id = transaction.id;
        await route.fulfill({ status: 201, json: transaction });
      });
      await page.getByRole('button', { name: 'Review receipt: North Shop' }).click();
      const receiptActions = page.getByRole('button', { name: 'Actions for North Shop', exact: true });
      assert.equal(await page.getByRole('button', { name: 'Archive draft', exact: true }).count(), 0);
      await receiptActions.click();
      const receiptMenu = page.getByRole('dialog', { name: 'Actions for North Shop', exact: true });
      await receiptMenu.getByRole('button', { name: 'Archive draft', exact: true }).waitFor();
      await receiptMenu.getByRole('button', { name: 'Discard draft', exact: true }).click();
      await page.getByText('Discard this draft? No transaction will be deleted.', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByLabel('Merchant or payee').fill('North Market');
      await page.getByRole('button', { name: 'Save draft corrections' }).click();
      await page.getByText('Draft corrections saved. No transaction was created.').waitFor();
      assert.equal(saveAttempts, 0);
      await page.getByRole('button', { name: 'Review expense options' }).click();
      await page.getByRole('combobox', { name: 'Category *', exact: true }).selectOption('Groceries & Food Essentials');
      const saveExpense = page.getByRole('button', { name: 'Save expense to Transactions' });
      await page.getByRole('checkbox', { name: 'Keep separate as a new expense' }).check();
      await saveExpense.click();
      await page.getByText('Could not save expense.', { exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('view'), 'receipts');
      await saveExpense.click();
      await page.waitForURL(url => url.searchParams.get('view') === 'transactions');
      await page.getByText('Expense saved and receipt linked.', { exact: true }).waitFor();
      const expenseRow = page.getByRole('table', { name: 'Transaction ledger' }).getByRole('row').filter({ hasText: 'North Market' });
      await expenseRow.getByRole('button', { name: 'North Market', exact: true }).waitFor();
      await expenseRow.locator('.finance-pill[data-kind="expense"]').waitFor({ state: 'attached' });
      assert.equal(saveAttempts, 2);
      await open('finance?view=receipts');
      await groups.getByRole('button', { name: 'High priority (2)' }).click();
      await page.getByRole('button', { name: 'Review receipt: West Shop' }).click();
      const classification = page.getByRole('group', { name: 'Classify this draft' });
      await classification.getByRole('combobox', { name: 'Type', exact: true }).selectOption('bill');
      await classification.getByRole('combobox', { name: 'Category', exact: true }).selectOption('expense:Housing & Utilities');
      await classification.getByRole('combobox', { name: 'Frequency', exact: true }).selectOption('monthly');
      await classification.getByRole('checkbox', { name: /Remember this type/ }).check();
      await classification.getByRole('button', { name: 'Save & move for review' }).click();
      await page.waitForURL(url => url.searchParams.get('view') === 'bills');
      await page.getByRole('heading', { name: 'Bills', exact: true }).waitFor();
      assert.deepEqual(routedWrites, [{ kind: 'bill', frequency: 'monthly', category_kind: 'expense', category: 'Housing & Utilities', remember: true }]);
      const layout = page.getByRole('group', { name: 'Receipt display layout' });
      await layout.getByRole('button', { name: 'Grid', exact: true }).click();
      await page.getByRole('button', { name: 'Review receipt: West Shop' }).click();
      await page.getByRole('button', { name: 'Keep & confirm' }).click();
      const confirmed = page.getByRole('region', { name: 'Confirmed bills' }).getByRole('listitem');
      await confirmed.getByText('West Shop', { exact: true }).waitFor();
      await confirmed.getByText(/Recurring · Monthly/).waitFor();
      assert.equal(saveAttempts, 2, 'Keeping a bill did not post an expense');
      receipts.push({ ...receipts[2], id: 'receipt-followup', receipt_date: '2026-12-29', amount: '12.50', reminder_added_at: null });
      await page.reload();
      await page.getByRole('button', { name: 'Review receipt: West Shop' }).waitFor();
      assert.equal(await layout.getByRole('button', { name: 'Grid', exact: true }).getAttribute('aria-pressed'), 'true');
      const routed = page.getByRole('region', { name: /^Needs review/ });
      await routed.getByRole('button', { name: 'Actions for receipt: West Shop', exact: true }).click();
      await page.getByRole('dialog', { name: 'Actions for receipt: West Shop' }).getByRole('button', { name: 'Remove draft', exact: true }).click();
      await routed.getByText('Archived 1 receipt draft.', { exact: true }).waitFor();
      await routed.getByRole('button', { name: 'Undo last archive' }).click();
      await routed.getByRole('button', { name: 'Review receipt: West Shop' }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Bills grid does not overflow');
      await page.goto(`${origin}/login`);
      assert.equal(await background(), dark);
      await open('personal');
      await account.click();
      assert.equal(await appearance.inputValue(), 'dark');
      await appearance.selectOption('system');
      assert.equal(await background(), light);
      await page.emulateMedia({ colorScheme: 'dark' });
      assert.equal(await background(), dark);
      await page.close();
    }
    console.log('Result-first smoke passed at 320, 390 and 1280 px.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
