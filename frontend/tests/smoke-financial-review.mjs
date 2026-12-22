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
    await page.clock.setFixedTime(new Date('2026-11-05T12:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
        lastActivityAt: Date.now() },
      version: 0,
    })));
    const reports = new Map();
    const writes = [];
    let ledgerReads = 0;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, '');
      const key = `${url.searchParams.get('period')}:${url.searchParams.get('date')}:${url.searchParams.get('currency')}`;
      if (request.method() === 'PUT') writes.push(path);
      if (path === '/budgets/review/manual') {
        if (request.method() === 'PUT') reports.set(key, { ...request.postDataJSON(), updated_at: '2026-11-05T12:00:00Z' });
        return route.fulfill({ json: reports.get(key) ?? null });
      }
      if (path === '/budgets/review/manual/rollup') {
        const entry = (category, amount, group = null, group_conflict = false) => ({ type: 'expense', category, amount, group, group_conflict });
        const fixtures = {
          'monthly:2026-11-01:USD': { source_dates: ['2026-11-02'], entries: [entry('groceries', '19.00', 'needs'), entry('Utilities', '12.00', 'needs')] },
          'yearly:2026-01-01:USD': { source_dates: ['2026-10-01'], entries: [entry('Groceries', '22.00', null, true)] },
        };
        assert.ok(fixtures[key], `Unexpected rollup for ${key}`);
        return route.fulfill({ json: fixtures[key] });
      }
      if (path === '/budgets/review' || path === '/transactions') ledgerReads++;
      return route.fulfill({ json: path === '/profiles' ? {} : [] });
    });

    await page.goto(`${origin}/dashboard/finance?view=review&review_mode=automatic`);
    const review = page.getByRole('region', { name: 'Financial Review', exact: true });
    const manual = review.getByRole('region', { name: 'Manual financial review' });
    const tabs = manual.getByRole('navigation', { name: 'Review sections' });
    const open = name => tabs.getByRole('button', { name, exact: true }).click();
    const add = () => manual.getByRole('button', { name: 'Add entry', exact: true }).click();
    const entry = number => manual.getByRole('group', { name: `Entry ${number}`, exact: true });
    const save = manual.getByRole('button', { name: 'Save review' });
    await manual.getByRole('button', { name: 'Start blank report' }).click();
    assert.deepEqual(await tabs.getByRole('button').allTextContents(), ['Income', 'Needs', 'Wants', 'Debt', 'Savings & Investments', 'Other']);
    await add();
    assert.equal(await entry(1).getByLabel('Category').inputValue(), '');
    assert.equal(await manual.locator('datalist option[value="Salary"]').count(), 1);
    await entry(1).getByLabel('Category').fill('Uncategorized');
    await entry(1).getByLabel('Amount (USD)').fill('100.00');
    await manual.getByLabel('Review notes').fill('Review from my statement');
    await open('Needs');
    await add();
    assert.equal(await manual.locator('datalist option[value="Groceries & Food Essentials"]').count(), 1);
    assert.equal(await manual.locator('datalist option[value="Salary"]').count(), 0);
    const groceries = entry(2);
    await groceries.getByLabel('Category').fill('Groceries');
    await groceries.getByLabel('Amount (USD)').fill('8.00');
    await open('Wants');
    await add();
    await entry(3).getByLabel('Category').fill(' groceries ');
    await manual.getByText('Use each category only once', { exact: false }).waitFor();
    assert.equal(await save.isDisabled(), true);
    await entry(3).getByRole('button', { name: 'Remove entry 3' }).click();
    await open('Savings & Investments');
    await add();
    await entry(3).getByLabel('Category').fill('Weekly Savings');
    await entry(3).getByLabel('Amount (USD)').fill('25.00');
    await save.click();
    await manual.getByRole('alert').getByText('Enter a specific category', { exact: false }).waitFor();
    assert.equal(await tabs.getByRole('button', { name: 'Income' }).getAttribute('aria-pressed'), 'true');
    assert.equal(writes.length, 0);
    await entry(1).getByLabel('Category').fill('Salary');
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    await save.click();
    await manual.getByText('Financial review saved.').waitFor();
    await page.reload();
    await manual.getByText('Review from my statement').waitFor();
    await manual.getByRole('list').getByText('Salary').waitFor();
    const totals = manual.locator('dl[aria-label="Manual report totals"]');
    assert.match(await totals.innerText(), /Spending\s+\$8\.00\s+Savings & investments\s+\$25\.00\s+Cash left after allocations\s+\$67\.00/);
    await open('Needs');
    await manual.getByRole('list').getByText('$8.00', { exact: true }).waitFor();
    assert.deepEqual(writes, ['/budgets/review/manual']);
    await manual.getByRole('button', { name: 'Edit saved review' }).click();
    await manual.getByRole('button', { name: 'Add missing categories from saved reviews' }).click();
    const utilities = entry(4);
    await utilities.getByLabel('Category').waitFor();
    assert.equal(await utilities.getByLabel('Category').inputValue(), 'Utilities');
    assert.equal(await groceries.getByLabel('Amount (USD)').inputValue(), '8.00');
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    await manual.getByLabel('Review notes').fill('Updated statement review');
    await save.click();
    await manual.getByRole('button', { name: 'Edit saved review' }).waitFor();
    await manual.getByText('Updated statement review').waitFor();

    for (const [period, dates] of [['weekly', '2026-11-02 through 2026-11-08'],
      ['monthly', '2026-11-01 through 2026-11-30'], ['quarterly', '2026-10-01 through 2026-12-31'],
      ['yearly', '2026-01-01 through 2026-12-31']]) {
      await review.getByLabel('Review period').selectOption(period);
      await review.getByText(dates, { exact: false }).waitFor();
    }
    await manual.getByRole('button', { name: 'Build from saved quarterly reviews' }).click();
    await manual.getByText('Categories with different groups', { exact: false }).waitFor();
    assert.equal(await entry(1).getByLabel('Amount (USD)').inputValue(), '22.00');
    await entry(1).getByLabel('Review section').selectOption('needs');
    assert.equal(await tabs.getByRole('button', { name: 'Needs' }).getAttribute('aria-pressed'), 'true');
    await add();
    const extra = entry(2);
    await extra.getByLabel('Category').fill('Car maintenance');
    await extra.getByLabel('Amount (USD)').fill('13.50');
    await manual.getByLabel('Review notes').fill('Separate yearly report');
    await save.click();
    await manual.getByRole('button', { name: 'Edit saved review' }).waitFor();
    await manual.getByText('Separate yearly report').waitFor();
    assert.deepEqual(reports.get('yearly:2026-01-01:USD').entries.map(({ category, amount }) => [category, amount]),
      [['Groceries', '22.00'], ['Car maintenance', '13.50']]);
    assert.equal(ledgerReads, 0);
    assert.equal(await manual.getByRole('button', { name: /Automatic figures|Copy current Finance figures/ }).count(), 0);
    await page.goto(`${origin}/dashboard/finance?view=review&review_mode=worksheets&review_period=yearly`);
    await page.getByRole('heading', { name: 'Budget planner', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Financial Review', exact: true }).click();
    await manual.getByText('Separate yearly report').waitFor();
    assert.deepEqual(writes, ['/budgets/review/manual', '/budgets/review/manual', '/budgets/review/manual']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    console.log('Financial review smoke passed: workbook sections, manual-only entry, editable rollups, and legacy budget links.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
