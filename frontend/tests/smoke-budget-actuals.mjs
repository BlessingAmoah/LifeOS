import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { createServer } from 'vite';

test('budget actual drilldown, correction and reconciliation on mobile', async t => {
  const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  t.after(() => server.close());
  const browser = await launchSmokeBrowser();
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
  const purchase = { id: 'purchase', description: 'February market purchase', transaction_date: '2025-02-27',
    type: 'expense', category: 'Food', currency: 'CAD', amount: '8.00', has_refunds: true };
  const firstRefund = { ...purchase, id: 'refund', refund_of_id: purchase.id, description: 'Market refund',
    transaction_date: '2025-03-03', amount: '-4.00' };
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/budgets/planner/actual')) {
      writes.push([request.method(), request.postDataJSON(), url.searchParams.get('period')]);
      manual = request.postDataJSON().amount;
      return route.fulfill({ status: 204 });
    }
    if (url.pathname.endsWith('/budgets/planner')) return route.fulfill({ json: [{
      category: 'Food', category_key: 'food', entry_type: 'expense', period_start: url.searchParams.get('date') ?? '2026-12-01',
      planned: '30.00', actual: records[0]?.amount ?? manual, manual_actual: manual,
      records: records.map(record => ({ ...record, currency: url.searchParams.get('currency') ?? 'USD' })),
    }] });
    if (url.pathname.endsWith('/transactions/txn')) return route.fulfill({ json: {
      id: 'txn', description: 'Market', transaction_date: '2026-12-03', type: 'expense', category: 'Food', currency: 'USD', amount: '8.00',
    } });
    if (url.pathname.endsWith('/transactions/refund')) return route.fulfill({ json: firstRefund });
    if (url.pathname.endsWith('/transactions/purchase')) return route.fulfill({ json: purchase });
    if (url.pathname.endsWith('/transactions/purchase/refunds')) return route.fulfill({ json: {
      purchase, refunds: [{ ...firstRefund, id: 'second', amount: '-2.00', transaction_date: '2025-04-01' }, firstRefund],
      remaining_refundable: '2.00',
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/finance?view=budgets&budget=planner`);
  const row = page.locator('.budget-plan-compact').getByRole('listitem').filter({ hasText: 'Food' });
  const panel = page.getByRole('dialog', { name: /Food · expense actual/ });
  const actual = row.getByRole('button', { name: /Food · expense actual/ });
  const openRecords = () => actual.click();
  await openRecords();
  await panel.getByRole('link', { name: 'Import statement' }).waitFor();
  await panel.getByLabel('Manual actual').fill('0');
  await panel.getByText('Save manual actual').click();
  await actual.getByText('$0.00', { exact: false }).waitFor();
  await openRecords();
  await panel.getByLabel('Manual actual').fill('12.34');
  await panel.getByText('Correct manual actual').click();
  await actual.getByText('$12.34', { exact: false }).waitFor();
  records.push({ id: 'txn', date: '2026-12-03', amount: '8.00', currency: 'USD', source: 'Statement import', description: 'Market' });
  await page.reload();
  await row.getByText('Reconcile manual actual', { exact: true }).waitFor();
  await openRecords();
  assert.match(await panel.innerText(), /Market.*2026-12-03.*Statement import.*\$8\.00 USD/s);
  assert.equal(await panel.locator('input').count(), 0);
  await panel.getByText(/\$22.00 below plan/).waitFor();
  await panel.getByText(/Transfers are excluded. Linked refunds reduce expense actuals/).waitFor();
  await panel.getByRole('link', { name: 'Market' }).click();
  await page.getByRole('region', { name: 'Transaction from search' }).getByRole('heading', { name: 'Market' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'Back to budget actual' }).click();
  const returned = page.getByRole('region', { name: 'Returned budget actual' });
  await returned.getByRole('heading', { name: /Food.*2026-12-01.*USD/ }).waitFor();
  await returned.getByRole('link', { name: 'Market' }).waitFor();
  await returned.getByRole('button', { name: 'Close returned actual' }).click();
  await page.locator('summary').filter({ hasText: 'Show period totals' }).click();
  assert.match(await page.getByLabel('Budget period totals').innerText(), /Actual spending\s*\$8\.00/);
  await openRecords();
  await panel.getByText('Reconcile: remove manual actual').click();
  await page.getByRole('alertdialog', { name: 'Remove this manual actual?' })
    .getByRole('button', { name: 'Remove manual actual', exact: true }).click();
  await row.getByText('Reconcile manual actual', { exact: true }).waitFor({ state: 'hidden' });
  assert.deepEqual(writes, ['0', '12.34', null].map(amount => ['PUT', { category: 'Food', entry_type: 'expense', amount }, 'monthly']));
  await page.locator('.budget-scope-picker > summary').click();
  await page.getByLabel('Budget month').fill('2025-03');
  await page.getByLabel('Budget currency').selectOption('CAD');
  await openRecords();
  await panel.getByRole('link', { name: 'Market' }).click();
  await page.getByRole('button', { name: 'Back to budget actual' }).click();
  await returned.getByRole('heading', { name: /Food.*2025-03-01.*CAD/ }).waitFor();
  assert.match(await page.locator('.budget-scope-picker > summary').innerText(), /March 2025 · CAD/);
  records.splice(0, 1, { id: 'refund', date: '2025-03-03', amount: '-4.00', currency: 'CAD', source: 'Refund', description: 'Market refund' });
  await page.reload();
  await returned.getByRole('link', { name: 'Market refund' }).click();
  await page.getByRole('button', { name: 'View original purchase' }).click();
  const refund = page.getByRole('dialog', { name: 'Refund and original purchase' });
  await refund.getByText(/reduces expense actuals for March 2025/).waitFor();
  await refund.getByText(/February market purchase/).waitFor();
  await refund.getByText(/counts toward expense actuals for February 2025/).waitFor();
  await refund.getByText(/reduces expense actuals for April 2025/).waitFor();
  assert.equal(await refund.getByRole('list', { name: 'Recorded refunds' }).getByRole('listitem').count(), 2);
  await refund.getByText(/Amount still unrefunded:.*2\.00 CAD/).waitFor();
  await refund.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Back to budget actual' }).click();
  await returned.getByRole('heading', { name: /Food.*2025-03-01.*CAD/ }).waitFor();
  records.splice(0, 1, { id: purchase.id, date: '2025-02-27', amount: '8.00', currency: 'CAD', source: 'Transaction', description: purchase.description });
  await page.getByRole('button', { name: 'Close returned actual' }).click();
  await page.locator('.budget-scope-picker > summary').click();
  await page.getByLabel('Budget month').fill('2025-02');
  await openRecords();
  await panel.getByRole('link', { name: purchase.description }).click();
  await page.getByRole('button', { name: 'View refund history' }).click();
  await refund.getByText(/reduces expense actuals for April 2025/).waitFor();
  assert.equal(writes.length, 3);
});
