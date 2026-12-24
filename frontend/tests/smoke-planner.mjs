import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ timezoneId: 'America/Los_Angeles', viewport: { width: 1280, height: 844 } });
    page.setDefaultTimeout(5000);
    await page.clock.install({ time: new Date('2026-12-23T20:00:00Z') });
    await page.addInitScript(() => {
      localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture', user: { id: 'planner-fixture', is_verified: true },
          lastActivityAt: Number(sessionStorage.getItem('fixture-activity')) || Date.now() },
        version: 0,
      }));
      if (!localStorage.getItem('lifeos-sidebar:planner-fixture')) {
        localStorage.setItem('lifeos-sidebar:planner-fixture', JSON.stringify({ collapsed: false, favorites: ['habits', 'tasks'] }));
      }
    });
    const today = '2026-12-23';
    const tomorrow = '2026-12-24';
    const task = (id, title, dueOn, completed = null) => ({
      id, title, notes: 'Fixture notes', due_on: dueOn, completed_at: completed,
    });
    const daily = [task('write', 'Write notes'), task('sent', 'Send the report', null, `${today}T18:00:00Z`)];
    const todos = [task('renew', 'Renew membership', today), task('late', 'File overdue forms', '2026-12-22'),
      task('later', 'Call tomorrow', tomorrow), task('early', 'Finished early', today, '2026-12-22T18:00:00Z'),
      task('undated', 'Sort receipts', null)];
    const weekly = task('legacy', 'Saved weekly task');
    const habit = (id, name, frequency, scheduledOn = null, status) => ({
      id, name, frequency, scheduled_on: scheduledOn, recurring: true, category: '',
      calendarDataWithStatus: status ? [{ date: today, status }] : [],
    });
    const habits = [
      habit('prayer', 'Morning prayer', 'daily', null, 'completed'),
      habit('monthly', 'Monthly check-in', 'monthly', '2026-09-23'),
      habit('quarterly', 'Quarterly check-in', 'quarterly', '2026-09-23'),
      habit('yearly', 'Yearly check-in', 'yearly', '2025-12-23'),
      habit('skip', 'Skipped walk', 'daily', null, 'not_today'),
      habit('future', 'Starts tomorrow', 'daily', tomorrow),
      habit('weekday', 'Weekday practice', 'weekdays', '2026-12-28'),
      habit('weekly', 'Weekly practice', 'weekly', '2026-12-28'),
      { ...habit('once', 'One-time reminder', 'daily', '2026-12-28'), recurring: false },
    ];
    let dataAvailable = true;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      const completion = pathname.match(/\/planner-tasks\/([^/]+)\/completion$/);
      if (completion) {
        [...daily, ...todos].find(item => item.id === completion[1]).completed_at = request.postDataJSON().completed ? `${today}T20:00:00Z` : null;
        return route.fulfill({ json: {} });
      }
      const habitLog = pathname.match(/\/habits\/([^/]+)\/logs$/);
      if (habitLog) {
        const { status, completed_on: date } = request.postDataJSON();
        const item = habits.find(item => item.id === habitLog[1]);
        item.calendarDataWithStatus = [...item.calendarDataWithStatus.filter(log => log.date !== date), { date, status }];
        return route.fulfill({ json: {} });
      }
      if (request.method() === 'PUT' && pathname.endsWith('/habits/once')) {
        const item = habits.find(item => item.id === 'once');
        Object.assign(item, request.postDataJSON());
        return route.fulfill({ json: item });
      }
      if (pathname.endsWith('/planner-tasks/overview')) {
        return route.fulfill({ json: !dataAvailable ? [] : [
          ...daily.map(item => ({ ...item, period: 'daily', starts_on: today })),
          ...todos.map(item => ({ ...item, period: 'todo', starts_on: null })),
          { ...weekly, period: 'weekly', starts_on: '2026-12-21' },
        ] });
      }
      if (pathname.endsWith('/planner-tasks')) {
        const period = searchParams.get('period');
        return route.fulfill({ json: !dataAvailable ? [] : period === 'todo' ? todos : period === 'weekly'
          ? [weekly] : searchParams.get('date') === today ? daily : [] });
      }
      if (pathname.endsWith('/habits')) return route.fulfill({ json: dataAvailable ? habits : [] });
      await route.fulfill({ json: pathname.endsWith('/profiles') ? {} : [] });
    });

    await page.goto(`${origin}/dashboard/planner`);
    const sections = page.getByRole('navigation', { name: 'Dashboard sections' });
    const dailyNav = sections.getByRole('group', { name: 'Daily', exact: true });
    assert.deepEqual(await dailyNav.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))),
      ['/dashboard/planner', '/dashboard/journal', '/dashboard/health']);
    const favorites = sections.getByRole('group', { name: 'Favorites', exact: true });
    assert.deepEqual(await favorites.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))),
      ['/dashboard/planner/habits', '/dashboard/planner/tasks']);
    await favorites.getByRole('link', { name: 'Habits', exact: true }).click();
    const frequency = page.getByRole('combobox', { name: 'Frequency', exact: true });
    await frequency.waitFor();
    assert.equal(await frequency.inputValue(), 'all');
    assert.equal(await page.getByRole('navigation', { name: 'Habit views' }).count(), 0);
    const habitCard = name => page.getByRole('article').filter({ has: page.getByRole('button', { name, exact: true }) });
    for (const [value, name] of [
      ['daily', 'Morning prayer'], ['weekdays', 'Weekday practice'], ['weekly', 'Weekly practice'],
      ['monthly', 'Monthly check-in'], ['quarterly', 'Quarterly check-in'], ['yearly', 'Yearly check-in'],
      ['once', 'One-time reminder'],
    ]) {
      await frequency.selectOption(value);
      await habitCard(name).waitFor();
      assert.equal(await page.getByRole('article').count(), value === 'daily' ? 3 : 1);
    }
    await page.getByRole('button', { name: 'Actions for One-time reminder' }).click();
    await page.getByRole('button', { name: 'Move scheduled date' }).click();
    const moveDate = page.getByLabel('Scheduled date *', { exact: true });
    await moveDate.and(page.locator(':focus')).waitFor();
    await moveDate.fill('2026-12-29');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Habit saved.', { exact: true }).waitFor();
    assert.equal(habits.find(item => item.id === 'once').scheduled_on, '2026-12-29');

    await page.goto(`${origin}/dashboard/planner/habits?view=monthly`);
    await habitCard('Monthly check-in').waitFor();
    assert.equal(await frequency.inputValue(), 'monthly');
    const monthly = habitCard('Monthly check-in');
    await monthly.getByRole('button', { name: 'Actions for Monthly check-in' }).click();
    await page.getByRole('button', { name: 'Log partial' }).click();
    await monthly.getByText(/Partially complete/).waitFor();
    await monthly.getByRole('button', { name: 'Actions for Monthly check-in' }).click();
    await page.getByRole('button', { name: 'Skip check-in' }).click();
    await monthly.getByText(/Skipped this month/).waitFor();
    await monthly.getByRole('button', { name: 'Actions for Monthly check-in' }).click();
    await page.getByRole('button', { name: 'Undo skip' }).click();
    await monthly.getByText(/No today/).waitFor();
    await monthly.getByRole('checkbox', { name: 'Complete Monthly check-in' }).click();
    await monthly.getByText('Streak: 1', { exact: true }).waitFor();
    await monthly.getByRole('checkbox', { name: 'Reopen Monthly check-in' }).click();
    await monthly.getByText('Streak: 0', { exact: true }).waitFor();
    await monthly.getByRole('button', { name: 'Monthly check-in', exact: true }).click();
    const habitDetails = page.getByRole('dialog', { name: 'Monthly check-in', exact: true });
    await habitDetails.getByRole('list', { name: 'Seven-day check-ins for Monthly check-in' }).waitFor();
    await habitDetails.getByRole('link', { name: 'Open habit history' }).click();
    await page.waitForURL(url => url.searchParams.get('view') === 'calendar' && url.searchParams.get('record') === 'monthly');
    await page.getByRole('link', { name: 'Back to habits' }).click();
    await frequency.waitFor();
    assert.equal(await frequency.inputValue(), 'monthly');
    assert.equal(await page.getByRole('button', { name: /CSV|PDF/ }).count(), 0);
    await page.getByRole('button', { name: 'Export habits' }).click();
    const exports = page.getByRole('dialog', { name: 'Export habits' });
    const [csv] = await Promise.all([page.waitForEvent('download'), exports.getByRole('button', { name: /CSV/ }).click()]);
    const csvText = await readFile(await csv.path(), 'utf8');
    assert.match(csvText, /Monthly check-in/);
    assert.doesNotMatch(csvText, /Morning prayer/);
    const [pdf] = await Promise.all([page.waitForEvent('download'), exports.getByRole('button', { name: /PDF/ }).click()]);
    assert.equal(pdf.suggestedFilename(), 'habits-export.pdf');
    await exports.getByRole('button', { name: 'Close details' }).click();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await favorites.getByRole('link', { name: 'Tasks', exact: true }).click();
    const taskFilter = page.getByRole('combobox', { name: 'Show tasks' });
    await taskFilter.waitFor();
    assert.equal(await taskFilter.inputValue(), 'all');

    const views = page.getByRole('navigation', { name: 'Planner views' });
    const todayLink = views.getByRole('link', { name: 'Today', exact: true });
    await todayLink.click();
    const progress = page.getByRole('progressbar', { name: 'Today’s progress' });
    const progressIs = async (value, max) => {
      await progress.and(page.locator(`[value="${value}"][max="${max}"]`)).waitFor();
    };
    await progressIs(2, 7);
    assert.equal(await page.getByRole('button', { name: 'Renew membership', exact: true }).count(), 1);
    assert.equal(await page.getByRole('checkbox', { name: 'Complete File overdue forms' }).count(), 0);
    await page.getByRole('link', { name: 'Overdue (1)', exact: true }).waitFor();
    for (const frequency of ['Monthly', 'Quarterly', 'Yearly']) {
      await page.getByRole('checkbox', { name: `Complete ${frequency} check-in` }).waitFor();
    }
    const taskCards = page.getByRole('region', { name: 'Tasks', exact: true }).getByRole('listitem');
    const habitCards = page.getByRole('region', { name: 'Habits', exact: true }).getByRole('listitem');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const rows = page.locator('.planner-rows .planner-check');
      assert.ok(await rows.evaluateAll(items => items.every(item => {
        const { width, height } = item.getBoundingClientRect();
        return width >= 44 && height >= 44;
      })));
      for (const cards of [taskCards, habitCards]) {
        const [first, second] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
        if (width === 1280) {
          assert.ok(second.x > first.x && second.y === first.y, 'Today cards sit side by side on desktop');
        } else {
          assert.ok(second.y > first.y && second.x === first.x, 'Today cards stack on narrow screens');
        }
      }
    }
    const taskCardWidth = (await taskCards.first().boundingBox()).width;
    await page.getByRole('checkbox', { name: 'Complete Renew membership' }).click();
    await progressIs(3, 7);
    await page.getByRole('checkbox', { name: 'Reopen Renew membership' }).click();
    await progressIs(2, 7);
    await page.getByRole('checkbox', { name: 'Complete Monthly check-in' }).click();
    await progressIs(3, 7);
    const actions = page.getByRole('button', { name: 'Actions for Quarterly check-in' });
    await actions.click();
    await page.getByRole('button', { name: 'Skip check-in' }).click();
    await progressIs(3, 6);
    await actions.click();
    await page.getByRole('button', { name: 'Undo skip' }).click();
    await progressIs(3, 7);
    await page.getByRole('button', { name: 'Renew membership', exact: true }).click();
    const detail = page.getByRole('dialog', { name: 'Renew membership' });
    await detail.getByText('Fixture notes').waitFor();
    await detail.getByRole('link', { name: 'Open in Tasks' }).click();
    await page.getByText('Selected task', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Actions for Renew membership' }).click();
    await page.getByRole('button', { name: 'Edit Renew membership' }).click();
    await page.getByRole('form', { name: 'Edit task' }).getByRole('textbox', { name: 'Task name' }).waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    await views.getByRole('link', { name: 'Tasks', exact: true }).click();
    const renew = page.getByRole('checkbox', { name: 'Complete Renew membership' });
    await renew.waitFor();
    assert.equal(await renew.count(), 1);
    await taskFilter.selectOption('scheduled');
    await page.getByRole('link', { name: 'Saved weekly task', exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Saved weekly task', exact: true }).getAttribute('href'),
      '/dashboard/planner/tasks?view=weekly&task=legacy&date=2026-12-21');
    assert.equal(await page.getByRole('link', { name: 'File overdue forms', exact: true }).count(), 0);
    await taskFilter.selectOption('unscheduled');
    await page.getByRole('link', { name: 'Sort receipts', exact: true }).waitFor();
    assert.equal(await renew.count(), 0);
    await taskFilter.selectOption('all');
    await renew.click();
    await page.getByText('Marked complete.', { exact: true }).waitFor();
    await todayLink.click();
    await progressIs(4, 7);
    await views.getByRole('link', { name: 'Tasks', exact: true }).click();
    await page.getByText('Recently completed (3)', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Reopen Renew membership' }).click();
    await renew.waitFor();
    await todayLink.click();
    await progressIs(3, 7);
    await page.getByRole('link', { name: 'Overdue (1)', exact: true }).click();
    await page.getByRole('link', { name: 'File overdue forms', exact: true }).click();
    await page.getByText('Selected task', { exact: true }).waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Task views' }).count(), 0);
    await page.getByRole('link', { name: 'Due today in Today (1)' }).click();
    await page.getByRole('checkbox', { name: 'Complete Renew membership' }).waitFor();
    await views.getByRole('link', { name: 'Calendar', exact: true }).click();
    await page.getByRole('link', { name: 'Renew membership', exact: true }).waitFor();
    await page.getByRole('combobox', { name: 'Activity type' }).selectOption('habits');
    assert.equal(await page.getByRole('link', { name: 'Renew membership', exact: true }).count(), 0);
    await page.getByRole('link', { name: 'Monthly check-in', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Next day' }).click();
    assert.equal(await page.getByRole('link', { name: 'Monthly check-in', exact: true }).count(), 0);
    await page.getByRole('link', { name: 'Starts tomorrow', exact: true }).waitFor();
    await views.locator('summary').press('Enter');
    await views.getByRole('link', { name: 'Weekly plan' }).click();
    await views.getByText('More: Weekly plan', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Go back', exact: true }).click();
    await page.waitForURL('**/dashboard/planner/calendar?view=habits&date=2026-12-24');
    await page.getByRole('button', { name: 'Go forward', exact: true }).click();
    await page.waitForURL('**/dashboard/planner/tasks?view=weekly');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const add = page.getByRole('dialog', { name: 'Add an activity' });
    await add.getByRole('link', { name: 'Habit', exact: true }).click();
    const habitName = page.getByRole('textbox', { name: 'Habit name' });
    await habitName.and(page.locator(':focus')).waitFor();
    await habitName.fill('Keep this draft');
    await todayLink.click();
    const confirm = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await confirm.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await habitName.inputValue(), 'Keep this draft');
    await todayLink.click();
    await confirm.getByRole('button', { name: 'Continue' }).click();
    await progressIs(3, 7);

    const beforeMidnight = Date.parse('2026-12-24T07:59:40Z');
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), beforeMidnight);
    await page.clock.setSystemTime(beforeMidnight);
    await page.goto(`${origin}/dashboard/planner`);
    const plannerDate = page.locator('#planner-today time');
    await plannerDate.waitFor();
    assert.equal(await plannerDate.getAttribute('datetime'), today, await page.evaluate(() => new Date().toString()));
    await page.getByRole('checkbox', { name: 'Complete Renew membership' }).waitFor();
    await page.clock.runFor(21000);
    await page.getByRole('checkbox', { name: 'Complete Call tomorrow' }).waitFor();
    assert.equal(await taskCards.count(), 1);
    assert.equal((await taskCards.first().boundingBox()).width, taskCardWidth, 'A lone card does not stretch');
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Renew membership' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Monthly check-in', exact: true }).count(), 0);
    await page.getByRole('link', { name: 'Overdue (2)', exact: true }).waitFor();
    await page.getByRole('link', { name: 'Overdue (2)', exact: true }).click();
    await page.getByRole('link', { name: 'Renew membership', exact: true }).waitFor();
    assert.equal(await taskFilter.inputValue(), 'overdue');
    await page.goto(`${origin}/dashboard/tasks?view=weekly&date=2026-12-23&task=legacy`);
    await page.getByRole('listitem').filter({ hasText: 'Saved weekly task' }).and(page.locator(':focus')).waitFor();
    await page.goto(`${origin}/dashboard/habits?view=list&record=monthly`);
    await page.getByText('Monthly check-in', { exact: true }).waitFor();
    dataAvailable = false;
    await page.goto(`${origin}/dashboard/planner`);
    await page.getByText('Nothing due', { exact: true }).waitFor();
    assert.equal(await progress.count(), 0);
    console.log('Unified Planner verified: unique due rows, progress, check-ins, legacy links and favorites, calendar filters, drafts, and local midnight.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
