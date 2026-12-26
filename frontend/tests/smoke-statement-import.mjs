import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { build, preview } from 'vite';

const outDir = `.statement-build-${process.pid}`;
const config = { build: { outDir }, logLevel: 'error' };
const account = { id: 'e17b661d-7836-42aa-b93e-93f6a2500264', name: 'Checking', currency: 'USD', is_archived: false };
const columns = ['Date', 'Description', 'Sample Debit', 'Sample Credit'];
const transaction = { date: '2026-12-01', description: 'Lunch', amount: '10.00', type: 'expense', category: null };
const saved = { ...transaction, id: 'saved', date: '2026-11-30', currency: 'USD', amount: '9.00', category: 'Food' };
const rows = [
  { line: 2, issues: ['Invalid date'], similar: false },
  { line: 3, transaction: { ...transaction, category: 'Dining & Entertainment' }, issues: [], similar: true,
    categoryMatch: { suggestion: { category: 'Dining & Entertainment', title: 'Lunch POS', reason: 'title_variant' } } },
  { line: 6, transaction, issues: [], similar: true, bankMatch: saved },
  { line: 5, transaction: { ...transaction, type: 'income', description: 'Reversal' }, issues: [], reversalCredit: true },
  { line: 4, transaction: { ...transaction, description: 'Transfer' }, issues: [], similar: false,
    transferMatch: { kind: 'opposite_entry', account_name: 'Savings', date: transaction.date, amount: '10.00' } },
  { line: 7, transaction: { ...transaction, description: 'Books' }, issues: [], similar: false },
];
const report = { id: 'batch', created_at: '2026-12-02T00:00:00Z', undone_at: null, account, format: 'CSV',
  total: 1, imported: 1, skipped: 0, rejected: 0, reconciliation_supported: true,
  rows: [{ line: 7, status: 'imported', reasons: [] }] };
let browser, server;
try {
  await build(config);
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
  browser = await launchSmokeBrowser();
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768 });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() },
      version: 0,
    })));
    const posts = [];
    const deletes = [];
    let previewCalls = 0, importCalls = 0;
    let scope;
    const statement = { name: 'review.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`${columns.join(',')}\nbad,Test,1,\n2026-12-01,Lunch,10,\n2026-12-01,Transfer,10,\n2026-12-02,Reversal,,10\n2026-12-01,Correction,10,\n2026-12-01,Books,10,`) };
    const previewPath = '/api/transactions-import/account-preview';
    await context.route('**/api/**', async route => {
      const request = route.request();
      const { pathname: path, searchParams } = new URL(request.url());
      if (request.method() === 'POST') posts.push(path);
      if (request.method() === 'DELETE') deletes.push(path);
      if (path === previewPath) previewCalls++;
      if (path === '/api/transactions' && searchParams.has('account_id')) scope = Object.fromEntries(searchParams);
      if (path === '/api/transactions-import/account-import') {
        assert.match(request.postData(), /name="category_overrides"\r\n\r\n\[\[3,"Dining & Entertainment"\],\[7,"Shopping"\]\]/);
        if (++importCalls === 1) return route.fulfill({ status: 503, json: { error: 'Synthetic offline import' } });
        return route.fulfill({ status: 201, json: report });
      }
      if (path.endsWith('/batch/undo')) return route.fulfill({ status: 409, json: {
        error: 'Some transactions are missing. Nothing was removed.', missing: 1, blockers: [
          { id: 'saved', line: 7, description: 'Lunch', reasons: ['edited', 'receipt'] }, { line: 8, reasons: ['missing'] },
        ],
      } });
      const fixtures = {
        '/api/profiles': {},
        '/api/financial-accounts': [account],
        '/api/transactions/saved': { ...saved, transaction_date: saved.date, financial_account_id: account.id },
        '/api/transactions': { rows: [], total: 0, categories: [] },
        '/api/transactions-import/batches': { batches: [report], hasMore: false },
        '/api/transactions-import/batches/batch': report,
        '/api/transactions-import/batches/batch/reconciliation': { currency: 'USD', start_date: '2026-12-01', end_date: '2026-12-02',
          opening_as_of: '2026-11-30', opening_balance: '100.00', closing_balance: '91.00', money_in: '0.00',
          money_out: '10.00', transaction_count: 1, expected_closing: '90.00', difference: '1.00' },
        [previewPath]: previewCalls % 2 === 1 ? { account, columns, format: 'csv', header_signature: 'review',
          templates: [{ id: 'template', name: 'Monthly statement', header_signature: 'older' }] }
          : { account, rows: previewCalls === 2 ? rows : rows.map(row => row.line === 4
            ? { ...row, transferMatch: { ...row.transferMatch, account_name: 'Changed account' } } : row),
          total: 6, valid: 4, blocked: 1, rejected: 1, existingBatchId: null },
      };
      await route.fulfill({ json: fixtures[path] ?? [] });
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/finance?view=transactions&panel=import`);
    const button = name => page.getByRole('button', { name, exact: true });
    const accountSelect = page.getByLabel('Destination account');
    const file = page.getByLabel('Bank statement files');
    const read = button('Read statement');
    const activeStep = page.getByRole('list', { name: 'Statement import progress' }).locator('[aria-current="step"]');
    await accountSelect.locator(`option[value="${account.id}"]`).waitFor({ state: 'attached' });
    assert.match(await activeStep.innerText(), /Choose file/);
    await page.evaluate(() => document.fonts.ready);
    const boxes = await Promise.all([accountSelect, file, read].map(locator => locator.boundingBox()));
    console.log(`${width} × 844: account, file, Read statement (top–bottom)`, boxes.map(b => `${b.y}–${b.y + b.height}`));
    assert.equal(await page.evaluate(() => scrollY), 0);
    for (const b of boxes) assert.ok(b.height > 0 && b.y >= 0 && b.y + b.height <= 844 && b.x >= 0 && b.x + b.width <= width);
    await accountSelect.selectOption(account.id);
    await file.setInputFiles({ name: 'unsupported.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('bad') });
    await page.getByText(/No files were replaced or imported/).waitFor();
    assert.deepEqual(posts, []);
    await file.setInputFiles(statement);
    const draftDialog = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await file.setInputFiles({ name: 'replacement.csv', mimeType: 'text/csv', buffer: Buffer.from('new file') });
    await draftDialog.getByRole('button', { name: 'Keep editing' }).click();
    await page.getByText('Selected file: review.csv').waitFor();
    if (width < 768) await read.tap(); else await read.click();
    if (width === 390) {
      await page.getByText('Manage saved CSV templates', { exact: true }).click();
      const actions = button('Actions for Monthly statement');
      assert.equal(await button('Delete template').count(), 0);
      await actions.click();
      const menu = page.getByRole('dialog', { name: 'Actions for Monthly statement' });
      const remove = menu.getByRole('button', { name: 'Delete template' });
      const confirmation = page.getByRole('alertdialog', { name: 'Delete the CSV template "Monthly statement"?' });
      await remove.click();
      await confirmation.getByRole('button', { name: 'Cancel' }).click();
      assert.deepEqual(deletes, []);
      await remove.click();
      await confirmation.getByRole('button', { name: 'Delete template' }).click();
      await page.getByRole('status').getByText('CSV template "Monthly statement" deleted.', { exact: true }).waitFor();
      assert.deepEqual(deletes, [`/api/transactions-import/accounts/${account.id}/csv-templates/template`]);
    }
    await button('Preview rows').click();
    await activeStep.filter({ hasText: 'Review rows' }).waitFor();
    await button('Rejected (1)').click();
    await page.getByText('Original row', { exact: true }).click();
    await page.getByText('bad,Test,1,').waitFor();
    await page.getByText('Rejected: Invalid date').waitFor();
    await button('Bank ID matches (1)').click();
    await page.getByText('Date Differs', { exact: true }).waitFor();
    await page.getByText('Saved: 2026-11-30', { exact: true }).waitFor();
    await page.getByText('Incoming: $10.00', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Include line 6').count(), 0);
    const popup = page.waitForEvent('popup');
    await page.getByRole('link', { name: /Review saved transaction/ }).click();
    const editor = await popup;
    await editor.getByRole('button', { name: 'Actions for saved transaction', exact: true }).click({ timeout: 5000 });
    await editor.getByRole('dialog', { name: 'Actions for saved transaction', exact: true })
      .getByRole('button', { name: 'Edit saved transaction' }).click({ timeout: 5000 });
    await editor.getByRole('heading', { name: 'Edit Transaction' }).waitFor({ timeout: 5000 });
    await editor.close();
    await button('Possible duplicates (2)').click();
    assert.equal(await page.getByLabel('Include line 3').isChecked(), false);
    await button('All (6)').click();
    assert.equal(await page.getByLabel('Category for 3').inputValue(), 'Dining & Entertainment');
    await page.getByText('Why this matched', { exact: true }).click();
    await page.getByText('Similar title: Lunch POS', { exact: true }).waitFor();
    await button('Select all without warnings').click();
    for (const line of [3, 4, 5]) assert.equal(await page.getByLabel(`Include line ${line}`).isChecked(), false);
    assert.equal(await page.getByLabel('Include line 7').isChecked(), true);
    for (const line of [3, 4, 5]) await page.getByLabel(`Include line ${line}`).check();
    await page.getByLabel('Category for 7').selectOption('Shopping');
    await button('Save review for later').click();
    await page.getByText(/Review saved for this tab only/).waitFor();
    const importUrl = page.url();
    await button('Review import').click();
    await button('Import selected').waitFor();
    assert.match(await activeStep.innerText(), /Import selected/);
    await page.getByText('Your selection includes possible transfers.').waitFor();
    await page.getByText(/Selected reversal credits will count as income/).waitFor();
    await page.getByText('Your selection includes possible duplicates.').waitFor();
    await page.getByText(/Recorded balances will not change/).waitFor();
    await button('Close statement import').click();
    await draftDialog.getByRole('button', { name: 'Keep editing' }).click();
    assert.ok(await button('Import selected').isVisible());
    assert.deepEqual(posts, [previewPath, previewPath]);
    await button('Close statement import').click();
    await draftDialog.getByRole('button', { name: 'Continue' }).click();
    await button('Import statement').waitFor();
    assert.ok(await button('Import statement').evaluate(el => el === document.activeElement));
    const nav = page.getByRole('navigation', { name: 'Finance views' });
    await nav.getByText('More', { exact: true }).press('Enter');
    await nav.getByRole('group', { name: 'Imports & Receipts' }).getByRole('button', { name: 'Receipt Drafts' }).waitFor();
    await nav.getByRole('button', { name: 'Payroll' }).click();
    await page.goBack();
    await button('Import statement').waitFor();
    await page.goto(importUrl);
    await page.getByText('Resume saved review', { exact: true }).click();
    await page.getByLabel('Reselect the original statement').setInputFiles(statement);
    await button('Resume review').click();
    await page.getByText(/3 selections and 1 category edit restored.*1 changed row/).waitFor();
    assert.equal(await page.getByLabel('Include line 4').isChecked(), false);
    assert.equal(await page.getByLabel('Include line 7').isChecked(), true);
    assert.equal(await page.getByLabel('Category for 7').inputValue(), 'Shopping');
    await page.getByText('Changed since your saved review.', { exact: true }).waitFor();
    await button('Review import').click();
    const confirm = page.getByLabel('Confirm statement import');
    await confirm.getByText(/into Checking \(USD\)/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button('Import selected').click();
    await page.getByText('Synthetic offline import', { exact: true }).waitFor();
    await button('Import selected').click();
    await page.getByLabel('Saved import report').waitFor();
    assert.equal(importCalls, 2);
    await page.goto(importUrl.replace('panel=import', 'panel=history'));
    const batchList = page.getByRole('region', { name: 'Saved imports' });
    const batchReport = page.getByRole('region', { name: account.name, exact: true });
    await button('View report').click();
    await batchReport.getByRole('heading', { name: account.name }).and(page.locator(':focus')).waitFor();
    await batchReport.getByRole('region', { name: 'Saved import report' }).waitFor();
    assert.equal(await batchList.getByRole('button', { name: 'Viewing report' }).getAttribute('aria-expanded'), 'true');
    const [listBox, reportBox] = await Promise.all([batchList.boundingBox(), batchReport.boundingBox()]);
    if (width === 1280) assert.ok(listBox.x + listBox.width <= reportBox.x && listBox.y === reportBox.y, 'Report sits next to the batch list');
    else assert.ok(listBox.y + listBox.height <= reportBox.y, 'Report stacks below the batch list on narrow screens');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Import history does not overflow');
    await button('Back to import history').click();
    await button('View report').and(page.locator(':focus')).waitFor();
    await batchReport.waitFor({ state: 'hidden' });
    await button('View report').click();
    await button('Undo import').click();
    await button('Confirm undo').click();
    const blockers = page.getByLabel('Transactions blocking undo');
    await blockers.getByRole('link', { name: 'Lunch (new tab)' }).waitFor();
    await blockers.getByText(/Missing or removed/).waitFor();
    await batchReport.locator('summary').filter({ hasText: 'Check statement balances' }).click();
    await page.getByLabel('Statement start date').fill('2026-12-01');
    await page.getByLabel('Statement end date').fill('2026-12-02');
    await button('Check balances').click();
    const activityPopup = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'Review recorded activity (new tab)' }).click();
    const activity = await activityPopup;
    await activity.getByText(/Statement activity · Checking \(USD\) · 2026-12-01 to 2026-12-02/).waitFor();
    await activity.getByText('0 matches').waitFor();
    assert.deepEqual([scope.account_id, scope.currency, scope.start_date, scope.end_date],
      [account.id, 'USD', '2026-12-01', '2026-12-02']);
    await activity.close();
    assert.equal(await page.getByLabel('Statement end date').inputValue(), '2026-12-02');
    await page.goto(importUrl);
    await page.close();
    const newTab = await context.newPage();
    await newTab.goto(importUrl);
    await newTab.getByLabel('Bank statement files').waitFor({ timeout: 5000 });
    assert.equal(await newTab.getByText('Resume saved review', { exact: true }).count(), 0);
    await context.close();
  }
} finally {
  await browser?.close();
  server?.httpServer.close();
  await rm(outDir, { recursive: true, force: true });
}
