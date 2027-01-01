import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const shots = process.env.BUDGET_CONTRIBUTIONS_SHOTS;
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const [width, scheme] of [[1280, 'light'], [390, 'light'], ...(shots ? [[1280, 'dark'], [390, 'dark']] : [])]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: 'UTC', hasTouch: width < 768, colorScheme: scheme });
      page.setDefaultTimeout(5000);
      await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() },
        version: 0,
      })));
      const entry = (id, date, amount, kind = 'contribution', category = 'Emergency fund', account = 'Ally Bank') =>
        ({ id, date, amount, kind, category, account, currency: 'USD', balance: null, paid: true, period: null });
      const entries = [
        entry('jan', '2026-01-15', '500.00'), entry('mar-a', '2026-03-15', '250.00'), entry('mar-b', '2026-03-29', '250.00'),
        entry('may-w', '2026-05-20', '100.00', 'withdrawal'), entry('oct', '2026-10-15', '1250.00'), entry('dec', '2026-12-15', '9999.99'),
        entry('house', '2026-02-28', '1000.00', 'contribution', 'House down payment', 'Marcus'),
        { ...entry('target', '2026-01-01', '6000.00', 'target'), period: 'yearly' },
      ];
      const writes = [];
      await page.route('**/api/**', async route => {
        const request = route.request();
        const method = request.method();
        const path = new URL(request.url()).pathname.replace(/^\/api/, '');
        const body = method === 'GET' || method === 'DELETE' ? undefined : request.postDataJSON();
        if (method !== 'GET') writes.push([method, path, body]);
        const record = path.match(/^\/budgets\/workspace\/entries\/savings\/([^/]+)$/);
        if (record && method === 'DELETE') {
          entries.splice(entries.findIndex(row => row.id === record[1]), 1);
          return route.fulfill({ status: 204 });
        }
        if (record && method === 'PUT') {
          const saved = entries.find(row => row.id === record[1]);
          Object.assign(saved, body);
          return route.fulfill({ json: saved });
        }
        if (path === '/budgets/workspace/entries/savings') return route.fulfill({ json: entries });
        if (path === '/budgets/workspace/rows/savings') return route.fulfill({ json: [
          { category: 'Emergency fund', account: 'Ally Bank' }, { category: 'House down payment', account: 'Marcus' }] });
        return route.fulfill({ json: path === '/profiles' ? {} : [] });
      });
      const noOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${label} should not overflow at ${width}px`);

      await page.goto(`${origin}/dashboard/finance?view=budgets&budget=savings&budget_mode=workspace`);
      await page.getByLabel('Year', { exact: true }).selectOption('2026');
      await page.getByRole('group', { name: 'Budget period' }).getByRole('button', { name: 'Yearly' }).click();
      const section = page.getByRole('region', { name: 'Savings tracker' });
      await section.getByRole('term').filter({ hasText: 'Total saved' }).waitFor();
      const header = section.locator('.budget-workspace-heading');
      await header.getByRole('button', { name: 'Roll forward', exact: true }).waitFor();
      await section.getByRole('button', { name: 'Emergency fund (Ally Bank), March 2026: $500.00, 2 entries' }).waitFor();
      const march = section.getByRole('button', { name: /^Emergency fund \(Ally Bank\), March 2026:/ });
      const months = await section.getByRole('button', { name: /^Emergency fund \(Ally Bank\), \w+ 2026:/ }).all();
      assert.equal(months.length, 12);
      for (const month of months) {
        const box = await month.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'Every month is visible without horizontal scrolling');
      }
      if (width < 768) {
        const tops = new Set(await Promise.all(months.map(async month => Math.round((await month.boundingBox()).y))));
        assert.equal(tops.size, 3, 'Phone months use a 4×3 grid');
      } else {
        const region = section.getByRole('region', { name: 'Savings by month' });
        assert.ok(await region.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
          `All 12 months fit at desktop width: ${await region.evaluate(node => `${node.scrollWidth}/${node.clientWidth}`)}`);
      }
      await noOverflow('The savings tracker');
      if (shots) await page.screenshot({ path: `${shots}/budget-contributions-${width}-${scheme}.png`, fullPage: true });

      await march.click();
      const popover = page.getByRole('dialog', { name: 'Emergency fund (Ally Bank) · March 2026' });
      await popover.getByText('Mar 15, 2026', { exact: true }).waitFor();
      await popover.getByText('Mar 29, 2026', { exact: true }).waitFor();
      await popover.getByText('Contributed $500.00').waitFor();
      assert.equal(await march.getAttribute('aria-expanded'), 'true');
      const box = await popover.boundingBox();
      if (width < 768) assert.ok(Math.abs(box.y + box.height - 900) < 2, 'Phone month details open as a bottom drawer');
      else assert.ok(box.width < 400 && box.y > 100, 'Desktop month details open as a popover near the cell');
      if (shots) await page.screenshot({ path: `${shots}/budget-contributions-month-${width}-${scheme}.png` });
      const itemActions = 'Actions for Contribution on Mar 29, 2026 for Emergency fund (Ally Bank)';
      await popover.getByRole('button', { name: itemActions }).click();
      const menu = page.getByRole('dialog', { name: itemActions });
      await menu.getByRole('button', { name: 'Edit contribution' }).click();
      await menu.getByLabel('Amount (USD)').fill('300.00');
      await menu.getByRole('button', { name: 'Save changes' }).click();
      await menu.waitFor({ state: 'hidden' });
      assert.deepEqual(writes.at(-1).slice(0, 2), ['PUT', '/budgets/workspace/entries/savings/mar-b']);
      assert.equal(writes.at(-1)[2].amount, '300.00');
      await popover.getByText('Contributed $550.00').waitFor();
      await popover.getByRole('button', { name: 'Actions for Contribution on Mar 15, 2026 for Emergency fund (Ally Bank)' }).click();
      const deleteMenu = page.getByRole('dialog', { name: 'Actions for Contribution on Mar 15, 2026 for Emergency fund (Ally Bank)' });
      await deleteMenu.getByRole('button', { name: 'Delete contribution' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete contribution' }).click();
      await popover.getByText('Contributed $300.00').waitFor();
      assert.deepEqual(writes.at(-1), ['DELETE', '/budgets/workspace/entries/savings/mar-a', undefined]);
      await popover.getByRole('button', { name: 'Close' }).click();
      await page.waitForFunction(cell => cell.getAttribute('aria-expanded') === 'false', await march.elementHandle());
      await popover.waitFor({ state: 'hidden' });

      const byTarget = section.getByRole('region', { name: 'Contributions by target' });
      const fund = byTarget.getByRole('list', { name: 'Contributions for Emergency fund (Ally Bank)' });
      await fund.getByText('May 20, 2026', { exact: true }).waitFor();
      await fund.getByText('Withdrawal', { exact: true }).waitFor();
      assert.equal(await byTarget.getByText(/\d{4}-\d{2}-\d{2}/).count(), 0, 'Contribution dates are human readable');
      await noOverflow('Contributions by target');

      await section.getByRole('button', { name: 'Targets', exact: true }).click();
      await header.getByRole('button', { name: 'Roll forward', exact: true }).waitFor();
      await page.close();
    }
    console.log('Budget contributions show 12 months, month details, readable dates, and Roll forward on both tabs.');
  } finally { await browser.close(); }
} finally { await new Promise(resolve => server.httpServer.close(resolve)); }
