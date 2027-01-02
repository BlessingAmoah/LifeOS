import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

function pdfTablePages(source) {
  return [...source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(([, stream]) => {
    const cells = [...stream.matchAll(/([\d.]+) ([\d.]+) Td\r?\n\(([^()\r\n]*)\) Tj/g)]
      .map(([, x, y, text]) => ({ x: Number(x), y: Number(y), text }));
    return cells.length ? [cells] : [];
  });
}

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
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
    const resolutions = [];
    const goalStatusChanges = [];
    const goalPlanChanges = [];
    const milestoneRequests = [];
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
      { ...habit('weekly', 'Weekly practice', 'weekly', '2026-12-21'),
        calendarDataWithStatus: [{ date: '2026-12-22', status: 'completed' }] },
      { ...habit('once', 'One-time reminder', 'daily', '2026-12-28'), recurring: false },
    ];
    let dataAvailable = true;
    let paymentsAvailable = true;
    let taskCreationAvailable = true;
    const created = [];
    const overlapTask = { kind: 'task', id: 'overlap-task', title: 'Review bills', notes: 'Keep the task notes', day: today, revision: 'task-revision' };
    const overlapHabit = { kind: 'habit', id: 'overlap-habit', title: 'Review bills!', frequency: 'monthly', recurring: true,
      day: today, revision: 'habit-revision', logs: [{ day: today, status: 'partial' }] };
    const duplicateHabit = { ...overlapHabit, id: 'duplicate-habit', revision: 'duplicate-revision',
      logs: [{ day: '2026-12-22', status: 'completed' }] };
    const manualHabit = { ...duplicateHabit, id: 'manual-habit', title: 'Check balances' };
    let kept = false;
    let combined;
    let autoFixtureReady = false;
    let autoApplied = false;
    let scans = 0;
    let pendingMerges = [];
    const mergeDecisions = [];
    await page.context().route('**/api/**', async route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      if (pathname.endsWith('/planner-activities/auto-overlaps')) {
        if (request.method() === 'POST') {
          scans += 1;
          if (!autoFixtureReady || autoApplied) return route.fulfill({ json: { merged: 0 } });
          autoApplied = true;
          pendingMerges = [
            { id: 'auto-habit', task_kind: 'series', kept_kind: 'habit', task_title: 'Run outdoors!', habit_title: 'Run outdoors' },
            { id: 'auto-task', task_kind: 'task', kept_kind: 'task', task_title: 'Pay invoice', habit_title: 'Pay invoice!' },
            { id: 'auto-extra', task_kind: 'task', kept_kind: 'task', task_title: 'Water plants', habit_title: 'Water plants!' },
          ];
          return route.fulfill({ json: { merged: 3 } });
        }
        return route.fulfill({ json: { rows: pendingMerges, more: false } });
      }
      if (pathname.includes('/planner-activities/auto-overlaps/')) {
        const id = pathname.split('/').at(-1);
        assert.equal(request.method(), 'PUT');
        mergeDecisions.push({ id, ...request.postDataJSON() });
        if (id === 'auto-task' && request.postDataJSON().decision === 'undo') {
          habits.unshift(habit('restored-invoice', 'Pay invoice!', 'daily'));
        }
        pendingMerges = pendingMerges.filter(merge => merge.id !== id);
        return route.fulfill({ status: 204 });
      }
      if (pathname.endsWith('/planner-activities/compare-candidates')) return route.fulfill({
        json: { rows: searchParams.get('q') === 'balances' ? [manualHabit] : [overlapTask], more: false },
      });
      if (pathname.endsWith('/planner-activities/overlaps')) return route.fulfill({
        json: { rows: combined ? [] : searchParams.get('group') === 'same'
          ? (searchParams.get('dismissed') === 'true' ? [] : [{ task: overlapHabit, habit: duplicateHabit, overlap: 'schedule' }])
          : (searchParams.get('dismissed') === String(kept) ? [{
            task: overlapTask, habit: overlapHabit, match: 'similar', overlap: 'date', day: today,
          }] : []), more: false },
      });
      if (pathname.endsWith('/planner-activities/overlap-decision')) {
        assert.equal(request.method(), 'PUT');
        const { dismissed, ...pair } = request.postDataJSON();
        assert.deepEqual(pair, { first: { kind: 'task', id: overlapTask.id }, second: { kind: 'habit', id: overlapHabit.id } });
        kept = dismissed;
        return route.fulfill({ status: 204 });
      }
      if (pathname.endsWith('/conversion/habit/pending-acceptance')) return route.fulfill({
        json: { title: 'Pending daily habit', recurring: true, frequency: 'daily', revision: 'preview-only' },
      });
      if (pathname.endsWith('/conversion/series/missed')) return route.fulfill({
        json: { title: 'Missed repeating task', frequency: 'daily', revision: 'series-preview' },
      });
      if (pathname.endsWith('/conversion/task/overlap-task')) return route.fulfill({ json: overlapTask });
      if (pathname.endsWith('/conversion/habit/overlap-habit')) return route.fulfill({ json: overlapHabit });
      if (pathname.endsWith('/conversion/habit/duplicate-habit')) return route.fulfill({ json: duplicateHabit });
      if (pathname.endsWith('/conversion/habit/manual-habit')) return route.fulfill({ json: manualHabit });
      if (pathname.endsWith('/combine/habit/overlap-habit')) {
        combined = request.postDataJSON();
        return route.fulfill({ json: { id: overlapTask.id } });
      }
      if (pathname.endsWith('/planner-activities/conversions')) return route.fulfill({
        json: { rows: combined ? [{ ...overlapHabit, converted_at: `${today}T18:00:00Z`, destination: overlapTask.id,
          destination_kind: 'task', destination_period: 'todo', destination_day: tomorrow }] : [], more: false },
      });
      if (pathname.endsWith('/planner-activities/matches')) return route.fulfill({ json:
        searchParams.get('title') === 'Renew membership' ? [
          { id: 'renew', kind: 'task', title: 'Renew membership', day: today, period: 'todo', frequency: null, done: false },
        ] : [] });
      if (request.method() === 'POST' && (pathname.endsWith('/planner-tasks') || pathname.endsWith('/habits'))) {
        const body = request.postDataJSON();
        if (pathname.endsWith('/planner-tasks') && !taskCreationAvailable) {
          return route.fulfill({ status: 400, json: { error: 'Could not add task. Try again.' } });
        }
        created.push(body);
        if (pathname.endsWith('/habits')) habits.push({ id: `created-${created.length}`, ...body, calendarDataWithStatus: [] });
        else if (body.period === 'todo') todos.push(task(`created-${created.length}`, body.title, body.due_on));
        else if (body.period === 'resolution') resolutions.push({ ...task(`created-${created.length}`, body.title), notes: body.notes,
          life_area: body.life_area ?? null, goal_year: body.goal_year ?? null, annual_target: body.annual_target ?? null, milestones: [] });
        return route.fulfill({ status: 201, json: body });
      }
      const completion = pathname.match(/\/planner-tasks\/([^/]+)\/completion$/);
      if (completion) {
        [...daily, ...todos].find(item => item.id === completion[1]).completed_at = request.postDataJSON().completed ? `${today}T20:00:00Z` : null;
        return route.fulfill({ json: {} });
      }
      const goalStatus = pathname.match(/\/planner-tasks\/([^/]+)\/goal-status$/);
      if (goalStatus) {
        assert.equal(request.method(), 'PATCH');
        const { status } = request.postDataJSON();
        goalStatusChanges.push([goalStatus[1], status]);
        const goal = resolutions.find(item => item.id === goalStatus[1]);
        goal.completed_at = status === 'completed' ? '2026-12-28T20:00:00Z' : null;
        goal.goal_status = ['partial', 'not_completed', 'released'].includes(status) ? status : null;
        return route.fulfill({ status: 204 });
      }
      const goalPlan = pathname.match(/\/planner-tasks\/([^/]+)\/goal-plan$/);
      if (goalPlan) {
        assert.equal(request.method(), 'PATCH');
        const body = request.postDataJSON();
        goalPlanChanges.push([goalPlan[1], body]);
        Object.assign(resolutions.find(item => item.id === goalPlan[1]), body);
        return route.fulfill({ status: 204 });
      }
      const milestone = pathname.match(/\/planner-tasks\/([^/]+)\/milestones\/([1-4])(\/status)?$/);
      if (milestone) {
        const [, id, quarter, status] = milestone;
        const body = request.method() === 'DELETE' ? null : request.postDataJSON();
        milestoneRequests.push([request.method(), id, quarter, ...(status ? ['status'] : []), body]);
        const goal = resolutions.find(item => item.id === id);
        const saved = goal.milestones.find(item => item.quarter === Number(quarter));
        if (request.method() === 'DELETE') goal.milestones = goal.milestones.filter(item => item !== saved);
        else if (status) saved.status = body.status;
        else if (saved) saved.title = body.title;
        else goal.milestones.push({ quarter: Number(quarter), title: body.title, status: 'in_progress' });
        return request.method() === 'PUT' ? route.fulfill({ json: goal.milestones.find(item => item.quarter === Number(quarter)) })
          : route.fulfill({ status: 204 });
      }
      const reschedule = pathname.match(/\/planner-tasks\/([^/]+)\/reschedule$/);
      if (reschedule) {
        assert.equal(request.method(), 'PATCH');
        const item = todos.find(task => task.id === reschedule[1]);
        const { from, to } = request.postDataJSON();
        assert.equal(item.due_on, from);
        assert.ok(to > from);
        item.due_on = to;
        return route.fulfill({ status: 204 });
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
      if (pathname.endsWith('/planner-tasks/calendar')) {
        const from = searchParams.get('from'), to = searchParams.get('to');
        return route.fulfill({ json: !dataAvailable ? [] : [
          ...daily.map(item => ({ ...item, period: 'daily', starts_on: today })),
          ...todos.map(item => ({ ...item, period: 'todo', starts_on: null })),
          { ...weekly, period: 'weekly', starts_on: '2026-12-21' },
          { id: 'new-year-task', title: 'Plan January errands', period: 'daily', starts_on: '2027-01-02' },
        ].filter(item => {
          const date = item.due_on ?? item.starts_on;
          return date && date >= from && date <= to;
        }) });
      }
      if (pathname.endsWith('/planner-tasks')) {
        const period = searchParams.get('period');
        return route.fulfill({ json: !dataAvailable ? [] : period === 'todo' ? todos : period === 'weekly'
          ? [weekly] : period === 'resolution' ? resolutions : searchParams.get('date') === today ? daily : [] });
      }
      if (pathname.endsWith('/habits')) return route.fulfill({ json: dataAvailable ? habits : [] });
      if (pathname.endsWith('/financial-accounts/payment-reminders')) return paymentsAvailable
        ? route.fulfill({ json: [{ id: 'card', name: 'Card payment', account_type: 'credit_card', payment_due_date: tomorrow }] })
        : route.fulfill({ status: 500, json: { error: 'Payments unavailable' } });
      if (pathname.endsWith('/immigration-appointments')) return route.fulfill({ json: [
        { id: 'interview', title: 'Immigration interview', appointment_date: tomorrow,
          appointment_time: '10:30:00', time_zone: 'America/Los_Angeles', status: 'scheduled' },
      ] });
      if (pathname.endsWith('/deadlines-reminders')) return route.fulfill({ json: [
        { id: 'filing', title: 'File paperwork', deadline_calendar_date: tomorrow, completed: false },
      ] });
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
    habits.push(habit('earlier', 'Review earlier notes', 'weekly', '2026-12-21'));
    await favorites.getByRole('link', { name: 'Habits', exact: true }).click();
    const frequency = page.getByRole('combobox', { name: 'Frequency', exact: true });
    await frequency.waitFor();
    assert.equal(await frequency.inputValue(), 'all');
    assert.equal(await page.getByRole('navigation', { name: 'Habit views' }).count(), 0);
    const habitCard = name => page.getByRole('article').filter({ has: page.getByRole('button', { name, exact: true }) });
    const habitGroups = page.locator('[data-habit-group]');
    const checkedHabits = page.locator('[data-habit-group="checked-in"] > summary');
    const dueHabits = page.getByRole('region', { name: 'Due today', exact: true });
    const earlierHabits = page.getByRole('region', { name: 'Earlier check-ins', exact: true });
    const laterHabits = page.getByRole('region', { name: 'Not due today', exact: true });
    await dueHabits.getByRole('checkbox', { name: 'Complete Monthly check-in' }).waitFor();
    await earlierHabits.getByRole('checkbox', { name: 'Complete Review earlier notes' }).waitFor();
    assert.deepEqual(await laterHabits.getByRole('heading', { level: 4 }).allTextContents(),
      ['Tomorrow · Thu, Dec 24', 'Mon, Dec 28']);
    assert.deepEqual(await laterHabits.locator('.planner-habits-date').evaluateAll(groups => groups.map(group =>
      [...group.querySelectorAll('.planner-detail')].map(button => button.textContent))),
      [['Starts tomorrow'], ['Weekday practice', 'One-time reminder']]);
    assert.equal(await laterHabits.getByRole('checkbox').count(), 0);
    assert.deepEqual(await page.locator('.planner-habits-chips > span').allTextContents(),
      ['3 due today', '1 earlier', '✓ 3 checked in', '3 not due', 'Next: Thu, Dec 24']);
    const tagRow = laterHabits.getByRole('article').filter({ has: page.getByRole('button', { name: 'Weekday practice', exact: true }) });
    assert.equal(await tagRow.locator('.planner-habit-tag').textContent(), 'Weekdays');
    assert.equal(await tagRow.locator('.planner-habit-streak').count(), 0, 'a zero streak is hidden');
    const [rowName, rowActions] = await Promise.all([tagRow.locator('.planner-detail').boundingBox(),
      tagRow.getByRole('button', { name: 'Actions for Weekday practice' }).boundingBox()]);
    assert.ok(Math.abs(rowName.y + rowName.height / 2 - (rowActions.y + rowActions.height / 2)) < 2, 'List row actions share the name line');
    assert.equal(await habitCard('Morning prayer').count(), 0);
    const habitLayout = page.getByRole('group', { name: 'Habits layout' });
    const taskLayout = page.getByRole('group', { name: 'Tasks layout' });
    const checkTabGrid = async cards => {
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        const [first, second] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
        if (width === 1280) assert.ok(second.x > first.x && second.y === first.y, 'Grid cards sit side by side');
        else assert.ok(second.y > first.y, 'Grid cards stack on narrow screens');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    };
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const boxes = await habitGroups.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
      assert.ok(boxes.every((box, index) => box.x === boxes[0].x && box.width === boxes[0].width &&
        (!index || box.y > boxes[index - 1].bottom)), `${width}px: habit groups stay in one vertical list`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await habitLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await habitLayout.getByRole('button', { name: 'Grid', exact: true }).press('Enter');
    await checkTabGrid(dueHabits.getByRole('article'));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const card = dueHabits.getByRole('article').first();
      const [name, actions, cardBox] = await Promise.all([card.locator('.planner-detail').boundingBox(),
        card.locator('.card-actions-trigger').boundingBox(), card.boundingBox()]);
      assert.ok(actions.y < name.y + name.height && actions.x + actions.width <= cardBox.x + cardBox.width + 1,
        `${width}px: grid card actions sit beside the name`);
    }
    await page.reload();
    await habitLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    for (const [value, name] of [
      ['daily', 'Morning prayer'], ['weekdays', 'Weekday practice'], ['weekly', 'Weekly practice'],
      ['monthly', 'Monthly check-in'], ['quarterly', 'Quarterly check-in'], ['yearly', 'Yearly check-in'],
      ['once', 'One-time reminder'],
    ]) {
      await frequency.selectOption(value);
      if (value === 'daily' || value === 'weekly') await checkedHabits.click();
      await habitCard(name).waitFor();
      assert.equal(await page.getByRole('article').count(), value === 'daily' ? 3 : value === 'weekly' ? 2 : 1);
      if (value === 'daily') {
        const consistency = habitCard(name).getByRole('group', { name: 'Consistency for Morning prayer' });
        assert.equal(await consistency.locator('.habit-consistency-line').textContent(), 'This week 1 of 1 (100%)Last 4 weeks 100%');
        assert.deepEqual(await consistency.getByRole('listitem').evaluateAll(days => days.slice(2, 4).map(day => day.ariaLabel)),
          ['Wednesday, Dec 23: done', 'Thursday, Dec 24: upcoming']);
        await page.setViewportSize({ width: 320, height: 844 });
        const [box, card] = await Promise.all([consistency.boundingBox(), habitCard(name).boundingBox()]);
        assert.ok(box.x >= card.x && box.x + box.width <= card.x + card.width + 1, '320px: consistency stays inside its card');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.setViewportSize({ width: 1280, height: 844 });
      }
      if (value === 'weekly') assert.deepEqual(await habitCard(name).locator('.habit-consistency-weeks > span')
        .first().textContent(), '1 of 1 · 100%');
    }
    habits.pop();
    await page.getByRole('button', { name: 'Actions for One-time reminder' }).click();
    await page.getByRole('button', { name: 'Move scheduled date' }).click();
    const moveDate = page.getByLabel('Scheduled date *', { exact: true });
    await moveDate.and(page.locator(':focus')).waitFor();
    await moveDate.fill('2026-12-29');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Habit saved.', { exact: true }).waitFor();
    assert.equal(habits.find(item => item.id === 'once').scheduled_on, '2026-12-29');

    habits.push({ ...habit('gym', 'Gym', 'weekly', '2026-12-21'), weekly_target: 3,
      calendarDataWithStatus: [{ date: '2026-12-21', status: 'completed' }] });
    await page.goto(`${origin}/dashboard/planner/habits?frequency=weekly`);
    const gym = habitCard('Gym');
    assert.equal(await gym.locator('.habit-current-status').textContent(), '1 of 3 this week');
    assert.equal(await gym.locator('.habit-consistency-line > span').first().textContent(), 'This week 1 of 3 days');
    assert.equal(await gym.locator('.habit-consistency-weeks > span').first().textContent(), 'Weeks met: No check-ins due yet');
    await gym.getByRole('button', { name: 'About how Gym consistency is counted' }).click();
    await gym.getByRole('tooltip').getByText(/^Full weeks: weeks you hit 3 of 3\./).waitFor();
    await gym.getByRole('button', { name: 'About how Gym consistency is counted' }).click();
    await dueHabits.getByRole('checkbox', { name: 'Complete Gym' }).click();
    await checkedHabits.click();
    await gym.getByText('2 of 3 this week · Done today', { exact: true }).waitFor();
    assert.deepEqual(habits.at(-1).calendarDataWithStatus.map(log => log.date), ['2026-12-21', today]);
    assert.equal(await gym.getByRole('checkbox', { name: 'Reopen Gym' }).count(), 1, 'a logged day counts as done for that day');
    habits.pop();

    await page.goto(`${origin}/dashboard/planner/habits?view=monthly`);
    await habitCard('Monthly check-in').waitFor();
    assert.equal(await frequency.inputValue(), 'monthly');
    const monthly = habitCard('Monthly check-in');
    await monthly.getByRole('button', { name: 'Actions for Monthly check-in' }).click();
    await page.getByRole('button', { name: 'Log partial' }).click();
    await monthly.getByText(/Partially complete/).waitFor();
    await monthly.getByRole('button', { name: 'Actions for Monthly check-in' }).click();
    await page.getByRole('button', { name: 'Skip check-in' }).click();
    await checkedHabits.click();
    await monthly.getByText(/Skipped this month/).waitFor();
    await monthly.getByRole('button', { name: 'Actions for Monthly check-in' }).click();
    await page.getByRole('button', { name: 'Undo skip' }).click();
    await monthly.getByText(/Partially complete/).waitFor();
    await monthly.getByRole('checkbox', { name: 'Complete Monthly check-in' }).press('Space');
    await page.getByRole('heading', { name: 'Habits', exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByRole('status').getByText('Saved: Monthly check-in', { exact: true }).waitFor();
    assert.equal(await monthly.count(), 0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await dueHabits.getByText(/Partially complete/).waitFor();
    await monthly.getByRole('checkbox', { name: 'Complete Monthly check-in' }).click();
    await checkedHabits.click();
    await monthly.getByText('Streak: 1', { exact: true }).waitFor();
    await page.getByRole('status').getByText('Saved: Monthly check-in', { exact: true }).waitFor();
    await page.mouse.move(0, 0);
    await page.clock.runFor(5100);
    await page.getByText('Saved: Monthly check-in', { exact: true }).waitFor({ state: 'detached' });
    await monthly.getByRole('checkbox', { name: 'Reopen Monthly check-in' }).click();
    await monthly.getByRole('checkbox', { name: 'Complete Monthly check-in' }).waitFor();
    assert.equal(await monthly.getByText(/^Streak:/).count(), 0);
    await monthly.getByRole('button', { name: 'Monthly check-in', exact: true }).click();
    const habitDetails = page.getByRole('dialog', { name: 'Monthly check-in', exact: true });
    await habitDetails.getByRole('list', { name: 'Seven-day check-ins for Monthly check-in' }).waitFor();
    await habitDetails.getByRole('link', { name: 'Open habit history' }).click();
    await page.waitForURL(url => url.pathname.endsWith('/planner/calendar') &&
      url.searchParams.get('mode') === 'history' && url.searchParams.get('record') === 'monthly');
    assert.equal(await page.getByRole('combobox', { name: 'Habit', exact: true }).inputValue(), 'monthly');
    await page.goBack();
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
    await exports.getByRole('button', { name: 'Close', exact: true }).click();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await favorites.getByRole('link', { name: 'Tasks', exact: true }).click();
    const overview = page.getByRole('region', { name: 'Tasks', exact: true });
    const taskFilter = name => overview.getByRole('group', { name: 'Show tasks' }).getByRole('button', { name, exact: true });
    const taskGroups = overview.locator('[data-task-group]');
    const overviewCards = overview.getByRole('listitem');
    await taskLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await taskFilter('All open').and(page.locator('[aria-pressed="true"]')).waitFor();
    await taskGroups.last().waitFor();
    assert.deepEqual(await taskGroups.getByRole('heading').allTextContents(),
      ['Overdue', 'Due today', 'Upcoming & active plans', 'Unscheduled']);
    await overview.getByRole('region', { name: 'Due today' }).getByRole('link', { name: 'Renew membership' }).waitFor();
    await overview.getByRole('region', { name: 'Upcoming & active plans' }).getByRole('link', { name: 'Saved weekly task' }).waitFor();
    assert.equal(await overview.getByRole('checkbox', { name: 'Reopen Send the report' }).count(), 0);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const boxes = await taskGroups.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
      assert.ok(boxes.every((box, index) => box.x === boxes[0].x && box.width === boxes[0].width &&
        (!index || box.y > boxes[index - 1].bottom)), `${width}px: task groups stay in one vertical list`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    await taskFilter('Overdue').click();
    await page.getByRole('link', { name: 'File overdue forms', exact: true }).waitFor();
    assert.equal(await overviewCards.count(), 1);
    await taskFilter('All open').click();
    await taskLayout.getByRole('button', { name: 'Grid', exact: true }).press('Space');
    await checkTabGrid(overview.getByRole('region', { name: /Upcoming & active plans/ }).getByRole('listitem'));
    await page.reload();
    await taskLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await taskLayout.getByRole('button', { name: 'List', exact: true }).click();

    const views = page.getByRole('navigation', { name: 'Planner views' });
    const todayLink = views.getByRole('link', { name: 'Today', exact: true });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const overviewRow = overviewCards.first();
      assert.ok(await overviewRow.evaluate(row => Math.abs(row.getBoundingClientRect().width -
        row.parentElement.getBoundingClientRect().width) <= 1));
      const tabs = await views.locator(':scope > a, :scope > details > summary').evaluateAll(controls =>
        controls.map(control => control.getBoundingClientRect().toJSON()));
      assert.ok(tabs.every(control => control.height >= 44 && control.width >= 44 && control.right <= width + 1));
      if (width === 390) assert.ok(tabs.every(control => Math.abs(control.y - tabs[0].y) <= 1));
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    await todayLink.click();
    const progress = page.getByRole('progressbar', { name: 'Today’s progress' });
    const progressIs = async (value, max) => {
      await progress.and(page.locator(`[value="${value}"][max="${max}"]`)).waitFor();
    };
    await progressIs(3, 8);
    await page.getByText('38%', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Renew membership', exact: true }).count(), 1);
    assert.equal(await page.getByRole('checkbox', { name: 'Complete File overdue forms' }).count(), 0);
    await page.getByRole('link', { name: 'Overdue (1)', exact: true }).waitFor();
    await page.locator('.planner-overdue-rows li').filter({ hasText: 'File overdue forms' })
      .locator('.planner-overdue-pill', { hasText: 'Due Dec 22' }).waitFor();
    for (const frequency of ['Monthly', 'Quarterly', 'Yearly']) {
      await page.getByRole('checkbox', { name: `Complete ${frequency} check-in` }).waitFor();
    }
    const taskCards = page.getByRole('region', { name: 'Tasks', exact: true }).getByRole('listitem');
    const habitCards = page.getByRole('region', { name: 'Habits', exact: true }).getByRole('listitem');
    const followUp = page.getByRole('complementary', { name: 'Follow-up outside today’s progress' });
    const completedTasks = () => page.getByText(/^Completed tasks \(\d+\)$/);
    await completedTasks().waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Reopen Send the report' }).count(), 0);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const rows = page.locator('.planner-rows .planner-check').filter({ visible: true });
      assert.ok(await rows.evaluateAll(items => items.every(item => {
        const { width, height } = item.getBoundingClientRect();
        return width >= 44 && height >= 44;
      })));
      for (const cards of [taskCards, habitCards]) {
        const [first, second] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
        assert.ok(second.y > first.y && second.x === first.x, 'Tasks and habits use readable full-width rows');
        assert.ok(await cards.first().evaluate(row => Math.abs(row.getBoundingClientRect().width -
          row.parentElement.getBoundingClientRect().width) <= 1), `${width}px: Today rows use the full list width`);
      }
      const firstTask = await taskCards.first().boundingBox();
      const followUpBounds = await followUp.boundingBox();
      if (width === 1280) assert.ok(followUpBounds.x > firstTask.x + firstTask.width && followUpBounds.y < firstTask.y);
      else assert.ok(followUpBounds.y > (await habitCards.last().boundingBox()).y, 'Follow-up comes after today’s work on mobile');
    }
    const taskCardWidth = (await taskCards.first().boundingBox()).width;
    const todayDisplay = page.getByRole('group', { name: 'Today tasks and habits layout' });
    await todayDisplay.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await todayDisplay.getByRole('button', { name: 'Grid', exact: true }).press('Enter');
    await progressIs(3, 8);
    for (const width of [320, 390, 1280, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const cards of [taskCards, habitCards]) {
        const [first, second] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
        if (width >= 1280) assert.ok(second.x > first.x && second.y === first.y, 'Grid places activity cards side by side');
        else assert.ok(second.y > first.y || second.x > first.x, 'Grid adapts to narrow screens');
        assert.ok(await cards.locator('.planner-detail').evaluateAll(titles => titles.every(title => {
          const text = title.firstChild;
          if (!text || text.nodeType !== Node.TEXT_NODE) return false;
          return Array.from(text.textContent.matchAll(/\S+/g)).every(word => {
            const range = document.createRange();
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            return range.getClientRects().length === 1;
          });
        })), `${width}px: task and habit titles wrap between words, not within them`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await views.getByRole('link', { name: 'Habits', exact: true }).click();
    await habitLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await habitLayout.getByRole('button', { name: 'List', exact: true }).click();
    await checkedHabits.click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const card = habitCard('Morning prayer');
      await card.waitFor();
      assert.ok(await card.evaluate(row => Math.abs(row.getBoundingClientRect().width -
        row.closest('details').querySelector('summary').getBoundingClientRect().width) <= 1));
      const bounds = await card.getByRole('button', { name: 'Actions for Morning prayer' }).boundingBox();
      assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44 && bounds.x + bounds.width <= width + 1);
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    await todayLink.click();
    await todayDisplay.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await todayDisplay.getByRole('button', { name: 'List', exact: true }).click();
    assert.ok(Math.abs((await taskCards.first().boundingBox()).width - taskCardWidth) <= 1);
    await page.getByRole('checkbox', { name: 'Complete Renew membership' }).click();
    await progressIs(4, 8);
    await completedTasks().and(page.locator(':focus')).waitFor();
    await completedTasks().press('Enter');
    const openTaskDetails = async name => {
      await page.getByRole('button', { name, exact: true }).click();
      return page.getByRole('dialog', { name, exact: true }).getByRole('link', { name: 'Open in Tasks' });
    };
    const completedTask = (title, dueOn, completedAt) => async () => {
      const row = page.locator('.task-completed[open]').getByRole('listitem').filter({ hasText: title });
      await row.and(page.locator(':focus')).waitFor();
      assert.equal(await row.locator('time').nth(0).getAttribute('datetime'), dueOn);
      assert.equal(await row.locator('time').nth(1).getAttribute('datetime'), completedAt);
    };
    const historyLink = await openTaskDetails('Renew membership');
    assert.equal(await historyLink.getAttribute('href'), '/dashboard/planner/tasks?view=todo&task=renew');
    await historyLink.click();
    const checkCompleted = completedTask('Renew membership', today, `${today}T20:00:00Z`);
    await checkCompleted();
    const historyCards = page.locator('.task-completed[open]').getByRole('listitem');
    const [firstHistory, secondHistory] = await Promise.all([
      historyCards.first().boundingBox(), historyCards.nth(1).boundingBox(),
    ]);
    assert.ok(secondHistory.x > firstHistory.x && secondHistory.y === firstHistory.y,
      'The original task plan also uses compact cards');
    assert.equal(firstHistory.width, secondHistory.width);
    await page.reload();
    await checkCompleted();
    await page.getByRole('checkbox', { name: 'Reopen Renew membership' }).click();
    await page.getByRole('link', { name: 'Due today in Today (1)' }).click();
    await progressIs(3, 8);
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Renew membership', exact: true }).count(), 1);
    await completedTasks().click();
    const dailyLink = await openTaskDetails('Send the report');
    assert.equal(await dailyLink.getAttribute('href'), `/dashboard/planner/tasks?view=daily&date=${today}&task=sent`);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Complete Monthly check-in' }).click();
    await progressIs(4, 8);
    const actions = page.getByRole('button', { name: 'Actions for Quarterly check-in' });
    await actions.click();
    await page.getByRole('button', { name: 'Skip check-in' }).click();
    await progressIs(4, 7);
    await actions.click();
    await page.getByRole('button', { name: 'Undo skip' }).click();
    await progressIs(4, 8);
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
    await taskFilter('Scheduled').click();
    await page.getByRole('link', { name: 'Saved weekly task', exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Saved weekly task', exact: true }).getAttribute('href'),
      '/dashboard/planner/tasks?view=weekly&task=legacy&date=2026-12-21');
    assert.equal(await page.getByRole('link', { name: 'File overdue forms', exact: true }).count(), 0);
    await taskFilter('Unscheduled').click();
    await page.getByRole('link', { name: 'Sort receipts', exact: true }).waitFor();
    assert.equal(await renew.count(), 0);
    await taskFilter('All open').click();
    await renew.press('Space');
    await page.getByRole('button', { name: 'Undo completion' }).and(page.locator(':focus')).click();
    await renew.waitFor();
    await renew.click();
    await page.getByText('Marked complete.', { exact: true }).waitFor();
    await page.goto(`${origin}/dashboard/planner/tasks?task=renew`);
    await overview.getByRole('listitem').filter({ hasText: 'Renew membership' }).and(page.locator(':focus')).waitFor();
    await todayLink.click();
    await progressIs(5, 8);
    await views.getByRole('link', { name: 'Tasks', exact: true }).click();
    await page.getByText('Recently completed (3)', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Reopen Renew membership' }).click();
    await renew.waitFor();
    await todayLink.click();
    await progressIs(4, 8);
    await page.getByRole('link', { name: 'Overdue (1)', exact: true }).click();
    await page.getByRole('link', { name: 'File overdue forms', exact: true }).click();
    await page.getByText('Selected task', { exact: true }).waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Task views' }).count(), 0);
    await page.getByRole('link', { name: 'Due today in Today (1)' }).click();
    await page.getByRole('checkbox', { name: 'Complete Renew membership' }).waitFor();
    await views.getByRole('link', { name: 'Calendar', exact: true }).click();
    const calendarView = page.getByRole('group', { name: 'Calendar view' });
    const calendarMode = (name, pressed) => calendarView.getByRole('button', { name, exact: true, pressed });
    await calendarMode('Next 7 days', true).waitFor();
    const agendaLayout = page.getByRole('group', { name: 'Agenda layout' });
    const agenda = page.locator('.planner-calendar-agenda');
    const daysInAgenda = agenda.getByRole('heading', { level: 4 });
    await agenda.getByRole('link', { name: 'File paperwork', exact: true }).waitFor();
    await agenda.getByRole('link', { name: 'Renew membership', exact: true }).waitFor();
    const datesInList = await daysInAgenda.locator('time').evaluateAll(nodes => nodes.map(node => node.dateTime));
    assert.deepEqual(datesInList, [...datesInList].sort());
    assert.ok(datesInList.includes(today) && datesInList.includes(tomorrow));
    await agendaLayout.getByRole('button', { name: 'Grid', exact: true }).press('Enter');
    assert.deepEqual(await daysInAgenda.locator('time').evaluateAll(nodes => nodes.map(node => node.dateTime)), datesInList);
    for (const [width, columns] of [[390, 1], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await agenda.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    const typeFilter = page.getByRole('combobox', { name: 'Activity type' });
    await typeFilter.selectOption('appointments');
    const agendaAppointment = agenda.getByRole('link', { name: 'Immigration interview', exact: true });
    await agendaAppointment.click();
    await page.waitForURL(url => url.pathname === '/dashboard/immigration');
    await page.goBack();
    await agendaAppointment.and(page.locator(':focus')).waitFor();
    assert.equal(await typeFilter.inputValue(), 'appointments');
    await typeFilter.selectOption('all');
    await page.getByLabel('Start date', { exact: true }).fill('2026-12-28');
    await page.getByRole('heading', { name: 'Dec 28, 2026 – Jan 3, 2027', exact: true }).waitFor();
    await agenda.getByRole('link', { name: 'Plan January errands', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Go forward 7 days', exact: true }).click();
    await agenda.getByRole('link', { name: 'Plan January errands', exact: true }).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Previous 7 days', exact: true }).click();
    await agenda.getByRole('link', { name: 'Plan January errands', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await calendarMode('Month').click();
    const monthGrid = page.getByRole('region', { name: 'December 2026', exact: true });
    await monthGrid.getByRole('button', { name: /Wednesday, December 23, 2026/ }).and(page.locator('[aria-pressed="true"]')).waitFor();
    await calendarMode('Month', true).waitFor();
    const calendarTask = page.getByRole('link', { name: 'Renew membership', exact: true });
    await calendarTask.click();
    await page.waitForURL(url => url.pathname.endsWith('/planner/tasks'));
    await page.getByText('Selected task', { exact: true }).waitFor();
    await page.goBack();
    await calendarTask.and(page.locator(':focus')).waitFor();
    await page.getByRole('combobox', { name: 'Activity type' }).selectOption('habits');
    assert.equal(await page.getByRole('link', { name: 'Renew membership', exact: true }).count(), 0);
    await page.getByRole('link', { name: 'Monthly check-in', exact: true }).waitFor();
    await calendarMode('Day').click();
    await page.waitForURL(url => url.searchParams.get('mode') === 'day');
    assert.equal(await monthGrid.count(), 0);
    await page.getByRole('button', { name: 'Next day' }).click();
    assert.equal(await page.getByRole('link', { name: 'Monthly check-in', exact: true }).count(), 0);
    await page.getByRole('link', { name: 'Starts tomorrow', exact: true }).waitFor();
    const activityType = page.getByRole('combobox', { name: 'Activity type' });
    await activityType.selectOption('all');
    const dayLayout = page.getByRole('group', { name: 'Day layout' });
    await dayLayout.getByRole('button', { name: 'List', exact: true, pressed: true }).waitFor();
    await dayLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.locator('.planner-calendar-items[data-grid]').getByRole('link', { name: 'File paperwork' }).waitFor();
    await page.reload();
    await dayLayout.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await calendarMode('Next 7 days').click();
    await agendaLayout.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await calendarMode('Month').click();
    await activityType.selectOption('all');
    const thursday = monthGrid.getByRole('button', { name: /Thursday, December 24, 2026/ });
    await thursday.and(page.locator('[aria-pressed="true"]')).waitFor();
    for (const [title, href] of [
      ['Card payment', '/dashboard/finance?reminder=card'],
      ['Immigration interview', '/dashboard/immigration?view=appointments&appointment=interview'],
      ['File paperwork', '/dashboard/immigration?view=deadlines&deadline=filing'],
    ]) {
      const link = page.getByRole('link', { name: title, exact: true });
      await link.waitFor();
      assert.equal(await link.getAttribute('href'), href);
    }
    const interviewRow = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Immigration interview', exact: true }) });
    await interviewRow.getByText('10:30 AM PT', { exact: true }).waitFor();
    await interviewRow.getByText('Appointment', { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 640 });
    for (const [title, destination] of [
      ['Immigration interview', '/dashboard/immigration'],
      ['Starts tomorrow', '/dashboard/planner/calendar'],
    ]) {
      const record = page.getByRole('link', { name: title, exact: true });
      await record.scrollIntoViewIfNeeded();
      const offset = await page.evaluate(() => window.scrollY);
      await record.click();
      await page.waitForURL(url => url.pathname === destination && (title !== 'Starts tomorrow' || url.searchParams.get('mode') === 'history')).catch(error => {
        throw new Error(`Opening ${title} should go to ${destination}; got ${page.url()}`, { cause: error });
      });
      await page.goBack();
      await record.and(page.locator(':focus')).waitFor();
      assert.equal(await page.evaluate(() => window.scrollY), offset);
      await calendarMode('Month', true).waitFor();
      await thursday.and(page.locator('[aria-pressed="true"]')).waitFor();
    }
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const bounds = await page.evaluate(() => {
        const calendar = document.querySelector('.planner-month').getBoundingClientRect();
        const list = document.querySelector('.planner-calendar-items');
        const [first, second] = [...list.children].map(item => item.getBoundingClientRect().toJSON());
        return { calendar: calendar.toJSON(), listWidth: list.clientWidth, first, second };
      });
      if (width < 1280) assert.ok(bounds.first.y >= bounds.calendar.bottom, 'Mobile agenda belongs below the month grid');
      else assert.ok(bounds.first.x >= bounds.calendar.right && bounds.first.y < bounds.calendar.bottom, 'Desktop agenda belongs beside the month grid');
      assert.ok(bounds.second.y > bounds.first.y && bounds.second.x === bounds.first.x, 'Agenda records use vertical rows');
      assert.ok(Math.abs(bounds.first.width - bounds.listWidth) <= 1, 'Agenda rows fill the list width');
    }
    await activityType.selectOption('payments');
    assert.equal(await thursday.getAttribute('aria-label'), 'Thursday, December 24, 2026, 1 activity');
    assert.equal(await page.getByRole('link', { name: 'Immigration interview', exact: true }).count(), 0);
    await monthGrid.getByRole('button', { name: /Wednesday, December 23, 2026/ }).click();
    await page.getByText('Nothing scheduled for this date.').waitFor();
    await page.reload();
    await calendarMode('Month', true).waitFor();
    assert.equal(await activityType.inputValue(), 'payments');
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.getByRole('region', { name: 'January 2027', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Previous month' }).click();
    await monthGrid.waitFor();
    await page.getByRole('region', { name: 'Calendar', exact: true }).getByRole('button', { name: 'Today', exact: true }).click();
    await monthGrid.getByRole('button', { name: /Wednesday, December 23, 2026/, pressed: true }).waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const box = await thursday.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44);
    }
    paymentsAvailable = false;
    await page.goto(`${origin}/dashboard/planner/calendar?date=${tomorrow}`);
    const paymentError = page.locator('.error-message').filter({ hasText: 'Could not load payments.' });
    await paymentError.waitFor({ timeout: 15_000 });
    await page.getByRole('link', { name: 'File paperwork', exact: true }).waitFor();
    paymentsAvailable = true;
    await paymentError.getByRole('button', { name: 'Retry' }).click();
    await page.getByRole('link', { name: 'Card payment', exact: true }).waitFor();
    await page.goto(`${origin}/dashboard/planner/habits?view=calendar&record=weekly&year=2026&previous=1`);
    await page.getByRole('heading', { name: 'Habit history · January 2025', exact: true }).waitFor();
    await page.goto(`${origin}/dashboard/planner/habits?view=calendar&record=weekly&year=2026`);
    await calendarMode('Habit history', true).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Habit', exact: true }).inputValue(), 'weekly');
    const historyRow = page.getByRole('listitem').filter({ hasText: 'Weekly practice' });
    await historyRow.getByText('Weekly practice · Completed').waitFor();
    assert.equal(await page.getByRole('region', { name: /^Tue, Dec 22/ }).locator('h5 time').getAttribute('datetime'), '2026-12-22');
    await historyRow.getByText('Logged late · due Mon, Dec 21').waitFor();
    assert.equal(await historyRow.locator('time').getAttribute('datetime'), '2026-12-21');
    const habitHistoryLayout = page.getByRole('group', { name: 'Habit history layout' });
    await habitHistoryLayout.getByRole('button', { name: 'List', exact: true, pressed: true }).waitFor();
    await habitHistoryLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await habitHistoryLayout.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await page.locator('.planner-history-days[data-grid]').getByText('Weekly practice · Completed').waitFor();
    const manageHabits = page.getByRole('link', { name: 'Manage habit check-ins' });
    await manageHabits.click();
    await page.waitForURL(url => url.pathname === '/dashboard/planner/habits' && url.searchParams.get('view') === 'check-ins');
    assert.equal(await page.getByLabel('Habit', { exact: true }).inputValue(), 'weekly');
    await page.goBack();
    await manageHabits.and(page.locator(':focus')).waitFor();
    assert.equal(await page.getByRole('combobox', { name: 'Habit', exact: true }).inputValue(), 'weekly');
    const prayerHabit = habits.find(item => item.id === 'prayer');
    const prayerLogs = prayerHabit.calendarDataWithStatus;
    prayerHabit.calendarDataWithStatus = [...prayerLogs, ...Array.from({ length: 13 }, (_, index) => ({
      date: `2026-12-${String(10 + index).padStart(2, '0')}`, status: index % 3 ? 'completed' : 'not_completed' }))];
    await page.goto(`${origin}/dashboard/planner/calendar?mode=history&date=${today}`);
    const historyDays = page.locator('.planner-history-days > .planner-history-day');
    await page.getByRole('table', { name: 'Completion by habit, December 2026' }).getByRole('row').nth(2).waitFor();
    assert.deepEqual(await page.locator('.planner-history-totals > span').allTextContents(),
      ['✓11 done', '◐0 partial', '✕6 missed', 'S1 skipped', '65% completion']);
    assert.equal(await historyDays.count(), 7, 'Habit history opens the latest seven days');
    await page.getByRole('button', { name: 'Show 7 earlier days', exact: true }).click();
    assert.equal(await historyDays.count(), 14);
    await page.getByRole('button', { name: 'Show only Morning prayer', exact: true }).click();
    assert.equal(await page.getByRole('combobox', { name: 'Habit', exact: true }).inputValue(), 'prayer');
    assert.equal(await page.getByRole('table', { name: /^Completion by habit/ }).count(), 0, 'One habit needs no per-habit table');
    assert.equal(await historyDays.count(), 7, 'Changing the habit folds the log again');
    prayerHabit.calendarDataWithStatus = prayerLogs;
    await page.goto(`${origin}/dashboard/planner/calendar?view=habits&date=2026-12-24`);
    await calendarView.waitFor();
    await views.locator('summary').press('Enter');
    for (const [group, link] of [['Goals', 'My goals'], ['History', 'Conversion history'], ['Cleanup', 'Review overlaps']]) {
      await views.getByRole('group', { name: group, exact: true }).getByRole('link', { name: link, exact: true }).waitFor();
    }
    await views.getByRole('link', { name: 'Weekly plan' }).click();
    await views.getByText('More: Weekly plan', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Go back', exact: true }).click();
    await page.waitForURL('**/dashboard/planner/calendar?view=habits&date=2026-12-24');
    await page.getByRole('button', { name: 'Go forward', exact: true }).click();
    await page.waitForURL('**/dashboard/planner/tasks?view=weekly');
    const addButton = page.getByRole('button', { name: 'Add', exact: true });
    await addButton.click();
    // A Goal activity retitles the dialog "Add a goal".
    const add = page.getByRole('dialog', { name: /^Add (an activity|a goal)$/ });
    const activity = add.getByRole('combobox', { name: 'Activity type' });
    const newTaskName = add.getByRole('textbox', { name: 'Task name' });
    const newTaskDate = add.getByLabel('Date (optional)', { exact: true });
    assert.equal(await activity.inputValue(), 'task');
    assert.equal(await newTaskDate.inputValue(), today);
    await newTaskName.and(page.locator(':focus')).waitFor();
    await activity.selectOption('habit');
    const habitName = add.getByRole('textbox', { name: 'Habit name' });
    await habitName.fill('Keep this draft');
    await page.evaluate(() => history.back());
    const confirm = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await confirm.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await habitName.inputValue(), 'Keep this draft');
    await page.evaluate(() => history.back());
    await confirm.getByRole('button', { name: 'Continue' }).click();
    await add.waitFor({ state: 'hidden' });
    assert.deepEqual(created, []);
    await todayLink.click();
    await progressIs(4, 8);

    const beforeMidnight = Date.parse('2026-12-24T07:59:40Z');
    todos.push(task('midnight-done', 'Finished before midnight', today, `${today}T20:00:00Z`));
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), beforeMidnight);
    await page.clock.setSystemTime(beforeMidnight);
    await page.goto(`${origin}/dashboard/planner?task=midnight-done`);
    const plannerDate = page.locator('#planner-today time');
    await plannerDate.waitFor();
    assert.equal(await plannerDate.getAttribute('datetime'), today, await page.evaluate(() => new Date().toString()));
    await page.getByRole('checkbox', { name: 'Complete Renew membership' }).waitFor();
    await taskCards.filter({ hasText: 'Finished before midnight' }).and(page.locator(':focus')).waitFor();
    const midnightLink = await openTaskDetails('Finished before midnight');
    const historyAfterMidnight = await midnightLink.getAttribute('href');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.clock.runFor(21000);
    await page.getByRole('checkbox', { name: 'Complete Call tomorrow' }).waitFor();
    assert.equal(await taskCards.count(), 1);
    assert.equal((await taskCards.first().boundingBox()).width, taskCardWidth, 'A single pending task keeps the full row width');
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Renew membership' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Monthly check-in', exact: true }).count(), 0);
    await page.getByRole('link', { name: 'Overdue (2)', exact: true }).waitFor();
    await page.getByRole('link', { name: 'Overdue (2)', exact: true }).click();
    await page.getByRole('link', { name: 'Renew membership', exact: true }).waitFor();
    await taskFilter('Overdue').and(page.locator('[aria-pressed="true"]')).waitFor();
    await page.goto(`${origin}${historyAfterMidnight}`);
    await completedTask('Finished before midnight', today, `${today}T20:00:00Z`)();
    await page.goto(`${origin}/dashboard/tasks?view=weekly&date=2026-12-23&task=legacy`);
    await page.waitForURL(url => url.pathname === '/dashboard/planner/tasks' && url.search === '?view=weekly&date=2026-12-23&task=legacy');
    await page.getByRole('listitem').filter({ hasText: 'Saved weekly task' }).and(page.locator(':focus')).waitFor();
    await page.goto(`${origin}/dashboard/habits?view=list&record=monthly`);
    await page.waitForURL(url => url.pathname === '/dashboard/planner/habits' && url.search === '?record=monthly');
    await page.locator('.habit-header:focus').getByRole('button', { name: 'Monthly check-in', exact: true }).waitFor();

    const endOfWeek = Date.parse('2026-12-28T07:59:00Z');
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), endOfWeek);
    await page.clock.setSystemTime(endOfWeek);
    const week = (...statuses) => statuses.flatMap((status, index) => status
      ? [{ date: `2026-12-${21 + index}`, status }] : []);
    const prefix = 'Review monthly investment';
    const firstLongName = `${prefix} contributions and allocations`;
    const lastLongName = `${prefix} statements and balances`;
    habits.push(
      { ...habit('verified', 'Verified week', 'daily', '2026-12-21'), calendarDataWithStatus:
        week('completed', 'completed', 'not_today', null, 'completed', 'completed', 'not_today') },
      { ...habit('partial-only', 'Partial week', 'daily', '2026-12-27'), calendarDataWithStatus:
        week(null, null, null, null, null, null, 'partial') },
      { ...habit('all-skipped', 'All skipped', 'daily', '2026-12-27'), calendarDataWithStatus:
        week(null, null, null, null, null, null, 'not_today') },
      { ...habit('unavailable', 'Unavailable history', 'daily'), calendarDataWithStatus: undefined },
      { ...habit('weekly-dedupe', 'One weekly occurrence', 'weekly'), calendarDataWithStatus: week('completed', 'completed') },
      habit('long-first', firstLongName, 'monthly'),
      ...Array.from({ length: 44 }, (_, index) => habit(`filler-${index}`, `Audit row ${index}`, 'daily')),
      habit('long-last', lastLongName, 'monthly'),
    );
    await page.goto(`${origin}/dashboard/planner/habits?frequency=once`);
    await habitCard('One-time reminder').waitFor();
    const downloadHabitExports = async () => {
      await page.getByRole('button', { name: 'Export habits' }).click();
      const dialog = page.getByRole('dialog', { name: 'Export habits' });
      const download = async name => {
        const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name }).click()]);
        return readFile(await file.path(), 'latin1');
      };
      const result = { csv: await download(/CSV/), pdf: pdfTablePages(await download(/PDF/)) };
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      return result;
    };
    const verifyOneTime = ({ pdf, csv }) => {
      assert.match(csv, /^One-time reminder,,One-time,2026-12-29,N\/A,0$/m);
      const dateCell = pdf.flat().find(cell => cell.text === '2026-12-29');
      assert.ok(dateCell);
      assert.ok(pdf.flat().some(cell => cell.y === dateCell.y && cell.text === 'One-time'));
    };
    const filtered = await downloadHabitExports();
    verifyOneTime(filtered);
    assert.doesNotMatch(filtered.csv, /Morning prayer/);
    assert.ok(!filtered.pdf.flat().some(cell => cell.text.includes('Morning prayer')));
    await frequency.selectOption('all');
    await habitCard('Morning prayer').waitFor();
    const allHabits = await downloadHabitExports();
    verifyOneTime(allHabits);
    assert.match(allHabits.csv, /^Morning prayer,,Daily,,/m);
    assert.match(allHabits.csv, /^Verified week,,Daily,2026-12-21,80%,4$/m);
    assert.match(allHabits.csv, /^Partial week,,Daily,2026-12-27,0%,0$/m);
    assert.match(allHabits.csv, /^All skipped,,Daily,2026-12-27,N\/A,0$/m);
    assert.match(allHabits.csv, /^Unavailable history,,Daily,,Unavailable,Unavailable$/m);
    assert.match(allHabits.csv, /^One weekly occurrence,,Weekly,,100%,1$/m);
    assert.ok(allHabits.pdf.length > 1, 'Habits export must span multiple pages');
    const nameColumns = allHabits.pdf.map(cells => {
      const nameHeading = cells.find(cell => cell.text === 'Name');
      assert.ok(nameHeading && cells.some(cell => cell.text === 'Frequency'), 'Table headings repeat on every page');
      assert.equal(new Set(cells.map(cell => `${cell.x}:${cell.y}`)).size, cells.length, 'Cells do not overlap');
      assert.ok(cells.every(cell => cell.y >= 39 && cell.y <= 803), 'Cell baselines stay within A4 page margins');
      return cells.filter(cell => cell.x === nameHeading.x && cell !== nameHeading).map(cell => cell.text);
    });
    const names = nameColumns.flat().join(' ');
    assert.ok(names.includes('Morning prayer'));
    assert.ok(names.includes(firstLongName) && names.includes(lastLongName), 'Both long names survive wrapping');
    assert.equal(nameColumns.flat().filter(text => /^Audit row \d+$/.test(text)).length, 44);

    await page.goto(`${origin}/dashboard/planner/calendar?date=2026-12-29&view=habits&mode=month`);
    await page.setViewportSize({ width: 320, height: 844 });
    await addButton.click();
    assert.equal(await activity.inputValue(), 'habit');
    assert.equal(await add.getByLabel('Start date (optional)').inputValue(), '2026-12-29');
    const box = await add.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 320 && box.y + box.height <= 844);
    await activity.selectOption('task');
    assert.equal(await newTaskDate.inputValue(), '2026-12-29');
    await newTaskName.fill('No write on cancel');
    await add.getByRole('button', { name: 'Cancel' }).click();
    await addButton.and(page.locator(':focus')).waitFor();
    assert.deepEqual(created, []);
    await addButton.click();
    await activity.selectOption('task');
    await newTaskName.fill('Confirm calendar booking');
    taskCreationAvailable = false;
    await add.getByRole('button', { name: 'Add task' }).click();
    await add.getByRole('alert').getByText('Could not add task. Try again.').waitFor();
    assert.equal(await newTaskName.inputValue(), 'Confirm calendar booking');
    taskCreationAvailable = true;
    await add.getByRole('button', { name: 'Add task' }).click();
    await page.getByText('Task added.', { exact: true }).waitFor();
    assert.deepEqual(created[0], {
      title: 'Confirm calendar booking', notes: '', period: 'todo', date: '2026-12-29', due_on: '2026-12-29',
    });
    await page.getByRole('combobox', { name: 'Activity type' }).selectOption('all');
    await page.getByRole('link', { name: 'Confirm calendar booking' }).waitFor();
    await page.goto(`${origin}/dashboard/planner/tasks`);
    assert.equal(await page.getByRole('button', { name: 'Add task', exact: true }).count(), 0);
    await addButton.click();
    assert.equal(await newTaskDate.inputValue(), '');
    await newTaskName.fill('An undated task');
    await add.getByRole('button', { name: 'Add task' }).click();
    await page.getByRole('link', { name: 'An undated task' }).waitFor();
    assert.equal(created[1].due_on, null);
    await page.goto(`${origin}/dashboard/planner/tasks?view=weekly&date=2026-12-29`);
    await addButton.click();
    assert.equal(await newTaskDate.inputValue(), '2026-12-29');
    await newTaskName.fill('Remember in next week’s plan');
    await add.getByRole('button', { name: 'Add task' }).click();
    await page.getByText('Task added.', { exact: true }).waitFor();
    assert.deepEqual(created[2], {
      title: 'Remember in next week’s plan', notes: '', period: 'weekly', date: '2026-12-29',
    });
    await page.goto(`${origin}/dashboard/planner/habits?frequency=monthly`);
    assert.equal(await page.getByRole('button', { name: 'Add monthly habit', exact: true }).count(), 0);
    await addButton.click();
    assert.equal(await activity.inputValue(), 'habit');
    assert.equal(await add.getByLabel('Frequency *', { exact: true }).inputValue(), 'monthly');
    const timesPerWeek = add.getByLabel('Times per week', { exact: true });
    assert.equal(await timesPerWeek.count(), 0, 'only weekly habits ask for times per week');
    await add.getByLabel('Frequency *', { exact: true }).selectOption('weekly');
    await add.getByLabel('Repeat on', { exact: true }).waitFor();
    await timesPerWeek.selectOption('3');
    await add.getByText('Check in on any 3 days from Monday to Sunday', { exact: false }).waitFor();
    assert.equal(await add.getByLabel('Repeat on', { exact: true }).count(), 0, 'a times-per-week habit has no fixed weekday');
    await timesPerWeek.selectOption('1');
    await add.getByLabel('Frequency *', { exact: true }).selectOption('monthly');
    const presets = add.getByLabel(/Select from predefined habits/);
    await presets.selectOption('Devotion');
    assert.equal(await habitName.inputValue(), 'Devotion');
    assert.equal(await add.getByLabel('Category', { exact: true }).inputValue(), 'Spiritual Life');
    assert.equal(await presets.getByRole('option', { name: /Morning Devotion|Daily Devotion|Track Expenses/ }).count(), 0);
    await habitName.fill('Read the monthly digest');
    await add.getByRole('button', { name: 'Add habit' }).click();
    await habitCard('Read the monthly digest').waitFor();
    assert.equal(created[3].frequency, 'monthly');
    assert.equal(created[3].scheduled_on, null);
    assert.equal(created[3].weekly_target, 1);
    assert.equal(created.length, 4);

    await page.goto(`${origin}/dashboard/planner/tasks`);
    await addButton.click();
    await add.getByLabel('Task suggestions (optional)').selectOption('Check tax documents');
    assert.equal(await newTaskName.inputValue(), 'Check tax documents');
    await newTaskName.fill('Renew membership');
    await add.getByRole('button', { name: 'Add task', exact: true }).click();
    const potentialMatch = add.getByRole('region', { name: 'Possible matches' });
    await potentialMatch.and(page.locator(':focus')).waitFor();
    const [existing] = await Promise.all([page.waitForEvent('popup'),
      potentialMatch.getByRole('link', { name: 'Renew membership' }).click()]);
    await existing.waitForURL(url => url.searchParams.get('task') === 'renew');
    await existing.getByText('Selected task', { exact: true }).waitFor();
    await existing.close();
    await page.bringToFront();
    assert.equal(created.length, 4, 'Showing a possible duplicate never writes');
    await potentialMatch.getByRole('button', { name: 'Back to editing' }).click();
    assert.equal(await newTaskName.inputValue(), 'Renew membership');
    await add.getByRole('button', { name: 'Add task', exact: true }).click();
    await potentialMatch.getByRole('button', { name: 'Save separately' }).click();
    await page.getByText('Task added.', { exact: true }).waitFor();
    assert.equal(created.length, 5);

    const goalCreationTime = Date.parse('2026-12-28T20:00:00Z');
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), goalCreationTime);
    await page.clock.setSystemTime(goalCreationTime);
    await page.goto(`${origin}/dashboard/planner?view=goals`);
    const goals = page.getByRole('region', { name: 'My goals', exact: true });
    const addGoal = goals.getByRole('button', { name: 'Add goal', exact: true });
    const goalForm = page.getByRole('dialog', { name: 'Add a goal', exact: true });
    const goalName = goalForm.getByRole('textbox', { name: 'Goal name' });
    const lifeAreaFilter = goals.getByRole('combobox', { name: 'Life area', exact: true });
    await lifeAreaFilter.selectOption({ label: 'Health & Wellness' });
    await addGoal.click();
    await goalName.and(page.locator(':focus')).waitFor();
    assert.equal(await goalForm.getByRole('combobox', { name: 'Activity type' }).count(), 0, 'A dedicated goal has no task type');
    assert.equal(await goalForm.locator('input[type=date]').count(), 0, 'A dedicated goal has no date field');
    const goalArea = goalForm.getByRole('combobox', { name: 'Life area', exact: true });
    assert.equal(await goalArea.inputValue(), '');
    assert.deepEqual(await goalArea.locator('option').allTextContents(), ['No life area',
      'Christian Life & Relationship with God', 'Career & Professional Life', 'Finance & Wealth Building', 'Personal Development',
      'Immigration', 'Health & Wellness', 'Identity & Character', 'Hobbies & Lifestyle', 'Relationships & Community',
      'Service, Giving & Kingdom Impact', 'Life Systems & Personal Stewardship']);
    assert.equal(await goalForm.getByRole('spinbutton', { name: 'Year' }).inputValue(), '2026', 'Goal year defaults to this year');
    await goalName.fill('Finish the photo album');
    await goalForm.getByLabel('Notes (optional)').fill('Select the best photos from each trip');
    await goalArea.selectOption({ label: 'Relationships & Community' });
    await goalForm.getByRole('textbox', { name: 'Annual target (optional)' }).fill('  Print one album  ');
    await goalForm.getByRole('button', { name: 'Save goal', exact: true }).click();
    const savedGoal = goals.getByRole('link', { name: 'Finish the photo album', exact: true });
    await savedGoal.waitFor();
    await addGoal.and(page.locator(':focus')).waitFor();
    assert.deepEqual(created[5], {
      title: 'Finish the photo album', notes: 'Select the best photos from each trip', period: 'resolution', date: '2026-12-28',
      life_area: 'relationships', goal_year: 2026, annual_target: 'Print one album',
    });
    const albumCard = goals.locator('.planner-goal-row').filter({ hasText: 'Finish the photo album' });
    await albumCard.locator('.planner-goal-area').filter({ hasText: /^Relationships & Community$/ }).waitFor();
    await albumCard.getByText('Annual target: Print one album', { exact: true }).waitFor();
    await page.reload();
    await savedGoal.waitFor();
    await savedGoal.click();
    await page.getByText('Select the best photos from each trip', { exact: true }).waitFor();
    await addButton.click();
    assert.equal(await activity.inputValue(), 'goal', 'Add starts with a goal in Resolutions');
    await page.getByRole('dialog', { name: 'Add a goal', exact: true }).waitFor();
    await add.getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.goto(`${origin}/dashboard/planner/calendar?date=2026-12-29`);
    await addButton.click();
    await page.getByRole('dialog', { name: 'Add an activity', exact: true }).waitFor();
    await activity.selectOption({ label: 'Goal' });
    await page.getByRole('dialog', { name: 'Add a goal', exact: true }).waitFor();
    assert.equal(await add.locator('input[type=date]').count(), 0);
    await add.getByRole('textbox', { name: 'Goal name' }).fill('Organize a family reunion');
    await add.getByRole('button', { name: 'Save goal', exact: true }).click();
    await page.getByRole('link', { name: 'View My goals' }).click();
    await goals.getByRole('link', { name: 'Organize a family reunion', exact: true }).waitFor();
    assert.deepEqual(created[6], {
      title: 'Organize a family reunion', notes: '', period: 'resolution', date: '2026-12-28',
      life_area: null, goal_year: 2026, annual_target: null,
    });

    const reunion = resolutions.find(item => item.title === 'Organize a family reunion');
    const reunionCard = goals.locator('.planner-goal-row').filter({ hasText: 'Organize a family reunion' });
    const reunionMenu = page.getByRole('dialog', { name: 'Actions for Organize a family reunion', exact: true });
    const reunionStatus = reunionMenu.getByRole('combobox', { name: 'Status for Organize a family reunion', exact: true });
    const openReunionMenu = async () => {
      await reunionCard.getByRole('button', { name: 'Actions for Organize a family reunion', exact: true }).click();
      await reunionStatus.waitFor();
    };
    const reunionGroup = () => reunionCard.evaluate(card => card.closest('section, details').querySelector('h3, summary').textContent);
    const setReunion = async (label, outcome, group) => {
      await openReunionMenu();
      await reunionStatus.selectOption({ label });
      await reunionCard.and(goals.locator(`[data-outcome="${outcome}"]`)).waitFor({ state: 'attached' });
      await reunionMenu.waitFor({ state: 'hidden' });
      assert.deepEqual(goalStatusChanges.at(-1), [reunion.id, outcome]);
      assert.match(await reunionGroup(), group);
    };
    await openReunionMenu();
    assert.equal(await reunionStatus.inputValue(), 'in_progress');
    await reunionMenu.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await reunionCard.locator('.planner-goal-chip').textContent(), 'On track');
    await setReunion('Partial', 'partial', /^Active goals \(/);
    assert.equal(await reunionCard.locator('.planner-goal-chip').textContent(), 'Partial');
    const statusChips = goals.getByRole('group', { name: 'Goal status', exact: true });
    assert.deepEqual(await statusChips.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['All (2)', 'On track (1)', 'Partial (1)']);
    assert.deepEqual(await statusChips.getByRole('button').allTextContents(), ['All2', 'On track1', 'Partial1']);
    await statusChips.getByRole('button', { name: 'Partial (1)' }).click();
    assert.equal(await goals.locator('.planner-goal-row').count(), 1, 'A status chip filters the goal list');
    await statusChips.getByRole('button', { name: 'All (2)' }).click();
    const summary = goals.getByRole('region', { name: 'Life areas in 2026', exact: true });
    const areaChip = name => summary.getByRole('button', { name, exact: true });
    assert.equal(await summary.locator('details').evaluate(details => details.open), page.viewportSize().width >= 768, 'Life areas start collapsed on phones');
    const expandAreas = async () => {
      if (!await summary.locator('details').evaluate(details => details.open)) await summary.getByText('Life areas in 2026').click();
    };
    await expandAreas();
    await areaChip('No life area 1 goal, 0 on track').waitFor();
    await setReunion('Released', 'released', /^Released \(/);
    assert.equal(await reunionCard.locator('.planner-goal-chip').textContent(), 'Released');
    assert.equal(await goals.getByRole('heading', { name: /^Needs attention/ }).count(), 0, 'A released goal does not need attention');
    await goals.locator('summary').filter({ hasText: /^Released \(/ }).click();
    await setReunion('Not completed', 'not_completed', /^Needs attention \(/);
    await page.reload();
    await openReunionMenu();
    assert.equal(await reunionStatus.inputValue(), 'not_completed', 'A saved goal status survives reload');
    assert.equal(await reunionMenu.getByRole('button', { name: 'Release goal' }).count(), 1);
    assert.match(await reunionGroup(), /^Needs attention \(/);
    await reunionMenu.getByRole('button', { name: 'Close', exact: true }).click();

    await reunionCard.locator('.planner-goal-area').filter({ hasText: /^No life area$/ }).waitFor();
    assert.equal(await summary.locator('.planner-goal-area-chip').count(), 2, 'Only life areas with goals show chips');
    await expandAreas();
    await summary.getByRole('button', { name: 'Show 10 empty areas' }).click();
    assert.equal(await summary.locator('.planner-goal-area-chip').count(), 12, 'Every life area plus unassigned goals can be shown');
    await summary.getByRole('button', { name: 'Hide empty areas' }).click();
    await areaChip('No life area 1 goal, 0 on track').waitFor();
    await openReunionMenu();
    const assignArea = reunionMenu.getByRole('button', { name: 'Edit plan for Organize a family reunion', exact: true });
    assert.equal(await assignArea.textContent(), 'Assign life area');
    await assignArea.click();
    await reunionMenu.waitFor({ state: 'hidden' });
    const reunionPlan = reunionCard.getByRole('form', { name: 'Plan for Organize a family reunion' });
    assert.equal(await reunionPlan.getByRole('spinbutton', { name: 'Year' }).inputValue(), '2026');
    await reunionPlan.getByRole('combobox', { name: 'Life area', exact: true }).selectOption({ label: 'Relationships & Community' });
    await reunionPlan.getByRole('textbox', { name: 'Annual target (optional)' }).fill('Gather 20 relatives');
    await reunionPlan.getByRole('button', { name: 'Save plan', exact: true }).click();
    await reunionCard.getByText('Annual target: Gather 20 relatives', { exact: true }).waitFor();
    assert.deepEqual(goalPlanChanges, [[reunion.id, { life_area: 'relationships', goal_year: 2026, annual_target: 'Gather 20 relatives' }]]);
    assert.equal(await reunionCard.locator('.planner-goal-area').textContent(), 'Relationships & Community');
    assert.equal(await areaChip('No life area 1 goal, 0 on track').count(), 0);

    const milestones = reunionCard.getByRole('list', { name: 'Quarterly milestones for Organize a family reunion' });
    const quarterButton = quarter => milestones.getByRole('button', { name: new RegExp(`^Q${quarter} milestone for Organize a family reunion: `) });
    assert.deepEqual(await milestones.getByRole('button').evaluateAll(items => items.map(item => [item.getAttribute('aria-label'), item.dataset.current ?? null])), [
      ['Q1 milestone for Organize a family reunion: not set', null], ['Q2 milestone for Organize a family reunion: not set', null],
      ['Q3 milestone for Organize a family reunion: not set', null], ['Q4 milestone for Organize a family reunion: not set (this quarter)', 'true']]);
    const drawer = page.getByRole('dialog', { name: 'Organize a family reunion', exact: true });
    const milestoneInput = quarter => drawer.getByRole('textbox', { name: `Q${quarter} milestone for Organize a family reunion` });
    await quarterButton(4).click();
    await drawer.getByText('Relationships & Community · 2026', { exact: true }).waitFor();
    assert.equal(await drawer.getByRole('group', { name: 'Quarter' }).getByRole('button', { name: 'Q4 (this quarter)' }).getAttribute('aria-pressed'), 'true');
    await drawer.getByRole('button', { name: 'Add Q4 milestone for Organize a family reunion' }).click();
    await milestoneInput(4).and(page.locator(':focus')).waitFor();
    await milestoneInput(4).fill('  Book the venue ');
    await drawer.getByRole('button', { name: 'Save Q4 milestone for Organize a family reunion' }).click();
    const q4Status = drawer.getByRole('combobox', { name: 'Q4 milestone status for Organize a family reunion' });
    await q4Status.waitFor();
    assert.deepEqual(milestoneRequests.at(-1), ['PUT', reunion.id, '4', { title: 'Book the venue' }]);
    assert.equal(await q4Status.inputValue(), 'in_progress');
    await q4Status.selectOption({ label: 'Completed' });
    await milestones.locator('[data-milestone="completed"]').waitFor();
    assert.deepEqual(milestoneRequests.at(-1), ['PATCH', reunion.id, '4', 'status', { status: 'completed' }]);
    await drawer.getByRole('button', { name: 'Edit Q4 milestone for Organize a family reunion' }).click();
    assert.equal(await milestoneInput(4).inputValue(), 'Book the venue');
    await milestoneInput(4).fill('Book the park venue');
    await drawer.getByRole('button', { name: 'Save Q4 milestone for Organize a family reunion' }).click();
    await drawer.getByText('Book the park venue', { exact: true }).waitFor();
    assert.deepEqual(milestoneRequests.at(-1), ['PUT', reunion.id, '4', { title: 'Book the park venue' }]);
    assert.equal(await q4Status.inputValue(), 'completed', 'Renaming a milestone keeps its status');
    await drawer.getByRole('group', { name: 'Quarter' }).getByRole('button', { name: 'Q1', exact: true }).click();
    await drawer.getByRole('button', { name: 'Add Q1 milestone for Organize a family reunion' }).click();
    await milestoneInput(1).fill('Send invitations');
    await drawer.getByRole('button', { name: 'Save Q1 milestone for Organize a family reunion' }).click();
    await drawer.getByText('Send invitations', { exact: true }).waitFor();
    await quarterButton(1).and(page.getByRole('button', { name: /Send invitations, In progress$/ })).waitFor({ state: 'attached' });
    await drawer.getByRole('button', { name: 'Edit Q1 milestone for Organize a family reunion' }).click();
    await drawer.getByRole('button', { name: 'Clear Q1 milestone for Organize a family reunion' }).click();
    await drawer.getByRole('button', { name: 'Add Q1 milestone for Organize a family reunion' }).waitFor();
    assert.deepEqual(milestoneRequests.slice(-2), [['PUT', reunion.id, '1', { title: 'Send invitations' }], ['DELETE', reunion.id, '1', null]]);
    assert.equal(milestoneRequests.length, 5);
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await drawer.waitFor({ state: 'hidden' });
    await areaChip('Relationships & Community 2 goals, 1 on track').waitFor();

    await page.reload();
    await quarterButton(4).and(page.getByRole('button', { name: /Book the park venue, Completed \(this quarter\)$/ })).waitFor();
    await expandAreas();
    await areaChip('Relationships & Community 2 goals, 1 on track').click();
    assert.equal(await lifeAreaFilter.inputValue(), 'relationships');
    assert.equal(await goals.locator('.planner-goal-row').count(), 2);
    await lifeAreaFilter.selectOption({ label: 'Hobbies & Lifestyle' });
    await goals.getByText('No goals match these filters.', { exact: true }).waitFor();
    await lifeAreaFilter.selectOption('');
    const yearFilter = goals.getByRole('combobox', { name: 'Year', exact: true });
    assert.deepEqual(await yearFilter.locator('option').allTextContents(), ['2025', '2026', '2027']);
    await yearFilter.selectOption('2027');
    await goals.getByRole('region', { name: 'Life areas in 2027', exact: true }).waitFor();
    await goals.getByText('No goals match these filters.', { exact: true }).waitFor();
    await goals.getByRole('button', { name: 'Clear filters', exact: true }).click();
    assert.equal(await yearFilter.inputValue(), '2026');
    await page.setViewportSize({ width: 320, height: 844 });
    await reunionCard.scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), 'My goals fits a 320px screen');
    assert.ok(await goals.evaluate(section => section.scrollWidth <= section.clientWidth));
    await page.setViewportSize({ width: 1280, height: 844 });
    await setReunion('Completed', 'completed', /^Completed \(/);
    assert.deepEqual(goalStatusChanges.map(([, status]) => status), ['partial', 'released', 'not_completed', 'completed']);

    const acceptanceDay = '2026-12-30';
    const acceptanceTime = Date.parse(`${acceptanceDay}T18:00:00Z`);
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), acceptanceTime);
    await page.clock.setSystemTime(acceptanceTime);
    todos.splice(0, todos.length,
      task('checked', 'Finished today', acceptanceDay, `${acceptanceDay}T17:00:00Z`),
      task('due', 'Still due today', acceptanceDay),
      { ...task('missed.2026-12-29', 'Missed repeating task', '2026-12-29'), repeat_rule: 'daily' });
    const statusOn = (status) => [{ date: acceptanceDay, status }];
    habits.splice(0, habits.length,
      { ...habit('monthly-acceptance', 'Due monthly habit', 'monthly', '2026-09-30'), calendarDataWithStatus: statusOn('completed') },
      { ...habit('checked-acceptance', 'Done daily habit', 'daily'), calendarDataWithStatus: statusOn('completed') },
      habit('pending-acceptance', 'Pending daily habit', 'daily'),
      { ...habit('skip-acceptance', 'Skipped daily habit', 'daily'), calendarDataWithStatus: statusOn('not_today') });
    await page.goto(`${origin}/dashboard/planner`);
    await progressIs(3, 5);
    await page.getByRole('link', { name: 'Overdue (1)' }).waitFor();
    await page.reload();
    await progressIs(3, 5);
    await page.goto(`${origin}/dashboard`);
    const dashboardToday = page.getByRole('region', { name: 'Today', exact: true });
    await dashboardToday.getByText('Still due today', { exact: true }).waitFor();
    await dashboardToday.getByRole('heading', { name: 'Habits · 2/3', exact: true }).waitFor();
    await page.goto(`${origin}/dashboard/planner/calendar?mode=day&date=${acceptanceDay}`);
    const monthlyCard = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Due monthly habit', exact: true }) });
    await monthlyCard.getByText(/^Checked in.* · Completed$/).waitFor();
    await page.getByRole('link', { name: 'Still due today', exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Missed repeating task', exact: true }).count(), 0);

    await page.goto(`${origin}/dashboard/planner`);
    await page.getByRole('button', { name: 'Actions for Pending daily habit' }).click();
    await page.getByRole('button', { name: 'Move to Tasks', exact: true }).click();
    const move = page.getByRole('dialog', { name: 'Preview move' });
    await move.getByRole('combobox', { name: 'Task repeat' }).waitFor();
    assert.equal(await move.getByRole('combobox', { name: 'Task repeat' }).inputValue(), 'daily');
    await move.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('dialog', { name: 'Actions for Pending daily habit' }).getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('link', { name: 'Overdue (1)' }).click();
    await page.getByRole('button', { name: 'Actions for Missed repeating task' }).click();
    await page.getByRole('button', { name: 'Move to Habits' }).click();
    await move.getByText('This moves the entire task series, not just this occurrence.').waitFor();
    await move.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('dialog', { name: 'Actions for Missed repeating task' }).getByRole('button', { name: 'Close', exact: true }).click();
    await page.setViewportSize({ width: 320, height: 844 });
    await views.locator('summary').press('Enter');
    await views.getByRole('link', { name: 'Review overlaps' }).click();
    const overlap = page.getByRole('dialog', { name: 'Compare suggested overlap' });
    const compareSuggestion = page.getByRole('button', { name: 'Compare suggested overlap' });
    assert.equal(await page.getByLabel('Match type').inputValue(), 'all');
    await page.getByText('Similar names', { exact: true }).waitFor();
    const pair = page.locator('.planner-overlap-pairs > li').first();
    await pair.getByText(`Same day: ${today}`, { exact: true }).waitFor();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const records = await pair.locator('.planner-overlap-records > div').evaluateAll(elements => elements.map(element => {
        const title = document.createRange();
        title.selectNodeContents(element.querySelector('strong'));
        return { top: element.getBoundingClientRect().top, lines: title.getClientRects().length, text: element.textContent };
      }));
      assert.equal(records.length, 2);
      assert.ok(records[0].top < records[1].top && records.every(record => record.lines === 1));
      assert.match(records[0].text, /First activity.*Review bills.*Task.*2026-12-23/i);
      assert.match(records[1].text, /Second activity.*Review bills!.*Habit.*monthly.*2026-12-23/i);
      assert.ok(await pair.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await page.getByText('Compare two activities by name').click();
    const findActivity = async query => {
      await page.getByLabel('Activity name').fill(query);
      await page.getByRole('button', { name: 'Find activities' }).click();
    };
    await findActivity('bills');
    await page.getByRole('button', { name: /^Select Review bills · task/ }).click();
    await findActivity('balances');
    await page.getByRole('button', { name: /^Select Check balances · habit/ }).click();
    await page.getByRole('button', { name: 'Compare selected activities' }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare selected activities' });
    await comparison.getByText('Notes: Keep the task notes').waitFor();
    await comparison.locator('summary').filter({ hasText: '1 saved check-ins' }).click();
    await comparison.getByText(/Completed/).waitFor();
    const confirmArchive = comparison.getByRole('button', { name: 'Confirm archive' });
    assert.equal(await confirmArchive.isEnabled(), false);
    await comparison.getByRole('radio', { name: 'Keep first: Review bills' }).check();
    await comparison.getByText('Archive Check balances.').waitFor();
    await comparison.getByRole('radio', { name: 'Keep second: Check balances' }).check();
    await comparison.getByText('Archive Review bills.').waitFor();
    await comparison.getByRole('button', { name: 'Keep both' }).click();
    await comparison.waitFor({ state: 'hidden' });
    assert.equal(combined, undefined);
    await page.getByText('Compare two activities by name').click();
    const matchedType = page.getByLabel('Match type');
    await matchedType.selectOption('same');
    await page.getByText('Same repeat schedule', { exact: true }).waitFor();
    await compareSuggestion.click();
    const checkIns = overlap.locator('summary').filter({ hasText: '1 saved check-ins' });
    await checkIns.nth(0).click();
    await checkIns.nth(1).click();
    await overlap.getByText(/Partial/).waitFor();
    await overlap.getByText(/Completed/).waitFor();
    assert.equal(await overlap.getByRole('button', { name: 'Confirm archive' }).isEnabled(), false);
    await overlap.getByRole('button', { name: 'Cancel' }).click();
    await matchedType.selectOption('cross');
    await pair.getByRole('button', { name: 'Keep both', exact: true }).click();
    await page.getByText('No overlaps found on this page.').waitFor();
    await page.reload();
    await page.getByText('No overlaps found on this page.').waitFor();
    await page.getByRole('button', { name: 'Show kept pairs', pressed: false }).click();
    await page.getByRole('button', { name: 'Return to review' }).click();
    await page.getByText('No overlaps found on this page.').waitFor();
    await page.getByRole('button', { name: 'Show kept pairs', pressed: true }).click();
    await compareSuggestion.click();
    await overlap.getByRole('heading', { name: 'Second activity' }).waitFor();
    await overlap.getByRole('radio', { name: 'Keep second: Review bills!' }).check();
    await overlap.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(combined, undefined);
    await compareSuggestion.and(page.locator(':focus')).waitFor();
    await compareSuggestion.click();
    await overlap.getByText('Notes: Keep the task notes').waitFor();
    const overlapBox = await overlap.boundingBox();
    assert.ok(overlapBox.x >= 0 && overlapBox.x + overlapBox.width <= 320);
    await overlap.getByRole('radio', { name: 'Keep first: Review bills' }).check();
    await overlap.getByRole('button', { name: 'Confirm archive' }).click();
    await page.getByText('Combined. The record you chose stays active; the other is saved here.').waitFor();
    assert.equal(await page.getByRole('list', { name: 'Original check-ins' }).count(), 0);
    await page.locator('summary').filter({ hasText: /^Original check-ins \(/ }).click();
    await page.getByRole('list', { name: 'Original check-ins' }).getByText(/Partial/).waitFor();
    assert.deepEqual(combined, { revision: overlapHabit.revision,
      keep: { kind: 'task', id: overlapTask.id, revision: overlapTask.revision } });
    await page.getByRole('link', { name: 'Review remaining overlaps' }).click();
    await page.getByText('No overlaps found on this page.').waitFor();
    autoFixtureReady = true;
    await page.goto(`${origin}/dashboard/planner/calendar?mode=day&date=${acceptanceDay}`);
    await page.getByRole('link', { name: 'Review automatic merges' }).waitFor();
    const beforeHome = scans;
    await page.goto(`${origin}/dashboard`);
    const homeMerges = page.getByRole('region', { name: 'Automatic Planner merges' });
    await homeMerges.getByText('Automatic merges to review', { exact: true }).waitFor();
    const homeToday = page.getByRole('region', { name: 'Today', exact: true });
    const habitHeading = homeToday.getByRole('heading', { name: /^Habits ·/ });
    const dueBefore = Number((await habitHeading.innerText()).split('/').at(-1));
    await homeMerges.getByText('Choose a merge to undo', { exact: true }).click();
    await homeMerges.getByRole('button', { name: 'Undo merge of Pay invoice and Pay invoice!' }).click();
    await homeMerges.getByRole('status').getByText('Undo complete. Both records are active again.').waitFor();
    await homeToday.getByRole('checkbox', { name: 'Complete Pay invoice!' }).waitFor();
    assert.equal(Number((await habitHeading.innerText()).split('/').at(-1)), dueBefore + 1);
    assert.equal(scans, beforeHome, 'Home reads pending merges without triggering a scan');
    await homeMerges.getByRole('link', { name: 'Review automatic merges in Planner' }).click();
    const autoReview = page.getByRole('region', { name: 'Automatic merges to review' });
    await autoReview.getByText('Habit kept: Run outdoors', { exact: true }).waitFor();
    await autoReview.getByRole('button', { name: 'Yes, keep as habit' }).click();
    await autoReview.getByText('Merge confirmed.', { exact: true }).waitFor();
    await autoReview.getByText('Task kept: Water plants', { exact: true }).waitFor();
    await autoReview.getByRole('button', { name: 'No, undo merge' }).click();
    await autoReview.getByText('Undo complete. Both records are active again.', { exact: true }).waitFor();
    await autoReview.getByText('No automatic merges to review on this page.', { exact: true }).waitFor();
    assert.deepEqual(mergeDecisions, [
      { id: 'auto-task', decision: 'undo' }, { id: 'auto-habit', decision: 'confirm' }, { id: 'auto-extra', decision: 'undo' },
    ]);

    await page.goto(`${origin}/dashboard/planner?view=conversions`);
    const conversion = page.getByRole('region', { name: 'Conversion history' });
    const historyCard = conversion.locator('.planner-conversion-list > li').first();
    await historyCard.getByRole('heading', { level: 3 }).waitFor();
    await historyCard.locator('summary').filter({ hasText: /^Original check-ins \(/ }).click();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const [section, card, link] = await Promise.all([
        conversion.boundingBox(), historyCard.boundingBox(),
        historyCard.getByRole('button', { name: /^Linked record for/ }).first().boundingBox(),
      ]);
      assert.ok(card.width >= section.width - 1, `${width}px: conversion card should fill the available width`);
      assert.ok(link.height >= 44 && link.x + link.width <= card.x + card.width,
        `${width}px: linked record button should fit and be easy to tap`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }

    await page.clock.setSystemTime(new Date(`${today}T20:00:00Z`));
    todos.push(task('quick-renew', 'Review membership renewal', today));
    daily.push({ ...task('repeat-quick-check', 'Repeat schedule check', null), repeat_rule: 'daily' });
    habits.push(habit('quick-reading', 'Read for ten minutes', 'daily', null, 'completed'));
    const plan = `${origin}/dashboard/planner`;
    await page.goto(`${plan}?date=${today}&filter=open`);
    const show = page.getByRole('combobox', { name: 'Show', exact: true });
    const renewDetail = page.getByRole('button', { name: 'Review membership renewal', exact: true });
    await progress.waitFor();
    const beforeQuickChange = await progress.getAttribute('value');
    await page.getByRole('button', { name: 'Repeat schedule check', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Reschedule Repeat schedule check', exact: true }).count(), 0);
    await renewDetail.press('Enter');
    await page.getByRole('link', { name: 'Open in Tasks', exact: true }).click();
    await page.getByRole('link', { name: 'Back to plan' }).press('Enter');
    await renewDetail.and(page.locator(':focus')).waitFor();
    assert.equal(await page.getByLabel('Plan date').inputValue(), today);
    assert.equal(await show.inputValue(), 'open');
    assert.equal(await progress.getAttribute('value'), beforeQuickChange);

    await page.getByRole('button', { name: 'Reschedule Review membership renewal', exact: true }).press('Enter');
    const rescheduleDialog = page.getByRole('dialog', { name: 'Reschedule Review membership renewal' });
    assert.equal(await rescheduleDialog.getByLabel('New date').inputValue(), tomorrow);
    await rescheduleDialog.getByRole('button', { name: 'Save new date' }).click();
    await page.getByRole('status').getByText('Rescheduled Review membership renewal to Dec 24, 2026.').waitFor();
    await renewDetail.waitFor({ state: 'detached' });
    await page.getByLabel('Plan date').fill(tomorrow);
    await renewDetail.waitFor();

    await page.getByLabel('Plan date').fill(today);
    await show.selectOption('habits');
    const readingDetail = page.getByRole('button', { name: 'Read for ten minutes', exact: true });
    await readingDetail.press('Enter');
    await page.getByRole('dialog', { name: 'Read for ten minutes' }).getByRole('link', { name: 'Open in Habits' }).click();
    await page.getByRole('link', { name: 'Back to plan' }).click();
    await readingDetail.and(page.locator(':focus')).waitFor();
    assert.equal(await show.inputValue(), 'habits');
    await page.getByRole('button', { name: 'Log check-in for Read for ten minutes' }).press('Enter');
    const logDialog = page.getByRole('dialog', { name: 'Log check-in: Read for ten minutes' });
    await logDialog.getByRole('combobox', { name: 'Status' }).selectOption('partial');
    await logDialog.getByRole('button', { name: 'Save check-in' }).click();
    await page.getByRole('status').getByText('Saved: Read for ten minutes').waitFor();
    assert.equal(habits.find(habit => habit.id === 'quick-reading').calendarDataWithStatus.find(log => log.date === today)?.status, 'partial');
    await page.getByRole('button', { name: 'Undo', exact: true }).focus();
    await page.clock.runFor(6000);
    assert.equal(await page.getByRole('status').getByText('Saved: Read for ten minutes').count(), 1, 'Undo stays while it has focus');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Reopen Read for ten minutes' }).waitFor();

    for (const [legacy, planner] of [
      ['/dashboard/tasks#add-task', '/dashboard/planner/tasks'],
      ['/dashboard/habits', '/dashboard/planner?filter=habits'],
      ['/dashboard/habits?view=weekly', '/dashboard/planner/habits?frequency=weekly'],
      ['/dashboard/habits?view=calendar&date=2026-12-21&record=quick-reading', '/dashboard/planner/habits?view=check-ins&date=2026-12-21&record=quick-reading'],
    ]) {
      await page.goto(`${origin}${legacy}`);
      await page.waitForURL(url => `${url.pathname}${url.search}` === planner);
    }
    await page.getByRole('heading', { name: 'Habit check-ins', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Habit', { exact: true }).inputValue(), 'quick-reading');

    dataAvailable = false;
    await page.goto(`${origin}/dashboard/planner`);
    await page.getByText('Nothing scheduled.', { exact: true }).waitFor();
    assert.equal(await progress.count(), 0);
    console.log('Unified Planner verified: unique due rows, progress, check-ins, legacy links and favorites, calendar filters, drafts, and local midnight.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
