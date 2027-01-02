import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

export async function verifyBudgetWorkspace(frontend, backend, fixture, request, peer) {
  const workspace = '/budgets/workspace';
  const savings = `${workspace}/entries/savings`;
  const scope = '?period=yearly&date=2026-01-01&currency=USD';
  const base = { date: '2026-05-19', currency: 'USD', category: 'Fixture reserve', account: 'Fixture bank',
    amount: '100.25', balance: null, paid: true, kind: 'contribution', period: null, capture_id: randomUUID() };
  const first = await request(savings, 'POST', base);
  assert.equal(first.status, 201);
  assert.equal((await request(savings, 'POST', base)).data.id, first.data.id);
  assert.equal((await request(savings, 'POST', { ...base, amount: '1.001' })).status, 400);
  assert.equal((await peer(`${savings}/${first.data.id}`, 'DELETE')).status, 404);
  assert.deepEqual((await peer(`${savings}?from=2026-01-01&to=2026-12-31&currency=USD`)).data, []);
  assert.deepEqual((await peer(`${workspace}/rows/savings`)).data, []);
  const add = async (path, data) => {
    const result = await request(path, 'POST', { ...base, capture_id: randomUUID(), ...data });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  await add(savings, { kind: 'withdrawal', amount: '20.00' });
  await add(savings, { date: '2026-06-01', amount: '0.00' });
  for (const [period, expected] of [['weekly', '2026-05-18'], ['monthly', '2026-05-01'],
    ['quarterly', '2026-04-01'], ['yearly', '2026-01-01']]) {
    const target = await add(savings, { kind: 'target', period });
    assert.equal(target.date, expected);
    assert.equal((await request(savings, 'POST', { ...base, capture_id: randomUUID(), kind: 'target', period })).status, 409);
    const edited = await request(`${savings}/${target.id}`, 'PUT', { ...base, kind: 'target', period, amount: '14.48' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.date, expected);
    assert.equal(edited.data.amount, '14.48');
  }
  await add(`${workspace}/entries/tithe`, { kind: 'payment', category: 'Fixture tithe', account: '', amount: '10.00', paid: false });
  await add(`${workspace}/entries/debt`, { kind: 'payment', category: 'Fixture lender', account: 'Fixture lender', amount: '12.00', balance: '240.75' });
  await add(`${workspace}/entries/debt`, { kind: 'payment', category: 'Fixture lender', account: 'Fixture lender', date: '2026-06-01', amount: '15.00', balance: '225.75' });
  const plan = { entry_type: 'expense', category: 'Fixture expenses', planned: '120.00', create_only: true, spending_group: 'needs' };
  assert.equal((await request(`/budgets/planner${scope}`, 'PUT', plan)).status, 204);
  assert.equal((await request(`/budgets/planner${scope}`, 'PUT', { ...plan, planned: '500.00' })).status, 409);
  const exact = (await request(`/budgets/planner/targets${scope}`)).data.find(row => row.category === plan.category);
  assert.equal(exact.planned, '120.00');
  assert.equal(exact.spending_group, 'needs');
  const record = (type, category, amount) => request('/transactions', 'POST',
    { type, category, amount, currency: 'USD', transaction_date: '2026-05-19', description: `Fixture ${type}` });
  assert.equal((await record('income', 'Salary', '250.00')).status, 201);
  const deposit = await request('/financial-accounts', 'POST', { name: 'Fixture GHS checking', account_type: 'checking',
    currency: 'GHS', balance: '0.00', balance_as_of: '2026-05-01' });
  assert.equal(deposit.status, 201, JSON.stringify(deposit.data));

  const login = await fetch(`${backend}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: fixture.email, password: fixture.password }) });
  assert.equal(login.status, 200);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(({ user, token }) => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, user, token, lastActivityAt: Date.now() }, version: 0,
    })), await login.json());
    await page.goto(`${frontend}/dashboard/finance?view=budgets`);
    const tabs = page.getByRole('navigation', { name: 'Budget tabs' });
    await tabs.waitFor();
    assert.deepEqual(await tabs.getByRole('button').allTextContents(),
      ['Overview', 'Income', 'Needs', 'Wants', 'Savings', 'Investments', 'Family', 'Debt', 'Tithe', 'Car maintenance']);
    await page.getByRole('heading', { name: 'Annual budget', exact: true }).waitFor();
    const openTab = name => tabs.getByRole('button', { name, exact: true }).click();
    const year = () => page.getByLabel('Year', { exact: true }).selectOption('2026');
    await openTab('Income');
    await page.waitForURL(url => url.searchParams.get('budget') === 'income');
    await year();
    const switches = page.getByRole('group', { name: 'Budget period' });
    assert.deepEqual(await switches.getByRole('button').allTextContents(), ['Monthly', 'Quarterly', 'Yearly']);
    const income = page.getByRole('region', { name: 'Income budget table' });
    const bonus = income.getByRole('row', { name: /^Bonus\b/ });
    for (const label of ['Salary', 'Bonus', 'Relocation', 'RSU', 'Others']) {
      await income.getByRole('rowheader', { name: label, exact: true }).waitFor();
    }
    await switches.getByRole('button', { name: 'Monthly' }).click();
    await page.getByLabel('Month', { exact: true }).fill('2026-05');
    await page.getByRole('button', { name: '+ Add target', exact: true }).click();
    const target = page.getByRole('dialog', { name: 'Add income target' });
    await target.getByLabel('Category').selectOption('income:bonus');
    await target.getByLabel('Planned amount (USD)').fill('500.00');
    await target.getByRole('button', { name: 'Save target' }).click();
    await bonus.getByText('$500.00', { exact: true }).waitFor();
    await page.getByRole('button', { name: '+ Record income' }).click();
    const receipt = page.getByRole('dialog', { name: 'Record income' });
    await receipt.getByLabel('Date', { exact: true }).fill('2026-05-19');
    await receipt.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Bonus');
    await receipt.getByLabel('Description').fill('Fixture bonus payment');
    await receipt.getByLabel('Amount (USD)').fill('175.00');
    const [posted] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST' && /^\/api\/transactions\/?$/.test(new URL(response.url()).pathname)),
      receipt.getByRole('button', { name: 'Save income' }).click(),
    ]);
    assert.equal(posted.status(), 201, await posted.text());
    const replay = await request('/transactions', 'POST', posted.request().postDataJSON());
    assert.equal(replay.status, 200);
    assert.equal(replay.data.id, (await posted.json()).id);
    await bonus.getByText('$175.00', { exact: true }).waitFor();
    await page.getByText('Recorded income (2)', { exact: true }).click();
    await page.getByRole('row', { name: /Fixture bonus payment/ }).getByRole('link', { name: 'Open transaction' }).waitFor();
    await page.getByText('Recorded income (2)', { exact: true }).click();
    await page.getByRole('button', { name: 'Add or manage Budget columns' }).click();
    const incomeColumns = page.getByRole('dialog', { name: 'Extra columns' });
    await incomeColumns.getByLabel('Column name').fill('Income note');
    await incomeColumns.getByRole('button', { name: 'Add column' }).click();
    await incomeColumns.getByRole('button', { name: 'Remove Income note' }).waitFor();
    await incomeColumns.getByRole('button', { name: 'Close', exact: true }).click();
    await bonus.getByRole('button', { name: 'Edit Income note for Bonus' }).click();
    const incomeNote = page.getByRole('dialog', { name: /Income note.*Bonus/ });
    await incomeNote.getByRole('textbox').fill('One-time payment');
    await incomeNote.getByRole('button', { name: 'Save text' }).click();
    await incomeNote.waitFor({ state: 'hidden' });
    if (process.env.LIFEOS_INCOME_SCREENSHOT) await page.screenshot({ path: process.env.LIFEOS_INCOME_SCREENSHOT, fullPage: true });
    assert.equal((await request(`/budgets/planner${scope}`, 'PUT', { entry_type: 'income', category: 'Bonus', planned: '999.00' })).status, 204);
    assert.equal(await bonus.getByRole('button', { name: 'Edit Income note for Bonus' }).innerText(), 'One-time payment');
    await bonus.getByText('$175.00', { exact: true }).waitFor();
    assert.equal(await bonus.getByRole('cell').first().innerText(), '$500.00');
    await bonus.getByRole('button', { name: 'Edit target for Bonus' }).waitFor();
    const plannedCell = () => bonus.getByRole('cell').first().innerText();
    const editMonths = async (fill) => {
      await bonus.getByRole('button', { name: 'Edit monthly targets for Bonus' }).click();
      const months = page.getByRole('dialog', { name: 'Monthly targets for Bonus' });
      await fill(months);
      await months.getByRole('button', { name: 'Save months' }).click();
      await months.waitFor({ state: 'hidden' });
    };
    await switches.getByRole('button', { name: 'Quarterly' }).click();
    await page.getByLabel('Date in period').fill('2026-05-19');
    await bonus.getByText('From 1 of 3 months').waitFor();
    assert.match(await plannedCell(), /^\$500\.00\b/);
    await editMonths(async months => {
      assert.deepEqual(await months.locator('.budget-month-grid input').evaluateAll(inputs => inputs.map(input => input.labels[0].textContent)),
        ['Apr 2026', 'May 2026', 'Jun 2026']);
      assert.equal(await months.getByLabel('May 2026').inputValue(), '500.00');
      await months.getByLabel('Jun 2026').fill('25');
      await months.getByText('Total $525.00 · 2 of 3 months planned').waitFor();
    });
    await bonus.getByText('From 2 of 3 months').waitFor();
    assert.match(await plannedCell(), /^\$525\.00\b/);
    await switches.getByRole('button', { name: 'Yearly' }).click();
    await bonus.getByText('From 2 of 12 months').waitFor();
    await bonus.getByText('Older yearly target $999.00 · not added').waitFor();
    assert.match(await plannedCell(), /^\$525\.00\b/);
    await editMonths(async months => {
      await months.getByLabel('Same amount every month (USD)').fill('10');
      await months.getByRole('button', { name: 'Fill empty months only' }).click();
      await months.getByText('Total $625.00 · 12 of 12 months planned').waitFor();
    });
    await bonus.getByText('From 12 of 12 months').waitFor();
    assert.match(await plannedCell(), /^\$625\.00\b/);
    await bonus.getByRole('button', { name: 'Remove older yearly target for Bonus' }).click();
    await page.getByRole('alertdialog', { name: 'Remove older yearly target for Bonus?' }).getByRole('button', { name: 'Remove older target' }).click();
    await bonus.getByText('Older yearly target $999.00 · not added').waitFor({ state: 'hidden' });
    assert.ok(!(await request(`/budgets/planner/targets${scope}`)).data.some(row => row.category === 'Bonus'));
    const annualIncome = (await request(`/budgets/planner${scope}&view=sheet`)).data.filter(row => row.category === 'Bonus');
    const sheetMonths = rows => rows.map(({ period_start, planned, actual }) => [period_start, planned, actual]);
    const bonusMonths = Array.from({ length: 12 }, (_, index) => {
      const month = `2026-${String(index + 1).padStart(2, '0')}-01`;
      return [month, index === 4 ? '500.00' : index === 5 ? '25.00' : '10.00', index === 4 ? '175.00' : null];
    });
    assert.deepEqual(sheetMonths(annualIncome), bonusMonths);
    const currency = page.getByLabel('Currency', { exact: true });
    await currency.selectOption('GHS');
    await page.getByRole('button', { name: '+ Record income' }).click();
    await receipt.getByLabel('Deposit account').selectOption(deposit.data.id);
    await receipt.getByLabel('Date', { exact: true }).fill('2026-05-19');
    await receipt.getByLabel('Description').fill('Fixture GHS salary');
    await receipt.getByLabel('Amount (GHS)').fill('320.00');
    await receipt.getByRole('button', { name: 'Save income' }).click();
    await receipt.waitFor({ state: 'hidden' });
    assert.deepEqual((await request(`/budgets/planner${scope.replace('USD', 'GHS')}&view=sheet`)).data
      .filter(row => row.category === 'Salary').map(row => row.actual), ['320.00']);
    await currency.selectOption('USD');
    await openTab('Savings');
    await page.waitForURL(url => url.searchParams.get('budget') === 'savings' && url.searchParams.get('budget_mode') === 'workspace');
    await year();
    const annual = page.getByRole('region', { name: 'Savings by month' });
    await annual.getByRole('columnheader', { name: 'Dec', exact: true }).waitFor();
    const reserveAnnual = annual.getByRole('row', { name: /Fixture reserve/ });
    assert.equal(await reserveAnnual.getByRole('rowheader').innerText(), 'Fixture reserve\nFixture bank');
    assert.deepEqual((await reserveAnnual.getByRole('cell').allInnerTexts()).slice(0, -1),
      ['—', '—', '—', '—', '$100.25\n2 entries', '$0.00', '—', '—', '—', '—', '—', '—', '$100.25']);
    await page.getByText('$80.25', { exact: true }).waitFor();
    await switches.getByRole('button', { name: 'Monthly' }).click();
    await page.getByRole('button', { name: '+ Add rows', exact: true }).click();
    const addRows = page.getByRole('dialog', { name: 'Manage Savings rows' });
    await addRows.getByRole('combobox', { name: 'Entry method' }).selectOption('paste');
    await addRows.getByRole('textbox').fill('Fixture blank row\tFixture account\nFixture no bank');
    await addRows.getByRole('button', { name: 'Save rows' }).click();
    await addRows.waitFor({ state: 'hidden' });
    const savingsRows = page.getByRole('region', { name: 'Savings categories' });
    const blankRow = savingsRows.getByRole('row', { name: /Fixture blank row/ });
    await blankRow.waitFor();
    assert.equal(await blankRow.getByRole('cell').nth(1).innerText(), '—');
    await page.getByRole('button', { name: 'Add or manage Budget columns' }).click();
    const savingsColumns = page.getByRole('dialog', { name: 'Extra columns' });
    await savingsColumns.getByLabel('Column name').fill('Fixture recurring note');
    await savingsColumns.getByRole('button', { name: 'Add column' }).click();
    await savingsColumns.getByRole('button', { name: 'Remove Fixture recurring note' }).waitFor();
    await savingsColumns.getByRole('button', { name: 'Close', exact: true }).click();
    await blankRow.getByRole('button', { name: 'Edit Fixture recurring note for Fixture blank row' }).click();
    const savingsNote = page.getByRole('dialog', { name: /Fixture recurring note.*Fixture blank row/ });
    await savingsNote.getByRole('textbox').fill('Carries across periods');
    await savingsNote.getByRole('button', { name: 'Save text' }).click();
    await savingsNote.waitFor({ state: 'hidden' });
    for (const period of ['Monthly', 'Quarterly', 'Yearly']) {
      await switches.getByRole('button', { name: period }).click();
      await (period === 'Yearly' ? annual : savingsRows).getByRole('row', { name: /Fixture blank row/ })
        .getByText('Carries across periods').waitFor();
    }
    assert.equal((await request(`${workspace}/rows/savings`)).data.length, 3);
    assert.deepEqual((await peer(`${workspace}/rows/savings`)).data, []);
    await page.getByRole('button', { name: 'Targets', exact: true }).click();
    const reserveTarget = savingsRows.getByRole('row', { name: /Fixture reserve/ });
    await reserveTarget.getByText('From 1 of 12 months').waitFor();
    assert.match(await reserveTarget.getByRole('cell').nth(1).innerText(), /^\$14\.48\b/);
    await switches.getByRole('button', { name: 'Monthly' }).click();
    await page.getByLabel('Month', { exact: true }).fill('2026-05');
    assert.match(await reserveTarget.getByRole('cell').nth(1).innerText(), /^\$14\.48$/);
    assert.equal(await page.getByRole('region', { name: 'Savings targets' }).count(), 0);
    assert.deepEqual(await reserveTarget.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))),
      ['Edit Fixture recurring note for Fixture reserve', 'Actions for Fixture reserve (Fixture bank)']);
    await reserveTarget.getByRole('button', { name: 'Actions for Fixture reserve (Fixture bank)' }).click();
    const reserveTargetActions = page.getByRole('dialog', { name: 'Actions for Fixture reserve (Fixture bank)' });
    await reserveTargetActions.getByRole('button', { name: 'Delete target', exact: true }).waitFor();
    await reserveTargetActions.getByRole('button', { name: 'Edit target', exact: true }).click();
    await reserveTargetActions.getByLabel('Amount (USD)').fill('14.50');
    await reserveTargetActions.getByRole('button', { name: 'Save target' }).click();
    await reserveTargetActions.waitFor({ state: 'hidden' });
    assert.match(await reserveTarget.getByRole('cell').nth(1).innerText(), /^\$14\.50$/);
    await reserveTarget.getByRole('button', { name: 'Actions for Fixture reserve (Fixture bank)' }).click();
    await reserveTargetActions.getByRole('button', { name: 'Edit target', exact: true }).click();
    await reserveTargetActions.getByLabel('Amount (USD)').fill('14.48');
    await reserveTargetActions.getByRole('button', { name: 'Save target' }).click();
    await reserveTargetActions.waitFor({ state: 'hidden' });
    assert.match(await reserveTarget.getByRole('cell').nth(1).innerText(), /^\$14\.48$/);
    await switches.getByRole('button', { name: 'Quarterly' }).click();
    await page.getByLabel('Date in period').fill('2026-05-19');
    await reserveTarget.getByText('From 1 of 3 months').waitFor();
    await reserveTarget.getByText('Older quarterly target $14.48 · not added').waitFor();
    assert.match(await reserveTarget.getByRole('cell').nth(1).innerText(), /^\$14\.48\b/);
    await page.getByRole('term').filter({ hasText: 'Total planned' }).locator('xpath=following-sibling::dd[1]').getByText('$14.48', { exact: true }).waitFor();
    await reserveTarget.getByRole('button', { name: 'Remove older quarterly target for Fixture reserve' }).click();
    await page.getByRole('alertdialog', { name: 'Remove older quarterly target for Fixture reserve?' })
      .getByRole('button', { name: 'Remove older target' }).click();
    await reserveTarget.getByText('Older quarterly target $14.48 · not added').waitFor({ state: 'hidden' });
    await switches.getByRole('button', { name: 'Yearly' }).click();
    await reserveTarget.getByText('From 1 of 12 months').waitFor();
    await reserveTarget.getByText('Older yearly target $14.48 · not added').waitFor();
    await reserveTarget.getByRole('button', { name: 'Edit monthly targets for Fixture reserve (Fixture bank)' }).click();
    const reserveMonths = page.getByRole('dialog', { name: 'Monthly targets for Fixture reserve' });
    assert.equal(await reserveMonths.getByLabel('May 2026').inputValue(), '14.48');
    await reserveMonths.getByLabel('Jan 2026').fill('5.00');
    await reserveMonths.getByLabel('May 2026').fill('');
    await reserveMonths.getByRole('button', { name: 'Save months' }).click();
    await reserveMonths.waitFor({ state: 'hidden' });
    await reserveTarget.getByText('From 1 of 12 months').waitFor();
    assert.match(await reserveTarget.getByRole('cell').nth(1).innerText(), /^\$5\.00\b/);
    const savedTargets = (await request(`${savings}?from=2026-01-01&to=2026-12-31&currency=USD`)).data.filter(entry => entry.kind === 'target');
    assert.deepEqual(savedTargets.map(({ period, date, amount }) => [period, date, amount]).sort(),
      [['monthly', '2026-01-01', '5.00'], ['weekly', '2026-05-18', '14.48'], ['yearly', '2026-01-01', '14.48']]);
    const reserveTargets = { currency: 'USD', category: 'Fixture reserve', account: 'Fixture bank' };
    for (const months of [[{ month: '2026-02-01', amount: '7.00' }, { month: '2026-03-01', amount: '-1' }],
      [{ month: '2026-02-01', amount: '7.00' }, { month: '2026-02-01', amount: '8.00' }],
      [{ month: '2026-02-15', amount: '7.00' }]]) {
      assert.equal((await request(`${workspace}/targets/savings`, 'PUT', { ...reserveTargets, months })).status, 400);
    }
    assert.equal((await request(`/budgets/planner/months?currency=USD`, 'PUT', { entry_type: 'income', category: 'Bonus',
      months: [{ month: '2026-07-01', planned: '9.00' }, { month: '2026-08-01', planned: 'x' }] })).status, 400);
    assert.equal((await request(`${savings}?from=2026-01-01&to=2026-12-31&currency=USD`)).data
      .filter(entry => entry.kind === 'target').length, 3);
    assert.equal((await peer(`${workspace}/targets/savings`, 'PUT', { ...reserveTargets, months: [{ month: '2026-01-01', amount: null }] })).status, 204);
    assert.deepEqual((await peer(`${savings}?from=2026-01-01&to=2026-12-31&currency=USD`)).data, []);
    assert.equal((await request(`${savings}?from=2026-01-01&to=2026-12-31&currency=USD`)).data
      .filter(entry => entry.kind === 'target').length, 3);
    await openTab('Debt');
    const lenderRow = page.getByRole('region', { name: 'Debt by lender' }).getByRole('row', { name: /Fixture lender.*\$27\.00.*\$225\.75.*2026-06-01/ });
    await lenderRow.waitFor();
    await page.getByRole('term').filter({ hasText: 'Total debt' }).locator('xpath=following-sibling::dd[1]').getByText('$225.75', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^\+ Add payment$/ }).count(), 0);
    await lenderRow.getByRole('button', { name: 'Add payment for Fixture lender' }).waitFor();
    await lenderRow.getByRole('button', { name: 'Actions for Fixture lender', exact: true }).click();
    const lenderActions = page.getByRole('dialog', { name: 'Actions for Fixture lender', exact: true });
    await lenderActions.getByRole('button', { name: 'Payment history', exact: true }).click();
    const paymentHistory = lenderActions.getByRole('table', { name: 'Payment history' });
    await paymentHistory.getByRole('row', { name: /2026-06-01.*\$15\.00.*\$225\.75/ })
      .getByRole('button', { name: 'Actions for Fixture lender payment on 2026-06-01 of $15.00' }).waitFor();
    assert.equal(await paymentHistory.getByRole('button', { name: /^(Edit|Delete)$/ }).count(), 0);
    await page.keyboard.press('Escape');
    await lenderActions.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Grid view' }).click();
    const lenderCards = page.getByRole('list', { name: 'Debt by lender' });
    await lenderCards.getByRole('heading', { name: /Fixture lender/ }).waitFor();
    await lenderCards.getByText('$225.75', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Grid view' }).click();
    await lenderRow.waitFor();
    await openTab('Tithe');
    await page.getByRole('row', { name: /May 2026.*Fixture tithe.*\$10\.00.*No/ }).waitFor();
    await page.getByRole('button', { name: 'Add payment for 2026-12' }).waitFor();
    await openTab('Family');
    await page.getByRole('button', { name: '+ Add payment' }).click();
    const family = page.getByRole('dialog', { name: 'Add family payment' });
    await family.getByLabel('Date', { exact: true }).fill('2026-05-20');
    await family.getByLabel('Purpose', { exact: true }).fill('Fixture family payment');
    await family.getByLabel('Amount (USD)').fill('50.00');
    await family.getByRole('button', { name: 'Save family payment' }).click();
    await page.getByRole('row', { name: /\$50\.00.*Fixture family payment/ }).waitFor();
    const sheet = (await request(`/budgets/planner${scope}&view=sheet`)).data;
    assert.deepEqual(sheet.filter(row => row.category === 'Family').map(row => row.actual), ['50.00']);
    assert.ok(!sheet.some(row => row.category.startsWith('Fixture reserve')));
    await openTab('Needs');
    await switches.getByRole('button', { name: 'Monthly' }).click();
    await page.getByRole('button', { name: '+ Add row', exact: true }).click();
    const needs = page.getByRole('dialog', { name: 'Add Needs row' });
    await needs.getByRole('button', { name: 'Create shared category' }).click();
    const categoryDialog = page.getByRole('dialog', { name: 'Add expense category' });
    await categoryDialog.getByLabel('Category name').fill('Fixture reusable groceries');
    await categoryDialog.getByRole('button', { name: 'Save category' }).click();
    await categoryDialog.waitFor({ state: 'hidden' });
    await needs.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Fixture reusable groceries');
    await needs.getByRole('button', { name: 'Save category' }).click();
    await needs.waitFor({ state: 'hidden' });
    await switches.getByRole('button', { name: 'Yearly' }).click();
    const reusable = page.getByRole('row', { name: /Fixture reusable groceries/ });
    await reusable.waitFor();
    assert.deepEqual((await reusable.getByRole('cell').allTextContents()).slice(0, 2), ['—', '—']);
    await page.getByRole('row', { name: /Fixture expenses/ }).getByText('Older yearly target $120.00 · not added').waitFor();

    await openTab('+ New tab');
    const newTab = page.getByRole('dialog', { name: 'New Budget tab' });
    await newTab.getByLabel('Tab name').fill('Fixture shared budget');
    await newTab.getByRole('checkbox', { name: 'Family (expense)', exact: true }).check();
    await newTab.getByRole('button', { name: 'Save tab' }).click();
    const category = page.getByRole('region', { name: 'Fixture shared budget budget table' });
    await category.getByRole('row', { name: /Family.*\$50\.00/ }).waitFor();
    const customId = new URL(page.url()).searchParams.get('budget_tab');
    assert.ok(customId);
    await category.getByRole('button', { name: 'Edit monthly targets for Family' }).waitFor();
    await page.getByRole('button', { name: 'Add or manage Budget columns' }).click();
    const fields = page.getByRole('dialog', { name: 'Extra columns' });
    await fields.getByLabel('Column name').fill('Owner note');
    await fields.getByRole('button', { name: 'Add column' }).click();
    await fields.getByRole('button', { name: 'Remove Owner note' }).waitFor();
    await fields.getByRole('button', { name: 'Close', exact: true }).click();
    await category.getByRole('button', { name: 'Edit Owner note for Family' }).click();
    const note = page.getByRole('dialog', { name: /Owner note.*Family/ });
    await note.getByLabel('Owner note').fill('Shared plan, private note');
    const [write] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname.startsWith('/api/budgets/workspace/cells/')),
      note.getByRole('button', { name: 'Save text' }).click(),
    ]);
    assert.equal(write.status(), 204, await write.text());
    await note.waitFor({ state: 'hidden' });
    const savedNote = category.getByRole('button', { name: 'Edit Owner note for Family' }).filter({ hasText: 'Shared plan, private note' });
    await savedNote.waitFor();
    const savedColumns = (await request(`${workspace}/columns/${customId}`)).data;
    assert.equal(savedColumns[0].values['expense:family'], 'Shared plan, private note');
    await page.reload();
    await year();
    assert.equal(new URL(page.url()).searchParams.get('budget_tab'), customId);
    await category.getByRole('columnheader', { name: 'Owner note' }).waitFor();
    await savedNote.waitFor();
    assert.deepEqual((await peer(`${workspace}/views`)).data, []);
    assert.deepEqual((await peer(`${workspace}/columns/${customId}`)).data, []);
    assert.equal((await peer(`${workspace}/columns/${customId}`, 'POST', { name: 'Not my tab' })).status, 404);
    assert.ok((await request('/finance-export')).data.datasets.budget_workspace_cells.some(cell => cell.value === 'Shared plan, private note'));
    assert.deepEqual((await peer('/finance-export')).data.datasets.budget_workspace_cells, []);

    await openTab('Overview');
    const overview = page.getByRole('region', { name: 'Annual budget', exact: true });
    await overview.getByLabel('Year', { exact: true }).selectOption('2026');
    const summary = overview.getByRole('region', { name: 'Annual budget summary' });
    await summary.waitFor();
    await summary.getByText('$425.00', { exact: true }).waitFor();
    for (const expected of ['$50.00', '$375.00', '11.76%']) await summary.getByText(expected, { exact: true }).waitFor();
    const grid = page.getByRole('table', { name: '2026 monthly budget amounts in USD' });
    await grid.getByRole('columnheader', { name: 'Average' }).waitFor();
    assert.equal(await grid.getByRole('columnheader').count(), 15);
    assert.equal(await grid.getByRole('button').count(), 0);
    assert.equal(await page.getByRole('region', { name: 'Budget workspace' }).getByRole('button', { name: /add|edit|new tab/i }).count(), 0);
    const annualBonus = grid.getByRole('row', { name: /^Bonus\b/ }).getByRole('cell');
    assert.deepEqual((await annualBonus.allInnerTexts()).slice(4, 7), ['$175.00', '—', '—']);
    const mode = overview.getByRole('group', { name: 'Amounts to show' });
    await mode.getByRole('button', { name: 'Planned', exact: true }).click();
    await summary.locator('dl > div').filter({ hasText: 'Total income' }).getByText('$625.00', { exact: true }).waitFor();
    assert.deepEqual((await annualBonus.allInnerTexts()).slice(4, 7), ['$500.00', '$25.00', '$10.00']);
    assert.deepEqual((await annualBonus.allInnerTexts()).slice(-2), ['$625.00', '$52.08']);
    await mode.getByRole('button', { name: 'Actual', exact: true }).click();
    if (process.env.LIFEOS_OVERVIEW_SCREENSHOT) await overview.screenshot({ path: process.env.LIFEOS_OVERVIEW_SCREENSHOT });
    await overview.getByLabel('Currency', { exact: true }).selectOption('GHS');
    await summary.getByText(/320\.00/).first().waitFor();
    await overview.getByLabel('Currency', { exact: true }).selectOption('USD');
    await page.setViewportSize({ width: 390, height: 844 });
    await overview.getByLabel('Category to compare').selectOption('income:bonus');
    await overview.getByRole('table', { name: /Bonus .*monthly comparison/ }).getByRole('cell', { name: '$175.00', exact: true }).first().waitFor();
    await summary.getByRole('button', { name: 'Show full 12-month grid' }).click();
    await grid.getByRole('columnheader', { name: 'Dec', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    assert.equal((await request(`${workspace}/views/${customId}`, 'DELETE')).status, 204);
    assert.deepEqual((await request(`${workspace}/columns/${customId}`)).data, []);
    assert.deepEqual((await request(`/budgets/planner${scope}&view=sheet`)).data.filter(row => row.category === 'Family').map(row => row.actual), ['50.00']);
    await page.getByText('Budget tabs', { selector: 'summary', exact: true }).click();
    await openTab('Car maintenance');
    await year();
    await page.getByRole('button', { name: '+ Add expense' }).click();
    const car = page.getByRole('dialog', { name: 'Add car maintenance expense' });
    await car.getByLabel('Date', { exact: true }).fill('2026-05-22');
    await car.getByLabel('Reason / purpose').fill('Fixture tire rotation');
    await car.getByLabel('Amount (USD)').fill('24.00');
    await car.getByRole('button', { name: 'Save car maintenance expense' }).click();
    await page.getByRole('row', { name: /2026-05-22.*\$24\.00.*Fixture tire rotation/ }).waitFor();
    assert.deepEqual((await request(`/budgets/planner${scope}&view=sheet`)).data
      .filter(row => row.category === 'Car Maintainance').map(row => row.actual), ['24.00']);
    await openTab('Income');
    await bonus.getByText('$175.00', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await bonus.getByRole('button', { name: 'Actions for Bonus', exact: true }).press('Enter');
    const bonusActions = page.getByRole('dialog', { name: 'Actions for Bonus' });
    await bonusActions.getByRole('button', { name: 'Hide', exact: true }).click();
    await bonus.waitFor({ state: 'hidden' });
    await switches.getByRole('button', { name: 'Monthly' }).click();
    await page.getByLabel('Month', { exact: true }).fill('2026-05');
    await income.getByRole('rowheader', { name: 'Salary', exact: true }).waitFor();
    assert.equal(await bonus.count(), 0);
    await page.reload();
    await income.getByRole('rowheader', { name: 'Salary', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Hidden rows (1)' }).waitFor();
    assert.equal(await bonus.count(), 0);
    assert.deepEqual((await peer(`${workspace}/hidden-rows/income`)).data, []);
    assert.equal((await request(`/budgets/planner${scope}&view=sheet`)).data.find(row => row.category === 'Bonus' && row.period_start === '2026-05-01').actual, '175.00');
    await page.getByRole('button', { name: 'Hidden rows (1)' }).click();
    const hidden = page.getByRole('dialog', { name: 'Hidden Budget rows' });
    await hidden.getByRole('button', { name: 'Restore Bonus' }).click();
    await hidden.waitFor({ state: 'hidden' });
    await bonus.waitFor();

    const anotherView = await request(`${workspace}/views`, 'POST', { name: 'Fixture income view', categories: ['income:bonus'] });
    assert.equal(anotherView.status, 201);
    await bonus.getByRole('button', { name: 'Actions for Bonus', exact: true }).click();
    await bonusActions.getByRole('button', { name: 'Rename', exact: true }).click();
    await bonusActions.getByLabel('New name').fill('Salary');
    await bonusActions.getByRole('button', { name: 'Save name' }).click();
    await bonusActions.getByRole('alert').getByText(/category already exists/).waitFor();
    await bonusActions.getByLabel('New name').fill('Performance bonus');
    const [renamed] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/row-name')),
      bonusActions.getByRole('button', { name: 'Save name' }).click(),
    ]);
    assert.equal(renamed.status(), 204, await renamed.text());
    const newBonus = income.getByRole('row', { name: /^Performance bonus\b/ });
    await newBonus.getByText('One-time payment').waitFor();
    assert.equal(await bonus.count(), 0);
    const renamedSheet = (await request(`/budgets/planner${scope}&view=sheet`)).data;
    assert.ok(!renamedSheet.some(row => row.category === 'Bonus'));
    assert.deepEqual(sheetMonths(renamedSheet.filter(row => row.category === 'Performance bonus')), bonusMonths);
    assert.deepEqual((await request(`${workspace}/views`)).data.find(row => row.id === anotherView.data.id).categories, ['income:performance bonus']);
    assert.deepEqual((await peer(`${workspace}/category-renames`)).data, []);
    assert.equal((await request(`${workspace}/row-name`, 'PUT', {
      kind: 'income', category: 'Performance bonus', name: 'Salary',
    })).status, 409);
    assert.equal((await request(`${workspace}/row-name`, 'PUT', {
      kind: 'income', category: 'Bonus', name: 'Stale rename',
    })).status, 409);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openTab('Savings');
    await year();
    const reserve = annual.getByRole('row', { name: /Fixture reserve/ });
    await reserve.getByRole('button', { name: 'Actions for Fixture reserve (Fixture bank)', exact: true }).click();
    const reserveActions = page.getByRole('dialog', { name: 'Actions for Fixture reserve (Fixture bank)' });
    await reserveActions.getByRole('button', { name: 'Hide', exact: true }).click();
    await reserve.waitFor({ state: 'hidden' });
    await annual.getByRole('row', { name: /^Total\b/ }).getByText('$100.25', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Hidden rows (1)' }).click();
    await hidden.getByRole('button', { name: 'Restore Fixture reserve (Fixture bank)' }).click();
    await hidden.waitFor({ state: 'hidden' });
    await reserve.getByRole('button', { name: 'Actions for Fixture reserve (Fixture bank)', exact: true }).click();
    await reserveActions.getByRole('button', { name: 'Rename', exact: true }).click();
    await reserveActions.getByLabel('New name').fill('Renamed reserve');
    const [renamedReserve] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/row-name')),
      reserveActions.getByRole('button', { name: 'Save name' }).click(),
    ]);
    assert.equal(renamedReserve.status(), 204, await renamedReserve.text());
    await annual.getByRole('row', { name: /Renamed reserve/ }).getByText('$100.25', { exact: true }).first().waitFor();
    const savingsRange = `${savings}?from=2026-01-01&to=2026-12-31&currency=USD`;
    const previousEntries = (await request(savingsRange)).data;
    assert.ok(previousEntries.every(row => row.category === 'Renamed reserve'));
    const reserveRow = annual.getByRole('row', { name: /Renamed reserve/ });
    await reserveRow.getByRole('button', { name: 'Actions for Renamed reserve (Fixture bank)', exact: true }).click();
    const bankActions = page.getByRole('dialog', { name: 'Actions for Renamed reserve (Fixture bank)' });
    await bankActions.getByRole('button', { name: 'Edit bank / account' }).click();
    await bankActions.getByLabel('Bank / account (optional)').fill('Updated fixture bank');
    await bankActions.getByRole('button', { name: 'Save bank / account' }).click();
    await reserveRow.getByRole('rowheader').getByText('Updated fixture bank', { exact: true }).waitFor();
    assert.equal(await reserveRow.count(), 1);
    const history = rows => rows.map(({ id, date, amount, kind, account }) => ({ id, date, amount, kind, account }));
    assert.deepEqual(history((await request(savingsRange)).data), history(previousEntries.map(row => ({ ...row, account: 'Updated fixture bank' }))));

    const unassignedRow = annual.getByRole('row', { name: /Fixture no bank/ });
    await unassignedRow.getByRole('button', { name: 'Actions for Fixture no bank', exact: true }).click();
    const unassignedActions = page.getByRole('dialog', { name: 'Actions for Fixture no bank' });
    await unassignedActions.getByRole('button', { name: 'Edit bank / account' }).click();
    await unassignedActions.getByLabel('Bank / account (optional)').fill('First fixture bank');
    await unassignedActions.getByRole('button', { name: 'Save bank / account' }).click();
    await unassignedRow.getByRole('rowheader').getByText('First fixture bank', { exact: true }).waitFor();
    const savedSavingsRows = (await request(`${workspace}/rows/savings`)).data;
    assert.deepEqual(savedSavingsRows.filter(row => row.category === 'Fixture no bank').map(row => row.account), ['First fixture bank']);
    await unassignedRow.getByRole('button', { name: /^Fixture no bank \(First fixture bank\), January 2026:/ }).click();
    const unassignedJanuary = page.getByRole('dialog', { name: 'Fixture no bank (First fixture bank) · January 2026' });
    await unassignedJanuary.getByText('No contributions or withdrawals this month.').waitFor();
    await unassignedJanuary.getByRole('button', { name: 'Add contribution for Fixture no bank (First fixture bank) in January 2026' }).click();
    const contribution = page.getByRole('dialog', { name: 'Add contribution for Fixture no bank' });
    assert.equal(await contribution.getByLabel('Date').inputValue(), '2026-01-01');
    const currentBank = contribution.getByLabel('Bank / account (optional)');
    assert.equal(await currentBank.inputValue(), 'First fixture bank');
    assert.equal(await currentBank.isEditable(), false);
    await contribution.getByRole('button', { name: 'Close', exact: true }).click();
    await unassignedJanuary.getByRole('button', { name: 'Close', exact: true }).click();

    await request(`${workspace}/rows/savings`, 'POST', { rows: [{ category: 'Renamed reserve', account: 'Occupied bank' }] });
    assert.equal((await request(`${workspace}/row-name`, 'PUT', {
      kind: 'savings', category: 'Renamed reserve', account: 'Updated fixture bank', name: 'Renamed reserve', new_account: 'Occupied bank',
    })).status, 409);
    assert.ok((await request(savingsRange)).data.every(row => row.account === 'Updated fixture bank'));
    assert.equal((await request(`${workspace}/row-name`, 'PUT', {
      kind: 'debt', category: 'Fixture lender', account: 'Fixture lender', name: 'New lender name',
    })).status, 204);
    assert.deepEqual((await request(`${workspace}/entries/debt?from=2026-01-01&to=2026-12-31&currency=USD`)).data
      .map(({ category, account, amount }) => [category, account, amount]),
    [['New lender name', 'New lender name', '12.00'], ['New lender name', 'New lender name', '15.00']]);
    assert.equal((await request(`${workspace}/row-name`, 'PUT', {
      kind: 'expense', category: 'Fixture reusable groceries', name: 'Renamed groceries',
    })).status, 204);
    assert.ok((await request('/budgets/report/classification')).data.some(row => row.category === 'Renamed groceries' && row.spending_group === 'needs'));
    assert.equal((await request(`${workspace}/row-name`, 'PUT', {
      kind: 'expense', category: 'Car Maintainance', name: 'Vehicle upkeep',
    })).status, 204);
    await page.reload();
    await openTab('Car maintenance');
    await year();
    await page.getByRole('row', { name: /2026-05-22.*\$24\.00.*Fixture tire rotation/ }).waitFor();
    assert.deepEqual((await request(`/budgets/planner${scope}&view=sheet`)).data
      .filter(row => row.category === 'Vehicle upkeep').map(row => row.actual), ['24.00']);

    for (const [tracker, title, width] of [['savings', 'Savings', 1280], ['investments', 'Investments', 390]]) {
      const path = `${workspace}/entries/${tracker}`;
      const category = `Fixture ${tracker} correction`;
      const added = await add(path, { category });
      const withdrawal = await add(path, { category, kind: 'withdrawal', date: '2026-06-02', amount: '5.00' });
      const range = `${path}?from=2026-01-01&to=2026-12-31&currency=USD`;
      const entry = async () => (await request(range)).data.find(row => row.id === added.id);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${frontend}/dashboard/finance?view=budgets&budget=${tracker}&report_from=2026-01-01&report_to=2026-12-31`);
      await page.getByRole('button', { name: `Open ${title} tracker to manage contributions` }).click();
      const section = page.getByRole('region', { name: `${title} tracker` });
      const rowName = `${category} (Fixture bank)`;
      const trigger = section.getByRole('button', { name: `Actions for ${rowName}`, exact: true });
      await trigger.waitFor();
      const actionBounds = await trigger.boundingBox();
      assert.ok(actionBounds.x >= 0 && actionBounds.x + actionBounds.width <= width,
        'The row action icon must be reachable without scrolling the annual view horizontally');
      assert.equal(await section.getByRole('button', { name: 'Manage records', exact: true }).count(), 0);
      await trigger.click();
      const rowMenu = page.getByRole('dialog', { name: `Actions for ${rowName}`, exact: true });
      assert.equal(await rowMenu.getByLabel('Contribution or withdrawal').count(), 0, 'Records are no longer picked from an ISO-dated list');
      await rowMenu.getByRole('button', { name: 'Close', exact: true }).click();
      const monthCell = month => section.getByRole('button', { name: new RegExp(`^${category} \\(Fixture bank\\), ${month} 2026:`) });
      await monthCell('May').click();
      const may = page.getByRole('dialog', { name: `${rowName} · May 2026` });
      await may.getByText('May 19, 2026', { exact: true }).waitFor();
      const recordName = `Contribution on May 19, 2026 for ${rowName}`;
      const menu = page.getByRole('dialog', { name: `Actions for ${recordName}`, exact: true });
      for (const [amount, corrected] of [['40.50', '40.50'], ['0', '0.00']]) {
        await may.getByRole('button', { name: `Actions for ${recordName}`, exact: true }).click();
        await menu.getByRole('button', { name: 'Edit contribution', exact: true }).click();
        if (amount === '0') await menu.getByRole('button', { name: 'Set to zero', exact: true }).click();
        else await menu.getByLabel('Amount (USD)').fill(amount);
        assert.equal(await menu.getByLabel('Amount (USD)').inputValue(), amount);
        await menu.getByRole('button', { name: 'Save changes', exact: true }).click();
        await menu.waitFor({ state: 'hidden' });
        assert.equal((await entry()).amount, corrected);
      }
      await may.getByText('Contributed $0.00', { exact: true }).waitFor();
      await may.getByRole('button', { name: `Actions for ${recordName}`, exact: true }).click();
      await menu.getByRole('button', { name: 'Delete contribution', exact: true }).click();
      const confirm = page.getByRole('alertdialog', { name: `Delete ${recordName}?` });
      await confirm.getByRole('button', { name: 'Delete contribution', exact: true }).click();
      await may.getByText('No contributions or withdrawals this month.').waitFor();
      assert.equal(await entry(), undefined);
      assert.equal((await request(range)).data.find(row => row.id === withdrawal.id).amount, '5.00');
      await may.getByRole('button', { name: 'Close', exact: true }).click();
      await section.getByRole('button', { name: `${rowName}, May 2026: no contributions`, exact: true }).waitFor();
      await monthCell('June').click();
      const june = page.getByRole('dialog', { name: `${rowName} · June 2026` });
      await june.getByRole('button', { name: `Actions for Withdrawal on Jun 2, 2026 for ${rowName}`, exact: true }).click();
      await page.getByRole('dialog', { name: `Actions for Withdrawal on Jun 2, 2026 for ${rowName}` })
        .getByRole('button', { name: 'Edit withdrawal', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await june.getByRole('button', { name: 'Close', exact: true }).click();
    }

    const roll = page.getByRole('dialog', { name: 'Roll forward planned amounts' });
    const previewRoll = async (label, destination) => {
      await page.getByRole('button', { name: 'Roll forward', exact: true }).click();
      await roll.getByLabel(label, { exact: true }).fill(destination);
      await roll.getByRole('button', { name: 'Preview roll forward' }).click();
      const changes = roll.getByRole('region', { name: 'Roll forward preview' });
      await changes.waitFor();
      return changes;
    };
    const applyRoll = async count => {
      await roll.getByRole('button', { name: 'Copy to destination' }).click();
      await roll.getByText(`Copied ${count} ${count === 1 ? 'target' : 'targets'}.`, { exact: true }).waitFor();
      await roll.getByRole('button', { name: 'Close', exact: true }).click();
    };

    for (const [tracker, title, width] of [['savings', 'Savings', 1280], ['investments', 'Investments', 390]]) {
      const path = `${workspace}/entries/${tracker}`;
      const category = `Fixture ${tracker} rollover`;
      const target = { category, kind: 'target', period: 'monthly' };
      const yearly = tracker === 'savings';
      const dates = yearly ? ['2030-01-01', '2030-02-01', '2030-03-01'] : ['2029-07-01', '2029-08-01', '2029-09-01'];
      const rolledMonth = yearly ? 'February 2030' : 'August 2029';
      await add(path, { ...target, date: '2028-01-01', amount: '44.00' });
      await add(path, { ...target, date: '2028-02-01', amount: '0.00' });
      await add(path, { ...target, date: '2028-03-01', amount: '25.20' });
      await add(path, { category, date: '2028-01-09', amount: '75.00' });
      await add(path, { ...target, date: dates[0], amount: '0.00' });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${frontend}/dashboard/finance?view=budgets&budget=${tracker}&budget_mode=workspace`);
      if (yearly) await page.getByLabel('Year', { exact: true }).selectOption('2028');
      else {
        await page.getByRole('button', { name: 'Quarterly', exact: true }).click();
        await page.getByLabel('Date in period', { exact: true }).fill('2028-02-15');
      }
      const section = page.getByRole('region', { name: `${title} tracker` });
      const targetsMode = section.getByRole('button', { name: 'Targets', exact: true });
      await targetsMode.click();
      await targetsMode.hover();
      assert.deepEqual(await targetsMode.evaluate(button => {
        const { color, backgroundColor } = getComputedStyle(button);
        return [button.getAttribute('aria-pressed'), color, backgroundColor === 'rgb(241, 245, 249)'];
      }), ['true', 'rgb(255, 255, 255)', false], 'The selected Targets segment keeps readable white-on-blue text on hover');
      const changes = await previewRoll(yearly ? 'Destination year' : 'Month in destination quarter', yearly ? '2030' : '2029-08');
      await changes.getByText('2 targets to copy. 1 existing target will be kept.').waitFor();
      await changes.getByText(`${rolledMonth} · monthly`, { exact: true }).waitFor();
      await applyRoll(2);
      const destination = `${path}?from=${dates[0]}&to=${dates[2]}&currency=USD`;
      assert.deepEqual((await request(destination)).data
        .map(row => [row.date, row.amount, row.kind]).sort(), [
        [dates[0], '0.00', 'target'], [dates[1], '0.00', 'target'], [dates[2], '25.20', 'target'],
      ]);
    }

    const monthly = date => `?date=${date}&period=monthly&currency=USD`;
    const rollIncome = { entry_type: 'income', category: 'Fixture rolled income', planned: '120.00' };
    const rollExpense = { entry_type: 'expense', category: 'Fixture rolled expense', planned: '65.00' };
    for (const target of [rollIncome, rollExpense]) assert.equal(
      (await request(`/budgets/planner${monthly('2028-05-01')}`, 'PUT', target)).status, 204);
    assert.equal((await request(`/budgets/planner${monthly('2030-07-01')}`, 'PUT', { ...rollExpense, planned: '40.00' })).status, 204);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${frontend}/dashboard/finance?view=budgets&budget=planner`);
    await page.locator('.budget-scope-picker summary').click();
    await page.getByLabel('Budget month', { exact: true }).fill('2028-05');
    await page.locator('.budget-bulk-tools summary').click();
    const changes = await previewRoll('Destination month', '2030-07');
    await changes.getByText('1 target to copy. 1 existing target will be kept.').waitFor();
    await changes.getByText('Fixture rolled income (income)', { exact: true }).waitFor();
    await applyRoll(1);
    assert.deepEqual((await request(`/budgets/planner/targets${monthly('2030-07-01')}`)).data
      .map(row => [row.category, row.planned]), [[rollExpense.category, '40.00'], [rollIncome.category, '120.00']]);

    await page.goto(`${frontend}/dashboard/finance?view=budgets&budget=income`);
    await page.getByLabel('Year', { exact: true }).selectOption('2028');
    const incomeRoll = await previewRoll('Destination year', '2029');
    await incomeRoll.getByText('May 2029 · monthly', { exact: true }).waitFor();
    assert.equal(await incomeRoll.getByText('Fixture rolled expense (expense)', { exact: true }).count(), 0);
    await applyRoll(1);
    assert.deepEqual((await request(`/budgets/planner/targets${monthly('2029-05-01')}`)).data
      .map(row => [row.category, row.planned]), [[rollIncome.category, '120.00']]);

    const stripSavings = await request('/financial-accounts', 'POST', { name: 'Fixture strip savings', account_type: 'savings',
      currency: 'USD', balance: '500.00', balance_as_of: '2026-01-01' });
    assert.equal(stripSavings.status, 201, JSON.stringify(stripSavings.data));
    const stripRow = { category: 'Fixture strip savings', account: '' };
    assert.equal((await peer(`${workspace}/rows/savings`, 'DELETE', stripRow)).status, 404);
    assert.equal((await peer(`/financial-accounts/${stripSavings.data.id}/delete-impact`)).status, 404);
    await page.goto(`${frontend}/dashboard/finance?view=budgets&budget=savings&budget_mode=workspace`);
    const notLinked = page.getByRole('group', { name: 'Savings accounts not linked' });
    await notLinked.getByRole('button', { name: 'Link Fixture strip savings' }).click();
    const linkDialog = page.getByRole('dialog', { name: 'Link Fixture strip savings' });
    await linkDialog.getByLabel('New Savings row “Fixture strip savings”').check();
    await linkDialog.getByRole('button', { name: 'Link', exact: true }).click();
    await linkDialog.waitFor({ state: 'hidden' });
    await notLinked.getByRole('button', { name: 'Link Fixture strip savings' }).waitFor({ state: 'detached' });
    const linkedRow = (await request(`${workspace}/rows/savings`)).data.find(row => row.category === stripRow.category);
    assert.equal(linkedRow.financial_account_id, stripSavings.data.id);
    await add(savings, { ...stripRow, date: '2026-02-01', amount: '40.00' });
    assert.deepEqual(await request(`${workspace}/rows/savings/usage`, 'POST', stripRow).then(result => result.data),
      { entries: 1, linked_account: 'Fixture strip savings' });
    assert.equal((await request(`/financial-accounts/${stripSavings.data.id}`)).data.account.balance, '540.00');

    await page.reload();
    await page.getByRole('group', { name: 'Budget period' }).getByRole('button', { name: 'Yearly' }).click();
    await page.getByLabel('Year', { exact: true }).selectOption('2026');
    const stripRowActions = `Actions for ${stripRow.category}`;
    await page.getByRole('button', { name: stripRowActions, exact: true }).first().click();
    const rowMenu = page.getByRole('dialog', { name: stripRowActions });
    await rowMenu.getByRole('button', { name: 'Delete', exact: true }).click();
    await rowMenu.getByText('Removes the row and its 1 entry in every period.').waitFor();
    await rowMenu.getByText('Fixture strip savings keeps its last balance and becomes Manual.').waitFor();
    await rowMenu.getByRole('button', { name: 'Delete', exact: true }).click();
    await rowMenu.waitFor({ state: 'hidden' });
    assert.equal((await request(`${workspace}/rows/savings`)).data.some(row => row.category === stripRow.category), false);
    const manualAccount = (await request(`/financial-accounts/${stripSavings.data.id}`)).data.account;
    assert.deepEqual([manualAccount.balance, manualAccount.manual_balance], ['540.00', true]);
    assert.equal(await notLinked.getByRole('button', { name: 'Link Fixture strip savings' }).count(), 0,
      'A row delete leaves the account Manual, not Not linked');

    await page.goto(`${frontend}/dashboard/finance?view=accounts`);
    await page.getByRole('button', { name: 'Actions for Fixture strip savings', exact: true }).click();
    const accountMenu = page.getByRole('dialog', { name: 'Actions for Fixture strip savings' });
    await accountMenu.getByRole('button', { name: 'Update balance', exact: true }).waitFor();
    await accountMenu.getByRole('button', { name: 'Delete account', exact: true }).click();
    await accountMenu.getByText(/Removes the account and its \d+ balance updates?\./).waitFor();
    await accountMenu.getByRole('button', { name: 'Delete account', exact: true }).click();
    await accountMenu.waitFor({ state: 'hidden' });
    assert.equal((await request(`/financial-accounts/${stripSavings.data.id}`)).status, 404);
  } finally {
    await browser.close();
  }
  console.log('Verified Budget workspace tabs, tracker dates and ownership, contribution corrections, roll forward, saved views and columns, and combined annual actuals.');
}
