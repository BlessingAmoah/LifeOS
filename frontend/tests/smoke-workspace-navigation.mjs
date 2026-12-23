import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
        lastActivityAt: Date.now() },
      version: 0,
    })));
    const due = { id: 'overdue', title: 'Send paperwork', deadline_calendar_date: '2026-12-20', completed: false };
    const appointment = { id: 'visit', title: 'Synthetic appointment', appointment_date: '2026-12-24', status: 'scheduled' };
    const status = { id: 'status', case_type: 'Example', current_status: 'Active',
      start_date: '2026-01-01', end_date: '2026-12-28' };
    const paystub = { id: 'pay', pay_date: '2026-12-10', gross: '100.00', taxes: '20.00', net: '80.00', deductions: [],
      deposits: [{ suffix: '0123', amount: '80.00' }], matched_accounts: 1, linked_deposits: 0 };
    const task = { id: 'task', title: 'A task with a longer name to check wrapping', notes: '', completed_at: null };
    let overdue = true;
    let applications = [];
    let applicationDeleteAttempts = 0;
    let transactionRows = [];
    let linkedRefunds = [];
    const refundDeletes = [];
    let habitRows = [];
    const habitWrites = [];
    const todos = [
      { id: 'deadline', title: 'Send a form', notes: '', due_on: '2026-12-22', completed_at: null },
      { id: 'late', title: 'Return a book', notes: '', due_on: '2026-12-20', completed_at: null },
      { id: 'later', title: 'Book a trip', notes: '', due_on: '2026-12-23', completed_at: null },
      { id: 'done', title: 'Completed deadline', notes: '', due_on: '2026-12-21', completed_at: '2026-12-20T12:00:00Z' },
    ];
    const budgetWrites = [];
    const bulkWrites = [];
    const sheetWrites = [];
    const sheetReads = [];
    let monthlySheetActive = false;
    const sheetRows = [
      { period_start: '2026-01-01', entry_type: 'expense', category: 'Food', category_key: 'food', planned: '0.00', actual: '0.00' },
    ];
    let spreadsheetBudget;
    const taskWrites = [];
    const taskDeletes = [];
    const reads = new Set();
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, '');
      const options = Object.fromEntries(url.searchParams);
      if (request.method() === 'GET') reads.add(path);
      if (path === '/transactions' && options.view === 'export') return route.fulfill({ json: transactionRows });
      if (path === '/transactions/txn-2/refunds') {
        return route.fulfill({ json: { purchase: transactionRows[1], refunds: linkedRefunds, remaining_refundable: '65.00' } });
      }
      if (path === '/transactions/refund' && request.method() === 'DELETE') {
        refundDeletes.push(path);
        linkedRefunds = [];
        return route.fulfill({ status: 204 });
      }
      if (path === '/applications/app' && request.method() === 'DELETE') {
        if (++applicationDeleteAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Application could not be deleted.' } });
        applications = [];
        return route.fulfill({ status: 204 });
      }
      if (spreadsheetBudget && path === '/budgets/planner/bulk') {
        const { changes } = request.postDataJSON();
        bulkWrites.push({ ...options, changes });
        if (bulkWrites.length === 2) {
          spreadsheetBudget[1].planned = '77.00';
          return route.fulfill({ status: 409, json: { error: 'The budget changed after preview. Nothing was saved.' } });
        }
        for (const { entry_type, category, planned } of changes) {
          const category_key = category.toLowerCase();
          const current = spreadsheetBudget.find(row => row.entry_type === entry_type && row.category_key === category_key);
          if (current) current.planned = planned;
          else spreadsheetBudget.push({ entry_type, category, category_key, planned, period_start: options.date, actual: null });
        }
        return route.fulfill({ status: 204 });
      }
      if (path === '/budgets/planner' || path === '/budgets/planner/targets') {
        if (path === '/budgets/planner' && options.view === 'sheet') {
          sheetReads.push(options);
          return route.fulfill({ json: options.date === '2026-01-01' && options.currency === 'USD' ? sheetRows : [] });
        }
        if (monthlySheetActive && path === '/budgets/planner' && request.method() === 'PUT') {
          const change = request.postDataJSON();
          sheetWrites.push({ ...options, ...change });
          if (change.planned === '999') return route.fulfill({ status: 422, json: { error: 'Test sheet save failed' } });
          sheetRows[0].planned = change.planned;
          return route.fulfill({ status: 204 });
        }
        if (spreadsheetBudget && path === '/budgets/planner/targets') {
          assert.deepEqual(options, { period: 'monthly', date: '2026-11-30', currency: 'USD' });
          return route.fulfill({ json: [{ period_start: '2026-11-01', entry_type: 'expense', category: 'Category 01', planned: '83.00' }] });
        }
        if (spreadsheetBudget && path === '/budgets/planner') {
          if (request.method() === 'PUT') {
            const write = request.postDataJSON();
            if (write.planned === '999') return route.fulfill({ status: 422, json: { error: 'Test save failed' } });
            spreadsheetBudget.find(line => line.category === write.category).planned = write.planned;
            return route.fulfill({ status: 204 });
          }
          return route.fulfill({ json: spreadsheetBudget });
        }
        if (request.method() === 'PUT') {
          budgetWrites.push({ ...options, ...request.postDataJSON() });
          return route.fulfill({ status: 204 });
        }
        const saved = budgetWrites.filter(item => item.date === options.date && item.currency === options.currency
          && item.period === options.period).slice(-1)[0];
        if (path === '/budgets/planner' && ['quarterly', 'yearly'].includes(options.period)) {
          const line = { entry_type: 'expense', category: 'Food', category_key: 'food', records: [] };
          const year = options.date.slice(0, 4);
          return route.fulfill({ json: [
            { ...line, period_start: `${year}-10-01`, planned: '20.00', actual: '-1.02' },
            { ...line, period_start: `${year}-12-01`, planned: null, actual: '12.34', manual_actual: '12.34' },
          ] });
        }
        return route.fulfill({ json: saved && saved.planned !== null ? [{
          ...saved, category_key: saved.category.toLowerCase(), period_start: saved.date, actual: null,
        }] : [] });
      }
      const habitPath = path.match(/^\/habits\/([^/]+)$/);
      if (habitPath && request.method() === 'PUT') {
        habitWrites.push(['PUT', habitPath[1], request.postDataJSON()]);
        habitRows = habitRows.map(habit => habit.id === habitPath[1] ? { ...habit, ...request.postDataJSON() } : habit);
        return route.fulfill({ json: {} });
      }
      if (habitPath && request.method() === 'DELETE') {
        habitWrites.push(['DELETE', habitPath[1]]);
        habitRows = habitRows.filter(habit => habit.id !== habitPath[1]);
        return route.fulfill({ status: 204, body: '' });
      }
      if (path === '/planner-tasks' && options.period === 'todo') return route.fulfill({ json: todos });
      if (path === '/planner-tasks' && request.method() === 'POST') {
        const draft = request.postDataJSON();
        taskWrites.push(draft);
        if (draft.period === 'todo') {
          todos.push({ ...draft, id: 'new-todo', completed_at: null });
          return route.fulfill({ status: 201, body: '' });
        }
      }
      if (path === '/planner-tasks/late/completion') {
        todos.find(task => task.id === 'late').completed_at = new Date().toISOString();
        return route.fulfill({ status: 204 });
      }
      if (path === '/planner-tasks/new-todo' && request.method() === 'DELETE') {
        taskDeletes.push('new-todo');
        todos.splice(todos.findIndex(task => task.id === 'new-todo'), 1);
        return route.fulfill({ status: 204 });
      }
      const fixtures = {
        '/profiles': { preferred_name: 'Synthetic name '.repeat(8) },
        '/transactions': { rows: transactionRows, total: transactionRows.length, categories: [] },
        '/financial-dashboard': {
          period: { start_date: '2026-11-01', end_date: '2026-11-30' },
          overview: { income: 200, expenses: 75, savings: 0, net_cash_flow: 125, income_count: 1, expense_count: 1 },
          by_currency: [
            { currency: 'USD', income: 200, expenses: 75, savings: 125, net_cash_flow: 125, income_count: 1, expense_count: 1 },
            { currency: 'GHS', income: 300, expenses: 100, savings: 200, net_cash_flow: 200, income_count: 1, expense_count: 1 },
          ],
          recent_transactions: transactionRows,
        },
        '/financial-dashboard/cash-flow': [
          { month: '2026-11', income: 200, expenses: 75, net: 125 },
          { month: '2026-10', income: 125, expenses: 175, net: -50 },
        ],
        '/transactions/summary': { income: 0, expense: 0, net: 0, income_count: 0, expense_count: 0 },
        '/exchange-rates/reports': { source: 'Test rates', provider_configured: true },
        '/transactions-import/paystubs/years': [2026, 2025],
        '/transactions-import/paystubs': [paystub],
        '/planner-tasks': [task],
        '/deadlines-reminders': overdue ? [due] : [],
        '/immigration-appointments': [appointment],
        '/status-timeline': [status],
        '/career-profile': {},
        '/applications': applications,
        '/habits': habitRows,
      };
      await route.fulfill({ json: fixtures[path] ?? [] });
    });

    const open = path => page.goto(`${origin}/dashboard/${path}`);
    const historyYear = page.getByLabel('Year', { exact: true });
    const inFirstScreen = async locator => {
      await locator.waitFor();
      const box = await locator.boundingBox();
      const viewport = page.viewportSize();
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width + 1
        && box.y >= 0 && box.y + box.height <= viewport.height, `Expected first-screen content: ${locator} (${JSON.stringify(box)})`);
      return box;
    };

    await open('finance?view=transactions');
    await inFirstScreen(page.getByRole('button', { name: /New Transaction/ }));
    await inFirstScreen(page.getByRole('heading', { name: 'No transactions yet' }));
    const finance = page.getByRole('navigation', { name: 'Finance views' });
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/transactions') && searchParams.get('start_date') === '2025-01-01'
          && searchParams.get('end_date') === '2025-12-31';
      }),
      historyYear.selectOption('2025'),
    ]);
    assert.equal(new URL(page.url()).searchParams.get('year'), '2025');
    assert.equal(await finance.getByRole('button').count(), 1);
    await page.getByText('Filter transactions', { exact: true }).click();
    await page.getByLabel('Filter by transaction type').selectOption('expense');
    const allFinance = finance.getByText('All Finance views', { exact: true });
    await allFinance.focus();
    await page.keyboard.press('Enter');
    assert.equal(await finance.locator('details').getByRole('button').count(), 14);
    await finance.getByRole('button', { name: 'Payroll', exact: true }).focus();
    await page.keyboard.press('Escape');
    assert.ok(await allFinance.evaluate(element => element === document.activeElement));
    assert.equal(await finance.locator('details').getByRole('button').count(), 0);
    await allFinance.click();
    await finance.getByRole('button', { name: 'Payroll', exact: true }).click();
    await inFirstScreen(page.getByRole('button', { name: 'Preview paystub' }));
    assert.equal(await historyYear.count(), 0);
    assert.equal(await page.getByLabel('Pay year').inputValue(), '2026');
    await page.getByText('Bank accounts matched: 1 of 1 deposits').waitFor();
    await page.getByText('Transactions linked: 0 of 1').waitFor();
    const scopedReads = ['/transactions/summary', '/budgets', '/budgets/summary', '/savings-goals'];
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), [], 'Unrelated Finance requests should not run in Transactions or Payroll');
    await page.goBack();
    assert.equal(await historyYear.inputValue(), '2025');
    await page.getByText('Filter transactions · Active').click();
    assert.equal(await page.getByLabel('Filter by transaction type').inputValue(), 'expense');

    await open('finance?year=2025&view=dashboard');
    const scope = page.getByRole('button', { name: /Overview scope:/ });
    await scope.click();
    const scopeDialog = page.getByRole('dialog', { name: 'Overview scope' });
    const overviewMonth = page.getByLabel('Overview month');
    await overviewMonth.waitFor();
    assert.equal(await historyYear.count(), 0);
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/financial-dashboard') && searchParams.get('year') === '2026'
          && searchParams.get('month') === '10';
      }),
      overviewMonth.fill('2026-10'),
    ]);
    await page.getByRole('button', { name: 'Use current or latest active month' }).click();
    await page.waitForURL(url => !url.searchParams.has('year'));
    await scopeDialog.getByLabel('Overview currency').selectOption('GHS');
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/exchange-rates/reports') && searchParams.get('scope') === 'month';
      }),
      scopeDialog.getByLabel('Show USD estimates').check(),
    ]);
    await scopeDialog.getByLabel('Show USD estimates').uncheck();
    await page.keyboard.press('Escape');
    await scopeDialog.waitFor({ state: 'hidden' });
    assert.match(await scope.innerText(), /Nov 2026 · GHS/);
    assert.match(await page.getByLabel('Overview metrics').innerText(), /GHS 300\.00/);
    assert.ok(await scope.evaluate(button => button === document.activeElement));
    const periodHelp = page.getByRole('button', { name: 'About overview reporting period' });
    await periodHelp.focus();
    assert.match(await page.getByRole('tooltip').innerText(), /Based on recorded transactions/);
    await page.keyboard.press('Escape');
    await page.getByRole('tooltip').waitFor({ state: 'hidden' });

    await open('finance?view=budgets');
    const budgetTotals = page.getByLabel('Budget period totals');
    await inFirstScreen(budgetTotals);
    const month = await page.getByLabel('Budget month').inputValue();
    const currency = await page.getByRole('combobox', { name: /Budget currency/ }).inputValue();
    await page.getByRole('button', { name: 'Yearly', exact: true }).click();
    await Promise.all([
      page.waitForResponse(response => {
        const { pathname, searchParams } = new URL(response.url());
        return pathname.endsWith('/budgets/planner') && searchParams.get('period') === 'yearly'
          && searchParams.get('date') === '2025-01-01';
      }),
      page.getByLabel('Budget year').selectOption('2025'),
    ]);
    assert.equal(budgetWrites.length, 0);
    await page.getByRole('button', { name: 'Monthly', exact: true }).click();
    assert.equal(await page.getByLabel('Budget month').inputValue(), month);
    await page.getByRole('button', { name: '+ Plan income', exact: true }).click();
    await page.getByPlaceholder('Choose or type a category').fill('Salary');
    await page.getByLabel('Salary planned income', { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await page.getByText('Salary: plan saved.', { exact: true }).waitFor();
    assert.deepEqual(budgetWrites.map(({ period, date, currency }) => [period, date, currency]), [['monthly', `${month}-01`, currency]]);
    const salaryRow = page.getByRole('region', { name: 'Income plan' }).getByRole('listitem').filter({ hasText: 'Salary' });
    await salaryRow.getByText('No activity', { exact: false }).waitFor();
    assert.doesNotMatch(await salaryRow.innerText(), /below plan|above plan|over plan/);
    await page.getByRole('button', { name: '+ Plan income' }).click();
    await page.getByPlaceholder('Choose or type a category').fill('salary');
    await page.getByRole('button', { name: 'Edit Salary · $100.00' }).click();
    const salaryInput = page.getByRole('textbox', { name: 'Salary planned income', exact: true });
    assert.equal(await salaryInput.inputValue(), '100');
    await salaryInput.fill('0');
    await salaryRow.getByRole('button', { name: 'Save', exact: true }).click();
    await salaryRow.getByText('$0.00', { exact: false }).waitFor();
    const salaryActions = salaryRow.getByRole('button', { name: 'Actions for Salary income' });
    const salaryMenu = page.getByRole('dialog', { name: 'Salary · income actions' });
    const salaryAmount = salaryRow.getByRole('button', { name: 'Salary planned income: $0.00' });
    await salaryAmount.click();
    await salaryInput.fill('40');
    await page.keyboard.press('Escape');
    await salaryAmount.and(page.locator(':focus')).waitFor();
    await salaryActions.click();
    const removePlan = salaryMenu.getByRole('button', { name: 'Remove plan', exact: true });
    const confirmation = page.getByRole('alertdialog', { name: 'Remove the Salary plan for this month?' });
    await removePlan.click();
    await confirmation.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await removePlan.and(page.locator(':focus')).waitFor();
    assert.deepEqual(budgetWrites.map(item => item.planned), ['100', '0']);
    await removePlan.click();
    await confirmation.getByRole('button', { name: 'Remove plan', exact: true }).click();
    await page.getByText('Salary: plan cleared.').waitFor();
    assert.deepEqual(budgetWrites.map(item => item.planned), ['100', '0', null]);
    const foodRow = page.getByRole('region', { name: 'Expenses plan' }).getByRole('listitem').filter({ hasText: 'Food' });
    for (const [label, amount] of [['Quarterly', '90'], ['Yearly', '400']]) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.getByLabel('Budget year').selectOption('2026');
      await foodRow.getByRole('button', { name: /Food · expense actual.*\$11\.32/ }).waitFor();
      await foodRow.getByRole('button', { name: 'Food planned expense: Set amount' }).click();
      assert.equal(await page.getByRole('dialog').count(), 0);
      await page.getByRole('textbox', { name: 'Food planned expense', exact: true }).fill(amount);
      await foodRow.getByRole('button', { name: 'Save', exact: true }).click();
      await foodRow.getByRole('button', { name: `Food planned expense: $${amount}.00` }).waitFor();
    }
    assert.deepEqual(budgetWrites.slice(-2).map(({ period, date, planned }) => [period, date, planned]), [
      ['quarterly', '2026-10-01', '90'], ['yearly', '2026-01-01', '400'],
    ]);
    await page.getByText('Monthly breakdown', { exact: true }).click();
    await page.getByRole('group', { name: 'Rollup amounts' }).getByRole('button', { name: 'Planned' }).click();
    await page.getByLabel('Yearly budget categories').locator('summary').filter({ hasText: 'Food' }).getByText('$20.00').waitFor();
    await page.getByRole('button', { name: 'Quarterly', exact: true }).click();
    await foodRow.getByRole('button', { name: 'Food planned expense: $90.00' }).waitFor();
    await foodRow.getByRole('button', { name: /Food · expense actual.*\$11\.32/ }).click();
    const foodMenu = page.getByRole('dialog', { name: /Food · expense actual/ });
    await foodMenu.getByText('2026-12 · $12.34', { exact: true }).click();
    await foodMenu.getByText('Open the corresponding month to manage this manual actual.').waitFor();
    await foodMenu.getByRole('button', { name: 'Close details' }).click();
    spreadsheetBudget = Array.from({ length: 12 }, (_, i) => ({
      period_start: '2026-12-01', entry_type: 'expense', category: `Category ${String(i + 1).padStart(2, '0')}`,
      category_key: `category ${String(i + 1).padStart(2, '0')}`, planned: '100.00', actual: '75.00',
    }));
    await open('finance?view=budgets');
    const firstAmount = page.getByRole('button', { name: 'Category 01 planned expense: $100.00' });
    const firstBox = await inFirstScreen(firstAmount);
    console.log(`Budget Planner: first editable amount at y=${Math.round(firstBox.y)} with 12 categories`);
    const filter = page.getByRole('searchbox', { name: 'Search budget categories' });
    await filter.fill('Category 12');
    assert.equal(await page.getByRole('region', { name: 'Expenses plan' }).getByRole('listitem').count(), 1);
    await filter.clear();
    await page.getByRole('button', { name: 'Cards', exact: true }).click();
    const cardPositions = await page.locator('.budget-plan-row').evaluateAll(rows => rows.slice(0, 2).map(row => {
      const { x, y } = row.getBoundingClientRect();
      return { x, y };
    }));
    assert.ok(cardPositions[1].x > cardPositions[0].x && cardPositions[0].y === cardPositions[1].y);
    await page.setViewportSize({ width: 1280, height: 900 });
    await firstAmount.focus();
    await page.keyboard.press('Enter');
    for (let i = 1; i <= 5; i++) {
      const input = page.getByRole('textbox', { name: `Category 0${i} planned expense`, exact: true });
      await input.waitFor();
      assert.ok(await input.evaluate(node => node === document.activeElement));
      await page.keyboard.insertText(String(100 + i));
      await page.keyboard.press(i % 2 ? 'Enter' : 'Tab');
    }
    const sixth = page.getByRole('textbox', { name: 'Category 06 planned expense', exact: true });
    await sixth.waitFor();
    assert.deepEqual(spreadsheetBudget.slice(0, 6).map(row => row.planned), ['101', '102', '103', '104', '105', '100.00']);
    await page.keyboard.insertText('999');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText('Test save failed').waitFor();
    assert.equal(await sixth.inputValue(), '999');
    await sixth.fill('106');
    await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: 'Category 07 planned expense', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    const seventh = page.getByRole('button', { name: 'Category 07 planned expense: $100.00' });
    await seventh.and(page.locator(':focus')).waitFor();
    await page.setViewportSize({ width: 320, height: 844 });
    await page.getByText('Bulk plan tools', { exact: true }).click();
    const preview = page.getByRole('region', { name: 'Budget changes preview' });
    const saveTargets = page.getByRole('button', { name: 'Save previewed targets' });
    await page.getByRole('button', { name: 'Copy Previous Period' }).click();
    await preview.getByText('Replace target: $101.00 → $83.00').waitFor();
    assert.deepEqual(bulkWrites, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await saveTargets.click();
    await page.getByText('Saved 1 target.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Category 01 planned expense: $83.00' }).waitFor();
    const paste = page.getByLabel('Paste spreadsheet rows');
    const previewPaste = page.getByRole('button', { name: 'Preview paste' });
    await paste.fill('Expense\tCategory 02\t1.255');
    await previewPaste.click();
    await page.getByRole('alert').getByText(/Row 1:/).waitFor();
    assert.equal(bulkWrites.length, 1);
    await paste.fill('Type\tCategory\tPlanned\r\nExpense\tCategory 01\t\r\nExpense\tCategory 02\t0\r\nIncome\tBonus\t20.50');
    await previewPaste.click();
    await preview.getByText('New target: Not planned → $20.50').waitFor();
    await preview.getByText('Replace target: $102.00 → $0.00').waitFor();
    assert.equal(await preview.getByText('Category 01', { exact: false }).count(), 0);
    await saveTargets.click();
    await page.getByRole('alert').getByText(/The budget changed after preview/).waitFor();
    assert.equal(await saveTargets.count(), 0);
    await previewPaste.click();
    await preview.getByText('Replace target: $77.00 → $0.00').waitFor();
    await saveTargets.click();
    await page.getByText('Saved 2 targets.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Category 02 planned expense: $0.00' }).waitFor();
    assert.equal(spreadsheetBudget[1].actual, '75.00');
    assert.deepEqual(bulkWrites.map(({ date, period, currency, changes }) => [date, period, currency, changes.length]),
      [['2026-12-01', 'monthly', 'USD', 1], ['2026-12-01', 'monthly', 'USD', 2], ['2026-12-01', 'monthly', 'USD', 2]]);
    spreadsheetBudget = undefined;
    const openSheet = page.getByRole('button', { name: 'Monthly Sheet', exact: true });
    assert.equal(await openSheet.isVisible(), false);
    assert.deepEqual(sheetReads, []);
    await page.setViewportSize({ width: 1280, height: 900 });
    monthlySheetActive = true;
    await openSheet.click();
    const sheetTable = page.getByRole('table', { name: '2026 monthly budget amounts in USD' });
    await sheetTable.waitFor();
    assert.deepEqual(await sheetTable.getByRole('columnheader').allTextContents(),
      ['Category', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const sheetFood = sheetTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Food', exact: true }) });
    await sheetFood.getByRole('cell').nth(0).getByText('Actual: $0.00', { exact: true }).waitFor();
    await sheetFood.getByRole('cell').nth(1).getByText('No activity', { exact: true }).waitFor();
    await sheetFood.getByRole('button', { name: 'Food expense, Feb 2026, planned: Not planned' }).waitFor();
    await sheetFood.getByRole('button', { name: 'Food expense, Jan 2026, planned: $0.00' }).click();
    const jan = sheetFood.getByRole('textbox', { name: 'Food expense, Jan 2026, planned amount' });
    await jan.fill('999');
    await jan.press('Enter');
    await sheetFood.getByRole('alert').getByText('Test sheet save failed').waitFor();
    assert.equal(await jan.inputValue(), '999');
    await page.getByLabel('Sheet year').selectOption('2025');
    await page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await page.getByLabel('Sheet year').inputValue(), '2026');
    await jan.fill('42.50');
    await jan.press('Tab');
    const feb = sheetFood.getByRole('textbox', { name: 'Food expense, Feb 2026, planned amount' });
    await feb.and(page.locator(':focus')).waitFor();
    await feb.fill('10');
    await feb.press('Escape');
    await sheetFood.getByRole('button', { name: 'Food expense, Feb 2026, planned: Not planned' }).and(page.locator(':focus')).waitFor();
    assert.deepEqual(sheetWrites.map(({ period, currency, date, planned }) => [period, currency, date, planned]), [
      ['monthly', 'USD', '2026-01-01', '999'], ['monthly', 'USD', '2026-01-01', '42.50'],
    ]);
    await page.getByRole('button', { name: 'Single-period planner' }).click();
    monthlySheetActive = false;
    await page.setViewportSize({ width: 390, height: 844 });
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), [], 'The planner should not load unrelated reports or recurring limits');
    await open('finance?view=budgets&budget=limits');
    await page.getByRole('heading', { name: 'No budgets yet' }).waitFor();
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), ['/budgets', '/budgets/summary']);
    await open('finance?view=summary');
    await page.getByRole('heading', { name: 'Total Income' }).waitFor();
    await open('finance?view=goals');
    await page.getByRole('heading', { name: 'No savings goals' }).waitFor();
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), scopedReads);

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [path, selector] of [['employment', '.career-dashboard > .dashboard-section'], ['identity', '.identity-grid > section']]) {
        await open(path);
        const cards = page.locator(selector);
        await cards.last().waitFor();
        const boxes = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.equal(boxes.length, 6);
        assert.equal(boxes.filter(box => box.top === boxes[0].top).length, width === 1280 ? 3 : 2, `${path} at ${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} overflow at ${width}`);
        if (path === 'employment') {
          await page.getByRole('button', { name: 'Set Current Role' }).click();
          await inFirstScreen(page.getByRole('textbox', { name: 'Role title' }));
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        } else {
          await page.getByRole('button', { name: 'Add value' }).click();
          await inFirstScreen(page.getByRole('textbox', { name: 'Name', exact: true }));
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
      }
      await open('finance?view=budgets');
      for (const name of ['+ Plan income', '+ Plan expense']) await inFirstScreen(page.getByRole('button', { name, exact: true }));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await open('tasks?view=daily');
    await inFirstScreen(page.getByRole('checkbox', { name: /Complete A task/ }));
    await page.setViewportSize({ width: 320, height: 844 });
    const date = await inFirstScreen(page.getByLabel('Go to date'));
    for (const label of ['Previous day', 'Next day']) {
      const arrow = await inFirstScreen(page.getByRole('button', { name: label }));
      assert.ok(Math.abs(arrow.y - date.y) < 3, 'Date and both arrows should be in one row.');
    }
    const title = page.getByLabel('New task', { exact: true });
    await inFirstScreen(title);
    await title.focus();
    await page.setViewportSize({ width: 320, height: 510 });
    await title.fill('Quick-add fixture');
    await page.getByText('Add notes', { exact: true }).click();
    await page.getByLabel('Notes (optional)', { exact: true }).fill('Keep this note.');
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByText('Added.', { exact: true }).waitFor();
    assert.deepEqual(taskWrites, [{ period: 'daily', date: '2026-12-21', title: 'Quick-add fixture', notes: 'Keep this note.' }]);
    await page.setViewportSize({ width: 390, height: 844 });

    await open('immigration?view=dashboard');
    const overdueLink = page.getByRole('link', { name: due.title });
    const appointmentLink = page.getByRole('link', { name: appointment.title });
    assert.ok((await inFirstScreen(overdueLink)).y < (await appointmentLink.boundingBox()).y);
    await overdueLink.click();
    await page.locator('[data-highlighted="true"]').getByRole('heading', { name: due.title }).waitFor();
    await page.goBack();
    await appointmentLink.click();
    await page.locator('[data-highlighted="true"]').getByRole('heading', { name: appointment.title }).waitFor();
    overdue = false;
    await open('immigration?view=dashboard');
    await page.getByText('No overdue manual deadlines.', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Example status expires', exact: true }).click();
    await page.locator('[data-highlighted="true"]').waitFor();
    await page.getByText('All Immigration views', { exact: true }).click();
    await page.getByRole('button', { name: 'Document Checklist', exact: true }).click();
    await page.getByRole('link', { name: 'Open uploaded files' }).click();
    await page.waitForURL('**/dashboard/immigration?view=uploads');

    await open('employment?year=2025');
    const employmentMenu = page.getByText('All Employment views', { exact: true });
    await employmentMenu.click();
    await page.getByRole('button', { name: 'Skills Roadmap', exact: true }).click();
    await page.getByRole('button', { name: /Add Skill/ }).first().waitFor();
    assert.equal(await historyYear.count(), 0);
    await employmentMenu.click();
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await page.getByRole('button', { name: /New Goal/ }).waitFor();
    assert.equal(await historyYear.count(), 0);
    await employmentMenu.click();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    assert.equal(await historyYear.count(), 0);
    await employmentMenu.click();
    await page.getByRole('group', { name: 'Job Search' }).getByRole('button', { name: 'Applications', exact: true }).click();
    assert.equal(await historyYear.inputValue(), '2025');
    await open('employment');
    await inFirstScreen(page.getByRole('button', { name: 'Set career focus' }));
    await page.getByRole('button', { name: 'Add application', exact: true }).click();
    await page.getByRole('heading', { name: /Add Application/i }).waitFor();
    applications = [{ id: 'app', company: 'Example company', role: 'Example engineer', stage: 'applied', application_date: '2026-12-01' }];
    await open('employment');
    await page.getByRole('link', { name: 'Open application' }).click();
    const application = page.getByRole('heading', { name: 'Example company - Example engineer' });
    await application.waitFor();
    assert.ok(await application.evaluate(element => element === document.activeElement));
    await page.goBack();
    await page.getByRole('link', { name: 'Open application' }).waitFor();
    await page.getByRole('link', { name: 'Open application' }).click();
    const deleteApplication = page.getByRole('button', { name: 'Delete application: Example engineer at Example company', exact: true });
    const deletePrompt = page.getByRole('alertdialog', { name: 'Delete application "Example engineer at Example company"?' });
    await deleteApplication.click();
    await deletePrompt.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await deleteApplication.and(page.locator(':focus')).waitFor();
    assert.equal(applicationDeleteAttempts, 0);
    await deleteApplication.click();
    await deletePrompt.getByRole('button', { name: 'Delete application', exact: true }).click();
    await page.getByRole('alert').getByText('Application could not be deleted.', { exact: true }).waitFor();
    await application.waitFor();
    await deleteApplication.click();
    await deletePrompt.getByRole('button', { name: 'Delete application', exact: true }).click();
    await page.getByRole('status').getByText('Application deleted.', { exact: true }).waitFor();
    await application.waitFor({ state: 'detached' });
    assert.equal(applicationDeleteAttempts, 2);

    await page.setViewportSize({ width: 320, height: 844 });
    await open('finance?view=transactions');
    await inFirstScreen(page.getByRole('button', { name: /New Transaction/ }));
    await inFirstScreen(finance.getByText('All Finance views', { exact: true }));

    await page.setViewportSize({ width: 1280, height: 844 });
    await open('finance?view=transactions');
    await page.getByRole('heading', { name: 'Finance', exact: true }).waitFor();
    assert.equal(await finance.getByRole('button').count(), 1);
    await allFinance.click();
    assert.equal(await finance.locator('details').getByRole('button').count(), 14);
    transactionRows = [
      { id: 'txn-1', transaction_date: '2026-11-30', category: 'Salary', description: 'Example transfer description '.repeat(3), amount: '200.00', type: 'income', currency: 'USD' },
      { id: 'txn-2', transaction_date: '2026-11-29', category: 'Groceries', description: 'Example grocery payment', amount: '75.00', type: 'expense', currency: 'USD' },
    ];
    const pdfModule = /\/assets\/jspdf\.es[^/]*\.js$/;
    await page.route(pdfModule, route => route.abort());
    await open('finance?view=transactions');
    await page.getByText('More actions', { exact: true }).click();
    await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
    await page.getByRole('alert').getByText(/^Export failed:/).waitFor();
    await page.unroute(pdfModule);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [view, selector] of [
        ['dashboard', '.transactions-list .finance-record-trigger'],
        ['transactions', '.transactions-list .finance-record-trigger'],
        ['cashflow', '.monthly-comparison section'],
      ]) {
        await open(`finance?view=${view}`);
        const cards = page.locator(selector);
        await cards.nth(1).waitFor();
        const [first, second] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
        assert.ok(first && second && first.y === second.y && first.x + first.width <= second.x,
          `${view} should put the first two cards side by side at ${width}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${view} should not overflow at ${width}px`);
        if (view === 'transactions') {
          await cards.nth(1).click();
          await page.getByRole('dialog').getByRole('button', { name: 'Edit', exact: true }).waitFor();
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    transactionRows[1].has_refunds = true;
    linkedRefunds = [{ ...transactionRows[1], id: 'refund', amount: '10.00', refund_of_id: 'txn-2' }];
    await open('finance?view=transactions');
    await page.getByRole('button', { name: /Example grocery payment/ }).click();
    const purchaseDetails = page.getByRole('dialog', { name: 'Example grocery payment' });
    await purchaseDetails.getByRole('button', { name: 'View refunds', exact: true }).click();
    const removeRefund = page.getByRole('button', { name: 'Remove refund', exact: true });
    const refundConfirmation = page.getByRole('alertdialog', { name: /Remove refund of/ });
    await removeRefund.click();
    await refundConfirmation.getByText('The original purchase will remain.').waitFor();
    await refundConfirmation.getByRole('button', { name: 'Cancel' }).click();
    assert.deepEqual(refundDeletes, []);
    await removeRefund.click();
    await refundConfirmation.getByRole('button', { name: 'Remove refund', exact: true }).click();
    await page.getByRole('status').getByText('Refund removed.', { exact: true }).waitFor();
    await removeRefund.waitFor({ state: 'detached' });
    await page.getByText(/Example grocery payment ·/).waitFor();
    assert.deepEqual(refundDeletes, ['/transactions/refund']);
    await page.clock.setFixedTime(new Date('2026-12-21T00:00:00Z'));
    await open('tasks');
    await page.getByRole('link', { name: 'Send a form' }).click();
    const dueSoon = page.getByRole('region', { name: 'Due in the next 48 hours (1)' });
    await dueSoon.getByRole('checkbox', { name: 'Complete Send a form' }).waitFor();
    assert.equal(await dueSoon.getByRole('checkbox').count(), 1);
    await page.getByRole('region', { name: 'Other open to-dos (1)' }).getByText('Book a trip').waitFor();
    await page.getByLabel('New task').fill('Buy light bulbs');
    await page.getByLabel('Due date (optional)').fill('2026-12-21');
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByRole('region', { name: 'Due in the next 48 hours (2)' }).getByText('Buy light bulbs').waitFor();
    await page.getByRole('button', { name: 'Overdue (1)', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Complete Return a book' }).click();
    await page.getByText('No overdue to-dos.').waitFor();
    await page.getByRole('button', { name: 'To-do', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Buy light bulbs', exact: true }).click();
    const taskEdit = page.getByRole('form', { name: 'Edit task' }).getByLabel('Task name');
    await taskEdit.fill('Unsaved task title');
    const removeTask = page.getByRole('button', { name: 'Delete Buy light bulbs', exact: true });
    const taskConfirmation = page.getByRole('alertdialog', { name: 'Delete "Buy light bulbs"?' });
    await removeTask.click();
    await taskConfirmation.getByText(/unsaved task edits will also be discarded/).waitFor();
    await taskConfirmation.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await taskEdit.inputValue(), 'Unsaved task title');
    assert.deepEqual(taskDeletes, []);
    await removeTask.click();
    await taskConfirmation.getByRole('button', { name: 'Delete task' }).click();
    await page.getByText('Task deleted.', { exact: true }).waitFor();
    await removeTask.waitFor({ state: 'detached' });
    assert.deepEqual(taskDeletes, ['new-todo']);
    habitRows = [{ id: 'h1', name: 'Daily Devotion', frequency: 'daily', status: 'active' }];
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await open('habits?view=today');
      const card = page.getByRole('list').filter({ hasText: 'Daily Devotion' }).getByRole('listitem').first();
      await card.getByRole('button', { name: 'Mark Daily Devotion done' }).waitFor();
      const box = await card.boundingBox();
      assert.ok(box.width <= width * 0.5, `A single habit should be a compact card at ${width}px, not ${Math.round(box.width)}px wide`);
    }
    habitRows = [...habitRows, { id: 'h2', name: 'Evening walk', frequency: 'daily', status: 'active' }];
    await page.setViewportSize({ width: 390, height: 844 });
    await open('habits?view=today');
    const habitCards = page.getByRole('list').filter({ hasText: 'Evening walk' }).getByRole('listitem');
    await habitCards.nth(1).waitFor();
    const [firstHabit, secondHabit] = await Promise.all([habitCards.first().boundingBox(), habitCards.nth(1).boundingBox()]);
    assert.ok(firstHabit.y === secondHabit.y && firstHabit.x + firstHabit.width <= secondHabit.x, 'Habits sit side by side on phones');
    const logs = entries => entries.map(([date, status]) => ({ date, status }));
    habitRows = [
      { id: 'h1', name: 'Daily Devotion', frequency: 'daily', calendarDataWithStatus: logs([['2026-12-21', 'completed']]) },
      { id: 'h2', name: 'Evening walk', frequency: 'daily', calendarDataWithStatus: [] },
      { id: 'h3', name: 'Call parents', frequency: 'weekly', calendarDataWithStatus: logs([['2026-12-18', 'completed']]) },
      { id: 'h4', name: 'Budget review', frequency: 'monthly', calendarDataWithStatus: logs([['2026-12-05', 'completed']]) },
      { id: 'h5', name: 'Retreat', frequency: 'yearly', calendarDataWithStatus: [] },
    ];
    await open('habits?view=today');
    const section = name => page.getByRole('region', { name, exact: true });
    await section('Daily').getByText('1 of 2 done today').waitFor();
    await section('Weekly').getByText('Not done today').waitFor();
    await section('Monthly').getByText('Done this month · Dec 5').waitFor();
    await section('Yearly').getByText('0 of 1 done this year').waitFor();
    await section('Quarterly').getByText('No quarterly habits yet.').waitFor();
    await section('Quarterly').getByRole('button', { name: '+ Add quarterly habit' }).click();
    assert.equal(await page.getByRole('form', { name: 'New habit' }).getByLabel('Frequency *').inputValue(), 'quarterly');
    await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    assert.equal(await section('Monthly').getByRole('button', { name: 'Mark Budget review done' }).count(), 0);
    await page.getByText('3 habits still to check in').waitFor();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const wrapped = await page.locator('.daily-row-actions button').evaluateAll(buttons => buttons
        .filter(button => button.getBoundingClientRect().height > 48 || button.scrollWidth > button.clientWidth)
        .map(button => button.getAttribute('aria-label')));
      assert.deepEqual(wrapped, [], `Habit card actions should stay on one line at ${width}px`);
      const narrow = await page.locator('.daily-row-actions button').evaluateAll(buttons => buttons
        .filter(button => button.getBoundingClientRect().width < Math.min(44, button.parentElement.getBoundingClientRect().width / 2 - 8))
        .map(button => button.getAttribute('aria-label')));
      assert.deepEqual(narrow, [], `Edit and Delete should each be a 44 px target at ${width}px`);
    }
    await page.getByRole('button', { name: 'Edit Evening walk' }).click();
    const habitForm = page.getByRole('form', { name: 'Edit Evening walk' });
    assert.equal(await habitForm.getByPlaceholder('Or type custom habit name').inputValue(), 'Evening walk');
    await habitForm.getByLabel('Frequency *').selectOption('weekly');
    await habitForm.getByLabel('Start date (optional)').fill('2026-12-21');
    await habitForm.getByRole('button', { name: 'Save changes' }).click();
    await section('Weekly').getByText('Evening walk').waitFor();
    assert.deepEqual(habitWrites.at(-1).slice(0, 2), ['PUT', 'h2']);
    assert.equal(habitWrites.at(-1)[2].frequency, 'weekly');
    assert.equal(habitWrites.at(-1)[2].scheduled_on, '2026-12-21');
    assert.equal(habitWrites.at(-1)[2].recurring, true);
    await page.getByRole('button', { name: 'Delete Call parents' }).click();
    await page.getByRole('group', { name: 'Delete Call parents' }).getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('status').getByText('Deleted Call parents.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Edit Call parents' }).count(), 0);
    await page.getByRole('button', { name: 'New Habit' }).click();
    assert.equal(await page.locator('.predefined-habits-select option', { hasText: 'Morning Devotion' }).count(), 1);
    console.log('Workspaces verified: navigation, responsive Finance grids, habit sections and editing, and to-do deadlines.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
