import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';

const { LIFEOS_STAGING_URL, LIFEOS_SMOKE_EMAIL, LIFEOS_SMOKE_PASSWORD, LIFEOS_SMOKE_ACCOUNT,
  LIFEOS_SMOKE_RESTORED_DOCUMENT, LIFEOS_SMOKE_RESTORED_CONTENT, LIFEOS_SMOKE_LINKED_CHECKLIST,
  LIFEOS_SMOKE_LINKED_FILE, LIFEOS_SMOKE_LINKED_EXPIRY } = process.env;
assert.ok(LIFEOS_STAGING_URL && LIFEOS_SMOKE_EMAIL && LIFEOS_SMOKE_PASSWORD && LIFEOS_SMOKE_ACCOUNT,
  'Configure the staging URL, dedicated test credentials, and seeded statement account before running.');
const origin = new URL(LIFEOS_STAGING_URL);
assert.ok(origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === '127.0.0.1'),
  'Use an HTTPS staging URL (or a local fixture on 127.0.0.1).');
if (LIFEOS_SMOKE_RESTORED_DOCUMENT || LIFEOS_SMOKE_RESTORED_CONTENT) {
  assert.ok(origin.hostname === '127.0.0.1' && LIFEOS_SMOKE_RESTORED_DOCUMENT && LIFEOS_SMOKE_RESTORED_CONTENT,
    'Use the restored document fixture only with the disposable local candidate.');
}

const browser = await launchSmokeBrowser();
try {
  const page = await browser.newPage({ timezoneId: 'UTC', acceptDownloads: false });
  page.setDefaultTimeout(10_000);
  const title = `Staging smoke task ${randomUUID()}`;
  const task = page.getByRole('checkbox', { name: `Complete ${title}`, exact: true });
  const open = path => page.goto(new URL(path, origin).href);
  const showCompletedTodayTasks = () => page.getByRole('region', { name: 'Tasks', exact: true })
    .locator('summary').filter({ hasText: /^Completed tasks \(/ }).click();
  const showOriginalCheckIns = () => page.getByRole('region', { name: 'Conversion history', exact: true })
    .locator('summary').filter({ hasText: /^Original check-ins \(/ }).click();
  await open('/login');
  await page.getByLabel('Email', { exact: true }).fill(LIFEOS_SMOKE_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(LIFEOS_SMOKE_PASSWORD);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/dashboard');

  if (LIFEOS_SMOKE_RESTORED_DOCUMENT) {
    await page.getByRole('main').locator('a[href="/dashboard/finance"]').click();
    await page.getByRole('navigation', { name: 'Finance views' }).getByRole('button', { name: 'Budget', exact: true }).click();
    await page.getByRole('heading', { name: 'Annual budget', exact: true }).waitFor();
    await open('/dashboard/documents');
    await page.getByRole('button', { name: LIFEOS_SMOKE_RESTORED_DOCUMENT, exact: true }).click();
    await page.getByText(LIFEOS_SMOKE_RESTORED_CONTENT, { exact: true }).waitFor();
    console.log('Restored text document matches its backup, not the later edit.');

    const habitName = 'Legacy one-time habit';
    const today = new Date().toISOString().slice(0, 10);
    await open('/dashboard/planner');
    await page.getByRole('checkbox', { name: `Complete ${habitName}`, exact: true }).click();
    await page.getByRole('checkbox', { name: `Reopen ${habitName}`, exact: true }).waitFor();
    const progress = page.getByRole('progressbar', { name: 'Today’s progress' });
    assert.equal(await progress.getAttribute('value'), '1');
    await page.getByRole('button', { name: habitName, exact: true }).click();
    const habitDetails = page.getByRole('dialog', { name: habitName, exact: true });
    await habitDetails.getByRole('button', { name: 'Link a record' }).click();
    await habitDetails.getByLabel('Source module').selectOption('health');
    await habitDetails.getByLabel('Source record').selectOption({ label: `${today} · Health log` });
    await habitDetails.getByRole('button', { name: 'Save link' }).click();
    await habitDetails.getByText('Record linked.', { exact: true }).waitFor();
    await habitDetails.getByRole('button', { name: 'Close details' }).click();
    assert.equal(await progress.getAttribute('value'), '1', 'A linked record does not count as another check-in');
    await open(`/dashboard/planner/calendar?mode=history&date=${today}`);
    const historyRow = page.getByRole('listitem').filter({ hasText: `${habitName} · Completed` });
    await historyRow.waitFor();
    assert.equal(await historyRow.locator('time').count(), 0, 'An on-time check-in has no separate due date');
    assert.equal(await page.locator('.planner-history-day').filter({ has: historyRow }).locator('h5 time').getAttribute('datetime'), today);
    await page.reload();
    await historyRow.getByRole('button', { name: /^Linked record for Legacy one-time habit/ }).click();
    const savedLink = page.getByRole('dialog', { name: /^Legacy one-time habit/ });
    await savedLink.getByText(/Health · Health log/).waitFor();
    await savedLink.getByRole('button', { name: 'Unlink record' }).click();
    await savedLink.getByText('Record unlinked. The original was not deleted.').waitFor();
    await savedLink.getByText('No record linked.', { exact: true }).waitFor();
    await open('/dashboard/health');
    const updateHealth = page.getByRole('button', { name: 'Update today’s log', exact: true });
    await updateHealth.click();
    await page.getByLabel('Sleep (hours)').fill('7.5');
    await page.getByRole('button', { name: 'Save check-in', exact: true }).click();
    await page.getByText(/Last saved/).waitFor();
    await updateHealth.click();
    assert.equal(await page.getByLabel('Sleep (hours)').inputValue(), '7.5');
    await page.getByLabel('Energy (1–10)').fill('8');
    await page.getByRole('button', { name: 'Save check-in', exact: true }).click();
    const todayHealth = page.getByRole('region', { name: 'Today’s check-in' });
    await todayHealth.getByText('7.5 h', { exact: true }).waitFor();
    await todayHealth.getByText('8/10', { exact: true }).waitFor();
    await page.getByText(/Last saved/).waitFor();
    await updateHealth.click();
    await page.getByLabel('Energy (1–10)').clear();
    await page.getByRole('button', { name: 'Save check-in', exact: true }).click();
    await todayHealth.getByText('7.5 h', { exact: true }).waitFor();
    assert.equal(await todayHealth.getByText('8/10', { exact: true }).count(), 0);
    await open('/dashboard/habits');
    const once = page.getByRole('region', { name: 'One-time', exact: true });
    await once.getByText(/Done today$/).waitFor();
    await once.getByRole('button', { name: `Actions for ${habitName}` }).click();
    await page.getByRole('dialog', { name: `Actions for ${habitName}` }).getByRole('button', { name: 'Edit', exact: true }).click();
    const editHabit = page.getByRole('form', { name: `Edit ${habitName}` });
    assert.equal(await editHabit.getByLabel('Scheduled date *').inputValue(), today);
    await editHabit.getByLabel('Recurring', { exact: true }).check();
    await editHabit.getByLabel('Frequency *').selectOption('quarterly');
    await editHabit.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Habit saved.', { exact: true }).waitFor();
    await page.reload();
    const quarterly = page.getByRole('region', { name: 'Quarterly habits', exact: true });
    await quarterly.getByText(habitName, { exact: true }).waitFor();
    await quarterly.getByText(/Done this quarter/).waitFor();
    console.log('Scheduled habit and its existing check-in persisted through a schedule change.');

    const duplicateTitle = 'Review duplicate morning routine';
    const duplicate = page.getByRole('checkbox', { name: `Complete ${duplicateTitle}`, exact: true });
    const previousDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await open('/dashboard/planner?view=overlaps&group=same');
    const pair = page.getByRole('listitem').filter({ hasText: duplicateTitle });
    await pair.getByRole('button', { name: 'Compare suggested overlap' }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare suggested overlap' });
    const history = comparison.getByText('1 saved check-ins', { exact: true });
    await history.first().click();
    await history.last().click();
    await comparison.getByText(`${previousDay} · Completed`, { exact: true }).waitFor();
    await comparison.getByText(`${today} · Partial`, { exact: true }).waitFor();
    await comparison.getByRole('radio', { name: `Keep first: ${duplicateTitle}` }).check();
    await comparison.getByRole('button', { name: 'Confirm archive' }).click();
    await page.getByRole('heading', { name: 'Conversion history' }).waitFor();
    await showOriginalCheckIns();
    const original = page.getByRole('list', { name: 'Original check-ins' });
    await original.getByText(/Completed/).waitFor();
    assert.equal(await original.locator('time').first().getAttribute('datetime'), previousDay);

    await open(`/dashboard/planner/calendar?mode=month&date=${today}`);
    const occurrence = page.getByRole('link', { name: duplicateTitle, exact: true });
    await occurrence.waitFor();
    assert.equal(await occurrence.count(), 1);
    await page.getByRole('button', { name: 'Global Search' }).click();
    const search = page.getByRole('dialog', { name: 'Global Search' });
    await search.getByRole('textbox', { name: 'Search LifeOS' }).fill(duplicateTitle);
    const result = search.getByRole('link', { name: new RegExp(duplicateTitle) });
    await result.waitFor();
    assert.equal(await result.count(), 1);
    await open('/dashboard/planner');
    await duplicate.waitFor();
    assert.equal(await duplicate.count(), 1);
    await open('/dashboard');
    await duplicate.waitFor();
    assert.equal(await duplicate.count(), 1);
    await progress.waitFor();
    const before = await progress.evaluate(el => [el.value, el.max]);
    await duplicate.click();
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    await undo.waitFor();
    assert.deepEqual(await progress.evaluate(el => [el.value, el.max]), [before[0] + 1, before[1]]);
    await page.getByRole('link', { name: 'Open Planner', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/dashboard/planner');
    await undo.waitFor();
    const reversals = [];
    const watchUndo = request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/habits/10000000-0000-4000-8000-000000000001/logs')) {
        reversals.push(request.postDataJSON());
      }
    };
    page.on('request', watchUndo);
    await undo.evaluate(button => { button.click(); button.click(); button.click(); });
    await undo.waitFor({ state: 'detached' });
    await duplicate.waitFor();
    assert.deepEqual(await progress.evaluate(el => [el.value, el.max]), before);
    await page.reload();
    await duplicate.waitFor();
    assert.deepEqual(await progress.evaluate(el => [el.value, el.max]), before);
    await open('/dashboard');
    await duplicate.waitFor();
    assert.deepEqual(await progress.evaluate(el => [el.value, el.max]), before);
    page.off('request', watchUndo);
    assert.deepEqual(reversals.map(({ status, completed_on }) => [status, completed_on]), [['partial', today]]);
    console.log('Same-type archive preserved history across Home, Planner, Calendar and Search; rapid cross-view Undo wrote one reversal.');

    const source = 'Convert this legacy habit';
    const targetTask = 'Converted release task';
    const targetHabit = 'Converted release routine';
    const habitCheckbox = page.getByRole('checkbox', { name: `Complete ${source}`, exact: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await open('/dashboard/planner');
    await habitCheckbox.click();
    await page.getByRole('checkbox', { name: `Reopen ${source}`, exact: true }).waitFor();
    const preview = page.getByRole('dialog', { name: 'Preview move' });
    const confirmMove = preview.getByRole('button', { name: 'Confirm move', exact: true });
    const openConversion = async (name, action) => {
      await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
      await page.getByRole('dialog', { name: `Actions for ${name}`, exact: true }).getByRole('button', { name: action }).click();
      await confirmMove.waitFor();
    };
    await openConversion(source, 'Move to Tasks');
    assert.ok(await preview.getByRole('list', { name: 'Original check-ins' }).getByText(/Completed/).isVisible());
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Move to Tasks' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('checkbox', { name: `Reopen ${source}`, exact: true }).waitFor();
    await openConversion(source, 'Move to Tasks');
    await preview.getByLabel('New task name').fill(targetTask);
    await confirmMove.click();
    await page.getByRole('heading', { name: 'Conversion history' }).waitFor();
    await page.reload();
    await showOriginalCheckIns();
    await page.getByRole('list', { name: 'Original check-ins' }).getByText(/Completed/).waitFor();
    await page.getByRole('link', { name: 'Open task', exact: true }).click();
    await page.getByRole('checkbox', { name: `Reopen ${targetTask}`, exact: true }).waitFor();
    await openConversion(targetTask, 'Move to Habits');
    await preview.getByLabel('New habit name').fill(targetHabit);
    await preview.getByLabel('Habit frequency').selectOption('weekly');
    assert.equal(await preview.getByLabel('Habit start date').inputValue(), today);
    await confirmMove.click();
    await page.getByText('Task completed on', { exact: false }).waitFor();
    await page.getByRole('link', { name: 'Open habit', exact: true }).click();
    const newHabit = page.getByRole('article').filter({ has: page.getByRole('button', { name: targetHabit, exact: true }) });
    await newHabit.getByText('Streak: 0', { exact: true }).waitFor();
    await newHabit.getByRole('checkbox', { name: `Complete ${targetHabit}`, exact: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    console.log('Converted a legacy habit into a completed task and then a new habit without losing history or inventing a streak.');

    const recurring = `Review the daily plan ${randomUUID()}`;
    const revised = `Update the daily plan ${randomUUID()}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const following = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await open('/dashboard/planner');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const add = page.getByRole('dialog', { name: 'Add an activity' });
    await add.getByLabel('Activity type').selectOption({ label: 'Recurring task' });
    assert.equal(await add.getByLabel('First due date').inputValue(), today);
    await add.getByLabel('Repeat', { exact: true }).selectOption('daily');
    await add.getByLabel('Task name').fill(recurring);
    await add.getByRole('button', { name: 'Add recurring task' }).click();
    await page.getByRole('checkbox', { name: `Complete ${recurring}` }).click();
    await showCompletedTodayTasks();
    await page.getByRole('checkbox', { name: `Reopen ${recurring}` }).waitFor();
    await open(`/dashboard/planner/calendar?date=${tomorrow}`);
    await page.getByRole('link', { name: recurring, exact: true }).click();
    await page.getByRole('checkbox', { name: `Complete ${recurring}` }).waitFor();
    await page.getByRole('button', { name: `Actions for ${recurring}` }).click();
    await page.getByRole('button', { name: `Edit ${recurring}`, exact: true }).click();
    const edit = page.getByRole('form', { name: 'Edit task' });
    assert.equal(await edit.getByLabel('Apply changes to').inputValue(), 'this');
    await edit.getByLabel('Apply changes to').selectOption({ label: 'This and future occurrences' });
    await edit.getByLabel('Task name').fill(revised);
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('checkbox', { name: `Complete ${revised}` }).waitFor();
    await open(`/dashboard/planner/calendar?date=${following}`);
    await page.getByRole('link', { name: revised, exact: true }).waitFor();
    await open('/dashboard/planner');
    await showCompletedTodayTasks();
    await page.getByRole('checkbox', { name: `Reopen ${recurring}` }).waitFor();
    console.log('Recurring task saved, completed independently, and updated from a future occurrence.');

    const quarterlyTitle = 'Quarterly month-end review';
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await add.getByLabel('Activity type').selectOption({ label: 'Recurring task' });
    await add.getByLabel('First due date').fill('2028-01-31');
    await add.getByLabel('Repeat', { exact: true }).selectOption('quarterly');
    await add.getByLabel('Task name').fill(quarterlyTitle);
    await add.getByRole('button', { name: 'Add recurring task' }).click();
    await add.waitFor({ state: 'hidden' });
    const selectedTask = page.getByText('Selected task', { exact: true }).locator('..');
    for (const [index, date] of ['2028-01-31', '2028-04-30', '2028-07-31', '2028-10-31', '2029-01-31'].entries()) {
      await open(`/dashboard/planner/calendar?date=${date}`);
      await page.getByRole('link', { name: quarterlyTitle, exact: true }).click();
      const due = selectedTask.getByRole('checkbox', { name: `Complete ${quarterlyTitle}`, exact: true });
      await due.waitFor();
      if (index === 0) {
        await due.click();
        await selectedTask.getByRole('checkbox', { name: `Reopen ${quarterlyTitle}`, exact: true }).waitFor();
      }
    }
    const quarterPlanTitle = 'Task in a quarterly plan, not a series';
    await open('/dashboard/planner/tasks?view=quarterly&date=2028-01-01#add-task');
    assert.equal(await add.getByLabel('Activity type').inputValue(), 'task');
    await add.getByLabel('Task name').fill(quarterPlanTitle);
    await add.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByRole('checkbox', { name: `Complete ${quarterPlanTitle}`, exact: true }).waitFor();
    await open('/dashboard/planner/tasks?view=quarterly&date=2028-04-01');
    await page.getByText('No open tasks in this period.').waitFor();
    assert.equal(await page.getByText(quarterPlanTitle, { exact: true }).count(), 0);
    console.log('Quarterly recurrence held its month-end anchor through year rollover; a quarterly plan task did not repeat.');

    const weekdayTitle = 'Weekday planning';
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await add.getByLabel('Activity type').selectOption({ label: 'Recurring task' });
    await add.getByLabel('Repeat', { exact: true }).selectOption({ label: 'Weekdays (Mon–Fri)' });
    await add.getByLabel('Start date', { exact: true }).fill('2028-01-08');
    await add.getByLabel('Task name').fill(weekdayTitle);
    await add.getByRole('button', { name: 'Add recurring task' }).click();
    await add.waitFor({ state: 'hidden' });
    await open('/dashboard/planner/calendar?date=2028-01-10');
    await page.getByRole('link', { name: weekdayTitle, exact: true }).click();
    await selectedTask.getByText('Repeats weekdays (mon–fri)', { exact: true }).waitFor();

    await open('/dashboard/planner?view=goals');
    const goal = page.getByRole('link', { name: 'Release rehearsal goal', exact: true });
    const goalCard = page.getByRole('listitem').filter({ has: goal });
    await goalCard.getByText(/25\.00.*50\.00/).waitFor();
    await goal.click();
    await page.getByRole('button', { name: 'Actions for Release rehearsal goal' }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('label').filter({ hasText: /^Manual Current Amount$/ }).locator('+ input').fill('35.00');
    const savedGoal = page.waitForResponse(response => response.request().method() === 'PUT' &&
      /\/api\/savings-goals\/[^/]+$/.test(response.url()) && response.ok());
    await page.getByRole('button', { name: 'Update Goal', exact: true }).click();
    await savedGoal;
    await open('/dashboard/planner?view=goals');
    await page.reload();
    await goalCard.getByText(/35\.00.*50\.00/).waitFor();
    assert.equal(await goal.count(), 1);

    assert.ok(LIFEOS_SMOKE_LINKED_CHECKLIST, 'Disposable release candidate must supply the linked checklist ID');
    const linkedFile = `/dashboard/documents?document=${LIFEOS_SMOKE_LINKED_FILE}`;
    const viewer = page.getByRole('region', { name: 'Uploaded file' });
    await open(linkedFile);
    await viewer.locator(`time[datetime="${LIFEOS_SMOKE_LINKED_EXPIRY}"]`).waitFor();
    await viewer.getByRole('link', { name: 'Immigration checklist' }).click();
    await page.getByRole('button', { name: 'Edit or renew' }).click();
    await page.getByLabel('Expiry date', { exact: true }).fill(today);
    const savedExpiry = page.waitForResponse(response => response.request().method() === 'PUT' &&
      response.url().endsWith(`/api/document-checklist/${LIFEOS_SMOKE_LINKED_CHECKLIST}`) && response.ok());
    await page.getByRole('button', { name: 'Update Document', exact: true }).click();
    await savedExpiry;
    await page.goBack();
    await viewer.locator(`time[datetime="${today}"]`).waitFor();
    assert.equal(await viewer.locator(`time[datetime="${LIFEOS_SMOKE_LINKED_EXPIRY}"]`).count(), 0);
    await open('/dashboard');
    await page.reload();
    const reminders = page.getByRole('region', { name: 'Needs attention' });
    const expiry = page.getByRole('link', { name: 'Passport expires', exact: true });
    await reminders.getByRole('listitem').filter({ has: expiry }).locator(`time[datetime="${today}"]`).waitFor();
    assert.equal(await reminders.getByRole('link', { name: 'Passport expires', exact: true }).count(), 1);
    console.log('Finance progress and linked Immigration expiry updated in their cross-module views after reload.');
  }

  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const pastPlan = `/dashboard/tasks?view=daily&date=${yesterday}`;
  const currentPlan = '/dashboard/tasks?view=daily';
  const taskActions = page.getByRole('button', { name: `Actions for ${title}`, exact: true });
  const removeTask = async () => {
    await taskActions.click();
    await page.getByRole('button', { name: `Delete ${title}`, exact: true }).click();
    await page.getByRole('alertdialog', { name: `Delete "${title}"?` })
      .getByRole('button', { name: 'Delete task', exact: true }).click();
    await page.getByText('Task deleted.', { exact: true }).waitFor();
    await task.waitFor({ state: 'detached' });
  };
  let mayHaveCreated = false;
  try {
    if (LIFEOS_SMOKE_RESTORED_DOCUMENT) {
      await open(`/dashboard/planner/tasks?view=daily&date=${yesterday}#add-task`);
      const addTask = page.getByRole('dialog', { name: 'Add an activity' });
      assert.equal(await addTask.getByLabel('Date (optional)').inputValue(), yesterday);
      await addTask.getByLabel('Task name').fill(title);
      mayHaveCreated = true;
      await addTask.getByRole('button', { name: 'Add task', exact: true }).click();
      await task.waitFor();
      await open(pastPlan);
    } else {
      await open(pastPlan);
      await page.getByRole('heading', { name: 'Tasks', exact: true }).waitFor();
      await page.getByLabel('New task', { exact: true }).fill(title);
      mayHaveCreated = true;
      await page.getByRole('button', { name: 'Add task', exact: true }).click();
    }
    await task.waitFor();
    await taskActions.click();
    await page.getByRole('button', { name: `Move ${title} to today`, exact: true }).click();
    await page.getByRole('link', { name: 'Open plan' }).waitFor();
    await task.waitFor({ state: 'detached' });
    await page.getByRole('link', { name: 'Open plan' }).click();
    await task.waitFor();
    if (LIFEOS_SMOKE_RESTORED_DOCUMENT) {
      await open('/dashboard/planner/calendar?mode=month');
      const calendarTask = page.getByRole('link', { name: title, exact: true });
      await calendarTask.click();
      await task.waitFor();
      await open('/dashboard/planner');
      await task.click();
      await showCompletedTodayTasks();
      await page.getByRole('checkbox', { name: `Reopen ${title}`, exact: true }).waitFor();
      await open('/dashboard/planner/tasks');
      await page.getByText(/^Recently completed \(/).click();
      const reopen = page.getByRole('checkbox', { name: `Reopen ${title}`, exact: true });
      await reopen.click();
      await task.waitFor();
      await open(currentPlan);
    }
    await removeTask();
    mayHaveCreated = false;
  } finally {
    if (mayHaveCreated) {
      for (const plan of [pastPlan, currentPlan]) {
        await open(plan);
        await page.getByRole('heading', { name: /^Open \(/ }).waitFor();
        if (await task.count()) await removeTask();
      }
    }
  }

  await open('/dashboard/finance?view=transactions');
  await page.getByRole('button', { name: 'Import statement', exact: true }).click();
  await page.getByLabel('Destination account').selectOption({ label: LIFEOS_SMOKE_ACCOUNT });
  await page.getByLabel('Bank statement files').setInputFiles(fileURLToPath(
    new URL('../public/lifeos-sample-statement.csv', import.meta.url)));
  await page.getByRole('button', { name: 'Read statement', exact: true }).click();
  await page.getByRole('button', { name: 'Preview rows', exact: true }).click();
  await page.getByRole('heading', { name: 'Review statement rows', exact: true }).waitFor();
  await page.getByRole('checkbox', { name: /^Include line / }).first().waitFor();
  console.log('Signed-in smoke checks passed: sign-in, task move/delete, and statement preview without importing.');
} finally {
  await browser.close();
}
