import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';

test('day review recovers a stale row without replaying saved changes or dropping a retry', async t => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
  await server.listen();
  t.after(() => server.close());
  const browser = await launchSmokeBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'America/Los_Angeles' });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date('2026-12-21T20:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
    state: { isAuthenticated: true, token: 'fixture', user: { id: 'reviewer', is_verified: true }, lastActivityAt: Date.now() },
    version: 0,
  })));
  const today = '2026-12-21';
  const tomorrow = '2026-12-22';
  const edit = { id: 'edit', title: 'Write notes', completed_at: null, review_version: 'r:11' };
  const move = { id: 'move', title: 'Plan errands', completed_at: null, due_on: today, review_version: 'r:12' };
  const habit = { id: 'walk', name: 'Walk', frequency: 'daily', recurring: true, review_version: '13', calendarDataWithStatus: [] };
  const writes = [];
  const unexpected = [];
  let scans = 0;
  const duringSave = Promise.withResolvers();
  const isScan = request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/planner-activities/auto-overlaps';
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  await page.route(url => url.origin === origin && url.pathname.startsWith('/api/'), async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (request.method() === 'GET') {
      if (pathname === '/api/planner-activities/auto-overlaps') return route.fulfill({ json: { rows: [], more: false } });
      if (writes.length === 3 && pathname === '/api/planner-tasks') await duringSave.promise;
      if (pathname.endsWith('/planner-tasks')) return route.fulfill({
        json: searchParams.get('period') === 'daily' ? [edit] : [move],
      });
      if (pathname.endsWith('/habits')) return route.fulfill({ json: [habit] });
      return route.fulfill({ json: pathname.endsWith('/profiles') ? {} : [] });
    }
    if (isScan(request)) {
      scans += 1;
      await route.fulfill({ json: { merged: 0 } });
      if (scans === 2) duringSave.resolve();
      return;
    }
    if (!['PATCH /api/planner-tasks/edit/completion', 'PATCH /api/planner-tasks/move/reschedule', 'POST /api/habits/walk/logs']
      .includes(`${request.method()} ${pathname}`)) {
      unexpected.push(`${request.method()} ${pathname}`);
      return route.fulfill({ status: 400, json: { error: 'Unexpected write' } });
    }
    const [, , , id, action] = pathname.split('/');
    writes.push([id, action, request.postDataJSON()]);
    if (id === 'edit' && edit.review_version === 'r:11') {
      edit.title = 'Write updated notes';
      edit.review_version = 'r:14';
      return route.fulfill({ status: 409, json: { code: 'stale_review', error: 'This occurrence changed after you opened the review.' } });
    }
    if (id === 'move' && writes.filter(([key]) => key === id).length === 1) {
      return route.fulfill({ status: 503, json: { error: 'Could not reschedule yet.' } });
    }
    return route.fulfill({ status: 204 });
  });
  const initialScan = page.waitForResponse(response => isScan(response.request()));
  await page.goto(`${origin}/dashboard/planner`);
  await initialScan;
  await page.getByRole('link', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Review day' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review day' });
  for (const [name, choice] of [['Write notes', 'complete'], ['Plan errands', 'move'], ['Walk', 'skip']]) {
    await dialog.getByRole('group', { name }).getByRole('combobox').selectOption(choice);
  }
  await dialog.getByRole('button', { name: 'Preview changes' }).click();
  const saveScan = page.waitForResponse(response => isScan(response.request()));
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await saveScan;
  assert.equal(writes.length, 3, 'the second scan overlapped the first Save');
  await dialog.getByText('This occurrence changed after you opened the review.').waitFor();
  await dialog.getByText('Could not reschedule yet.').waitFor();
  await dialog.getByRole('button', { name: 'Retry failed changes' }).click();
  await dialog.getByText('2 saved. Already saved changes will not be repeated.').waitFor();
  assert.deepEqual(writes.slice(0, 3).map(([id]) => id).sort(), ['edit', 'move', 'walk']);
  assert.deepEqual(writes.slice(3).map(([id]) => id), ['move']);
  await dialog.getByRole('button', { name: 'Use latest occurrence for Write updated notes' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Day review saved: 3 changes.').waitFor();
  const reschedule = { from: today, to: tomorrow, expected_review: 'r:12' };
  assert.deepEqual(writes.slice(0, 3).sort(([a], [b]) => a.localeCompare(b)), [
    ['edit', 'completion', { completed: true, review_on: today, expected_review: 'r:11' }],
    ['move', 'reschedule', reschedule],
    ['walk', 'logs', { completed_on: today, status: 'not_today', expected_review: '13|' }],
  ]);
  assert.deepEqual(writes.slice(3), [
    ['move', 'reschedule', reschedule],
    ['edit', 'completion', { completed: true, review_on: today, expected_review: 'r:14' }],
  ]);
  assert.deepEqual(unexpected, []);
});
