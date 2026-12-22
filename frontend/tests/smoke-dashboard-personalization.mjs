import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const setup = async (timezoneId, timestamp, appointment = null) => {
      const page = await browser.newPage({ timezoneId, viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(5000);
      const time = new Date(timestamp);
      await page.clock.install({ time });
      await page.addInitScript(() => {
        const user = localStorage.getItem('fixture-user') ?? 'first';
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id: user, is_verified: true },
            lastActivityAt: Date.now() },
          version: 0,
        }));
      });
      const calls = [];
      let profile = {};
      const entries = [
        ...[1, 2, 3].map(id => ({ id, year: 2026, title: `Newer entry ${id}` })),
        { id: 4, year: 2024, title: 'Older entry in selected year' },
      ].map(entry => ({ ...entry, created_at: `${entry.year}-12-01T00:00:00Z`, pillar: 'identity', quarter: 'Q4' }));
      await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace(/^\/api/, '');
        calls.push([path, Object.fromEntries(url.searchParams)]);
        if (path === '/profiles' && request.method() === 'PUT') profile = request.postDataJSON();
        if (path === '/stewardship/current-quarter') {
          await route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } });
          return;
        }
        const year = url.searchParams.get('year');
        const limit = Number(url.searchParams.get('limit') ?? entries.length);
        const fixtures = {
          '/profiles': profile,
          '/planner-tasks': [{ id: 'task', title: `Task for ${url.searchParams.get('date')}`, notes: '', completed_at: null }],
          '/stewardship/evidence-of-grace': entries.filter(entry => !year || entry.year === Number(year)).slice(0, limit),
          '/deadlines-reminders': ['2026-12-31', '2027-01-01'].map(date => ({
            id: date, title: `Deadline ${date}`, deadline_calendar_date: date, completed: false,
          })),
          '/immigration-appointments': appointment ? [appointment] : [],
        };
        await route.fulfill({ json: fixtures[path] ?? [] });
      });
      return { page, calls };
    };

    for (const [timezone, instant, beforeFinanceMonth, afterFinanceMonth] of [
      ['America/Los_Angeles', '2027-01-01T07:59:40Z', '1', '1'],
      ['Asia/Tokyo', '2026-12-31T14:59:40Z', '12', '12'],
    ]) {
      const { page, calls } = await setup(timezone, instant);
      await page.goto(`${origin}/dashboard`);
      const planLink = date => page.getByRole('link', { name: 'Plan tasks', exact: true })
        .and(page.locator(`a[href="/dashboard/tasks?view=daily&date=${date}"]`));
      await planLink('2026-12-31').waitFor();
      await page.getByRole('heading', { name: 'Q4 2026' }).waitFor();
      await page.getByText('Last day of the quarter').waitFor();
      assert.equal(await page.getByRole('progressbar', { name: 'Quarter progress' }).getAttribute('value'), '100');
      const dueDate = (region, date) => page.getByRole('region', { name: region }).locator(`time[datetime="${date}"]`);
      const next = 'Next commitment';
      assert.equal(await dueDate(next, '2026-12-31').textContent(), 'Today');
      await page.getByText('Due soon', { exact: true }).click();
      assert.equal(await dueDate('Due soon', '2027-01-01').textContent(), 'Tomorrow');
      assert.ok(calls.some(([path, query]) => path === '/financial-dashboard' && query.month === beforeFinanceMonth));
      await page.clock.runFor(21000);
      await planLink('2027-01-01').waitFor();
      assert.ok(!calls.some(([path]) => path === '/planner-tasks'));
      await page.getByRole('heading', { name: 'Q1 2027' }).waitFor();
      await page.getByText('89 days remaining').waitFor();
      assert.equal(await dueDate('Needs attention', '2026-12-31').textContent(), '1 day overdue');
      assert.equal(await dueDate(next, '2027-01-01').textContent(), 'Today');
      assert.ok(calls.filter(([path]) => path === '/financial-dashboard').every(([, query]) => query.month === afterFinanceMonth));
      assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
      await page.getByRole('link', { name: 'Grace log', exact: true }).click();
      await page.getByLabel('Year', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('Year', { exact: true }).locator('option[value="2028"]').count(), 1);
      await page.close();
    }

    const utc = await setup('Asia/Tokyo', '2026-12-31T23:59:40Z');
    await utc.page.goto(`${origin}/dashboard`);
    await utc.page.getByRole('region', { name: 'Today' }).locator('time[datetime="2027-01-01"]').waitFor();
    await Promise.all([
      utc.page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/financial-dashboard') && searchParams.get('month') === '1' && searchParams.get('year') === '2027';
      }),
      utc.page.clock.runFor(21000),
    ]);
    await utc.page.getByRole('region', { name: 'Today' }).locator('time[datetime="2027-01-01"]').waitFor();
    await utc.page.close();

    const { page, calls } = await setup('America/Los_Angeles', '2026-10-19T06:59:40Z',
      { id: 'visit', title: 'Synthetic appointment', appointment_date: '2026-10-19', status: 'scheduled' });
    await page.goto(`${origin}/dashboard/tasks?view=weekly`);
    await page.getByText('Oct 12 – Oct 18, 2026', { exact: true }).waitFor();
    await page.clock.runFor(21000);
    await page.getByText('Oct 19 – Oct 25, 2026', { exact: true }).waitFor();
    assert.ok(calls.some(([path, query]) => path === '/planner-tasks' && query.period === 'weekly' && query.date === '2026-10-19'));
    await page.goto(`${origin}/dashboard`);
    await page.getByRole('link', { name: 'Quarterly Audit', exact: true }).waitFor();
    const nextAppointment = page.getByRole('region', { name: 'Next commitment' }).getByRole('link', { name: 'Synthetic appointment' });
    assert.match(await nextAppointment.getAttribute('href'), /view=appointments&appointment=visit$/);
    await page.getByText('Newer entry 3').waitFor();
    assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
    await page.goto(`${origin}/dashboard?year=2025&previous=1`);
    await page.getByText('Older entry in selected year').waitFor();
    assert.equal(await page.getByText('Newer entry 3').count(), 0);
    assert.ok(calls.some(([path, query]) => path === '/stewardship/evidence-of-grace' && query.year === '2024' && query.limit === '3'));
    await page.getByRole('link', { name: 'Grace log', exact: true }).click();
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2025&previous=1');
    const graceYear = page.getByLabel('Year', { exact: true });
    assert.equal(await graceYear.inputValue(), '2024');
    await graceYear.selectOption('2026');
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2026');
    await page.getByText('Newer entry 3').waitFor();
    await page.getByRole('button', { name: 'Sections', exact: true }).click();
    await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('link', { name: 'Dashboard', exact: true }).click();
    await page.waitForURL('**/dashboard');

    const modules = page.getByRole('region', { name: 'Your modules' });
    const tiles = modules.locator('.pillar-tile h3');
    await modules.getByText('Customize modules', { exact: true }).click();
    await modules.getByRole('button', { name: 'Pin Health', exact: true }).click();
    await modules.getByRole('button', { name: 'Hide Finance', exact: true }).click();
    await modules.getByRole('button', { name: 'Move Employment down', exact: true }).click();
    await page.reload();
    await tiles.first().waitFor();
    assert.deepEqual((await tiles.allTextContents()).slice(0, 4), ['Health', 'Identity', 'Immigration', 'Employment']);
    assert.equal(await tiles.getByText('Finance').count(), 0);
    await page.getByRole('link', { name: 'Set your quarterly identity statement' }).click();
    await page.getByRole('textbox', { name: 'Statement', exact: true }).fill('Make steady progress');
    await page.getByRole('button', { name: 'Save statement' }).click();
    await page.getByText('Changes saved.').waitFor();
    await page.goBack();
    await page.getByText('Make steady progress', { exact: true }).waitFor();
    await page.evaluate(() => localStorage.setItem('fixture-user', 'second'));
    await page.reload();
    await tiles.first().waitFor();
    assert.equal(await tiles.first().textContent(), 'Identity');
    assert.ok((await tiles.allTextContents()).includes('Finance'));
    console.log('Dashboard verified: local midnight, UTC month, week and quarter rollover, year-filtered Grace Log, identity editing and per-user module settings.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
