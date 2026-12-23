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
        lastActivityAt: Number(sessionStorage.getItem('fixture-activity') ?? Date.now()) },
      version: 0,
    })));
    const due = { id: 'overdue', title: 'Send paperwork', deadline_calendar_date: '2026-12-20', completed: false };
    const appointment = { id: 'visit', title: 'Synthetic appointment', appointment_date: '2026-12-24', status: 'scheduled' };
    const status = { id: 'status', case_type: 'Example', current_status: 'Active',
      start_date: '2026-01-01', end_date: '2026-12-28' };
    const paystub = { id: 'pay', pay_date: '2026-12-10', gross: '100.00', taxes: '20.00', net: '80.00', deductions: [],
      deposits: [{ suffix: '0123', amount: '80.00' }], matched_accounts: 1, linked_deposits: 0 };
    const task = { id: 'task', title: 'A task with a longer name to check wrapping', notes: 'Bring the form', completed_at: null };
    let overdue = true;
    let applications = [];
    let careerProfile = {};
    let roles = [];
    let skillsGate;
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
      if (path === '/skills' && skillsGate) await skillsGate;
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
      const habitLogPath = path.match(/^\/habits\/([^/]+)\/logs$/);
      if (habitLogPath && request.method() === 'POST') {
        const { completed_on, status } = request.postDataJSON();
        habitRows = habitRows.map(habit => habit.id === habitLogPath[1] ? {
          ...habit, calendarDataWithStatus: [...(habit.calendarDataWithStatus ?? []).filter(log => log.date !== completed_on),
            { date: completed_on, status }],
        } : habit);
        return route.fulfill({ json: {} });
      }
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
        '/transactions-import/paystubs/preview': {
          ...paystub, deposit_accounts: [{ account_match_count: 1, matched_account: 'Checking' }],
        },
        '/planner-tasks': [task],
        '/deadlines-reminders': overdue ? [due] : [],
        '/immigration-appointments': [appointment],
        '/status-timeline': [status],
        '/career-profile': careerProfile,
        '/roles': roles,
        '/applications': applications,
        '/habits': options.identity_link ? habitRows.filter(habit => habit.identity_link === options.identity_link) : habitRows,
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
    const checkViewDisclosure = async (label, shortcut) => {
      const summary = page.getByText(label, { exact: true });
      const target = await inFirstScreen(summary);
      const pill = await inFirstScreen(page.getByRole('button', { name: shortcut, exact: true }));
      assert.ok(target.width >= 44 && target.height >= 44, `${label} needs a 44 px target`);
      assert.ok(target.y - (pill.y + pill.height) >= 8, `${label} needs 8 px clearance from its shortcut`);
      return summary;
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
    const allFinance = await checkViewDisclosure('All Finance views', 'Financial Review');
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
    const payroll = page.getByRole('region', { name: 'Paystub import' });
    const payrollHelp = payroll.getByRole('button', { name: 'About what is saved from a paystub' });
    const paystubFile = payroll.getByLabel('USD paystub PDF');
    const previewPaystub = payroll.getByRole('button', { name: 'Preview paystub', exact: true });
    assert.equal(await paystubFile.getAttribute('accept'), '.pdf,application/pdf');
    assert.ok(await previewPaystub.isDisabled());
    await payroll.getByText('No transactions are created.', { exact: true }).waitFor();
    const payrollDetails = payroll.getByText(/^The PDF is not saved/);
    await payrollDetails.waitFor({ state: 'hidden' });
    await payrollHelp.click();
    await payroll.getByRole('tooltip').getByText(/masked deposit endings/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await payrollHelp.press('Escape');
    await payrollDetails.waitFor({ state: 'hidden' });
    await paystubFile.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a PDF') });
    await payroll.getByRole('alert').getByText('Choose or drop one USD paystub PDF.').waitFor();
    assert.ok(await previewPaystub.isDisabled());
    const droppedPaystub = await page.evaluateHandle(() => {
      const eventData = new DataTransfer();
      eventData.items.add(new File(['%PDF-1.4 fixture'], 'example-paystub.pdf', { type: 'application/pdf' }));
      return eventData;
    });
    await payroll.getByText('Choose paystub PDF', { exact: true }).dispatchEvent('drop', { dataTransfer: droppedPaystub });
    await droppedPaystub.dispose();
    await payroll.getByRole('status').getByText('example-paystub.pdf', { exact: true }).waitFor();
    assert.ok(await previewPaystub.isEnabled());
    await previewPaystub.click();
    await payroll.getByRole('region', { name: 'Paystub preview' }).getByText('Pay date: 2026-12-10').waitFor();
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

    const metrics = page.getByLabel('Overview metrics');
    for (const [label, amount, explanation] of [
      ['Income', 'GHS 300.00', /recorded income for the selected period and currency/],
      ['Expenses', 'GHS 100.00', /recorded expenses after refunds for the selected period and currency/],
    ]) {
      await metrics.getByText(amount, { exact: true }).waitFor();
      const helpText = metrics.getByText(explanation);
      await helpText.waitFor({ state: 'hidden' });
      const help = metrics.getByRole('button', { name: `About ${label}`, exact: true });
      await help.press('Enter');
      await metrics.getByRole('tooltip').getByText(explanation).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await help.press('Escape');
      await helpText.waitFor({ state: 'hidden' });
    }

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
    await page.getByRole('heading', { name: 'Existing budget limits (USD)', exact: true }).waitFor();
    const limitsHelp = page.getByRole('button', { name: 'About recurring budget limits' });
    const limitsRules = page.getByText(/^Weekly limits reset on Mondays/);
    await limitsRules.waitFor({ state: 'hidden' });
    await limitsHelp.focus();
    await page.getByRole('tooltip').getByText(/Only USD expenses count toward limits/).waitFor();
    await limitsHelp.press('Escape');
    await limitsRules.waitFor({ state: 'hidden' });
    await open('finance?view=budgets&budget=cashflow');
    const cashFlowHelp = page.getByRole('button', { name: 'About cash flow calculations' });
    const cashFlowRules = page.getByText(/^Income minus expenses gives net cash flow/);
    await cashFlowHelp.waitFor();
    await cashFlowRules.waitFor({ state: 'hidden' });
    await cashFlowHelp.click();
    await page.getByRole('tooltip').getByText(/averages skip blank amounts but count recorded zeros/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await open('finance?view=summary');
    await page.getByRole('heading', { name: 'Total Income' }).waitFor();
    await page.getByText('All dates · All categories · USD income and expenses', { exact: true }).waitFor();
    const summaryHelp = page.getByRole('button', { name: 'About Financial Summary scope' });
    const scopeRules = page.getByText('Transfers and non-USD transactions are excluded. No currency conversion is applied.', { exact: true });
    await scopeRules.waitFor({ state: 'hidden' });
    await summaryHelp.focus();
    await page.getByRole('tooltip').getByText(/No currency conversion/).waitFor();
    await summaryHelp.press('Escape');
    await scopeRules.waitFor({ state: 'hidden' });
    await historyYear.selectOption('2025');
    await page.getByText('2025 · All categories · USD income and expenses', { exact: true }).waitFor();
    await open('finance?view=cashflow&year=2025');
    await page.getByText('2025 · Monthly · USD income and expenses', { exact: true }).waitFor();
    await scopeRules.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'About Cash Flow scope' }).click();
    await page.getByRole('tooltip').getByText(/Transfers and non-USD transactions/).waitFor();
    await page.getByRole('heading', { name: 'Cash Flow Overview' }).click();
    await scopeRules.waitFor({ state: 'hidden' });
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
        assert.equal(boxes.length, path === 'identity' ? 5 : 6);
        assert.equal(boxes.filter(box => box.top === boxes[0].top).length, width === 1280 ? 3 : 2, `${path} at ${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} overflow at ${width}`);
        if (path === 'employment') {
          await page.getByRole('button', { name: 'Set Current Role' }).click();
          await inFirstScreen(page.getByRole('textbox', { name: 'Role title' }));
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        } else {
          await inFirstScreen(page.getByRole('region', { name: 'Identity statement & records' })
            .getByRole('button', { name: 'Add new record', exact: true }));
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
    const taskViews = page.getByRole('navigation', { name: 'Task views' });
    const todayTab = taskViews.getByRole('button', { name: 'Today', exact: true });
    const plans = taskViews.locator('summary');
    const top = await inFirstScreen(todayTab);
    let previous = top;
    for (const control of [taskViews.getByRole('button', { name: 'To-do', exact: true }),
      taskViews.getByRole('button', { name: /Overdue/ }), plans]) {
      const box = await inFirstScreen(control);
      assert.equal(box.y, top.y, `${control} should stay in the primary row`);
      assert.ok(box.height >= 44, `${control}: ${box.height}px`);
      assert.ok(box.x - (previous.x + previous.width) >= 8, `${control} needs 8 px clearance`);
      previous = box;
    }
    for (const label of ['Add notes', 'Notes']) {
      assert.ok((await inFirstScreen(page.locator('summary').getByText(label, { exact: true }))).height >= 44);
    }
    await plans.press('Enter');
    assert.deepEqual(await taskViews.locator('details button').allTextContents(), ['Weekly', 'Monthly', 'Quarterly', 'Yearly', 'Resolutions']);
    await taskViews.getByRole('button', { name: 'Weekly' }).press('Escape');
    assert.ok(await plans.evaluate(element => element === document.activeElement));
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
    await page.getByRole('button', { name: 'Previous day' }).click();
    await page.waitForURL(url => url.searchParams.get('date') === '2026-12-20');
    const pastActions = page.getByRole('button', { name: `Actions for ${task.title}`, exact: true });
    await pastActions.click();
    await page.getByRole('button', { name: `Move ${task.title} to today`, exact: true }).waitFor();
    await page.getByRole('button', { name: `Move ${task.title}`, exact: true }).click();
    await page.getByRole('form', { name: 'Move task' }).getByLabel('Destination plan').waitFor();
    await page.getByRole('form', { name: 'Move task' }).getByRole('button', { name: 'Cancel' }).click();
    await todayTab.click();
    await page.waitForURL(url => !url.searchParams.has('date'));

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
    const immigrationMenu = await checkViewDisclosure('All Immigration views', 'Deadlines');
    await immigrationMenu.click();
    await page.getByRole('button', { name: 'Document Checklist', exact: true }).click();
    await page.getByRole('link', { name: 'Open uploaded files' }).click();
    await page.waitForURL('**/dashboard/immigration?view=uploads');

    await open('employment?year=2025');
    const employmentMenu = await checkViewDisclosure('All Employment views', 'Applications');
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
    careerProfile = { current_theme: 'Interview readiness', current_focus: 'Practice examples' };
    roles = [{ id: 'role', title: 'Engineer', company: 'Current company', role_type: 'current' }];
    let releaseSkills;
    skillsGate = new Promise(resolve => { releaseSkills = resolve; });
    try {
      await open('employment');
      await page.getByText('Loading skills…', { exact: true }).waitFor();
      const focus = page.getByRole('region', { name: 'Career Focus' });
      await inFirstScreen(focus.getByText('Interview readiness', { exact: true }));
      await page.getByText('at Current company', { exact: false }).filter({ visible: true }).waitFor();
      await focus.getByRole('button', { name: 'Edit career focus' }).click();
      assert.equal(await focus.getByLabel('Current Focus', { exact: true }).inputValue(), 'Practice examples');
      await focus.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(await page.getByRole('region', { name: 'Application follow-up' })
        .locator('time[datetime="2026-12-01"]').textContent(), 'Dec 1');
      await page.setViewportSize({ width: 320, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.setViewportSize({ width: 390, height: 844 });
    } finally {
      releaseSkills();
      skillsGate = undefined;
    }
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
    const groceryCard = page.getByRole('button', { name: /Example grocery payment.*expense.*Nov 29/s });
    await groceryCard.getByText('Nov 29 · Groceries', { exact: true }).waitFor();
    await groceryCard.click();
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
    await page.getByRole('region', { name: 'Other open to-dos (1)' }).getByText('Book a trip', { exact: true }).waitFor();
    await page.getByLabel('New task').fill('Buy light bulbs');
    await page.getByLabel('Due date (optional)').fill('2026-12-21');
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByRole('region', { name: 'Due in the next 48 hours (2)' }).getByText('Buy light bulbs', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Overdue (1)', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Complete Return a book' }).click();
    await page.getByText('No overdue to-dos.').waitFor();
    await page.getByRole('button', { name: 'To-do', exact: true }).click();
    assert.ok((await page.getByText('Completed (2)', { exact: true }).boundingBox()).height >= 44);
    const bulbActions = page.getByRole('button', { name: 'Actions for Buy light bulbs', exact: true });
    await bulbActions.click();
    await page.getByRole('button', { name: 'Edit Buy light bulbs', exact: true }).click();
    const taskEdit = page.getByRole('form', { name: 'Edit task' }).getByLabel('Task name');
    await taskEdit.fill('Unsaved task title');
    const removeTask = page.getByRole('button', { name: 'Delete Buy light bulbs', exact: true });
    const taskConfirmation = page.getByRole('alertdialog', { name: 'Delete "Buy light bulbs"?' });
    await bulbActions.click();
    await removeTask.click();
    await taskConfirmation.getByText(/unsaved task edits will also be discarded/).waitFor();
    await taskConfirmation.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await taskEdit.inputValue(), 'Unsaved task title');
    assert.deepEqual(taskDeletes, []);
    await removeTask.click();
    await taskConfirmation.getByRole('button', { name: 'Delete task' }).click();
    await page.getByText('Task deleted.', { exact: true }).waitFor();
    await bulbActions.waitFor({ state: 'detached' });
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

    habitRows = [
      { id: 'walk', name: 'Walk outside', identity_link: 'Health', frequency: 'daily',
        calendarDataWithStatus: logs([['2025-12-30', 'completed'], ['2026-12-19', 'partial'],
          ['2026-12-20', 'completed'], ['2026-12-21', 'completed']]) },
      { id: 'review', name: 'Weekly review', identity_link: 'Growth', frequency: 'weekly',
        calendarDataWithStatus: logs([['2026-12-18', 'completed']]) },
    ];
    await page.setViewportSize({ width: 320, height: 844 });
    await open('habits?view=list');
    const strip = page.getByRole('list', { name: 'Seven-day check-ins for Walk outside' });
    await strip.getByRole('listitem', { name: 'December 19, 2026: partially complete' }).waitFor();
    assert.equal(await strip.getByRole('listitem').count(), 7);
    await page.getByText('Streak: 2 check-ins', { exact: true }).waitFor();
    await page.getByRole('listitem', { name: 'December 20, 2026: not scheduled' }).waitFor();
    const logToday = page.getByRole('button', { name: 'Log Today', exact: true }).first();
    const logBox = await logToday.boundingBox();
    assert.ok(logBox.height >= 44, `Log Today target was ${logBox.height}px`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const walkActions = page.getByRole('button', { name: 'Actions for Walk outside' });
    assert.ok((await walkActions.boundingBox()).width >= 44);
    await walkActions.click();
    const habitActions = page.getByRole('dialog', { name: 'Actions for Walk outside' });
    await habitActions.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Delete "Walk outside"?' }).getByRole('button', { name: 'Cancel' }).click();
    await habitActions.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('form', { name: 'Edit Walk outside' }).waitFor();
    await page.getByRole('form', { name: 'Edit Walk outside' }).getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Filter by Identity Link').fill('Health');
    await page.getByRole('button', { name: 'Apply filter' }).click();
    const activeHabitFilter = page.getByRole('button', { name: 'Filter · Active' });
    await page.getByRole('heading', { name: 'Weekly review' }).waitFor({ state: 'detached' });
    await strip.waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    const listWidth = (await page.locator('.habits-list').boundingBox()).width;
    const cardWidth = (await page.locator('.habit-card').boundingBox()).width;
    assert.ok(cardWidth >= listWidth - 1, 'A filtered card should fill the unused grid width.');
    await activeHabitFilter.click();
    await page.getByRole('button', { name: 'Clear filter' }).click();
    await page.getByRole('heading', { name: 'Weekly review' }).waitFor();
    await historyYear.selectOption('2025');
    await strip.getByRole('listitem', { name: 'December 30, 2025: completed' }).waitFor();
    assert.equal(await strip.getByRole('listitem', { name: /2026/ }).count(), 0);

    await page.setViewportSize({ width: 390, height: 844 });
    const newYear = new Date('2027-01-01T12:00:00Z');
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), newYear.getTime());
    await page.goto('about:blank');
    await page.clock.setFixedTime(newYear);
    habitRows = [
      { id: 'weekly', name: 'Weekly review', frequency: 'weekly', calendarDataWithStatus: logs([['2026-12-31', 'completed']]) },
      { id: 'monthly', name: 'Monthly review', frequency: 'monthly', calendarDataWithStatus: logs([['2026-12-01', 'completed']]) },
      { id: 'quarterly', name: 'Quarterly review', frequency: 'quarterly', calendarDataWithStatus: logs([['2026-10-01', 'completed']]) },
      { id: 'yearly', name: 'Yearly review', frequency: 'yearly', calendarDataWithStatus: logs([['2026-01-01', 'completed']]) },
    ];
    await open('habits?view=today');
    await section('Weekly').getByRole('link', { name: 'Weekly review' }).waitFor();
    assert.match(await section('Weekly').innerText(), /Done this week · Dec 31/);
    for (const frequency of ['Monthly', 'Quarterly', 'Yearly']) {
      await section(frequency).getByRole('link', { name: `${frequency} review`, exact: true }).waitFor();
      await section(frequency).getByText('Not done today', { exact: true }).waitFor();
    }

    await section('Weekly').getByRole('link', { name: 'Weekly review' }).click();
    const habitPicker = page.getByLabel('Select Habit:');
    const habitCalendar = page.getByRole('region', { name: 'Habit calendar dates' });
    assert.equal(await habitPicker.inputValue(), 'weekly');
    await page.getByRole('button', { name: 'Previous month' }).click();
    await habitCalendar.getByRole('button', { name: 'Weekly review, December 28, 2026: Yes' }).waitFor();
    await page.getByRole('button', { name: 'Next month' }).click();
    for (const frequency of ['Monthly', 'Quarterly', 'Yearly']) {
      await habitPicker.selectOption(frequency.toLowerCase());
      await habitCalendar.getByRole('button', { name: `${frequency} review, January 1, 2027: Not logged` }).waitFor();
    }

    await open('habits?view=today');
    await section('Monthly').getByRole('button', { name: 'Mark Monthly review done' }).click();
    await section('Monthly').getByText(/Done this month · Jan 1$/).waitFor();
    await page.getByRole('button', { name: 'All habits', exact: true }).click();
    const monthlyHabit = page.locator('.habit-card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
    await monthlyHabit.getByText('Done this month · Jan 1', { exact: true }).waitFor();
    await monthlyHabit.getByRole('button', { name: 'Actions for Monthly review' }).click();
    await page.getByRole('dialog', { name: 'Actions for Monthly review' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const monthlyForm = page.getByRole('form', { name: 'Edit Monthly review' });
    await monthlyForm.getByLabel('Start date (optional)').fill('2026-01-15');
    await monthlyForm.getByRole('button', { name: 'Save changes' }).click();
    await monthlyHabit.getByText('No check-in due today.', { exact: true }).waitFor();
    await monthlyHabit.getByRole('listitem', { name: 'January 1, 2027: completed' }).waitFor();
    await monthlyHabit.getByRole('link', { name: 'Calendar for Monthly review' }).click();
    assert.equal(await habitPicker.inputValue(), 'monthly');
    await habitCalendar.getByRole('button', { name: 'Monthly review, January 15, 2027: Not logged' }).waitFor();
    await page.getByText('Saved check-ins (1)', { exact: true }).click();
    await page.getByText('Jan 1, 2027 · Yes', { exact: true }).waitFor();
    console.log('Workspaces verified: navigation, responsive Finance grids, habit sections and editing, and to-do deadlines.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
