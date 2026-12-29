import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ build: { outDir: process.env.REVIEW_OUT_DIR ?? 'dist' }, preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC', hasTouch: true });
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
    let failSave = false;
    const custom = [];
    const customTabs = [];
    const banks = [
      { id: 'd5d18ee9-7414-4eb8-865a-a980ddbf5476', name: 'Emergency Fund', institution_name: 'Harbor Bank',
        account_suffix: '0142', currency: 'USD', account_type: 'savings', is_archived: false },
      { id: '8d8de6f9-cbe9-496d-9449-d35bcddfbd3e', name: 'Everyday Savings',
        currency: 'CAD', account_type: 'savings', is_archived: false },
      { id: 'f05225f2-4239-4155-837d-f875bc06fef9', name: 'Brokerage', currency: 'USD', account_type: 'investment', is_archived: false },
    ];
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, '');
      const key = `${url.searchParams.get('period')}:${url.searchParams.get('date')}:${url.searchParams.get('currency')}`;
      if (request.method() === 'PUT') writes.push(path);
      if (path === '/financial-accounts') return route.fulfill({ json: banks });
      if (path === '/finance-categories') {
        if (request.method() === 'POST') {
          const row = { ...request.postDataJSON(), custom: true };
          custom.push(row);
          return route.fulfill({ status: 201, json: row });
        }
        return route.fulfill({ json: custom });
      }
      if (path === '/budgets/review/manual') {
        if (failSave && request.method() === 'PUT') return route.fulfill({ status: 503, json: { error: 'Try later' } });
        if (request.method() === 'PUT') reports.set(key, { ...request.postDataJSON(), updated_at: '2026-11-05T12:00:00Z' });
        return route.fulfill({ json: reports.get(key) ?? null });
      }
      if (path === '/budgets/review/manual/tabs') {
        if (request.method() === 'POST') {
          const tab = { id: 'a61706d0-e146-4aee-afd1-7fee5abcfd33', ...request.postDataJSON() };
          customTabs.push(tab);
          return route.fulfill({ status: 201, json: tab });
        }
        return route.fulfill({ json: customTabs });
      }
      if (path === '/budgets/review/manual/rollup') {
        const entry = (category, amount, group = null, group_conflict = false) => ({ type: 'expense', category, amount, group, group_conflict });
        const fixtures = {
          'monthly:2026-11-01:USD': { source_dates: ['2026-11-02'], entries: [entry('groceries', '19.00', 'wants'), entry('Utilities', '12.00', 'needs')] },
          'yearly:2026-01-01:USD': { source_dates: ['2026-10-01'], entries: [entry('Groceries', '22.00', null, true)] },
        };
        assert.ok(fixtures[key], `Unexpected rollup for ${key}`);
        return route.fulfill({ json: fixtures[key] });
      }
      if (path === '/budgets/review' || path === '/transactions') ledgerReads++;
      return route.fulfill({ json: path === '/profiles' ? {} : [] });
    });

    await page.goto(`${origin}/dashboard/finance?view=review&review_mode=automatic`);
    const review = page.getByRole('region', { name: 'Financial review', exact: true });
    const manual = review.getByRole('region', { name: 'Manual financial review' });
    const tabs = manual.getByRole('navigation', { name: 'Review sections' });
    const open = name => tabs.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    const add = async () => {
      await manual.getByRole('button', { name: 'Add entry', exact: true }).click();
      await manual.locator('select:focus').and(manual.getByLabel('Category', { exact: true })).waitFor();
    };
    const addCategory = async (label, kind) => {
      await manual.getByRole('button', { name: 'Add category', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: `Add ${kind} category` });
      await dialog.getByLabel('Category name').fill(label);
      await dialog.getByRole('button', { name: 'Save category' }).click();
      await dialog.waitFor({ state: 'hidden' });
    };
    const entry = number => manual.getByRole('group', { name: `Entry ${number}`, exact: true });
    const save = manual.getByRole('button', { name: 'Save review' });
    const start = manual.getByRole('button', { name: 'Start blank report' });
    const checkReachable = async button => {
      await button.waitFor();
      const box = await button.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, JSON.stringify(box));
      assert.ok(await button.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    };
    for (const width of [320, 1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await checkReachable(start);
      assert.equal(await tabs.count(), 0);
    }
    await start.tap();
    assert.deepEqual(await tabs.locator('button span').allTextContents(), ['Income', 'Needs', 'Wants', 'Debt', 'Savings', 'Investments', 'Family', 'Other']);
    await add();
    assert.equal(await entry(1).getByLabel('Category').inputValue(), '');
    assert.equal(await manual.locator('select option').filter({ hasText: /^Salary$/ }).count(), 1);
    await entry(1).getByLabel('Amount (USD)').fill('100.00');
    await manual.getByLabel('Review notes').fill('Review from my statement');
    await open('Needs');
    await add();
    assert.equal(await manual.locator('select option').filter({ hasText: /^Groceries & Food Essentials$/ }).count(), 1);
    assert.equal(await manual.locator('select option').filter({ hasText: /^Salary$/ }).count(), 0);
    const groceries = entry(2);
    await addCategory('Groceries', 'expense');
    await groceries.getByLabel('Category').selectOption('Groceries');
    await groceries.getByLabel('Amount (USD)').fill('8.00');
    await open('Wants');
    await add();
    await entry(3).getByLabel('Category').selectOption('Groceries');
    await manual.getByRole('button', { name: /Needs .*Duplicate/ }).click();
    await groceries.locator('select:focus[aria-invalid=true]').waitFor();
    await manual.getByRole('button', { name: /Wants .*Duplicate/ }).click();
    await entry(3).getByRole('button', { name: 'Actions for entry 3' }).click();
    await page.getByRole('dialog', { name: 'Actions for entry 3' }).getByRole('button', { name: 'Remove entry 3' }).click();
    await manual.getByRole('button', { name: 'Add entry' }).and(page.locator(':focus')).waitFor();
    await open('Savings');
    await add();
    await entry(3).getByLabel('Category').selectOption('Weekly Savings');
    await entry(3).getByLabel('Amount (USD)').fill('25.00');
    assert.equal(await entry(3).getByLabel('Activity type', { exact: true }).inputValue(), 'contribution');
    const bank = number => entry(number).getByLabel('Bank account (optional)', { exact: true });
    await bank(3).locator('option').filter({ hasText: /^Harbor Bank · Emergency Fund •0142$/ }).waitFor({ state: 'attached' });
    assert.deepEqual(await bank(3).locator('option').evaluateAll(options => options.map(option => option.value)), ['', banks[0].id]);
    await bank(3).selectOption(banks[0].id);
    await save.click();
    await manual.getByRole('alert').getByText('Enter a specific category', { exact: false }).waitFor();
    assert.equal(await tabs.getByRole('button', { name: 'Income' }).getAttribute('aria-pressed'), 'true');
    assert.equal(writes.length, 0);
    await entry(1).getByLabel('Category').selectOption('Salary');
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    failSave = true;
    await entry(1).getByLabel('Category').press('Control+s');
    await manual.getByText(/Save failed/).first().waitFor();
    assert.equal(await entry(1).getByLabel('Category').inputValue(), 'Salary');
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    assert.equal(reports.size, 0);
    assert.deepEqual(writes.splice(0), ['/budgets/review/manual']);
    failSave = false;
    await save.tap();
    await manual.getByText('Financial review saved.').waitFor();
    assert.equal(reports.get('monthly:2026-11-01:USD').entries[2].savings_account_id, banks[0].id);
    banks[0].is_archived = true;
    await page.reload();
    await manual.getByText('Notes added').click();
    await manual.getByText('Review from my statement').waitFor();
    await manual.getByRole('list').getByText('Salary').waitFor();
    const totals = manual.locator('dl[aria-label="Manual report totals"]');
    assert.deepEqual(await totals.locator('dt').allTextContents(), ['Operating result', 'Savings', 'Investments', 'Income left after allocations']);
    assert.deepEqual(await totals.locator('dd').allTextContents(), ['$92.00 surplus', '$25.00', '$0.00', '$67.00']);
    await open('Savings');
    await manual.getByRole('list').getByText('Harbor Bank · Emergency Fund •0142 · Archived', { exact: true }).waitFor();
    await open('Needs');
    await manual.getByRole('list').getByText('$8.00', { exact: true }).waitFor();
    assert.deepEqual(writes, ['/budgets/review/manual']);
    await manual.getByRole('button', { name: 'Edit saved review' }).click();
    const discard = manual.getByRole('button', { name: 'Discard draft' });
    await manual.getByLabel('Review notes').fill('Do not save this');
    await discard.click();
    const discardDialog = page.getByRole('alertdialog', { name: 'Discard draft?' });
    await discardDialog.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Do not save this');
    await discard.click();
    await discardDialog.getByRole('button', { name: 'Discard draft' }).click();
    const editReview = manual.getByRole('button', { name: 'Edit saved review' });
    await editReview.and(page.locator(':focus')).waitFor();
    await editReview.click();
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    for (const width of [320, 1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => scrollTo(0, 0));
      await checkReachable(save);
    }
    await manual.getByRole('button', { name: 'Add missing categories from saved reviews' }).click();
    const utilities = entry(4);
    await utilities.getByLabel('Category').waitFor();
    await manual.getByText(/Missing weekly periods starting: 2026-11-09, 2026-11-16, 2026-11-23, 2026-11-30/).waitFor();
    assert.equal(await utilities.getByLabel('Category').inputValue(), 'Utilities');
    assert.equal(await groceries.getByLabel('Amount (USD)').inputValue(), '8.00');
    await review.getByLabel('Review currency').selectOption('CAD');
    await page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await review.getByLabel('Review currency').inputValue(), 'USD');
    assert.equal(await utilities.getByLabel('Category').inputValue(), 'Utilities');
    assert.equal(await manual.getByLabel('Review notes').inputValue(), 'Review from my statement');
    await manual.getByLabel('Review notes').fill('Updated statement review');
    await page.setViewportSize({ width: 320, height: 420 });
    await manual.getByLabel('Review notes').scrollIntoViewIfNeeded();
    await checkReachable(save);
    await save.click();
    await page.setViewportSize({ width: 390, height: 844 });
    await manual.getByRole('button', { name: 'Edit saved review' }).waitFor();
    await manual.getByText('Notes added').click();
    await manual.getByText('Updated statement review').waitFor();

    for (const [period, dates] of [['weekly', '2026-11-02 through 2026-11-08'],
      ['monthly', '2026-11-01 through 2026-11-30'], ['quarterly', '2026-10-01 through 2026-12-31'],
      ['yearly', '2026-01-01 through 2026-12-31']]) {
      await review.getByLabel('Review period').selectOption(period);
      assert.deepEqual(await review.locator('time').evaluateAll(nodes => nodes.map(node => node.dateTime)), dates.split(' through '));
    }
    await manual.getByRole('button', { name: 'Build from saved reviews' }).click();
    await manual.getByText('Group conflicts in Other: Groceries', { exact: false }).waitFor();
    assert.equal(await entry(1).getByLabel('Amount (USD)').inputValue(), '22.00');
    await entry(1).getByRole('button', { name: 'Actions for entry 1' }).click();
    await page.getByRole('dialog', { name: 'Actions for entry 1' }).getByLabel('Move entry to').selectOption('needs');
    assert.equal(await tabs.getByRole('button', { name: 'Needs' }).getAttribute('aria-pressed'), 'true');
    await add();
    const extra = entry(2);
    await extra.getByLabel('Category').selectOption('Car Maintainance');
    await extra.getByLabel('Amount (USD)').fill('13.50');
    await manual.getByLabel('Review notes').fill('Separate yearly report');
    await save.click();
    await manual.getByRole('button', { name: 'Edit saved review' }).waitFor();
    await manual.getByText('Notes added').click();
    await manual.getByText('Separate yearly report').waitFor();
    assert.deepEqual(reports.get('yearly:2026-01-01:USD').entries.map(({ category, amount }) => [category, amount]),
      [['Groceries', '22.00'], ['Car Maintainance', '13.50']]);
    assert.equal(ledgerReads, 0);
    assert.equal(await manual.getByRole('button', { name: /Automatic figures|Copy current Finance figures/ }).count(), 0);
    await page.goto(`${origin}/dashboard/finance?view=review&review_mode=worksheets&review_period=yearly`);
    await page.getByRole('heading', { name: 'Budget planner', exact: true }).waitFor();
    const budgetNavigation = page.getByRole('navigation', { name: 'Finance views' });
    await budgetNavigation.getByText('More', { exact: true }).click();
    await budgetNavigation.getByRole('button', { name: 'Manual review', exact: true }).click();
    await manual.getByText('Notes added').click();
    await manual.getByText('Separate yearly report').waitFor();
    assert.deepEqual(writes, ['/budgets/review/manual', '/budgets/review/manual', '/budgets/review/manual']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await review.getByLabel('Review currency').selectOption('GHS');
    await start.click();
    await open('Needs');
    await add();
    await addCategory('X'.repeat(100), 'expense');
    await entry(1).getByLabel('Category').selectOption('X'.repeat(100));
    const amount = entry(1).getByLabel('Amount (GHS)');
    await amount.fill('0.001');
    await amount.press('Enter');
    await open('Debt');
    await save.click();
    await entry(1).locator('input:focus[aria-invalid=true]').waitFor();
    await amount.fill('0');
    await tabs.getByRole('button', { name: /Needs GHS 0.00 1 entry/ }).waitFor();
    await tabs.getByRole('button', { name: /Debt — 0 entries/ }).waitFor();
    await amount.fill('9999999999999999.99');
    await add();
    await entry(2).getByLabel('Category').selectOption('Housing & Utilities');
    await entry(2).getByLabel('Amount (GHS)').fill('0.02');
    await page.setViewportSize({ width: 320, height: 844 });
    await checkReachable(save);
    assert.equal(writes.length, 3);
    await save.tap();
    await manual.getByText('Financial review saved.').waitFor();
    await page.reload();
    await totals.getByText('-GHS 10,000,000,000,000,000.01 deficit', { exact: true }).waitFor();
    await open('Needs');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await review.getByLabel('Review currency').selectOption('USD');
    await review.getByLabel('Review period').selectOption('monthly');
    await manual.getByRole('button', { name: 'Edit saved review' }).click();
    await open('Savings');
    assert.equal(await bank(3).inputValue(), banks[0].id);
    await entry(3).getByRole('button', { name: 'Actions for entry 3' }).click();
    await page.getByRole('dialog', { name: 'Actions for entry 3' }).getByLabel('Move entry to').selectOption('investments');
    assert.equal(await entry(3).getByLabel('Activity type', { exact: true }).inputValue(), 'contribution');
    await addCategory('Index fund', 'investment');
    await entry(3).getByLabel('Category').selectOption('Index fund');
    assert.deepEqual(await totals.locator('dd').allTextContents(), ['$80.00 surplus', '$0.00', '$25.00', '$55.00']);
    await open('Savings');
    for (const [category, amount] of [['Emergency Fund', '80'], ['Annual Vacation', '20']]) {
      await add();
      const current = manual.locator('fieldset').last();
      await current.getByLabel('Category').selectOption(category);
      await current.getByLabel('Amount (USD)').fill(amount);
      assert.deepEqual(await current.getByLabel('Bank account (optional)').locator('option')
        .evaluateAll(options => options.map(option => option.value)), ['']);
    }
    assert.deepEqual(await totals.locator('dd').allTextContents(), ['$80.00 surplus', '$100.00', '$25.00', '$45.00']);
    await totals.getByText('Allocated above surplus').waitFor();
    await open('Investments');
    await add();
    await entry(7).getByLabel('Category').selectOption('Index fund');
    await entry(7).getByLabel('Activity type', { exact: true }).selectOption('fee');
    await entry(7).getByLabel('Amount (USD)').fill('2.00');
    assert.deepEqual(await totals.locator('dd').allTextContents(), ['$80.00 surplus', '$100.00', '$23.00', '$45.00']);
    const layout = manual.getByRole('group', { name: 'Entry layout' });
    await layout.getByRole('button', { name: 'Grid', exact: true }).click();
    await open('Savings');
    await layout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await save.click();
    await manual.getByRole('button', { name: 'Edit saved review' }).waitFor();
    assert.equal('savings_account_id' in reports.get('monthly:2026-11-01:USD').entries[2], false);
    await page.reload();
    await layout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await open('Savings');
    await manual.getByRole('list').getByText('Annual Vacation').waitFor();
    for (const [width, columns] of [[320, 1], [390, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await manual.locator('.review-saved-entries').evaluate(list => getComputedStyle(list).gridTemplateColumns.split(' ').length),
        columns, `Manual financial review grid at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    const help = manual.getByRole('button', { name: 'How totals are calculated' });
    await help.press('Enter');
    await page.getByRole('dialog', { name: 'How totals are calculated' }).waitFor();
    await page.keyboard.press('Escape');
    await help.and(page.locator(':focus')).waitFor();
    reports.set('monthly:2026-11-01:CAD', { notes: '', updated_at: '2026-11-05T12:00:00Z', entries: [
      { type: 'income', group: null, category: 'Salary', amount: '100.00' },
      { type: 'expense', group: 'savings', category: 'Old allocation', amount: '80.00' },
    ] });
    await review.getByLabel('Review currency').selectOption('CAD');
    await totals.getByText('CAD 100.00 surplus', { exact: true }).waitFor();
    await totals.getByText('Needs classification', { exact: true }).waitFor();
    await open('Savings');
    await manual.getByRole('list').getByText('Needs classification', { exact: true }).waitFor();
    await manual.getByRole('button', { name: 'Edit saved review' }).click();
    await entry(2).getByLabel('Activity type', { exact: true }).selectOption('contribution');
    assert.deepEqual(await totals.locator('dd').allTextContents(), ['CAD 100.00 surplus', 'CAD 80.00', 'CAD 0.00', 'CAD 20.00']);
    await open('Family');
    await add();
    await entry(3).getByLabel('Category').selectOption('Family');
    await entry(3).getByLabel('Amount (CAD)').fill('6.00');
    await tabs.getByRole('button', { name: '+ Add tab', exact: true }).click();
    const tabDialog = page.getByRole('dialog', { name: 'Add custom review tab' });
    await tabDialog.getByLabel('Tab name').fill('Home Projects');
    await tabDialog.getByRole('button', { name: 'Add tab', exact: true }).click();
    await manual.getByRole('heading', { name: 'Home Projects', exact: true }).waitFor();
    await add();
    await entry(4).getByLabel('Category').selectOption('Shopping');
    await entry(4).getByLabel('Amount (CAD)').fill('4.00');
    await totals.getByText('CAD 90.00 surplus', { exact: true }).waitFor();
    await save.click();
    await manual.getByRole('status').getByText('Financial review saved.').waitFor();
    await page.reload();
    await open('Family');
    await manual.getByRole('list').getByText('CAD 6.00').waitFor();
    await open('Home Projects');
    await manual.getByRole('list').getByText('CAD 4.00').waitFor();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await review.getByLabel('Review currency').selectOption('USD');
    await open('Home Projects');
    await manual.getByText('No entries in this section.').waitFor();
    console.log('Financial review smoke passed: workbook sections, manual-only entry, editable rollups, and legacy budget links.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
