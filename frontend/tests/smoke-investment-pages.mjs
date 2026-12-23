import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
        lastActivityAt: Date.now() },
      version: 0,
    })));
    const account = { id: 'archived', name: 'Archived brokerage', currency: 'USD', is_archived: true };
    const base = { type: 'stock', quantity: '1.0000', currency: 'USD', market_value: '10.00',
      gain_loss: '0.00', cost_basis: '10.00', purchase_price: '10.00', current_price: '10.00',
      valuation_date: '2026-11-05', purchase_date: '2026-01-01', financial_account_id: null };
    const largest = { ...base, id: 'largest', name: 'Largest holding', type: 'etf', market_value: '500.00',
      financial_account_id: account.id, account_name: account.name, account_archived: true };
    let holdings = [...Array.from({ length: 100 }, (_, index) => ({
      ...base, id: `regular-${index + 1}`, name: `Regular holding ${index + 1}`,
    })), largest];
    let deleteAttempts = 0;
    await page.route('**/api/**', async route => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === '/api/investments/page') {
        const type = searchParams.get('type');
        const accountId = searchParams.get('account');
        const portfolio = holdings.filter(holding => !type || holding.type === type);
        const matching = portfolio.filter(holding => !accountId || (holding.financial_account_id ?? 'unlinked') === accountId);
        const limit = Number(searchParams.get('limit'));
        const offset = Math.min(Number(searchParams.get('offset')), Math.floor(Math.max(matching.length - 1, 0) / limit) * limit);
        const sorted = searchParams.get('sort') === 'market_value' && matching.includes(largest)
          ? [largest, ...matching.filter(holding => holding !== largest)] : matching;
        const accounts = [
          ...(portfolio.includes(largest) ? [account] : []),
          ...(portfolio.some(holding => !holding.financial_account_id) ? [{ id: 'unlinked' }] : []),
        ];
        await route.fulfill({ json: { holdings: sorted.slice(offset, offset + limit), total: matching.length, offset, accounts } });
      } else if (pathname.startsWith('/api/investments/') && route.request().method() === 'DELETE') {
        if (++deleteAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Holding could not be removed.' } });
        holdings = holdings.filter(holding => holding.id !== pathname.split('/').at(-1));
        await route.fulfill({ json: { message: 'Deleted' } });
      } else if (pathname === '/api/investments/summary') {
        await route.fulfill({ json: [{ currency: 'USD', total_investments: holdings.length,
          market_value: '1500.00', cost_basis: null, gain_loss: null, missing_cost_basis: holdings.length }] });
      } else if (pathname === '/api/investments/price-check') {
        await route.fulfill({ json: null });
      } else {
        await route.fulfill({ json: [] });
      }
    });

    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/finance?view=investments`);
    const range = (start, end, total) => page.getByText(`Showing ${start}–${end} of ${total} matching holdings`, { exact: true });
    await range(1, 25, 101).waitFor();
    await page.getByText('Missing purchase cost: 101 of 101 holdings.').waitFor();
    await page.locator('.investment-currency-grid').getByText('Not available', { exact: true }).waitFor();
    const accountFilter = page.getByLabel('Account', { exact: true });
    const largestCard = page.getByRole('button', { name: /Largest holding/ });
    assert.equal(await largestCard.count(), 0);
    await accountFilter.selectOption({ label: 'Archived brokerage (USD) — archived' });
    await range(1, 1, 1).waitFor();
    await largestCard.waitFor();
    await page.getByRole('heading', { name: /101 holdings/ }).waitFor();
    await page.getByLabel('Show', { exact: true }).selectOption('stock');
    await page.getByText('No holdings match these filters.').waitFor();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await range(1, 25, 101).waitFor();
    await page.getByLabel('Sort by').selectOption('market_value');
    await largestCard.waitFor();
    const pages = page.getByRole('navigation', { name: 'Holdings pages' });
    const next = pages.getByRole('button', { name: 'Next', exact: true });
    for (const [start, end] of [[26, 50], [51, 75], [76, 100], [101, 101]]) {
      await next.click();
      await range(start, end, 101).waitFor();
    }
    assert.ok(await next.isDisabled());
    await page.getByRole('button', { name: /Regular holding 100/ }).click();
    const details = page.getByRole('dialog', { name: 'Regular holding 100' });
    await details.waitFor();
    const remove = details.getByRole('button', { name: 'Delete Regular holding 100' });
    const confirm = page.getByRole('alertdialog', { name: 'Delete holding "Regular holding 100"?' });
    await remove.click();
    await confirm.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await remove.and(page.locator(':focus')).waitFor();
    assert.equal(deleteAttempts, 0);
    await remove.click();
    await confirm.getByRole('button', { name: 'Delete holding', exact: true }).click();
    await details.getByRole('alert').getByText(/Holding could not be removed/).waitFor();
    await remove.click();
    await confirm.getByRole('button', { name: 'Delete holding', exact: true }).click();
    await page.getByRole('status').getByText('Holding deleted.', { exact: true }).waitFor();
    assert.equal(deleteAttempts, 2);
    await range(76, 100, 100).waitFor();
    await page.getByRole('heading', { name: /100 holdings/ }).waitFor();
    await pages.getByRole('button', { name: 'Previous', exact: true }).click();
    await range(51, 75, 100).waitFor();
    console.log('Investment pages verified: portfolio-wide controls, empty filters, ranges, and last-page deletion.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
