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
    let updated = false;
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
        const entry = (category, amount, group_conflict = false) => ({ type: 'expense', category, amount, group: null, group_conflict });
        const fixtures = {
          'monthly:2026-11-01:USD': { source_dates: ['2026-11-02'], entries: [entry('groceries', '19.00'), entry('Utilities', '12.00')] },
          'yearly:2026-01-01:USD': { source_dates: ['2026-10-01'], entries: [entry('Groceries', '22.00', true)] },
        };
        assert.ok(fixtures[key], `Unexpected rollup for ${key}`);
        return route.fulfill({ json: fixtures[key] });
      }
      if (path === '/budgets/planner' && request.method() === 'PUT') updated = true;
      const line = (category, actual, group = null, type = 'expense') => ({
        category, category_key: category.toLowerCase(), entry_type: type, actual, planned: null, spending_group: group,
      });
      const fixtures = {
        '/profiles': {},
        '/budgets/review': [line('Salary', '100', null, 'income'), line('Groceries', '9.25', 'needs'),
          line('Groceries', '-2.25', 'needs'), line('Loan payment', '5'),
          ...(updated ? [{ ...line('Housing', null, 'needs'), planned: '10' }] : [])],
      };
      return route.fulfill({ json: fixtures[path] ?? [] });
    });

    await page.goto(`${origin}/dashboard/finance?view=review`);
    const review = page.getByRole('region', { name: 'Financial Review', exact: true });
    const manual = review.getByRole('region', { name: 'Manual financial review' });
    const mode = review.getByRole('navigation', { name: 'Financial Review views' });
    await manual.getByRole('button', { name: 'Start blank report' }).waitFor();
    assert.equal(await mode.getByRole('button', { name: 'Manual report' }).getAttribute('aria-pressed'), 'true');
    await manual.getByRole('button', { name: 'Copy current Finance figures' }).click();
    await manual.getByLabel('Review notes').fill('Review from my statement');
    assert.equal(await manual.getByRole('group', { name: /^Entry / }).count(), 3);
    const groceries = manual.getByRole('group', { name: 'Entry 2' });
    assert.equal(await groceries.getByLabel('Category').inputValue(), 'Groceries');
    assert.equal(await groceries.getByLabel('Amount (USD)').inputValue(), '7.00');
    await groceries.getByLabel('Amount (USD)').fill('8.00');

    await manual.getByRole('button', { name: 'Add entry' }).click();
    await manual.getByRole('group', { name: 'Entry 4' }).getByLabel('Category').fill(' groceries ');
    await manual.getByText('Use each category only once', { exact: false }).waitFor();
    assert.equal(await manual.getByRole('button', { name: 'Save review' }).isDisabled(), true);
    await manual.getByRole('button', { name: 'Remove entry 4' }).click();

    await mode.getByRole('button', { name: 'Automatic figures' }).click();
    await review.getByText('Needs · $7.00 actual · No plan').waitFor();
    await review.getByText('Debt · $5.00 actual · No plan').waitFor();
    await mode.getByRole('button', { name: 'Manual report' }).click();
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    await manual.getByRole('button', { name: 'Save review' }).click();
    await manual.getByText('Financial review saved.').waitFor();
    await page.reload();
    await manual.getByText('Review from my statement').waitFor();
    await manual.getByRole('list').getByText('$8.00', { exact: true }).waitFor();
    assert.deepEqual(writes, ['/budgets/review/manual']);
    await manual.getByRole('button', { name: 'Edit saved review' }).click();
    await manual.getByRole('button', { name: 'Add missing categories from saved reviews' }).click();
    const utilities = manual.getByRole('group', { name: 'Entry 4' });
    await utilities.getByLabel('Category').waitFor();
    assert.equal(await utilities.getByLabel('Category').inputValue(), 'Utilities');
    assert.equal(await groceries.getByLabel('Amount (USD)').inputValue(), '8.00');
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    await manual.getByLabel('Review notes').fill('Updated statement review');
    await manual.getByRole('button', { name: 'Save review' }).click();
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
    assert.equal(await manual.getByRole('group', { name: 'Entry 1' }).getByLabel('Amount (USD)').inputValue(), '22.00');
    await manual.getByRole('button', { name: 'Add entry' }).click();
    const extra = manual.getByRole('group', { name: 'Entry 2' });
    await extra.getByLabel('Category').fill('Car maintenance');
    await extra.getByLabel('Amount (USD)').fill('13.50');
    await manual.getByLabel('Review notes').fill('Separate yearly report');
    await manual.getByRole('button', { name: 'Save review' }).click();
    await manual.getByRole('button', { name: 'Edit saved review' }).waitFor();
    await manual.getByText('Separate yearly report').waitFor();
    assert.deepEqual(reports.get('yearly:2026-01-01:USD').entries.map(({ category, amount }) => [category, amount]),
      [['Groceries', '22.00'], ['Car maintenance', '13.50']]);
    await mode.getByRole('button', { name: 'Budget worksheets' }).click();
    await page.getByRole('heading', { name: 'Budget planner', exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Housing planned expense' }).fill('10');
    await page.getByRole('button', { name: 'Save Housing planned expense' }).click();
    await page.getByText('Housing: plan saved.').waitFor();
    await mode.getByRole('button', { name: 'Automatic figures' }).click();
    await review.getByText('Needs · $7.00 actual · Planned $10.00').waitFor();
    await mode.getByRole('button', { name: 'Manual report' }).click();
    await manual.getByText('Separate yearly report').waitFor();
    assert.deepEqual(writes, ['/budgets/review/manual', '/budgets/review/manual', '/budgets/review/manual', '/budgets/planner']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    console.log('Financial review smoke passed: editable rollups, missing-category imports, independent saves, and worksheet refresh.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
