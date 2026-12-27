import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-26T12:00:00Z'));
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
      automatic_pricing: true, symbol: 'VOO',
      financial_account_id: account.id, account_name: account.name, account_archived: true };
    let holdings = [...Array.from({ length: 100 }, (_, index) => ({
      ...base, id: `regular-${index + 1}`, name: `Regular holding ${index + 1}`,
      ...(index === 97 ? { market_value: null, current_price: null, valuation_date: null } : {}),
      ...(index === 98 ? { valuation_stale: true } : {}),
    })), largest];
    const priority = holding => holding.market_value === null ? 0 : holding.valuation_stale ? 1 : 2;
    let deleteAttempts = 0;
    let cashUnavailable = true;
    let historyRequests = 0;
    let priceReport = null;
    let cashScope;
    await page.route('**/api/**', async route => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (pathname === '/api/investments/page') {
        const type = searchParams.get('type');
        const accountId = searchParams.get('account');
        const currency = searchParams.get('currency');
        const portfolio = holdings.filter(holding => (!type || holding.type === type) && (!currency || holding.currency === currency));
        const scoped = portfolio.filter(holding => !accountId || (holding.financial_account_id ?? 'unlinked') === accountId);
        const reviewing = searchParams.get('price_status') === 'needs_review';
        const matching = reviewing ? scoped.filter(holding => priority(holding) < 2) : scoped;
        const limit = Number(searchParams.get('limit'));
        const offset = Math.min(Number(searchParams.get('offset')), Math.floor(Math.max(matching.length - 1, 0) / limit) * limit);
        const sorted = reviewing || searchParams.get('sort') === 'price_review'
          ? [...matching].sort((a, b) => priority(a) - priority(b))
          : searchParams.get('sort') === 'market_value' && matching.includes(largest)
            ? [largest, ...matching.filter(holding => holding !== largest)] : matching;
        const accounts = [
          ...(portfolio.includes(largest) ? [account] : []),
          ...(portfolio.some(holding => !holding.financial_account_id) ? [{ id: 'unlinked' }] : []),
        ];
        await route.fulfill({ json: { holdings: sorted.slice(offset, offset + limit), total: matching.length,
          all_total: scoped.length, review_total: scoped.filter(holding => priority(holding) < 2).length, offset, accounts } });
      } else if (pathname.startsWith('/api/investments/') && route.request().method() === 'DELETE') {
        if (++deleteAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Holding could not be removed.' } });
        holdings = holdings.filter(holding => holding.id !== pathname.split('/').at(-1));
        await route.fulfill({ json: { message: 'Deleted' } });
      } else if (pathname === '/api/investments/summary') {
        await route.fulfill({ json: [{ currency: 'USD', total_investments: holdings.length,
          market_value: '1500.00', cost_basis: null, gain_loss: null, missing_cost_basis: holdings.length }] });
      } else if (pathname === '/api/investments/price-check') {
        await route.fulfill({ json: priceReport });
      } else if (pathname === '/api/investments/cash-activity') {
        cashScope = Object.fromEntries(searchParams);
        await route.fulfill(cashUnavailable
          ? { status: 503, json: { error: 'Could not load investment cash activity.' } }
          : { json: {
            start_date: cashScope.start_date, end_date: cashScope.end_date,
            flows: [{ currency: 'USD', contributions: '120.00', withdrawals: null, dividends: '7.00' }],
            brokerage_cash: [{ id: 'cash', name: 'Cash account', currency: 'USD', balance: '0.00', balance_date: '2026-11-04' }],
          } });
      } else if (pathname === '/api/investments/largest/price-history') {
        historyRequests++;
        await route.fulfill({ json: [
          { days: 30, comparison: { from_date: '2026-11-23', to_date: '2026-12-22', from_price: 100, to_price: 110, change: 0.1 } },
          { days: 90, comparison: null }, { days: 365, comparison: null },
        ] });
      } else {
        await route.fulfill({ json: [] });
      }
    });

    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/finance?view=investments`);
    const range = (start, end, total) => page.getByText(`Showing ${start}–${end} of ${total} matching holdings`, { exact: true });
    await range(1, 25, 101).waitFor();
    await page.getByText('Missing purchase cost: 101 of 101 holdings.').waitFor();
    await page.getByRole('region', { name: 'Portfolio overview' }).getByText('Not available', { exact: true }).waitFor();
    await page.getByText('Unrealized gain / loss', { exact: true }).waitFor();
    const reviewPrices = page.getByRole('button', { name: 'Needs price review (2)', exact: true });
    await reviewPrices.click();
    await range(1, 2, 2).waitFor();
    const priceRows = page.getByRole('table', { name: 'Investment holdings' }).getByRole('row').filter({ has: page.getByRole('rowheader') });
    assert.match(await priceRows.nth(0).innerText(), /Regular holding 98.*Missing price/s);
    assert.match(await priceRows.nth(1).innerText(), /Regular holding 99.*Stale manual price/s);
    await page.getByRole('heading', { name: /101 holdings/ }).waitFor();
    const missing = page.getByRole('button', { name: /^Regular holding 98\b/ });
    await missing.click();
    const missingDetails = page.getByRole('dialog', { name: 'Regular holding 98' });
    await missingDetails.getByText('Add a dated manual price to include this holding in portfolio value.').waitFor();
    await missingDetails.getByRole('button', { name: 'Record a dated price' }).click();
    await page.getByLabel('Name *', { exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await range(1, 2, 2).waitFor();
    await page.getByRole('button', { name: 'All holdings (101)', exact: true }).click();
    await range(1, 25, 101).waitFor();
    const checkPriceStatus = page.getByRole('button', { name: 'Check price status' });
    await checkPriceStatus.click();
    const priceStatus = page.getByRole('dialog', { name: 'Investment price status' });
    await priceStatus.getByText('No scheduled price check has been recorded yet.').waitFor();
    await priceStatus.press('Escape');
    priceReport = {
      price_date: '2026-12-24', started_at: '2026-12-24T22:00:00Z', status: 'finished',
      tickers: [{ symbol: 'VOO', close: '500.00', status: 'updated', older_close_date: null, has_manual_price: false }],
    };
    await checkPriceStatus.click();
    const priceSummary = /Price check for 2026-12-24: 1 updated/;
    await priceStatus.getByText(priceSummary).waitFor();
    await priceStatus.getByText('$500.00 closing price', { exact: true }).waitFor();
    await priceStatus.press('Escape');
    await priceStatus.waitFor({ state: 'hidden' });
    assert.equal(await page.getByText(priceSummary).filter({ visible: true }).count(), 0,
      'The price check summary should only appear in the dialog');
    const activity = page.getByRole('region', { name: 'Investment cash activity', exact: true });
    await page.getByRole('button', { name: 'Cash activity', exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get('investment_tab'), 'activity');
    await page.getByRole('table', { name: 'Investment holdings' }).waitFor({ state: 'hidden' });
    await activity.getByRole('alert').getByText('Could not load investment cash activity.').waitFor();
    cashUnavailable = false;
    await activity.getByRole('button', { name: /retry/i }).click();
    await activity.getByText('$120.00', { exact: true }).waitFor();
    await activity.getByText('$7.00', { exact: true }).waitFor();
    await activity.getByText('Not recorded', { exact: true }).waitFor();
    await activity.getByText('$0.00 · as of 2026-11-04', { exact: true }).waitFor();
    assert.equal(cashScope.start_date, '2026-12-01');
    await activity.getByLabel('Cash activity period').selectOption('year');
    await activity.getByText(/^Year to date: 2026-01-01/).waitFor();
    await activity.getByRole('button', { name: 'About brokerage cash' }).focus();
    await activity.getByRole('tooltip').filter({ hasText: 'last recorded cash balance' }).waitFor();
    await page.keyboard.press('Escape');
    await activity.getByRole('tooltip').filter({ hasText: 'last recorded cash balance' }).waitFor({ state: 'hidden' });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await activity.evaluate(node => node.scrollWidth <= node.clientWidth), `Cash activity overflows at ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    await activity.waitFor({ state: 'hidden' });
    await reviewPrices.click();
    await page.getByLabel('Currency', { exact: true }).selectOption('GHS');
    await page.getByRole('heading', { name: 'GHS holdings' }).waitFor();
    await page.getByText('No prices to review for these filters.').waitFor();
    await page.getByRole('button', { name: 'All holdings (0)', exact: true }).click();
    await page.getByText('No holdings match these filters.').waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'GHS holdings' }).waitFor();
    await page.getByLabel('Currency', { exact: true }).selectOption('all');
    const accountFilter = page.getByLabel('Account', { exact: true });
    const largestCard = page.getByRole('button', { name: /^Largest holding\b/ });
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
    const largestActions = page.getByRole('button', { name: 'Actions for Largest holding', exact: true });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const ledger = page.getByRole('table', { name: 'Investment holdings' });
      await ledger.getByRole('row').filter({ has: largestCard }).getByText('Archived brokerage (USD) — archived').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Holdings overflow at ${width}px`);
      if (width === 1280) assert.deepEqual(await ledger.getByRole('columnheader').allTextContents(),
        ['Holding', 'Account', 'Market value', 'Gain / loss', 'Price status', 'Actions']);
      const bounds = await largestActions.boundingBox();
      assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, `Holding actions are too small at ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const gridToggle = page.getByRole('button', { name: 'Grid', exact: true });
    await gridToggle.click();
    const grid = page.locator('.investment-ledger[data-grid]');
    await grid.waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const [first, second] = await grid.locator('tbody tr').evaluateAll(rows =>
        rows.slice(0, 2).map(row => row.getBoundingClientRect().toJSON()));
      if (width >= 390) assert.ok(first.x < second.x && first.y === second.y, `Holdings should fit side by side at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Holding grid overflows at ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.getByLabel('Sort by').inputValue(), 'market_value');
    await largestCard.click();
    const largestDetails = page.getByRole('dialog', { name: 'Largest holding' });
    await largestDetails.waitFor();
    assert.equal(historyRequests, 0);
    await largestDetails.getByText('Price history', { exact: true }).click();
    await largestDetails.getByText('+10% price change', { exact: true }).waitFor();
    await largestDetails.getByText('2026-12-22', { exact: true }).waitFor();
    await largestDetails.getByLabel('Period', { exact: true }).selectOption('90');
    await largestDetails.getByText('Not enough comparable closing prices for this period.').waitFor();
    assert.equal(historyRequests, 1);
    await page.keyboard.press('Escape');
    await largestActions.click();
    await page.getByRole('dialog', { name: 'Actions for Largest holding' }).getByRole('button', { name: 'Edit Largest holding' }).click();
    const holdingName = page.getByLabel('Name *', { exact: true });
    await holdingName.and(page.locator(':focus')).waitFor();
    assert.equal(await holdingName.inputValue(), 'Largest holding');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    const pages = page.getByRole('navigation', { name: 'Holdings pages' });
    const next = pages.getByRole('button', { name: 'Next', exact: true });
    for (const [start, end] of [[26, 50], [51, 75], [76, 100], [101, 101]]) {
      await next.click();
      await range(start, end, 101).waitFor();
    }
    assert.equal(await gridToggle.getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'List', exact: true }).press('Enter');
    assert.equal(await gridToggle.getAttribute('aria-pressed'), 'false');
    await range(101, 101, 101).waitFor();
    assert.ok(await next.isDisabled());
    await page.getByRole('button', { name: 'Actions for Regular holding 100', exact: true }).click();
    const details = page.getByRole('dialog', { name: 'Actions for Regular holding 100' });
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
    await gridToggle.click();
    await page.reload();
    await page.locator('.investment-ledger[data-grid]').waitFor();
    const scoped = new URL(page.url());
    scoped.searchParams.set('investment_tab', 'activity');
    scoped.searchParams.set('activity_from', '2026-02-01');
    scoped.searchParams.set('activity_to', '2026-02-28');
    await page.goto(scoped.href);
    await activity.getByText(/^Selected period: 2026-02-01/).waitFor();
    await page.getByLabel('Currency', { exact: true }).selectOption('GHS');
    await activity.getByText(/2026-02-28 \(UTC\) · GHS/).waitFor();
    assert.equal(cashScope.currency, 'GHS');
    await page.getByRole('button', { name: 'Portfolio', exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.has('activity_from'), false);
    console.log('Investment pages verified: portfolio-wide controls, empty filters, ranges, and last-page deletion.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
