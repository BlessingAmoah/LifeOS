import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';

test('Planner reviews selected periods, previews exact moves, and recovers a stale plan item on mobile', { timeout: 45000 }, async t => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } });
  await server.listen();
  t.after(() => server.close());
  const browser = await launchSmokeBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 640 } });
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2027-01-01T00:30:00Z'));
  await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
    state: { isAuthenticated: true, token: 'fixture', user: { id: 'weekly-review', is_verified: true }, lastActivityAt: Date.now() },
    version: 0,
  })));
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const source = '2026-12-28';
  const item = (id, title, version, complete = false) => ({ id, title, notes: '', review_version: `r:${version}`,
    completed_at: complete ? '2026-12-30T12:00:00Z' : null });
  const weekly = [item('carry', 'Carry forward', 21), item('stale', 'Draft outline', 22),
    item('leave', 'Leave as is', 23), item('done', 'Already finished', 24, true)];
  const yearly = item('annual', 'Annual plan', 31);
  const quarters = ['01', '04', '07', '10'].map(month => ({ date: `2027-${month}-01`, total: 3, completed: 1 }));
  const requests = [];
  const calendarRequests = [];
  const writes = [];
  let monthUnavailable = true;
  await page.route(url => url.origin === origin && url.pathname.startsWith('/api/'), async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/api/planner-tasks/calendar') {
      const from = searchParams.get('from');
      const to = searchParams.get('to');
      calendarRequests.push([from, to]);
      return route.fulfill({ json: [
        { ...item('dated', 'Dated check-in', 1, true), period: 'daily', starts_on: '2026-12-30' },
        { ...item('stray', 'Not due in this range', 2), period: 'todo', starts_on: from, due_on: '2028-01-01' },
        { ...item('repeat.2027-02-03', 'Recurring reminder', 3), period: 'todo', due_on: '2027-02-03' },
        { ...item('plan', 'Not a dated task', 4), period: 'weekly', starts_on: from },
      ] });
    }
    if (pathname === '/api/planner-tasks' && searchParams.get('period') === 'daily' && searchParams.get('date') === '2026-12-30') {
      return route.fulfill({ json: [item('dated', 'Dated check-in', 1, true), item('open', 'Open check-in', 2)] });
    }
    if (pathname === '/api/planner-tasks/period-review') {
      const period = searchParams.get('period');
      const date = searchParams.get('date');
      requests.push([period, date]);
      if (period === 'monthly' && monthUnavailable) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
      const items = period === 'weekly' && date === source ? weekly
        : period === 'yearly' && date === '2027-01-01' && !writes.some(([id]) => id === 'annual') ? [yearly] : [];
      const breakdown = period === 'monthly' ? [{ date: '2027-01-04', total: 2, completed: 1 }] : period === 'yearly' ? quarters : [];
      return route.fulfill({ json: { items, dated: { total: 3, completed: 2 }, breakdown } });
    }
    if (pathname.endsWith('/period-review') && request.method() === 'PATCH') {
      const id = pathname.split('/').at(-2);
      const body = request.postDataJSON();
      writes.push([id, body]);
      const position = weekly.findIndex(item => item.id === id);
      if (id === 'stale' && body.expected_review === 'r:22') {
        weekly[position] = item(id, 'Updated outline', 25);
        return route.fulfill({ status: 409, json: { code: 'stale_review', error: 'This plan item changed.' } });
      }
      if (id === 'carry') weekly.splice(position, 1);
      if (id === 'stale') weekly[position] = item(id, 'Updated outline', 26, true);
      return route.fulfill({ status: 204 });
    }
    if (pathname === '/api/habits') return route.fulfill({ json: [1, 2].map(() => ({
      id: 'habit', name: 'Read', frequency: 'daily', recurring: true, scheduled_on: source,
      calendarDataWithStatus: [{ date: source, status: 'completed' }, { date: '2026-12-30', status: 'not_today' }],
    })) });
    if (pathname === '/api/stewardship/current-quarter') return route.fulfill({ json: { year: 2026, quarter: 'Q4' } });
    return route.fulfill({ json: pathname === '/api/profiles' ? {} : [] });
  });
  await page.goto(`${origin}/dashboard/planner/tasks?view=weekly&date=2026-12-31`);
  await page.getByRole('link', { name: 'Review', exact: true }).press('Enter');
  const selector = page.getByLabel('Review period');
  const activity = page.getByRole('button', { name: 'Tasks and habits', exact: true });
  const details = page.getByRole('dialog', { name: 'Tasks and habits' });
  const openActivity = async () => {
    assert.equal(await page.getByText(/Dated tasks:|Habit occurrences:/).count(), 0);
    await activity.press('Enter');
    await details.waitFor();
  };
  const closeActivity = async () => {
    await page.keyboard.press('Escape');
    await details.waitFor({ state: 'hidden' });
    await activity.and(page.locator(':focus')).waitFor();
  };
  const range = (...dates) => page.waitForFunction(expected => {
    const header = document.querySelector('.planner-review [aria-labelledby="planner-review-progress"]');
    return JSON.stringify([...header?.querySelectorAll('time') ?? []].map(time => time.dateTime)) === JSON.stringify(expected);
  }, dates);
  await range(source, '2027-01-03');
  assert.equal(await selector.inputValue(), 'weekly');
  assert.deepEqual(calendarRequests, []);
  const progress = page.getByRole('region', { name: 'Activity progress', exact: true });
  for (const [label, completed, total] of [['Plan items', 1, 4], ['Dated tasks', 2, 3], ['Habit occurrences', 1, 7]]) {
    const metric = progress.getByRole('progressbar', { name: `${label} completed`, exact: true });
    await metric.waitFor();
    assert.deepEqual(await metric.evaluate(bar => [bar.value, bar.max]), [completed, total]);
  }
  await progress.getByText('1 of 7 completed · 1 skipped', { exact: true }).waitFor();
  await openActivity();
  await details.getByText('1 of 4 plan items completed.').waitFor();
  await details.getByText('Dated tasks: 2 of 3 completed.').waitFor();
  await details.getByText('Habit occurrences: 1 of 7 completed; 1 skipped.').waitFor();
  await details.getByRole('list', { name: 'Habits' }).getByText(/Read.*1 of 7 completed; 1 skipped/).waitFor();
  const dated = details.getByRole('list', { name: 'Dated tasks' });
  await dated.getByText(/Dated check-in.*Completed/).waitFor();
  assert.equal(await dated.getByRole('listitem').count(), 1);
  assert.deepEqual(calendarRequests[0], [source, '2027-01-03']);
  await closeActivity();
  await page.getByRole('button', { name: 'Previous week' }).click();
  await range('2026-12-21', '2026-12-27');
  await page.getByRole('button', { name: 'Next week' }).click();
  await range(source, '2027-01-03');
  await openActivity();
  const taskLink = page.getByRole('link', { name: 'Carry forward', exact: true });
  await taskLink.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => scrollY);
  await taskLink.click();
  await page.waitForURL(url => url.searchParams.get('task') === 'carry');
  await page.goBack();
  await range(source, '2027-01-03');
  await taskLink.and(page.locator(':focus')).waitFor();
  assert.equal(await page.evaluate(() => scrollY), scroll);
  const calendarLink = page.getByRole('link', { name: /Open Calendar at/ });
  await calendarLink.click();
  await page.waitForURL(url => url.pathname.endsWith('/planner/calendar') && url.searchParams.get('date') === source);
  await page.goBack();
  await calendarLink.and(page.locator(':focus')).waitFor();
  await closeActivity();

  const trigger = page.getByRole('button', { name: 'Review week', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Review week' });
  const preview = async () => {
    await trigger.press('Enter');
    const mover = dialog.getByRole('group', { name: 'Carry forward' });
    await mover.getByLabel('Action').selectOption('move');
    await mover.getByLabel('Date in destination week').fill('2027-01-06');
    await dialog.getByRole('group', { name: 'Draft outline' }).getByLabel('Action').selectOption('complete');
    await dialog.getByRole('button', { name: 'Preview changes' }).press('Enter');
    await dialog.getByText(/Move to 2027-01-04 through 2027-01-10/).waitFor();
    await dialog.getByText(/Source plan: 2026-12-28 through 2027-01-03/).waitFor();
  };
  await preview();
  await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
  assert.deepEqual(writes, []);
  assert.ok(await trigger.evaluate(el => el === document.activeElement));
  await preview();
  const blocked = page.getByRole('alertdialog', { name: 'Unsaved changes' });
  await page.evaluate(() => history.back());
  await blocked.getByRole('button', { name: 'Keep reviewing' }).click();
  await dialog.getByText(/Move to 2027-01-04 through 2027-01-10/).waitFor();
  await page.evaluate(() => history.back());
  await blocked.getByRole('button', { name: 'Discard', exact: true }).click();
  await range('2026-12-21', '2026-12-27');
  assert.deepEqual(writes, []);
  await page.getByRole('button', { name: 'Next week' }).click();
  await range(source, '2027-01-03');
  await preview();
  const save = dialog.getByRole('button', { name: 'Save changes' });
  await save.scrollIntoViewIfNeeded();
  const box = await save.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 320 && box.height >= 44);
  await save.press('Enter');
  await dialog.getByText('This plan item changed.').waitFor();
  await dialog.getByText(/1 saved/).waitFor();
  await dialog.getByRole('link', { name: 'Open week review for 2027-01-04' }).waitFor();
  assert.equal(await dialog.getByText(/Move to 2027/).count(), 0);
  await dialog.getByRole('button', { name: 'Use latest plan item for Updated outline' }).click();
  await save.click();
  await page.getByText('Week review saved: 2 changes.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Open week review for 2027-01-04' }).getAttribute('href'),
    '/dashboard/planner?view=review&period=weekly&date=2027-01-04');
  assert.deepEqual(writes, [
    ['carry', { period: 'weekly', from: source, expected_review: 'r:21', action: 'move', to: '2027-01-04' }],
    ['stale', { period: 'weekly', from: source, expected_review: 'r:22', action: 'complete' }],
    ['stale', { period: 'weekly', from: source, expected_review: 'r:25', action: 'complete' }],
  ]);
  await openActivity();
  await details.getByText('Leave as is', { exact: true }).waitFor();
  await closeActivity();

  await selector.selectOption('monthly');
  await page.getByLabel('Go to review date').fill('2027-01-20');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await range('2027-01-01', '2027-01-31');
  await openActivity();
  await page.getByText('Could not load plan items or dated task progress.').waitFor();
  assert.equal(await page.getByText('0 of 0 plan items completed.').count(), 0);
  monthUnavailable = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  const weeklyProgress = page.getByRole('region', { name: 'Weekly plan progress' });
  await weeklyProgress.getByText('1 of 2 plan items completed').waitFor();
  await details.getByText('No dated tasks in this range.').waitFor();
  const weekLink = weeklyProgress.getByRole('link', { name: /Week of Jan 4/ });
  await weekLink.click();
  await range('2027-01-04', '2027-01-10');
  await page.goBack();
  await range('2027-01-01', '2027-01-31');
  await weekLink.and(page.locator(':focus')).waitFor();
  await closeActivity();

  await selector.selectOption('quarterly');
  await range('2027-01-01', '2027-03-31');
  const audit = page.getByRole('link', { name: 'open the matching Quarterly Audit' });
  assert.equal(await audit.getAttribute('href'), '/dashboard/quarterly-audit?year=2027&auditQuarter=Q1');
  await audit.click();
  await page.getByRole('heading', { name: 'Quarterly Audit', exact: true }).waitFor();
  await page.goBack();
  await range('2027-01-01', '2027-03-31');
  await audit.and(page.locator(':focus')).waitFor();
  await page.getByRole('button', { name: 'Previous quarter' }).click();
  await range('2026-10-01', '2026-12-31');
  await page.getByRole('button', { name: 'Next quarter' }).click();
  await openActivity();
  await details.getByRole('button', { name: 'Next activity month' }).click();
  await dated.getByText(/Recurring reminder.*Open/).waitFor();
  assert.ok(calendarRequests.some(([from, to]) => from === '2027-02-01' && to === '2027-02-28'));
  const laterCalendar = details.getByRole('link', { name: /Open Calendar at Feb 1/ });
  await laterCalendar.click();
  await page.waitForURL(url => url.pathname.endsWith('/planner/calendar') && url.searchParams.get('date') === '2027-02-01');
  await page.goBack();
  await laterCalendar.and(page.locator(':focus')).waitFor();
  await closeActivity();
  await selector.selectOption('yearly');
  await range('2027-01-01', '2027-12-31');
  await page.getByRole('link', { name: 'Open Resolutions' }).waitFor();
  await openActivity();
  await page.getByRole('link', { name: 'Q4 2027' }).waitFor();
  assert.equal(await page.getByRole('region', { name: 'Quarterly plan progress' }).getByRole('link').count(), 4);
  await details.getByRole('button', { name: 'Next activity month' }).click();
  await dated.getByText(/Recurring reminder.*Open/).waitFor();
  assert.ok(await details.evaluate(el => el.scrollWidth <= el.clientWidth));
  await closeActivity();
  await page.getByRole('button', { name: 'Review year' }).click();
  const yearDialog = page.getByRole('dialog', { name: 'Review year' });
  await yearDialog.getByLabel('Action').selectOption('move');
  await yearDialog.getByRole('button', { name: 'Preview changes' }).click();
  await yearDialog.getByText(/Move to 2028-01-01 through 2028-12-31/).waitFor();
  await yearDialog.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Year review saved: 1 change.').waitFor();
  assert.deepEqual(writes.at(-1), ['annual', { period: 'yearly', from: '2027-01-01', expected_review: 'r:31', action: 'move', to: '2028-01-01' }]);

  await selector.selectOption('daily');
  await page.getByRole('button', { name: 'Current day' }).click();
  await range('2026-12-31');
  await page.getByRole('button', { name: 'Previous day' }).click();
  await range('2026-12-30');
  await openActivity();
  await dated.getByText(/Dated check-in.*Completed/).waitFor();
  await dated.getByText(/Open check-in.*Open/).waitFor();
  await details.getByRole('list', { name: 'Habits' }).getByText(/Read.*Skipped/).waitFor();
  await closeActivity();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(requests.some(([period, date]) => period === 'monthly' && date === '2027-01-01'));
});
