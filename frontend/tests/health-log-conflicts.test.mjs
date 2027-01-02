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
  const past = { id: 'past', logged_on: '2026-12-19', sleep_hours: 0, mood: '😌', notes: 'Past note' };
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
    return route.fulfill({ json: pathname === '/api/health' ? (log ? [log, past] : [past]) : [] });
  });
  const openForm = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
    await page.goto(`${origin}/dashboard/health`);
    const today = page.getByRole('region', { name: 'Today’s check-in' });
    const recent = page.getByRole('region', { name: 'Recent check-ins' });
    await today.getByText('Not logged yet', { exact: true }).waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const [a, b] = await Promise.all([today.boundingBox(), recent.boundingBox()]);
      assert.ok(width === 1280 ? b.x >= a.x + a.width : b.y >= a.y + a.height);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    const pastLog = recent.getByRole('button', { name: 'View check-in for Saturday, December 19, 2026' });
    await pastLog.getByText('Sleep: 0 h · Mood: Calm', { exact: true }).waitFor();
    await pastLog.click();
    const preview = page.getByRole('dialog', { name: 'Saturday, December 19, 2026' });
    await preview.getByText('Past note').waitFor();
    await preview.getByRole('button', { name: 'Close', exact: true }).click();
    await pastLog.and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: 'Log today', exact: true }).click();
    return page;
  };
  const first = await openForm();
  const second = await openForm();
  await first.getByRole('button', { name: 'Save check-in' }).click();
  await first.getByRole('alert').getByText('Add at least one item before saving your check-in.').waitFor();
  assert.equal(saves.length, 0);
  for (const page of [first, second]) {
    const meals = page.getByText('Meals and notes', { exact: true });
    assert.equal(await page.getByLabel('Notes', { exact: true }).isVisible(), false);
    assert.equal(await page.getByLabel('Steps for the day').isVisible(), false);
    assert.equal(await page.getByLabel('Weight', { exact: true }).isVisible(), false);
    await meals.press('Enter');
  }
  await first.getByLabel('Sleep (hours)').fill('7.5');
  await first.getByLabel('Notes', { exact: true }).fill('Walked');
  await second.getByLabel('Sleep (hours)').fill('8');
  await second.getByLabel('Energy (1–10)').fill('7');
  await second.getByLabel('Notes', { exact: true }).fill('Stretched');
  await first.getByRole('button', { name: 'Save check-in' }).click();
  await first.getByRole('region', { name: 'Today’s check-in' }).getByText('7.5 h', { exact: true }).waitFor();
  await second.getByRole('button', { name: 'Save check-in' }).click();
  const panel = second.getByRole('region', { name: 'Which values do you want to keep?' });
  await panel.waitFor();
  assert.equal(await panel.getByRole('heading').evaluate(el => el === document.activeElement), true);
  const saveChoices = second.getByRole('button', { name: 'Save choices' });
  assert.equal(await saveChoices.isDisabled(), true);
  await panel.getByRole('radio', { name: 'Keep saved value: 7.5' }).check();
  assert.equal(await saveChoices.isDisabled(), true);
  await panel.getByRole('radio', { name: 'Keep my value: Stretched' }).check();
  await saveChoices.click();
  const saved = second.getByRole('region', { name: 'Today’s check-in' });
  await saved.getByText('Logged today', { exact: true }).waitFor();
  await saved.getByText('7.5 h', { exact: true }).waitFor();
  await saved.getByText('7/10', { exact: true }).waitFor();
  assert.equal(await saved.getByText('Not recorded', { exact: true }).count(), 0);
  const savedNotes = saved.getByText(/Notes: Stretched/);
  assert.equal(await savedNotes.isVisible(), false);
  await saved.getByText('More recorded details', { exact: true }).click();
  await savedNotes.waitFor();
  await saved.getByRole('button', { name: 'Update today’s log' }).click();
  assert.equal(await second.getByLabel('Notes', { exact: true }).inputValue(), 'Stretched');
  assert.equal(await second.getByLabel('Notes', { exact: true }).isVisible(), true);
  await second.getByRole('button', { name: 'Cancel', exact: true }).click();
  await saved.getByRole('button', { name: 'Update today’s log' }).and(second.locator(':focus')).waitFor();
  assert.equal(await second.getByRole('listitem').filter({ has: second.getByRole('button', { name: /^View check-in for/ }) }).count(), 1);
  assert.deepEqual(saves, [
    { changes: { sleep_hours: { before: null, after: 7.5 }, notes: { before: null, after: 'Walked' } } },
    { changes: { sleep_hours: { before: null, after: 8 }, energy_level: { before: null, after: 7 },
      notes: { before: null, after: 'Stretched' } } },
    { log_id: id, changes: { sleep_hours: { before: 7.5, after: 7.5 }, energy_level: { before: null, after: 7 },
      notes: { before: 'Walked', after: 'Stretched' } } },
  ]);
});
