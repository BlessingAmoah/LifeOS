import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { createServer } from 'vite';

test('Health asks which values to keep and saves the choices with disjoint edits', async (t) => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
  await server.listen();
  t.after(() => server.close());
  const browser = await launchSmokeBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({ timezoneId: 'UTC' });
  await context.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
    state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() },
    version: 0,
  })));
  const day = '2026-12-20';
  const id = 'a1b5b8c0-4cab-4224-bd12-a773ff43e080';
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  let log;
  const saves = [];
  await context.route(url => url.origin === origin && url.pathname.startsWith('/api/'), async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === `/api/health/by-date/${day}` && request.method() === 'PATCH') {
      const data = request.postDataJSON();
      saves.push(data);
      if (saves.length === 1) {
        log = { id, logged_on: day, sleep_hours: 7.5, notes: 'Walked', updated_at: `${day}T12:00:00Z` };
      } else if (saves.length === 2) {
        return route.fulfill({ status: 409, json: { log_id: id, conflicts: [
          { field: 'sleep_hours', saved: 7.5, draft: 8 },
          { field: 'notes', saved: 'Walked', draft: 'Stretched' },
        ] } });
      } else {
        log = { ...log, notes: 'Stretched', energy_level: 7 };
      }
      return route.fulfill({ json: log });
    }
    return route.fulfill({ json: pathname === '/api/health' && log ? [log] : [] });
  });
  const openForm = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
    await page.goto(`${origin}/dashboard/health`);
    await page.getByRole('button', { name: 'Log today', exact: true }).click();
    return page;
  };
  const first = await openForm();
  const second = await openForm();
  await first.getByLabel('Sleep (hours)').fill('7.5');
  await first.getByLabel('Notes', { exact: true }).fill('Walked');
  await second.getByLabel('Sleep (hours)').fill('8');
  await second.getByLabel('Energy (1–10)').fill('7');
  await second.getByLabel('Notes', { exact: true }).fill('Stretched');
  await first.getByRole('button', { name: 'Save log' }).click();
  await first.getByText('Sleep: 7.5 h.').waitFor();
  await second.getByRole('button', { name: 'Save log' }).click();
  const panel = second.getByRole('region', { name: 'Which values do you want to keep?' });
  await panel.waitFor();
  assert.equal(await panel.getByRole('heading').evaluate(el => el === document.activeElement), true);
  const saveChoices = second.getByRole('button', { name: 'Save choices' });
  assert.equal(await saveChoices.isDisabled(), true);
  await panel.getByRole('radio', { name: 'Keep saved value: 7.5' }).check();
  assert.equal(await saveChoices.isDisabled(), true);
  await panel.getByRole('radio', { name: 'Keep my value: Stretched' }).check();
  await saveChoices.click();
  await second.getByText(/Sleep: 7\.5 h\. Energy: 7\/10/).waitFor();
  assert.deepEqual(saves, [
    { changes: { sleep_hours: { before: null, after: 7.5 }, notes: { before: null, after: 'Walked' } } },
    { changes: { sleep_hours: { before: null, after: 8 }, energy_level: { before: null, after: 7 },
      notes: { before: null, after: 'Stretched' } } },
    { log_id: id, changes: { sleep_hours: { before: 7.5, after: 7.5 }, energy_level: { before: null, after: 7 },
      notes: { before: 'Walked', after: 'Stretched' } } },
  ]);
});
