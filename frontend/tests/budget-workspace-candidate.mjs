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
      ['Overview', 'Needs', 'Wants', 'Savings', 'Investments', 'Family', 'Debt', 'Tithe', 'Car Maintenance', '+ New tab']);
    const openTab = name => tabs.getByRole('button', { name, exact: true }).click();
    const year = () => page.getByLabel('Year', { exact: true }).selectOption('2026');
    await openTab('Savings');
    await page.waitForURL(url => url.searchParams.get('budget') === 'savings' && url.searchParams.get('budget_mode') === 'workspace');
    await year();
    const switches = page.getByRole('group', { name: 'Budget period' });
    assert.deepEqual(await switches.getByRole('button').allTextContents(), ['Weekly', 'Monthly', 'Quarterly', 'Yearly']);
    const annual = page.getByRole('region', { name: 'Savings by month' });
    await annual.getByRole('columnheader', { name: 'Dec', exact: true }).waitFor();
    assert.deepEqual(await annual.getByRole('row', { name: /Fixture reserve/ }).getByRole('cell').allInnerTexts(),
      ['Fixture bank', '—', '—', '—', '—', '$100.25', '$0.00', '—', '—', '—', '—', '—', '—', '$100.25', 'Add']);
    await page.getByText('$80.25', { exact: true }).waitFor();
    await switches.getByRole('button', { name: 'Weekly' }).click();
    await page.getByRole('button', { name: '+ Add rows', exact: true }).click();
    const addRows = page.getByRole('dialog', { name: 'Manage Savings rows' });
    await addRows.getByRole('combobox').selectOption('paste');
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
    await savingsColumns.getByRole('button', { name: 'Close details' }).click();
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
    await page.getByRole('region', { name: 'Savings targets' }).getByText('$14.48', { exact: true }).waitFor();
    await switches.getByRole('button', { name: 'Quarterly' }).click();
    await page.getByLabel('Date in period').fill('2026-05-19');
    await page.getByRole('region', { name: 'Savings targets' }).getByText('$14.48', { exact: true }).waitFor();
    await switches.getByRole('button', { name: 'Yearly' }).click();
    await openTab('Debt');
    await page.getByRole('region', { name: 'Debt by lender' }).getByRole('row', { name: /Fixture lender.*\$27\.00.*\$225\.75/ }).waitFor();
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
    await switches.getByRole('button', { name: 'Weekly' }).click();
    await page.getByRole('button', { name: '+ Add row', exact: true }).click();
    const needs = page.getByRole('dialog', { name: 'Add Needs row' });
    await needs.getByRole('textbox', { name: 'Category', exact: true }).fill('Fixture reusable groceries');
    await needs.getByRole('button', { name: 'Save category' }).click();
    await needs.waitFor({ state: 'hidden' });
    await switches.getByRole('button', { name: 'Yearly' }).click();
    const reusable = page.getByRole('row', { name: /Fixture reusable groceries/ });
    await reusable.waitFor();
    assert.deepEqual((await reusable.getByRole('cell').allTextContents()).slice(0, 2), ['—', '—']);

    await openTab('+ New tab');
    const newTab = page.getByRole('dialog', { name: 'New Budget tab' });
    await newTab.getByLabel('Tab name').fill('Fixture shared budget');
    await newTab.getByRole('checkbox', { name: 'Family (expense)', exact: true }).check();
    await newTab.getByRole('button', { name: 'Save tab' }).click();
    const category = page.getByRole('region', { name: 'Fixture shared budget budget table' });
    await category.getByRole('row', { name: /Family.*\$50\.00/ }).waitFor();
    const customId = new URL(page.url()).searchParams.get('budget_tab');
    assert.ok(customId);
    await category.getByRole('button', { name: 'Edit target for Family' }).waitFor();
    await page.getByRole('button', { name: 'Add or manage Budget columns' }).click();
    const fields = page.getByRole('dialog', { name: 'Extra columns' });
    await fields.getByLabel('Column name').fill('Owner note');
    await fields.getByRole('button', { name: 'Add column' }).click();
    await fields.getByRole('button', { name: 'Remove Owner note' }).waitFor();
    await fields.getByRole('button', { name: 'Close details' }).click();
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

    await page.setViewportSize({ width: 390, height: 844 });
    await openTab('Overview');
    await page.getByRole('button', { name: 'Compare year', exact: true }).click();
    await page.getByLabel('Sheet year', { exact: true }).selectOption('2026');
    const summary = page.getByRole('region', { name: 'Annual budget summary' });
    await summary.waitFor();
    await summary.getByText('$250.00', { exact: true }).waitFor();
    for (const expected of ['$50.00', '$200.00', '20%']) await summary.getByText(expected, { exact: true }).waitFor();
    await summary.getByRole('button', { name: 'Show full 12-month grid' }).click();
    const grid = page.getByRole('table', { name: '2026 monthly budget amounts in USD' });
    await grid.getByRole('columnheader', { name: 'Average' }).waitFor();
    assert.equal(await grid.getByRole('columnheader').count(), 15);
    for (const name of ['Relocation', 'RSU', 'Others', 'ESPP', 'HSA']) await grid.getByRole('rowheader', { name, exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    assert.equal((await request(`${workspace}/views/${customId}`, 'DELETE')).status, 204);
    assert.deepEqual((await request(`${workspace}/columns/${customId}`)).data, []);
    assert.deepEqual((await request(`/budgets/planner${scope}&view=sheet`)).data.filter(row => row.category === 'Family').map(row => row.actual), ['50.00']);
    await page.getByText('Budget tabs', { selector: 'summary', exact: true }).click();
    await openTab('Car Maintenance');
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
  } finally {
    await browser.close();
  }
  console.log('Verified Budget workspace tabs, tracker dates and ownership, saved views and columns, and combined annual actuals.');
}
