import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const setup = async (timezoneId, timestamp, appointment = null, identityStatement = '', moduleFixtures = {}, todos = []) => {
      const page = await browser.newPage({ timezoneId, viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(5000);
      const time = new Date(timestamp);
      await page.clock.install({ time });
      await page.addInitScript(() => {
        if (localStorage.getItem('fixture-manual-sign-in')) return;
        const user = localStorage.getItem('fixture-user') ?? 'first';
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id: user, is_verified: true },
            lastActivityAt: Date.now() },
          version: 0,
        }));
      });
      const calls = [];
      let profile = { identityStatement, identityStatementNotes: 'Identity card notes must never appear on Home' };
      const entries = [
        ...[1, 2, 3].map(id => ({ id, year: 2026, title: `Newer entry ${id}` })),
        { id: 4, year: 2024, title: 'Older entry in selected year' },
      ].map(entry => ({ ...entry, created_at: `${entry.year}-12-0${entry.id}T00:00:00Z`, pillar: 'identity',
        quarter: 'Q4', description: 'A moment worth remembering.', testimony: entry.id === 3 ? 'Practiced patient listening.' : null }));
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
        const moduleFixture = moduleFixtures[path];
        if (moduleFixture) {
          await moduleFixture.wait;
          await route.fulfill({ json: moduleFixture.json, status: moduleFixture.status });
          return;
        }
        const year = url.searchParams.get('year');
        const pillar = url.searchParams.get('pillar');
        const limit = Number(url.searchParams.get('limit') ?? entries.length);
        const fixtures = {
          '/profiles': profile,
          '/profiles/identity-records/statements': {
            yearly: `Theme for ${url.searchParams.get('date')?.slice(0, 4)}`,
            quarterly: `Quarter focus on ${url.searchParams.get('date')}`,
          },
          '/planner-tasks': url.searchParams.get('period') === 'todo' ? todos
            : [{ id: 'task', title: `Task for ${url.searchParams.get('date')}`, notes: '', completed_at: null, review_version: 'r:44' }],
          '/stewardship/evidence-of-grace': entries.filter(entry =>
            (!year || entry.year === Number(year)) && (!pillar || entry.pillar === pillar)).slice(0, limit),
          '/deadlines-reminders': ['2026-12-31', '2027-01-01'].map(date => ({
            id: date, title: `Deadline ${date}`, deadline_calendar_date: date, completed: false,
          })),
          '/immigration-appointments': appointment ? [appointment] : [],
          '/stewardship/growth/christian_life': { content: {}, updated_at: null },
          '/stewardship/growth/personal_growth': { content: {}, updated_at: null },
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
      await page.setViewportSize({ width: 390, height: 568 });
      await page.goto(`${origin}/dashboard`);
      const planLink = date => page.getByRole('region', { name: 'Today', exact: true }).getByRole('link', { name: `Task for ${date}`, exact: true });
      await planLink('2026-12-31').waitFor();
      await page.getByRole('heading', { name: /^Home Thursday/ }).waitFor();
      assert.equal(await page.getByText('Identity card notes must never appear on Home').count(), 0);
      await page.getByRole('region', { name: 'Year theme' }).getByText('Theme for 2026', { exact: true }).waitFor();
      await page.getByRole('region', { name: 'Quarter theme' }).getByText('Quarter focus on 2026-12-31', { exact: true }).waitFor();
      await page.getByText('Q4 2026 · Last day').waitFor();
      assert.equal(await page.getByRole('progressbar', { name: 'Quarter progress' }).getAttribute('value'), '100');
      await page.getByRole('list', { name: 'At a glance' }).getByText('100%', { exact: true }).waitFor();
      const otherToday = page.getByRole('region', { name: 'Needs attention', exact: true });
      const dueDate = date => otherToday.locator(`time[datetime="${date}"]`);
      await dueDate('2026-12-31').waitFor();
      assert.equal(await dueDate('2026-12-31').textContent(), 'Today');
      assert.equal(await dueDate('2027-01-01').count(), 0);
      assert.ok(!calls.some(([path]) => ['/financial-dashboard', '/net-worth/live', '/stewardship/evidence-of-grace'].includes(path)),
        'Reminders should be available before offscreen finance and Grace requests start');
      await page.getByRole('region', { name: 'Workspace overview' }).getByRole('heading', { name: 'Finance', exact: true }).scrollIntoViewIfNeeded();
      await page.getByText('Loading savings rate…', { exact: true }).waitFor({ state: 'hidden' });
      assert.ok(calls.some(([path, query]) => path === '/financial-dashboard' && query.month === beforeFinanceMonth));
      await otherToday.getByRole('button', { name: 'Snooze Deadline 2026-12-31', exact: true }).click();
      const snooze = page.getByRole('dialog', { name: 'Snooze Deadline 2026-12-31' });
      await snooze.getByRole('button', { name: 'Tomorrow at 8 AM', exact: true }).click();
      await page.getByText('Snoozed (1)', { exact: true }).waitFor();
      await page.clock.runFor(21000);
      await planLink('2027-01-01').waitFor();
      assert.deepEqual(calls.filter(([path, query]) => path === '/planner-tasks' && query.period === 'daily')
        .map(([, query]) => query.date), ['2026-12-31', '2027-01-01']);
      await page.getByRole('heading', { name: /^Home Friday/ }).waitFor();
      await page.getByRole('region', { name: 'Year theme' }).getByText('Theme for 2027', { exact: true }).waitFor();
      await page.getByRole('region', { name: 'Quarter theme' }).getByText('Quarter focus on 2027-01-01', { exact: true }).waitFor();
      await page.getByText('Q1 2027 · 89 days remaining').waitFor();
      assert.equal(await dueDate('2026-12-31').count(), 0);
      assert.equal(await page.getByText('Snoozed (1)', { exact: true }).count(), 0);
      await dueDate('2027-01-01').waitFor();
      assert.equal(await dueDate('2027-01-01').textContent(), 'Today');
      assert.ok(calls.filter(([path]) => path === '/financial-dashboard').every(([, query]) => query.month === afterFinanceMonth));
      assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
      await page.getByRole('link', { name: 'Open quarter theme' }).click();
      const period = page.getByRole('combobox', { name: 'Period', exact: true });
      await period.waitFor();
      assert.equal(await period.inputValue(), 'quarterly');
      assert.equal(await page.getByRole('spinbutton', { name: 'Year', exact: true }).inputValue(), '2027');
      await page.goBack();
      await page.getByRole('link', { name: 'View full history', exact: true }).click();
      await page.getByLabel('Year', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('Year', { exact: true }).locator('option[value="2028"]').count(), 1);
      await page.close();
    }

    const utc = await setup('Asia/Tokyo', '2026-12-31T23:59:40Z');
    await utc.page.goto(`${origin}/dashboard`);
    await utc.page.locator('.dashboard-quarter time[datetime="2027-01-01"]').waitFor();
    await utc.page.getByRole('heading', { name: 'Finance', exact: true }).scrollIntoViewIfNeeded();
    await Promise.all([
      utc.page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/financial-dashboard') && searchParams.get('month') === '1' && searchParams.get('year') === '2027';
      }),
      utc.page.clock.runFor(21000),
    ]);
    await utc.page.locator('.dashboard-quarter time[datetime="2027-01-01"]').waitFor();
    await utc.page.close();

    const due = await setup('America/Los_Angeles', '2027-01-01T07:59:40Z', null, '', {}, [
      { id: 'renew', title: 'Renew membership', due_on: '2027-01-01', notes: '', completed_at: null },
    ]);
    await due.page.goto(`${origin}/dashboard`);
    const dueLink = due.page.getByRole('region', { name: 'Today', exact: true })
      .getByRole('link', { name: 'Renew membership', exact: true });
    await due.page.getByRole('link', { name: 'Task for 2026-12-31', exact: true }).waitFor();
    assert.equal(await dueLink.count(), 0, 'The to-do is not due before local midnight even if the UTC date has rolled over');
    await due.page.clock.runFor(21000);
    await dueLink.click();
    const dueCard = due.page.getByRole('region', { name: 'Tasks', exact: true }).getByRole('listitem')
      .filter({ has: due.page.getByRole('checkbox', { name: 'Complete Renew membership' }) });
    await dueCard.and(due.page.locator(':focus')).waitFor();
    await dueCard.getByRole('checkbox', { name: 'Complete Renew membership' }).waitFor();
    await due.page.close();

    const older = { id: 'older-todo', title: 'Very old to-do', due_on: '2026-01-01', notes: '', completed_at: null };
    const overlap = { id: 'overlap-todo', title: 'Overlapping to-do', due_on: '2026-12-29', notes: '', completed_at: null };
    const previousDay = { date: '2027-01-02', status: 'completed', version: '59' };
    const journalHabit = { id: 'journal-habit', name: 'Reflect', frequency: 'daily', review_version: '60',
      calendarDataWithStatus: [previousDay, { date: '2027-01-03', status: 'partial', version: '61' }] };
    const recovery = await setup('UTC', '2027-01-03T23:58:00Z', null, '', {
      '/planner-tasks/calendar': { json: [{ ...overlap, period: 'todo' }] },
      '/habits': { json: [journalHabit] },
    }, [older, overlap]);
    let failUndo = true;
    const statuses = [];
    await recovery.page.route('**/habits/journal-habit/logs', async route => {
      const { status, completed_on, expected_version } = route.request().postDataJSON();
      assert.equal(completed_on, '2027-01-03');
      statuses.push(status);
      if (status === 'partial') {
        assert.equal(expected_version, '61');
        if (failUndo) return route.fulfill({ status: 503, json: { error: 'Try again' } });
      }
      journalHabit.calendarDataWithStatus = [previousDay, { date: completed_on, status, version: '61' }];
      await route.fulfill({ status: 201, json: { id: 'existing-log', version: '61' } });
    });
    await recovery.page.goto(`${origin}/dashboard`);
    const recoveryToday = recovery.page.getByRole('region', { name: 'Today', exact: true });
    await recoveryToday.getByText('0 of 2 done').waitFor();
    assert.equal(await recovery.page.getByText(/Very old to-do|Overlapping to-do/).count(), 0);
    await recoveryToday.getByRole('checkbox', { name: 'Complete Reflect' }).evaluate(control => {
      control.click();
      control.click();
    });
    await recoveryToday.getByText('1 of 2 done').waitFor();
    await recoveryToday.getByRole('link', { name: 'Open Planner' }).click();
    await recovery.page.getByRole('link', { name: 'Overdue (2)' }).waitFor();
    const undo = recovery.page.getByRole('button', { name: 'Undo', exact: true });
    await undo.click();
    await recovery.page.getByText('Could not undo the change. Try Undo again.').waitFor();
    failUndo = false;
    await undo.click();
    await recovery.page.getByText('0 of 2 done').waitFor();
    assert.deepEqual(statuses, ['completed', 'partial', 'partial']);
    assert.deepEqual(journalHabit.calendarDataWithStatus, [previousDay, { date: '2027-01-03', status: 'partial', version: '61' }]);
    await recovery.page.getByRole('button', { name: 'Reflect', exact: true }).click();
    const reflect = recovery.page.getByRole('dialog', { name: 'Reflect', exact: true });
    await reflect.getByText('Current streak: 1', { exact: true }).waitFor();
    await recovery.page.keyboard.press('Escape');
    await recovery.page.goBack();
    await recoveryToday.getByText('0 of 2 done').waitFor();
    await recoveryToday.getByText('Partial', { exact: true }).waitFor();
    await recoveryToday.getByRole('link', { name: 'Open Planner' }).click();
    await recovery.page.getByRole('link', { name: 'Review', exact: true }).click();
    const reviewTrigger = recovery.page.getByRole('button', { name: 'Review day', exact: true });
    const review = recovery.page.getByRole('dialog', { name: 'Review day' });
    const dailyTask = review.getByRole('group', { name: 'Task for 2027-01-03' });
    const habitChoice = review.getByRole('group', { name: 'Reflect' }).getByLabel('Action');
    const writes = [];
    const offlineWrite = Promise.withResolvers();
    await recovery.page.route('**/planner-tasks/task/reschedule', route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ status: 204 });
    });
    await recovery.page.route('**/habits/journal-habit/logs', async route => {
      writes.push(route.request().postDataJSON());
      if (writes.length === 2) {
        await offlineWrite.promise;
        return route.fulfill({ status: 503, json: { error: 'Synthetic offline write' } });
      }
      journalHabit.calendarDataWithStatus = [{ date: '2027-01-03', status: 'not_today', version: '62' }];
      return route.fulfill({ status: 201, json: { id: 'existing-log', version: '62' } });
    });
    const previewReview = async () => {
      await reviewTrigger.click();
      await dailyTask.getByLabel('Action').selectOption('move');
      await habitChoice.selectOption('skip');
      await review.getByRole('button', { name: 'Preview changes' }).click();
      await review.getByText(/Reschedule to 2027-01-04/).waitFor();
    };
    await previewReview();
    await review.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(writes.length, 0);
    assert.equal(await reviewTrigger.evaluate(button => button === document.activeElement), true);
    await previewReview();
    await review.getByRole('button', { name: 'Save changes', exact: true }).click();
    await review.getByRole('button', { name: 'Saving…' }).waitFor();
    await recovery.page.keyboard.press('Escape');
    assert.ok(await review.isVisible(), 'In-flight changes cannot be dismissed');
    offlineWrite.resolve();
    const retryReview = review.getByRole('button', { name: 'Retry failed changes' });
    await retryReview.waitFor();
    assert.equal(await review.getByText(/Reschedule to/).count(), 0);
    await recovery.page.clock.setSystemTime(new Date('2027-01-04T00:01:00Z'));
    await recovery.page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await review.getByText(/Unfinished saves can still be retried for 2027-01-03/).waitFor();
    await retryReview.click();
    await recovery.page.getByText('Day review saved: 2 changes.').waitFor();
    assert.deepEqual(writes, [
      { from: '2027-01-03', to: '2027-01-04', expected_review: 'r:44' },
      { completed_on: '2027-01-03', status: 'not_today', expected_review: '60|2027-01-03:61' },
      { completed_on: '2027-01-03', status: 'not_today', expected_review: '60|2027-01-03:61' },
    ]);
    await recovery.page.close();

    const completion = await setup('UTC', '2027-01-03T12:00:00Z', null, '', {
      '/planner-tasks': { json: [] },
      '/habits': { json: [{ id: 'water', name: 'Drink water', frequency: 'daily', calendarDataWithStatus: [] }] },
    });
    let waterLog = [];
    await completion.page.route('**/api/habits', route => route.fulfill({
      json: [{ id: 'water', name: 'Drink water', frequency: 'daily', calendarDataWithStatus: waterLog }],
    }));
    let writesOfLog = 0;
    await completion.page.route('**/habits/water/logs', async route => {
      writesOfLog++;
      waterLog = [{ date: '2027-01-03', status: route.request().postDataJSON().status }];
      await route.fulfill({ status: 201, json: { id: 'water-log', version: '91' } });
    });
    await completion.page.route(/\/habits\/water\/logs\/water-log\?expected_version=91$/, async route => {
      assert.equal(route.request().method(), 'DELETE');
      waterLog = [];
      await route.fulfill({ json: {} });
    });
    await completion.page.goto(`${origin}/dashboard`);
    const completionToday = completion.page.getByRole('region', { name: 'Today', exact: true });
    const drink = completionToday.getByRole('checkbox', { name: 'Complete Drink water' });
    await drink.evaluate(control => { control.click(); control.click(); });
    await completionToday.getByText('All done for today.').waitFor();
    assert.equal(writesOfLog, 1);
    assert.equal(await completion.page.getByRole('group', { name: 'Critical reminders' }).count(), 0);
    await completionToday.getByRole('button', { name: 'Dismiss' }).click();
    await completionToday.getByText('Completed (1)', { exact: true }).click();
    await completionToday.getByRole('checkbox', { name: 'Reopen Drink water' }).click();
    await drink.waitFor();
    assert.equal((await completionToday.getByText('All done for today.').count()), 0);
    assert.deepEqual(waterLog, []);
    await completion.page.reload();
    await drink.waitFor();
    await completionToday.getByText('0 of 1 done').waitFor();
    await completionToday.getByRole('link', { name: 'Open Planner' }).click();
    await completion.page.getByRole('button', { name: 'Drink water', exact: true }).click();
    await completion.page.getByText('Current streak: 0', { exact: true }).waitFor();
    await completion.page.close();

    const fixtureDay = '2026-12-24';
    const taskFixture = (id, title, due_on, completed_at = null) => ({ id, title, due_on, completed_at, notes: '' });
    const datedTasks = [
      taskFixture('task1', 'Review Budget', fixtureDay),
      taskFixture('task2', 'Review Budget', fixtureDay),
      { ...taskFixture('series.2026-12-24', 'Quarterly review due today', fixtureDay), repeat_rule: 'quarterly' },
      taskFixture('overdue', 'Overdue task completed today', '2026-12-23', `${fixtureDay}T09:00:00Z`),
      taskFixture('unscheduled', 'Unscheduled task', null),
      { ...taskFixture('series.2026-10-01', 'Earlier quarterly task', '2026-10-01'), repeat_rule: 'quarterly' },
    ];
    const dailyTasks = Array.from({ length: 3 }, (_, index) => taskFixture(`done${index}`, `Done daily task ${index}`, null, `${fixtureDay}T09:00:00Z`));
    const dueHabits = Array.from({ length: 9 }, (_, index) => ({
      id: `habit${index}`, name: index === 0 ? 'A habit with a very long name that wraps cleanly on a small phone' : `Due habit ${index}`,
      frequency: 'daily', calendarDataWithStatus: [],
    }));
    const habitsFixture = { json: [
      ...dueHabits, dueHabits[0],
      { id: 'catchup', name: 'Earlier quarterly habit', frequency: 'quarterly', scheduled_on: '2026-10-01',
        calendarDataWithStatus: [{ date: fixtureDay, status: 'completed' }] },
      { id: 'skipped', name: 'Skipped habit', frequency: 'daily', calendarDataWithStatus: [{ date: fixtureDay, status: 'not_today' }] },
    ] };
    const datedDeadline = { id: 'today-deadline', title: 'Today’s filing', completed: false, is_critical: true, deadline_calendar_date: fixtureDay };
    const exact = await setup('UTC', `${fixtureDay}T12:00:00Z`,
      { id: 'future', title: 'Future appointment', appointment_date: '2026-12-25', status: 'scheduled' }, '', {
        '/habits': habitsFixture,
        '/deadlines-reminders': { json: [datedDeadline, datedDeadline] },
      }, datedTasks);
    await exact.page.route(url => url.pathname === '/api/planner-tasks' && url.searchParams.get('period') === 'daily',
      route => route.fulfill({ json: dailyTasks }));
    await exact.page.goto(`${origin}/dashboard`);
    const exactToday = exact.page.getByRole('region', { name: 'Today', exact: true });
    const exactHabits = exactToday.getByRole('region', { name: 'Habits · 0/9' });
    await exactToday.getByText('3 of 15 done', { exact: true }).waitFor();
    await exactToday.getByRole('heading', { name: 'Tasks · 3/6' }).waitFor();
    assert.equal(await exactToday.getByRole('link', { name: 'Review Budget', exact: true }).count(), 2);
    assert.equal(await exactHabits.getByRole('checkbox').count(), 3);
    assert.equal(await exactToday.getByRole('link', { name: 'Done daily task 0' }).count(), 0);
    assert.equal(await exactToday.getByRole('link', { name: 'Skipped habit' }).count(), 0);
    const showMore = exactHabits.getByText('Show 6 more', { exact: true });
    await showMore.click();
    assert.equal(await exactHabits.getByRole('checkbox').count(), 9);
    await exactToday.getByText('3 of 15 done', { exact: true }).waitFor();
    await showMore.click();
    await exact.page.getByRole('link', { name: datedDeadline.title, exact: true }).waitFor();
    assert.equal(await exact.page.getByRole('link', { name: datedDeadline.title, exact: true }).count(), 1);
    assert.equal(await exact.page.getByText(/Earlier quarterly|Overdue task completed today|Unscheduled task|Future appointment/).count(), 0);
    for (const width of [320, 390]) {
      await exact.page.setViewportSize({ width, height: 844 });
      assert.ok(await exact.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const shortcuts = exact.page.getByRole('region', { name: 'Themes & shortcuts' }).getByRole('navigation', { name: 'Quick actions' });
      const addTask = exactToday.getByRole('link', { name: 'Add task', exact: true });
      const completed = exactToday.locator('summary').filter({ hasText: 'Completed (3)' });
      const skipped = exactToday.locator('summary').filter({ hasText: 'Skipped (1)' });
      const verticalPosition = () => addTask.evaluate(element => element.getBoundingClientRect().top + window.scrollY);
      const beforeHistory = await verticalPosition();
      assert.equal(await addTask.getAttribute('href'), '/dashboard/planner/tasks?view=daily#add-task');
      assert.ok((await addTask.boundingBox()).y < (await completed.boundingBox()).y);
      assert.ok((await exactToday.boundingBox()).y + (await exactToday.boundingBox()).height <= (await shortcuts.boundingBox()).y);
      await addTask.focus();
      await exact.page.keyboard.press('Tab');
      await completed.and(exact.page.locator(':focus')).waitFor();
      await completed.press('Enter');
      await skipped.press('Enter');
      assert.equal(await verticalPosition(), beforeHistory);
      await skipped.press('Enter');
      await completed.press('Enter');
      for (const [role, name] of [['button', 'Log an expense'], ['button', 'New journal entry'], ['link', 'Health check-in']]) {
        const shortcut = shortcuts.getByRole(role, { name, exact: true });
        await shortcut.scrollIntoViewIfNeeded();
        const bounds = await shortcut.boundingBox();
        assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, `Shortcut unreachable at ${width}px: ${name}`);
        if (name === 'New journal entry') {
          assert.equal(await shortcut.evaluate(element => {
            const label = document.createRange();
            label.selectNodeContents(element.querySelector('.home-shortcut-label') ?? element);
            return label.getClientRects().length;
          }), 1, `Journal shortcut label wraps at ${width}px`);
        }
        const mobileNav = await exact.page.getByRole('navigation', { name: 'Mobile navigation' }).boundingBox();
        assert.ok(bounds.y + bounds.height <= mobileNav.y, `Mobile navigation covers ${name} at ${width}px`);
      }
    }
    habitsFixture.json = habitsFixture.json.map(habit => habit.id === 'habit7'
      ? { ...habit, frequency: 'weekly', scheduled_on: '2026-12-23' }
      : habit.id === 'habit8' ? { ...habit, recurring: false, scheduled_on: '2026-12-25' } : habit);
    await exact.page.reload();
    await exactToday.getByText('3 of 13 done', { exact: true }).waitFor();
    const duplicateA = exactToday.getByRole('checkbox', { name: 'Complete Review Budget · To-do · #task1', exact: true });
    const duplicateB = exactToday.getByRole('checkbox', { name: 'Complete Review Budget · To-do · #task2', exact: true });
    const mutations = [];
    await exact.page.route('**/api/planner-tasks/*/completion', async route => {
      const id = new URL(route.request().url()).pathname.split('/').at(-2);
      const { completed } = route.request().postDataJSON();
      mutations.push([id, completed]);
      datedTasks.find(task => task.id === id).completed_at = completed ? `${fixtureDay}T12:00:00Z` : null;
      await route.fulfill({ status: 204 });
    });
    await duplicateA.click();
    await exactToday.getByText('4 of 13 done', { exact: true }).waitFor();
    assert.equal(await duplicateB.isChecked(), false);
    await exactToday.getByRole('button', { name: 'Undo', exact: true }).click();
    await exactToday.getByText('3 of 13 done', { exact: true }).waitFor();
    assert.deepEqual(mutations, [['task1', true], ['task1', false]]);
    assert.equal(await duplicateB.isChecked(), false);
    await exactToday.getByRole('link', { name: 'Open Planner' }).click();
    const catchUp = exact.page.getByRole('region', { name: 'Habit catch-up' });
    await catchUp.getByText(/Earlier check-ins \(/).click();
    await catchUp.getByRole('button', { name: 'Earlier quarterly habit', exact: true }).waitFor();
    await catchUp.getByRole('button', { name: 'Due habit 7', exact: true }).waitFor();
    await exact.page.getByText('3 of 13 done', { exact: true }).waitFor();
    await exact.page.close();

    const layout = await setup('America/Los_Angeles', '2027-01-03T01:00:00Z', null,
      'Make room for steady progress, meaningful work, and time for the people who need me.', {
        '/journal/entries/search': { json: { entries: [], hasMore: false } },
        '/habits': { json: [
          { id: 'walk', name: 'Walk', frequency: 'weekly', calendarDataWithStatus: [] },
          { id: 'read', name: 'Read', frequency: 'daily', calendarDataWithStatus: [{ date: '2027-01-02', status: 'partial' }] },
          { id: 'journal', name: 'Journal', frequency: 'daily', calendarDataWithStatus: [{ date: '2027-01-02', status: 'completed' }] },
          { id: 'stretch', name: 'Stretch', frequency: 'daily', calendarDataWithStatus: [{ date: '2027-01-02', status: 'not_today' }] },
          { id: 'future', name: 'Plan trip', frequency: 'daily', recurring: false, scheduled_on: '2027-01-03', calendarDataWithStatus: [] },
        ] },
      });
    await layout.page.goto(`${origin}/dashboard`);
    const home = layout.page.locator('.stewardship-dashboard');
    const banner = home.getByRole('heading', { name: /^Home/, level: 1 });
    const grid = home.getByRole('region', { name: 'Workspace overview' });
    const todayActions = home.getByRole('region', { name: 'Today' });
    const task = todayActions.getByRole('link', { name: 'Task for 2027-01-02', exact: true });
    const checkIn = todayActions.getByRole('link', { name: 'Read', exact: true });
    const sideCard = home.getByRole('region', { name: 'Themes & shortcuts' });
    const expense = sideCard.getByRole('button', { name: 'Log an expense' });
    const journal = sideCard.getByRole('button', { name: 'New journal entry' });
    await task.waitFor();
    await checkIn.waitFor();
    assert.equal(await home.getByRole('link', { name: 'Deadline 2026-12-31' }).count(), 0);
    assert.equal(await grid.getByRole('link').count(), 7);
    await banner.waitFor();
    const focus = sideCard.getByRole('region', { name: 'Themes', exact: true });
    await focus.getByRole('link', { name: 'Open quarter theme' }).waitFor();
    for (const [label, period] of [['year', 'yearly'], ['quarter', 'quarterly']]) {
      assert.equal(await focus.getByRole('link', { name: `Open ${label} theme` }).getAttribute('href'),
        `/dashboard/identity?period=${period}&date=2027-01-02`);
    }
    assert.deepEqual(await focus.getByRole('heading', { level: 3 }).allTextContents(), ['Year theme', 'Quarter theme']);
    assert.equal(await home.getByRole('list', { name: 'At a glance' }).getByRole('progressbar', { name: 'Quarter progress' }).count(), 1);
    assert.equal(await focus.getByText(/Make room for steady progress|Edit current/).count(), 0);
    const reminderPanel = home.getByRole('region', { name: 'Needs attention' });
    const jump = sideCard.getByRole('region', { name: 'Jump back in' });
    const quickActions = sideCard.getByRole('navigation', { name: 'Quick actions' });
    await grid.getByRole('button', { name: 'Grid', exact: true }).click();
    for (const [width, columns] of [[1280, 3], [768, 2], [390, 1], [320, 1]]) {
      await layout.page.setViewportSize({ width, height: 844 });
      await layout.page.evaluate(() => window.scrollTo(0, 0));
      for (const colorScheme of ['light', 'dark']) {
        await layout.page.emulateMedia({ colorScheme });
        const bounds = await grid.locator('.pillar-tile').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().toJSON()));
        assert.equal(bounds.filter(card => Math.abs(card.top - bounds[0].top) < 1).length, columns);
        assert.ok(bounds.every(card => card.x >= 0 && card.right <= width));
        assert.ok(await home.evaluate(element => element.scrollWidth <= element.clientWidth));
        const agenda = await todayActions.boundingBox();
        const reminders = await reminderPanel.boundingBox();
        const side = await sideCard.boundingBox();
        const quick = await quickActions.boundingBox();
        assert.ok(reminders.y + reminders.height <= agenda.y && reminders.y + reminders.height <= side.y);
        if (width === 1280) assert.ok(side.x >= agenda.x + agenda.width && side.y < agenda.y + agenda.height,
          'Themes & shortcuts sits beside Today on desktop');
        else assert.ok(side.y >= agenda.y + agenda.height, `Themes & shortcuts follows Today at ${width}px`);
        const shortcuts = await jump.boundingBox();
        assert.ok(shortcuts.y >= quick.y + quick.height);
        for (const label of ['Year theme', 'Quarter theme']) {
          const theme = await focus.getByRole('region', { name: label }).boundingBox();
          assert.ok(theme && theme.y >= side.y && theme.y + theme.height <= quick.y, `${label} leads Themes & shortcuts at ${width}px`);
          if (width === 1280) assert.ok(theme.y + theme.height < 844, `${label} is visible without scrolling at ${width}px`);
        }
        const customize = await grid.getByRole('button', { name: 'Customize modules', exact: true }).boundingBox();
        for (const link of [task, checkIn, expense, journal]) {
          const box = await link.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y + box.height <= customize.y,
            `Daily action is undersized or below modules at ${width}px: ${JSON.stringify(box)}`);
        }
        if (width === 390) {
          const height = (await home.boundingBox()).height;
          const sections = await home.locator(':scope > *').evaluateAll(elements => elements.map(element =>
            [element.className || element.getAttribute('aria-labelledby'), Math.round(element.getBoundingClientRect().height)]));
          assert.ok(height <= 2000, `${colorScheme} Home height at 390 px: ${height}px (${JSON.stringify(sections)})`);
          console.log(`Dashboard Home at 390 px (${colorScheme}): ${Math.round(height)} px`);
        }
      }
    }
    await task.scrollIntoViewIfNeeded();
    const beforeTask = await layout.page.evaluate(() => window.scrollY);
    await task.press('Enter');
    await layout.page.getByText(/^Selected task · Daily task/).waitFor();
    await layout.page.getByRole('button', { name: 'Back to Home', exact: true }).click();
    await task.and(layout.page.locator(':focus')).waitFor();
    assert.ok(Math.abs(await layout.page.evaluate(() => window.scrollY) - beforeTask) <= 2);
    await checkIn.click();
    await layout.page.waitForURL(url => url.searchParams.get('record') === 'read');
    await layout.page.goBack();
    await checkIn.and(layout.page.locator(':focus')).waitFor();
    assert.equal(await jump.getByRole('list', { name: 'Recently opened' }).getByRole('link', { name: 'Planner habits' }).getAttribute('href'),
      '/dashboard/planner/habits');
    const manageFavorites = jump.getByRole('button', { name: 'Manage favorites' });
    await manageFavorites.click();
    const favoritesDialog = layout.page.getByRole('dialog', { name: 'Manage favorites' });
    for (const path of ['finance', 'planner/calendar']) {
      await favoritesDialog.getByLabel('Section to pin').selectOption(path);
      await favoritesDialog.getByRole('button', { name: 'Pin favorite' }).click();
    }
    const moveCalendar = favoritesDialog.getByRole('button', { name: 'Move Planner calendar up' });
    await moveCalendar.press('Enter');
    await moveCalendar.and(layout.page.locator(':focus')).waitFor();
    await favoritesDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await manageFavorites.and(layout.page.locator(':focus')).waitFor();
    const favorites = jump.getByRole('list', { name: 'Favorites' });
    assert.deepEqual(await favorites.getByRole('link').allTextContents(), ['Planner calendar', 'Finance']);
    const findSection = jump.getByRole('button', { name: 'Find a section' });
    await findSection.click();
    const homeFinder = layout.page.getByRole('dialog', { name: 'Find a section' });
    await homeFinder.getByRole('searchbox').fill('quarterly audit');
    await homeFinder.getByRole('link', { name: /^Quarterly audit/ }).click();
    await layout.page.waitForURL('**/dashboard/quarterly-audit');
    await layout.page.goBack();
    await findSection.and(layout.page.locator(':focus')).waitFor();
    await jump.getByRole('list', { name: 'Recently opened' }).getByRole('link', { name: 'Quarterly audit' }).waitFor();
    await expense.click();
    const expenseForm = layout.page.getByRole('dialog', { name: 'Log an expense' });
    await expenseForm.getByLabel('Amount (USD)').and(layout.page.locator(':focus')).waitFor();
    assert.equal(await expenseForm.getByLabel('Date', { exact: true }).inputValue(), '2027-01-02');
    await expenseForm.getByRole('button', { name: 'Cancel' }).click();
    await expense.and(layout.page.locator(':focus')).waitFor();
    await journal.click();
    const editor = layout.page.getByRole('dialog', { name: 'Capture a thought' });
    await editor.getByLabel('Title (optional)', { exact: true }).and(layout.page.locator(':focus')).waitFor();
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await journal.and(layout.page.locator(':focus')).waitFor();
    await layout.page.waitForURL('**/dashboard');
    const allActions = sideCard.getByRole('button', { name: 'All actions', exact: true });
    const customizeShortcuts = sideCard.getByRole('button', { name: 'Customize shortcuts', exact: true });
    await customizeShortcuts.press('Enter');
    const actionSettings = layout.page.getByRole('dialog', { name: 'Customize shortcuts' });
    await actionSettings.getByRole('button', { name: 'Pin New task', exact: true }).press('Enter');
    await actionSettings.getByRole('button', { name: 'Move New task earlier', exact: true }).press('Enter');
    await actionSettings.getByRole('button', { name: 'Unpin Log an expense', exact: true }).press('Enter');
    await actionSettings.getByRole('button', { name: 'Close', exact: true }).click();
    await layout.page.reload();
    await allActions.waitFor();
    assert.deepEqual(await favorites.getByRole('link').allTextContents(), ['Planner calendar', 'Finance']);
    await manageFavorites.click();
    await favoritesDialog.getByRole('button', { name: 'Unpin Finance' }).click();
    await favoritesDialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(await favorites.getByRole('link').allTextContents(), ['Planner calendar']);
    const pinned = sideCard.getByRole('group', { name: 'Pinned shortcuts' }).locator(':scope > :is(a, button)');
    assert.deepEqual(await pinned.allTextContents(), ['New journal entry', 'New task', 'Health check-in']);
    await allActions.press('Enter');
    const library = layout.page.getByRole('dialog', { name: 'All actions' });
    const actionSearch = library.getByRole('searchbox', { name: 'Search actions' });
    await actionSearch.and(layout.page.locator(':focus')).waitFor();
    assert.equal(await library.getByRole('link', { name: /^Open Quarterly audit/ }).getAttribute('href'), '/dashboard/quarterly-audit');
    await actionSearch.fill('not found');
    await library.getByText(/No actions match/).waitFor();
    await actionSearch.fill('finance receipts');
    assert.equal(await library.getByRole('link', { name: /^Review receipts/ }).getAttribute('href'), '/dashboard/finance?view=receipts');
    await actionSearch.fill('statement');
    assert.equal(await library.getByRole('link', { name: /^Import statement/ }).getAttribute('href'), '/dashboard/finance?view=transactions&panel=import');
    await actionSearch.fill('paystub');
    assert.equal(await library.getByRole('link', { name: /^Upload paystub/ }).getAttribute('href'), '/dashboard/finance?view=payroll&panel=upload');
    await actionSearch.fill('balance privacy');
    assert.equal(await library.getByRole('link', { name: /^Balance privacy settings/ }).getAttribute('href'), '/dashboard/profile');
    await actionSearch.fill('expense');
    const searchedExpense = library.getByRole('button', { name: /^Log an expense/ });
    await searchedExpense.click();
    await expenseForm.getByRole('button', { name: 'Cancel' }).click();
    await searchedExpense.and(layout.page.locator(':focus')).waitFor();
    assert.equal(await actionSearch.inputValue(), 'expense');
    await actionSearch.focus();
    await actionSearch.press('Escape');
    await allActions.and(layout.page.locator(':focus')).waitFor();
    await customizeShortcuts.click();
    await actionSettings.getByRole('button', { name: 'Restore defaults' }).click();
    await actionSettings.getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(await pinned.allTextContents(), ['Log an expense', 'New journal entry', 'Health check-in']);
    await layout.page.close();

    const tile = (page, name) => page.locator('.pillar-tile').filter({
      has: page.getByRole('heading', { name, exact: true }),
    });
    const dst = await setup('America/New_York', '2027-03-13T17:00:00Z', null, '', {
      '/deadlines-reminders': { json: [
        { id: 'dst', title: 'DST deadline', deadline_calendar_date: '2027-03-13', completed: false },
        { id: 'critical', title: 'Critical deadline', deadline_calendar_date: '2027-03-13', completed: false, is_critical: true },
        ...['First deadline', 'Second deadline', 'Third deadline'].map(title => ({
          id: title, title, deadline_calendar_date: '2027-03-13', completed: false,
        })),
      ] },
    });
    await dst.page.goto(`${origin}/dashboard`);
    const appointment = dst.page.getByRole('link', { name: 'DST deadline', exact: true });
    await appointment.waitFor();
    const priority = dst.page.getByRole('group', { name: 'Critical reminders' });
    await priority.getByRole('link', { name: 'Critical deadline' }).waitFor();
    assert.equal(await priority.getByRole('button', { name: /Snooze/ }).count(), 0);
    const reminderRegion = dst.page.getByRole('region', { name: 'Needs attention' });
    const moreReminders = reminderRegion.getByText('Show 1 more', { exact: true });
    await moreReminders.click();
    const snoozeOverflow = reminderRegion.getByRole('button', { name: 'Snooze Third deadline' });
    await snoozeOverflow.click();
    await dst.page.getByRole('dialog', { name: 'Snooze Third deadline' }).getByRole('button', { name: 'Later today' }).click();
    await dst.page.getByRole('button', { name: 'Restore Third deadline' }).click();
    await snoozeOverflow.and(dst.page.locator(':focus')).waitFor();
    await moreReminders.click();
    const snoozeDeadline = dst.page.getByRole('button', { name: 'Snooze DST deadline', exact: true });
    await snoozeDeadline.press('Enter');
    const dstPanel = dst.page.getByRole('dialog', { name: 'Snooze DST deadline' });
    await dstPanel.waitFor();
    for (const colorScheme of ['light', 'dark']) {
      await dst.page.emulateMedia({ colorScheme });
      for (const width of [320, 390, 1280]) {
        await dst.page.setViewportSize({ width, height: 844 });
        for (const element of [reminderRegion, dstPanel]) {
          const box = await element.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width, `Reminder layout exceeds ${width}px (${colorScheme})`);
          assert.ok(await element.evaluate(el => el.scrollWidth <= el.clientWidth), `Reminder content overflows at ${width}px (${colorScheme})`);
        }
      }
    }
    await dst.page.keyboard.press('Escape');
    await snoozeDeadline.and(dst.page.locator(':focus')).waitFor();
    await snoozeDeadline.click();
    await dstPanel.getByRole('button', { name: 'Later today' }).click();
    const snoozedSummary = dst.page.locator('summary').filter({ hasText: /^Snoozed \(1\)$/ });
    await snoozedSummary.and(dst.page.locator(':focus')).waitFor();
    assert.equal(await appointment.count(), 0);
    assert.equal(await priority.getByRole('link', { name: 'Critical deadline' }).count(), 1);
    await dst.page.getByRole('button', { name: 'Restore DST deadline' }).click();
    await snoozeDeadline.and(dst.page.locator(':focus')).waitFor();
    const restoredRow = dst.page.getByRole('listitem').filter({ has: appointment });
    assert.equal(await restoredRow.locator('time').getAttribute('datetime'), '2027-03-13');
    await snoozeDeadline.click();
    const customTime = dstPanel.getByLabel('Custom wake time');
    await customTime.fill('2027-03-14T02:30');
    await dstPanel.getByRole('button', { name: 'Snooze until this time' }).click();
    await dstPanel.getByRole('alert').getByText(/exists in your time zone/).waitFor();
    await customTime.fill('2027-03-14T03:30');
    await dstPanel.getByRole('button', { name: 'Snooze until this time' }).click();
    const snoozed = dst.page.getByText('Snoozed (1)', { exact: true });
    await snoozed.waitFor();
    await dst.page.reload();
    await snoozed.click();
    const snoozedRow = dst.page.getByRole('listitem').filter({ hasText: 'DST deadline' });
    assert.equal(await snoozedRow.locator('time').getAttribute('datetime'), '2027-03-14T07:30:00.000Z');
    await dst.page.evaluate(() => localStorage.setItem('fixture-user', 'second'));
    await dst.page.reload();
    await appointment.waitFor();
    assert.equal(await snoozed.count(), 0);
    await dst.page.evaluate(() => localStorage.setItem('fixture-user', 'first'));
    await dst.page.reload();
    await snoozed.click();
    await snoozedRow.getByRole('button', { name: 'Restore DST deadline' }).click();
    await appointment.waitFor();
    await dst.page.close();
    const christPath = '/stewardship/growth/christian_life';
    const personalPath = '/stewardship/growth/personal_growth';
    let releaseHealth;
    const holdHealth = new Promise(resolve => { releaseHealth = resolve; });
    const live = await setup('America/Los_Angeles', '2027-01-02T18:00:00Z', null, '', {
      '/career-goals': { json: [{ title: 'Update portfolio' }] },
      '/health': { wait: holdHealth, json: [{ logged_on: '2027-01-01T00:00:00.000Z', notes: 'Private health note' }] },
      [christPath]: { json: { content: { upward: 'Private prayer note', inward: '   ' } } },
      [personalPath]: { json: { content: { learning_themes: 'Private learning note', book_archive: 'Book notes' } } },
    });
    const liveModules = live.page.getByRole('region', { name: 'Workspace overview' });
    const health = tile(live.page, 'Health');
    try {
      await live.page.goto(`${origin}/dashboard`);
      await health.scrollIntoViewIfNeeded();
      await health.getByText('Loading health logs…').waitFor();
      for (const name of ['Employment', 'Christian life', 'Personal growth']) await tile(live.page, name).scrollIntoViewIfNeeded();
      await tile(live.page, 'Employment').getByText('Active goal: Update portfolio').waitFor();
      await tile(live.page, 'Christian life').getByText('1 saved reflection', { exact: true }).waitFor();
      await tile(live.page, 'Personal growth').getByText('2 saved reflections', { exact: true }).waitFor();
    } finally {
      releaseHealth();
    }
    await health.getByText('Latest log: Jan 1, 2027').waitFor();
    assert.equal(await liveModules.getByText(/Private (health|prayer|learning) note/).count(), 0);
    assert.equal(await tile(live.page, 'Employment').getByRole('link').getAttribute('href'), '/dashboard/employment?view=goals');
    assert.equal(await health.getByRole('link').getAttribute('href'), '/dashboard/health#log-today');
    assert.deepEqual(live.calls.find(([path]) => path === '/career-goals')?.[1], { status: 'active', limit: '1' });
    assert.deepEqual(live.calls.find(([path]) => path === '/health')?.[1], { limit: '1' });
    const liveCustomizer = liveModules.getByRole('button', { name: 'Customize modules', exact: true });
    const liveSettings = live.page.getByRole('dialog', { name: 'Customize modules', exact: true });
    await liveCustomizer.click();
    await liveSettings.getByRole('button', { name: 'Hide Health', exact: true }).click();
    await liveSettings.getByRole('button', { name: 'Close', exact: true }).click();
    live.calls.length = 0;
    await live.page.reload();
    await tile(live.page, 'Employment').scrollIntoViewIfNeeded();
    await tile(live.page, 'Employment').getByText('Active goal: Update portfolio').waitFor();
    assert.equal(await health.count(), 0);
    assert.ok(!live.calls.some(([path]) => path === '/health'));
    await liveCustomizer.click();
    await liveSettings.getByRole('button', { name: 'Show Health', exact: true }).click();
    await liveSettings.getByRole('button', { name: 'Close', exact: true }).click();
    await health.scrollIntoViewIfNeeded();
    await health.getByText('Latest log: Jan 1, 2027').waitFor();
    await live.page.close();

    const unavailable = { status: 503, json: { error: 'Fixture unavailable' } };
    const paymentFixture = { ...unavailable };
    const growthFixture = { ...unavailable };
    const alternate = await setup('America/Los_Angeles', '2026-12-31T18:00:00Z', null, '', {
      '/career-goals': unavailable,
      '/planner-tasks': unavailable,
      '/habits': unavailable,
      '/financial-accounts/payment-reminders': paymentFixture,
      [personalPath]: growthFixture,
    });
    await alternate.page.goto(`${origin}/dashboard`);
    const partial = alternate.page.getByRole('region', { name: 'Needs attention', exact: true });
    await partial.getByRole('link', { name: 'Deadline 2026-12-31', exact: true }).waitFor();
    const retryPayments = alternate.page.getByRole('button', { name: 'Retry payments', exact: true });
    await retryPayments.waitFor();
    await partial.getByText('Could not load payments.').waitFor();
    assert.equal(await alternate.page.getByText('No other items due today.').count(), 0);
    Object.assign(paymentFixture, { status: 200, json: [] });
    await retryPayments.click();
    await retryPayments.waitFor({ state: 'hidden' });
    await partial.getByRole('link', { name: 'Deadline 2026-12-31' }).waitFor();
    for (const name of ['Health', 'Christian life', 'Employment', 'Personal growth']) await tile(alternate.page, name).scrollIntoViewIfNeeded();
    await tile(alternate.page, 'Health').getByText('No health logs yet').waitFor();
    await tile(alternate.page, 'Christian life').getByText('No reflections saved yet').waitFor();
    await tile(alternate.page, 'Employment').getByText('Career goals unavailable').waitFor();
    const growthTile = tile(alternate.page, 'Personal growth');
    await growthTile.getByText('Personal growth reflections unavailable').waitFor();
    Object.assign(growthFixture, { status: 200, json: { reflection_count: 2 } });
    await growthTile.getByRole('button', { name: 'Retry', exact: true }).click();
    await growthTile.getByText('2 saved reflections', { exact: true }).waitFor();
    const unavailableToday = alternate.page.getByRole('region', { name: 'Today' });
    await unavailableToday.getByText('Today’s progress is incomplete.').waitFor();
    await alternate.page.close();

    const privacy = await setup('UTC', '2027-01-03T12:00:00Z', null, '', {
      '/net-worth/live': { json: { currencies: [{ currency: 'USD', net: '987654.32' }] } },
      '/financial-dashboard': { json: { overview: { income: 100, net_cash_flow: 12.3 }, health_indicators: { savings_rate: 12.3 } } },
    });
    await privacy.page.addInitScript(() => localStorage.setItem('lifeos-workspace:first', JSON.stringify({ hideHomeBalances: true })));
    await privacy.page.goto(`${origin}/dashboard`);
    const hidden = privacy.page.getByText('Financial balances hidden', { exact: true });
    const amounts = /987,654\.32|12\.3%/;
    const assertNoNetWorth = async () => {
      assert.doesNotMatch(await privacy.page.locator('.stewardship-dashboard').innerHTML(), /net worth|987,654\.32/i);
      assert.ok(!privacy.calls.some(([path]) => ['/net-worth/live', '/net-worth/latest'].includes(path)));
    };
    const assertMasked = async () => {
      await hidden.waitFor();
      assert.doesNotMatch(await privacy.page.locator('.stewardship-dashboard').innerHTML(), amounts);
      assert.doesNotMatch(await privacy.page.locator('.stewardship-dashboard').ariaSnapshot(), amounts);
    };
    await hidden.scrollIntoViewIfNeeded();
    await assertMasked();
    assert.equal(await tile(privacy.page, 'Finance').getByRole('button', { name: 'Reveal balances temporarily' }).count(), 1);
    assert.ok(!privacy.calls.some(([path]) => ['/financial-dashboard', '/net-worth/live'].includes(path)));
    const reveal = async () => {
      await privacy.page.getByRole('button', { name: 'Reveal balances temporarily' }).click();
      await privacy.page.getByRole('heading', { name: 'Finance', exact: true }).scrollIntoViewIfNeeded();
      await privacy.page.getByText(/12\.3%/).waitFor();
      await assertNoNetWorth();
    };
    await reveal();
    await tile(privacy.page, 'Finance').getByRole('button', { name: 'Hide balances now' }).click();
    await assertMasked();
    for (let cycle = 0; cycle < 3; cycle++) {
      await reveal();
      await privacy.page.evaluate(() => {
        for (const value of ['hidden', 'visible']) {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value });
          document.dispatchEvent(new Event('visibilitychange'));
        }
      });
      await assertMasked();
    }
    await reveal();
    await privacy.page.getByRole('link', { name: 'Open Planner' }).click();
    await privacy.page.getByRole('link', { name: 'Review', exact: true }).waitFor();
    await privacy.page.goBack();
    await assertMasked();
    await privacy.page.reload();
    await assertMasked();
    await reveal();
    await privacy.page.evaluate(() => localStorage.setItem('fixture-manual-sign-in', 'true'));
    await privacy.page.route('**/api/auth/login', route => route.fulfill({
      json: { token: 'fixture', user: { id: 'first', email: 'fixture@example.test', is_verified: true } },
    }));
    await privacy.page.getByRole('button', { name: 'Account options' }).click();
    await privacy.page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await privacy.page.waitForURL(url => url.pathname === '/login');
    assert.doesNotMatch(await privacy.page.locator('body').ariaSnapshot(), amounts);
    await privacy.page.getByLabel('Email', { exact: true }).fill('fixture@example.test');
    await privacy.page.getByLabel('Password', { exact: true }).fill('fixture-password');
    await privacy.page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await privacy.page.waitForURL(url => url.pathname === '/dashboard');
    await assertMasked();
    await privacy.page.evaluate(() => localStorage.removeItem('fixture-manual-sign-in'));
    await privacy.page.evaluate(() => localStorage.setItem('fixture-user', 'second'));
    await privacy.page.reload();
    await privacy.page.getByRole('heading', { name: 'Finance', exact: true }).scrollIntoViewIfNeeded();
    await privacy.page.getByText(/12\.3%/).waitFor();
    await assertNoNetWorth();
    await privacy.page.close();

    const employment = await setup('UTC', '2026-10-19T12:00:00Z');
    let feedbackUnavailable = true;
    await employment.page.route(/\/api\/feedback-notes(?:\?[^#]*)?$/, route => {
      const { searchParams } = new URL(route.request().url());
      const earlier = searchParams.get('start_date') === '2025-01-01';
      return feedbackUnavailable && !earlier
        ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
        : route.fulfill({ json: earlier ? [] : [{
          id: 'feedback', source: 'Project retrospective', content: 'Keep the weekly demo.',
          feedback_type: 'strength', received_date: '2026-08-03',
        }] });
    });
    await employment.page.goto(`${origin}/dashboard/employment?view=feedback&year=2026`);
    const feedbackPage = employment.page;
    const feedbackRetry = feedbackPage.getByRole('button', { name: 'Retry', exact: true });
    const feedbackRecord = feedbackPage.getByRole('heading', { name: 'Project retrospective' });
    const emptyFeedback = feedbackPage.getByRole('heading', { name: 'No feedback notes yet' });
    await feedbackPage.getByRole('alert').getByText('Could not load feedback notes.').waitFor();
    assert.equal(await emptyFeedback.count(), 0);
    const addFeedback = feedbackPage.getByRole('button', { name: 'Add feedback', exact: true });
    assert.equal(await addFeedback.count(), 0);
    feedbackUnavailable = false;
    await feedbackRetry.click();
    await feedbackRecord.waitFor();
    await feedbackPage.getByLabel('Year', { exact: true }).selectOption('2025');
    await emptyFeedback.waitFor();
    assert.equal(await feedbackRecord.count(), 0);
    assert.equal(await addFeedback.count(), 1);
    feedbackUnavailable = true;
    await feedbackPage.getByLabel('Year', { exact: true }).selectOption('2026');
    const staleFeedback = feedbackPage.getByText('Could not refresh feedback notes. Showing previously loaded records.');
    await staleFeedback.waitFor();
    assert.ok(await feedbackRecord.isVisible());
    feedbackUnavailable = false;
    await feedbackRetry.click();
    await staleFeedback.waitFor({ state: 'hidden' });
    assert.ok(await feedbackRecord.isVisible());
    await feedbackPage.close();

    const { page, calls } = await setup('America/Los_Angeles', '2026-10-19T06:59:40Z',
      { id: 'visit', title: 'Synthetic appointment', appointment_date: '2026-10-19', status: 'scheduled' });
    const nextAppointment = page.getByRole('region', { name: 'Needs attention' }).getByRole('link', { name: 'Synthetic appointment' });
    await page.goto(`${origin}/dashboard`);
    await page.getByText('No other items due today.', { exact: true }).waitFor();
    assert.equal(await nextAppointment.count(), 0);
    await page.goto(`${origin}/dashboard/tasks?view=weekly`);
    await page.getByText('Oct 12 – Oct 18, 2026', { exact: true }).waitFor();
    await page.clock.runFor(21000);
    await page.getByText('Oct 19 – Oct 25, 2026', { exact: true }).waitFor();
    assert.ok(calls.some(([path, query]) => path === '/planner-tasks' && query.period === 'weekly' && query.date === '2026-10-19'));
    await page.goto(`${origin}/dashboard`);
    await page.getByRole('button', { name: 'All actions', exact: true }).waitFor();
    await nextAppointment.waitFor();
    assert.match(await nextAppointment.getAttribute('href'), /view=appointments&appointment=visit$/);
    assert.equal(await page.getByRole('link', { name: 'Synthetic appointment', exact: true }).count(), 1);
    const grace = page.getByRole('region', { name: /^Grace Log/ });
    const graceLayout = grace.getByRole('group', { name: 'Home Grace Log layout' });
    const homeRead = grace.getByRole('button', { name: 'Read entry: Newer entry 3' });
    const recentGraceEntry = grace.getByRole('heading', { name: 'Newer entry 3', exact: true });
    await grace.scrollIntoViewIfNeeded();
    await recentGraceEntry.waitFor();
    assert.equal(await grace.getByRole('listitem').count(), 3);
    const newest = grace.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Newer entry 3', exact: true }) });
    await newest.getByText(/ · Identity$/).waitFor();
    assert.equal(await newest.locator('time[datetime="2026-12-03T00:00:00Z"]').count(), 1);
    assert.equal(await grace.getByText('A moment worth remembering.').count(), 0);
    await homeRead.press('Enter');
    await page.getByRole('dialog', { name: 'Newer entry 3' }).getByText('A moment worth remembering.').waitFor();
    await page.keyboard.press('Escape');
    await homeRead.and(page.locator(':focus')).waitFor();
    await graceLayout.getByRole('button', { name: 'Grid' }).click();
    for (const [width, columns] of [[320, 1], [768, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await grace.getByRole('list').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
      assert.ok(await grace.evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await grace.scrollIntoViewIfNeeded();
    await graceLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
    await page.goto(`${origin}/dashboard?year=2025&previous=1`);
    await grace.scrollIntoViewIfNeeded();
    await grace.getByRole('heading', { name: 'Older entry in selected year', exact: true }).waitFor();
    assert.match(await grace.getByRole('link', { name: 'Add a Grace Log entry' }).getAttribute('href'),
      /year=2025&previous=1#new-entry$/);
    assert.equal(await recentGraceEntry.count(), 0);
    assert.ok(calls.some(([path, query]) => path === '/stewardship/evidence-of-grace' && query.year === '2024' && query.limit === '3'));
    let graceUnavailable = true;
    await page.route(/\/api\/stewardship\/evidence-of-grace(?:\?[^#]*)?$/, route =>
      graceUnavailable && !new URL(route.request().url()).searchParams.has('limit')
        ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
        : route.fallback());
    await grace.getByRole('link', { name: 'View full history', exact: true }).click();
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2025&previous=1');
    const graceYear = page.getByLabel('Year', { exact: true });
    assert.equal(await graceYear.inputValue(), '2024');
    await graceYear.selectOption('2026');
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2026');
    await page.getByRole('alert').getByText('Could not load grace entries.').waitFor();
    assert.equal(await page.getByText('No grace entries yet', { exact: true }).count(), 0);
    graceUnavailable = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    const archive = page.getByRole('region', { name: 'Entry archive' });
    const verse = page.getByRole('region', { name: 'Isaiah 43:19 (WEB)' });
    await verse.getByText("Behold, I will do a new thing. It springs out now. Don't you know it? I will even make a way in the wilderness, and rivers in the desert.", { exact: true }).waitFor();
    assert.ok((await verse.boundingBox()).y < (await archive.boundingBox()).y);
    const archivedGraceEntry = archive.getByRole('heading', { name: 'Newer entry 3', exact: true });
    await archivedGraceEntry.waitFor();
    const gracePillar = archive.getByLabel('Pillar', { exact: true });
    const graceSearch = archive.getByRole('searchbox', { name: 'Search entries' });
    await gracePillar.selectOption('identity');
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2026&pillar=identity');
    await archive.getByRole('heading', { name: '2026 · Q4 (3)' }).waitFor();
    assert.deepEqual(await archive.getByRole('heading', { level: 4 }).allTextContents(),
      ['Newer entry 3', 'Newer entry 2', 'Newer entry 1']);
    await graceSearch.fill('patient newer');
    assert.equal(await graceYear.inputValue(), '2026');
    const readEntry = archive.getByRole('button', { name: 'Read entry: Newer entry 3' });
    await archive.getByRole('heading', { name: '2026 · Q4 (1)' }).waitFor();
    assert.equal(await archive.getByText('Practiced patient listening.').count(), 0);
    await readEntry.click();
    const reader = page.getByRole('dialog', { name: 'Newer entry 3' });
    assert.equal(await reader.getByText('Practiced patient listening.').isVisible(), false);
    await reader.getByText('Read testimony', { exact: true }).click();
    await reader.getByText('Practiced patient listening.').waitFor();
    await page.keyboard.press('Escape');
    await readEntry.and(page.locator(':focus')).waitFor();
    assert.equal(await graceSearch.inputValue(), 'patient newer');
    assert.equal(await graceYear.inputValue(), '2026');
    assert.equal(await gracePillar.inputValue(), 'identity');
    await graceSearch.fill('not found');
    await archive.getByText('No matching entries').waitFor();
    graceUnavailable = true;
    await archive.getByRole('button', { name: 'Clear filters' }).click();
    await graceSearch.and(page.locator(':focus')).waitFor();
    await page.getByRole('alert').getByText('Showing previously loaded entries.', { exact: false }).waitFor();
    await archivedGraceEntry.waitFor();
    graceUnavailable = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await page.getByText('Showing previously loaded entries.', { exact: false }).waitFor({ state: 'hidden' });
    const graceJump = archive.getByLabel('Jump to quarter');
    const olderQuarter = archive.getByRole('button', { name: '2024 · Q4 (1)', exact: true });
    const olderEntry = archive.getByRole('button', { name: 'Read entry: Older entry in selected year' });
    await olderQuarter.and(page.locator('[aria-expanded=false]')).waitFor();
    assert.equal(await olderEntry.isVisible(), false);
    await graceJump.selectOption('2024 · Q4');
    await archive.getByRole('button', { name: 'Go to quarter' }).press('Enter');
    await olderQuarter.and(page.locator(':focus[aria-expanded=true]')).waitFor();
    await olderEntry.waitFor();
    await olderQuarter.press('Enter');
    assert.equal(await olderEntry.isVisible(), false);
    await graceSearch.fill('older entry');
    await olderEntry.waitFor();
    assert.equal(await graceJump.isVisible(), false);
    await graceSearch.clear();
    const graceGrid = archive.getByRole('button', { name: 'Grid', exact: true });
    await graceGrid.click();
    await page.reload();
    await graceGrid.and(page.locator('[aria-pressed=true]')).waitFor();

    let savedGrace;
    let failSave = true;
    const graceQuarter = await page.evaluate(() => {
      const today = new Date();
      return { quarter: `Q${Math.floor(today.getMonth() / 3) + 1}`, year: today.getFullYear() };
    });
    await page.route(/\/api\/stewardship\/evidence-of-grace(?:\?[^#]*)?$/, async route => {
      if (route.request().method() === 'POST') {
        const draft = route.request().postDataJSON();
        assert.deepEqual(draft, { pillar: 'health', title: 'A new moment',
          description: 'A saved reflection.', testimony: 'A private testimony.', quarter: graceQuarter.quarter, year: graceQuarter.year });
        if (failSave) return route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } });
        savedGrace = { ...draft, id: 'new-grace', created_at: '2026-10-19T07:05:00Z', quarter: 'Q4', year: 2026 };
        return route.fulfill({ status: 201, json: savedGrace });
      }
      if (savedGrace && new URL(route.request().url()).searchParams.get('pillar') === 'health') {
        return route.fulfill({ json: [savedGrace] });
      }
      return route.fallback();
    });
    await page.goto(`${origin}/dashboard/evidence-of-grace?year=2024&pillar=christian_life#new-entry`);
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2024&pillar=christian_life');
    await page.locator('.grace-header a[href="/dashboard/christian-life"]').waitFor();
    const graceEditor = page.getByRole('dialog', { name: 'New grace entry' });
    const title = graceEditor.getByLabel('Title', { exact: true });
    await title.and(page.locator(':focus')).waitFor();
    assert.equal(await graceEditor.getByLabel('Pillar').inputValue(), 'christian_life');
    await title.fill('A new moment');
    await page.keyboard.press('Escape');
    const confirmation = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await confirmation.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await title.inputValue(), 'A new moment');
    await graceEditor.getByLabel('Short reflection').fill('A saved reflection.');
    await graceEditor.getByLabel('Pillar').selectOption('health');
    await graceEditor.getByText('Add testimony (optional)').click();
    await graceEditor.getByLabel('Testimony', { exact: true }).fill('A private testimony.');
    await graceEditor.getByRole('button', { name: 'Save entry' }).click();
    await graceEditor.getByRole('alert').getByText(/Could not save your entry/).waitFor();
    assert.equal(await graceEditor.getByLabel('Testimony', { exact: true }).inputValue(), 'A private testimony.');
    failSave = false;
    await graceEditor.getByRole('button', { name: 'Save entry' }).click();
    const savedReader = page.getByRole('dialog', { name: 'A new moment' });
    await savedReader.getByText('A saved reflection.').waitFor();
    await page.waitForURL('**/dashboard/evidence-of-grace?pillar=health');
    await savedReader.getByRole('button', { name: 'Close', exact: true }).click();
    await archive.getByRole('button', { name: 'Read entry: A new moment' }).and(page.locator(':focus')).waitFor();
    await archive.getByText('Entry saved.', { exact: true }).waitFor();
    const graceWrites = [];
    await page.route('**/api/stewardship/evidence-of-grace/new-grace', async route => {
      const method = route.request().method();
      graceWrites.push([method, route.request().postDataJSON?.() ?? null]);
      if (method === 'DELETE') { savedGrace = null; return route.fulfill({ status: 204 }); }
      savedGrace = { ...savedGrace, ...route.request().postDataJSON() };
      return route.fulfill({ json: savedGrace });
    });
    await archive.getByRole('button', { name: 'Actions for A new moment' }).click();
    const graceActions = page.getByRole('dialog', { name: 'Actions for A new moment' });
    await graceActions.getByRole('button', { name: 'Edit entry' }).click();
    const graceEdit = page.getByRole('dialog', { name: 'Edit grace entry' });
    assert.equal(await graceEdit.getByLabel('Title', { exact: true }).getAttribute('maxlength'), '255');
    assert.deepEqual(await graceEdit.getByLabel('Pillar').locator('option').allTextContents(), ['Choose a pillar', 'Christian life',
      'Personal growth', 'Identity', 'Employment', 'Finance', 'Immigration', 'Health', 'Hobbies and lifestyle',
      'Relationships and community', 'Service, giving and kingdom impact', 'Life systems and stewardship']);
    await graceEdit.getByLabel('Title', { exact: true }).fill('A renamed moment');
    await graceEdit.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('dialog', { name: 'A renamed moment' }).getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(graceWrites.at(-1), ['PUT', { pillar: 'health', title: 'A renamed moment',
      description: 'A saved reflection.', testimony: 'A private testimony.' }]);
    await archive.getByRole('button', { name: 'Actions for A renamed moment' }).click();
    const renamedActions = page.getByRole('dialog', { name: 'Actions for A renamed moment' });
    await renamedActions.getByRole('button', { name: 'Delete', exact: true }).click();
    const deleteGrace = page.getByRole('alertdialog', { name: 'Delete “A renamed moment”?' });
    await deleteGrace.getByRole('button', { name: 'About this action' }).waitFor();
    await deleteGrace.getByRole('button', { name: 'Delete entry' }).click();
    await archive.getByText('Entry deleted.', { exact: true }).waitFor();
    assert.equal(graceWrites.at(-1)[0], 'DELETE');
    await page.getByRole('button', { name: 'New entry', exact: true }).click();
    await title.fill('Discard me');
    await graceEditor.getByRole('button', { name: 'Cancel' }).click();
    await confirmation.getByRole('button', { name: 'Continue' }).click();
    await graceEditor.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'New entry', exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'Home', exact: true }).click();
    await page.waitForURL('**/dashboard');

    const modules = page.getByRole('region', { name: 'Workspace overview' });
    const tiles = modules.locator('.pillar-tile h3');
    const customizeModules = modules.getByRole('button', { name: 'Customize modules', exact: true });
    const moduleSettings = page.getByRole('dialog', { name: 'Customize modules', exact: true });
    const moduleLayout = modules.getByRole('group', { name: 'Module layout' });
    const moduleGrid = moduleLayout.getByRole('button', { name: 'Grid' });
    await page.setViewportSize({ width: 320, height: 844 });
    await moduleLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await moduleLayout.getByRole('button', { name: 'List', exact: true }).click();
    await moduleGrid.click();
    await customizeModules.press('Enter');
    const pinHealth = moduleSettings.getByRole('button', { name: 'Pin Health', exact: true });
    await pinHealth.waitFor();
    const dialogContent = moduleSettings.locator('.detail-panel-content');
    assert.ok(await dialogContent.evaluate(el => el.scrollWidth <= el.clientWidth));
    await pinHealth.click();
    await moduleSettings.getByRole('button', { name: 'Hide Finance', exact: true }).click();
    await page.keyboard.press('Escape');
    await customizeModules.and(page.locator(':focus')).waitFor();
    const homeShortcuts = page.getByRole('navigation', { name: 'Quick actions' });
    const expenseAction = homeShortcuts.getByRole('button', { name: 'Log an expense' });
    await expenseAction.waitFor({ state: 'hidden' });
    await homeShortcuts.getByRole('button', { name: 'New journal entry' }).waitFor();
    await page.getByRole('button', { name: 'All actions', exact: true }).click();
    const remainingActions = page.getByRole('dialog', { name: 'All actions', exact: true });
    await remainingActions.getByRole('link', { name: /^Open Quarterly audit/ }).waitFor();
    assert.equal(await remainingActions.getByRole('button', { name: /^Log an expense/ }).count(), 0);
    assert.equal(await remainingActions.getByRole('link', { name: /^Review receipts/ }).count(), 0);
    await remainingActions.getByRole('button', { name: 'Close', exact: true }).click();
    await page.setViewportSize({ width: 1280, height: 844 });
    const sidebarFavorites = page.getByRole('navigation', { name: 'Dashboard sections' })
      .getByRole('group', { name: 'Favorites', exact: true });
    const financeFavorite = sidebarFavorites.getByRole('link', { name: 'Finance', exact: true });
    await sidebarFavorites.getByText('Manage favorites', { exact: true }).click();
    await sidebarFavorites.getByRole('combobox', { name: 'Section to pin' }).selectOption('finance');
    await sidebarFavorites.getByRole('button', { name: 'Pin favorite' }).click();
    await financeFavorite.waitFor();
    assert.equal(await tiles.getByText('Finance').count(), 0, 'A sidebar favorite must not unhide a dashboard card');
    await customizeModules.click();
    await moduleSettings.getByRole('button', { name: 'Move Employment down', exact: true }).click();
    await moduleSettings.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await tiles.first().waitFor();
    await moduleLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    const pinnedModules = page.getByRole('region', { name: 'Pinned modules' });
    await pinnedModules.getByRole('heading', { name: 'Health' }).waitFor();
    const pinnedBounds = await pinnedModules.boundingBox();
    const todayBounds = await page.getByRole('region', { name: 'Today', exact: true }).boundingBox();
    assert.ok(pinnedBounds.y >= todayBounds.y + todayBounds.height && pinnedBounds.x === todayBounds.x,
      'Pinned modules sit beneath Today and quick actions on desktop');
    assert.deepEqual((await tiles.allTextContents()).slice(0, 3), ['Identity', 'Immigration', 'Employment']);
    assert.equal(await tiles.getByText('Health').count(), 0, 'Pinned cards must not be duplicated');
    assert.equal(await tiles.getByText('Finance').count(), 0);
    for (const [width, columns] of [[320, 1], [768, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await modules.getByRole('list').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
      assert.ok(await modules.evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    await expenseAction.waitFor({ state: 'hidden' });
    await modules.locator('a[href="/dashboard/identity"]').click();
    await page.getByRole('button', { name: 'Add statement', exact: true }).click();
    await page.getByRole('textbox', { name: 'Statement', exact: true }).fill('Make steady progress');
    await page.getByRole('button', { name: 'Save statement' }).click();
    const savedStatement = page.getByRole('dialog', { name: 'Identity statement', exact: true });
    await savedStatement.getByText('Make steady progress', { exact: true }).waitFor();
    await savedStatement.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByText('Changes saved.').waitFor();
    await page.getByText('Make steady progress', { exact: true }).waitFor();
    await page.goBack();
    await page.getByRole('link', { name: 'Open quarter theme' }).waitFor();
    assert.equal(await page.getByText('Make steady progress', { exact: true }).count(), 0);
    await moduleLayout.getByRole('button', { name: 'List', exact: true }).click();
    await moduleLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await page.evaluate(() => localStorage.setItem('fixture-user', 'second'));
    await page.reload();
    await tiles.first().waitFor();
    await moduleLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    assert.equal(await tiles.first().textContent(), 'Identity');
    assert.ok((await tiles.allTextContents()).includes('Finance'));
    await expenseAction.waitFor();
    assert.equal(await financeFavorite.count(), 0, 'The second account can show Finance without pinning it');
    await page.evaluate(() => localStorage.setItem('fixture-user', 'first'));
    await page.reload();
    await customizeModules.click();
    await moduleSettings.getByRole('button', { name: 'Restore module defaults' }).click();
    await moduleSettings.getByText('Module defaults restored.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await pinnedModules.count(), 0);
    await tile(page, 'Finance').waitFor();
    await expenseAction.waitFor();
    console.log('Dashboard verified: local midnight, UTC month, week and quarter rollover, year-filtered Grace Log, identity editing, per-user module settings and live module summaries.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
