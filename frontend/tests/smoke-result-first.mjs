import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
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
      const paystub = { id: 'pay', pay_date: '2026-12-10', gross: '100.00', taxes: '20.00', net: '80.00', deductions: [],
        deposits: [{ suffix: '0123', amount: '80.00' }], matched_accounts: 1, linked_deposits: 0 };
      await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace(/^\/api/, '');
        if (request.method() !== 'GET') writes.push(path);
        const currency = url.searchParams.get('currency');
        const fixtures = {
          '/profiles': {},
          '/financial-accounts': [{ id: 'bank', name: 'Checking', account_type: 'checking', currency: 'USD', is_archived: false }],
          '/financial-accounts/bank': { balance_history: [
            { id: 2, balance: '73.00', balance_as_of: '2026-11-30', recorded_at: '2026-12-02T10:00:00Z' },
            { id: 1, balance: '70.00', balance_as_of: '2026-11-30', recorded_at: '2026-12-01T10:00:00Z' },
          ] },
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
          '/immigration-appointments': [{ id: 'visit', title: 'Case interview', appointment_date: '2026-12-24', status: 'scheduled' }],
          '/case-notes': [{ id: 'note', title: 'Call summary', content: 'Full fictional notes from the call.', note_date: '2026-12-18' }],
          '/document-checklist': [{ id: 'doc', status: 'submitted' }, { id: 'other', status: 'missing' }],
          '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
          '/stewardship/growth/personal_growth': { content: {} },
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

      await open('finance?view=budgets');
      const spending = page.getByRole('region', { name: 'Spent versus planned' });
      await spending.getByText('over budget', { exact: false }).waitFor();
      assert.match(await spending.innerText(), /Spent \$12\.25.*Planned \$10\.00.*\$2\.25 over budget/s);
      const budgetCurrency = page.getByLabel('Budget currency');
      await budgetCurrency.selectOption('GHS');
      await spending.getByText('No budget set.').waitFor();
      await budgetCurrency.selectOption('EUR');
      await spending.getByText('remaining', { exact: false }).waitFor();
      assert.doesNotMatch(await spending.innerText(), /No budget set/);
      await budgetCurrency.selectOption('USD');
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
      await checkPanel(page.getByRole('button', { name: /Review deposit matches/ }), 'Paystub: 2026-12-10', async panel => {
        await panel.getByText('Import or record the bank deposit, then check for new matches.').waitFor();
        await panel.getByText('How matching works', { exact: true }).click();
        await panel.getByText('It never adds a transaction', { exact: false }).waitFor();
      });

      await open('finance?view=insurance');
      await page.getByRole('button', { name: 'Add Policy' }).click();
      await page.getByRole('combobox', { name: 'Policy type', exact: true }).selectOption('life');
      await page.getByText('Leave blank if already counted in Accounts.').waitFor();
      await page.getByText('Which value?', { exact: true }).click();
      await page.getByText(/enter 10,000 in the policy currency/).waitFor();

      await open('immigration?view=dashboard');
      await page.getByText('1 of 2 complete').waitFor();
      const events = page.locator('.immigration-event-list');
      await events.getByText('Overdue', { exact: true }).waitFor();
      assert.deepEqual(await events.getByRole('link').allTextContents(), ['Send renewal', 'Case interview']);
      assert.equal(await page.getByText('Full fictional notes from the call.').count(), 0);
      await checkPanel(page.getByRole('button', { name: 'View case details' }), 'Immigration case details', async panel => {
        await panel.getByText('Full fictional notes from the call.').waitFor();
      });

      await open('personal');
      const reflection = page.getByLabel('Learning Themes', { exact: true });
      await reflection.fill('Keep this draft');
      await checkPanel(page.getByRole('button', { name: 'See an example' }), 'Example reflection', async panel => {
        await panel.getByText(/Fictional example/).waitFor();
      }, false);
      assert.equal(await reflection.inputValue(), 'Keep this draft');
      assert.deepEqual(writes, []);
      await page.close();
    }
    console.log('Result-first smoke passed at 320, 390 and 1280 px.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
