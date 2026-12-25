import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { build, preview } from 'vite';

const outDir = `.statement-build-${process.pid}`;
const config = { build: { outDir }, logLevel: 'error' };
const account = { id: 'checking', name: 'Checking', currency: 'USD', is_archived: false };
const columns = ['Date', 'Description', 'Sample Debit', 'Sample Credit'];
const transaction = { date: '2026-12-01', description: 'Lunch', amount: '10.00', type: 'expense', category: null };
const saved = { ...transaction, id: 'saved', date: '2026-11-30', currency: 'USD', amount: '9.00', category: 'Food' };
const rows = [
  { line: 2, issues: ['Invalid date'], similar: false },
  { line: 3, transaction, issues: [], similar: true },
  { line: 6, transaction, issues: [], similar: true, bankMatch: saved },
  { line: 5, transaction: { ...transaction, type: 'income', description: 'Reversal' }, issues: [], reversalCredit: true },
  { line: 4, transaction: { ...transaction, description: 'Transfer' }, issues: [], similar: false,
    transferMatch: { kind: 'opposite_entry', account_name: 'Savings', date: transaction.date, amount: '10.00' } },
];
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
    const previewPath = '/api/transactions-import/account-preview';
    await context.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST') posts.push(path);
      if (request.method() === 'DELETE') deletes.push(path);
      const fixtures = {
        '/api/profiles': {},
        '/api/financial-accounts': [account],
        '/api/transactions/saved': { ...saved, transaction_date: saved.date, financial_account_id: account.id },
        '/api/transactions': { rows: [], total: 0, categories: [] },
        [previewPath]: posts.length === 1 ? { account, columns, format: 'csv', header_signature: 'review',
          templates: [{ id: 'template', name: 'Monthly statement', header_signature: 'older' }] }
          : { account, rows, total: 5, valid: 3, blocked: 1, rejected: 1, existingBatchId: null },
      };
      await route.fulfill({ json: fixtures[path] ?? [] });
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/finance?view=transactions&panel=import`);
    const button = name => page.getByRole('button', { name, exact: true });
    const accountSelect = page.getByLabel('Destination account');
    const file = page.getByLabel('Bank statement files');
    const read = button('Read statement');
    await accountSelect.locator('option[value="checking"]').waitFor({ state: 'attached' });
    await page.evaluate(() => document.fonts.ready);
    const boxes = await Promise.all([accountSelect, file, read].map(locator => locator.boundingBox()));
    console.log(`${width} × 844: account, file, Read statement (top–bottom)`, boxes.map(b => `${b.y}–${b.y + b.height}`));
    assert.equal(await page.evaluate(() => scrollY), 0);
    for (const b of boxes) assert.ok(b.height > 0 && b.y >= 0 && b.y + b.height <= 844 && b.x >= 0 && b.x + b.width <= width);
    await accountSelect.selectOption(account.id);
    await file.setInputFiles({ name: 'unsupported.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('bad') });
    await page.getByText(/No files were replaced or imported/).waitFor();
    assert.deepEqual(posts, []);
    await file.setInputFiles({ name: 'review.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`${columns.join(',')}\nbad,Test,1,\n2026-12-01,Lunch,10,\n2026-12-01,Transfer,10,\n2026-12-02,Reversal,,10`) });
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
      assert.deepEqual(deletes, ['/api/transactions-import/accounts/checking/csv-templates/template']);
    }
    await button('Preview rows').click();
    await button('Rejected (1)').click();
    await page.getByText('Original row', { exact: true }).click();
    await page.getByText('bad,Test,1,').waitFor();
    await page.getByText('Rejected: Invalid date').waitFor();
    await button('Bank ID matches (1)').click();
    await page.getByText(/Saved: 2026-11-30.*9\.00/).waitFor();
    await page.getByText(/Incoming: 2026-12-01.*10\.00/).waitFor();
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
    await page.getByLabel('Include line 3').check();
    await button('Possible transfers (1)').click();
    await page.getByLabel('Include line 4').check();
    await button('Flagged (5)').click();
    await button('Select valid rows except reversal credits').click();
    assert.equal(await page.getByLabel('Include line 5').isChecked(), false);
    await page.getByLabel('Include line 5').check();
    await button('Save review for later').click();
    await page.getByText(/Review saved for this tab only/).waitFor();
    const importUrl = page.url();
    await button('Review import').click();
    await button('Import selected').waitFor();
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
    await page.getByText('Resume saved review', { exact: true }).waitFor();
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
