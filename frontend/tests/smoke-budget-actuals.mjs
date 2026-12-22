import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

test('budget actual drilldown, correction and reconciliation on mobile', async t => {
  const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
    state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() },
    version: 0,
  })));
  const writes = [];
  let manual = null;
  const records = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/budgets/planner/actual')) {
      writes.push([request.method(), request.postDataJSON(), url.searchParams.get('period')]);
      manual = request.postDataJSON().amount;
      return route.fulfill({ status: 204 });
    }
    if (url.pathname.endsWith('/budgets/planner')) return route.fulfill({ json: [{
      category: 'Food', category_key: 'food', entry_type: 'expense', period_start: '2026-12-01',
      planned: '30.00', actual: records[0]?.amount ?? manual, manual_actual: manual, records,
    }] });
    return route.fulfill({ json: [] });
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/finance?view=budgets`);
  const actual = page.locator('.budget-planner-editable .budget-actual');
  const panel = page.getByRole('dialog');
  await actual.click();
  await panel.getByRole('link', { name: 'Import statement' }).waitFor();
  await panel.getByLabel('Manual actual').fill('0');
  await panel.getByText('Save manual actual').click();
  await actual.filter({ hasText: '$0.00' }).click();
  await panel.getByLabel('Manual actual').fill('12.34');
  await panel.getByText('Correct manual actual').click();
  await actual.filter({ hasText: '$12.34' }).waitFor();
  records.push({ id: 'txn', date: '2026-12-03', amount: '8.00', currency: 'USD', source: 'Statement import', description: 'Market' });
  await page.reload();
  await actual.filter({ hasText: 'Reconcile manual actual' }).click();
  assert.match(await panel.innerText(), /Market.*2026-12-03.*Statement import.*\$8\.00 USD/s);
  assert.equal(await panel.locator('input').count(), 0);
  assert.match(await page.locator('.budget-spending').innerText(), /Spent \$8\.00/);
  page.once('dialog', dialog => dialog.accept());
  await panel.getByText('Reconcile: remove manual actual').click();
  await actual.filter({ hasNotText: 'Reconcile' }).waitFor();
  assert.deepEqual(writes, ['0', '12.34', null].map(amount => ['PUT', { category: 'Food', entry_type: 'expense', amount }, 'monthly']));
});
