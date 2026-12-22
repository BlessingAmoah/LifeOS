import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'UTC' });
    page.setDefaultTimeout(5000);
    await page.clock.install({ time: new Date('2026-12-21T12:00:00Z') });
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
        lastActivityAt: Date.now() },
      version: 0,
    })));
    let profile = { fullName: 'Saved profile', email: 'example@example.test' };
    let failSave = true;
    const writes = [];
    const task = { id: 'task', title: 'Saved task', notes: '', completed_at: null };
    const document = { id: 'remote-file', file_name: 'Outside folder PDF', document_type: 'file', created_at: '2026-12-20' };
    const category = 'A long editable category for a December reimbursement and supplementary tracking';
    const budget = { period_start: '2026-12-01', entry_type: 'expense', category_key: category.toLowerCase(), category,
      planned: '100.00', actual: '-1234567890.12' };
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, '');
      if (request.method() === 'PUT') {
        writes.push([path, request.postDataJSON()]);
        if (failSave) {
          await route.fulfill({ status: 503, json: { error: 'Fixture save failed' } });
          return;
        }
        if (path === '/profiles') profile = { ...profile, fullName: request.postDataJSON().full_name };
      }
      const fixtures = {
        '/profiles': profile,
        '/planner-tasks': [task],
        '/budgets/planner': [budget],
        '/health': [{ id: 'log', logged_on: '2026-12-20', sleep_hours: 0, energy_level: null }],
        '/habits': [{ id: 'habit', name: 'Walk outside', frequency: 'daily', calendarDataWithStatus: [] }],
        '/documents/folders': url.searchParams.get('parent_folder_id') === 'null' ? [{ id: 'folder', name: 'Records' }] : [],
        '/documents': [{ id: 'local', file_name: 'Local note', document_type: 'text', created_at: '2026-12-20' }],
        '/documents/remote-file': document,
        '/documents/remote-file/access': { access_url: `${origin}/example.pdf`, previewable: true },
        '/search': { total_results: 1, results: { documents: [{ ...document, name: document.file_name, type: 'document' }] } },
        '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
        '/stewardship/growth/personal_growth': { content: {} },
      };
      await route.fulfill({ json: path.startsWith('/stewardship/quarterly-audit/') ? null : fixtures[path] ?? [] });
    });

    const open = path => page.goto(`${origin}/dashboard/${path}`);
    const confirm = async (action, decision, wording) => {
      const answer = page.waitForEvent('dialog').then(async dialog => {
        assert.match(dialog.message(), wording);
        if (decision) await dialog.accept();
        else await dialog.dismiss();
      });
      await Promise.all([answer, action()]);
    };
    const noOverflow = async () => {
      const [width, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(width <= viewport + 1, `Page overflows: ${width} > ${viewport}`);
    };

    await open('profile');
    const fullName = page.getByLabel('Full Name', { exact: true });
    await fullName.fill('Draft profile');
    const contact = page.getByRole('button', { name: 'Contact Info' });
    await confirm(() => contact.click(), false, /unsaved account/);
    assert.equal(await fullName.inputValue(), 'Draft profile');
    const profileSave = page.getByRole('button', { name: 'Save Changes' });
    await profileSave.click();
    await page.getByRole('alert').getByText(/Could not save your profile/).waitFor();
    assert.equal(await fullName.inputValue(), 'Draft profile');
    failSave = false;
    await profileSave.click();
    await page.getByRole('status').getByText('Profile updated.').waitFor();
    await contact.click();
    await page.getByRole('button', { name: 'Add Phone Number' }).waitFor();
    await page.getByRole('button', { name: 'Account Info', exact: true }).click();
    const changeEmail = page.getByRole('button', { name: 'Change Email' });
    await changeEmail.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Change Email' }).getByLabel('New Email Address').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await changeEmail.evaluate(element => element === document.activeElement));

    await open('tasks?view=daily');
    const taskTitle = page.getByLabel('New task', { exact: true });
    await taskTitle.fill('Keep this task draft');
    const nextDay = page.getByRole('button', { name: 'Next day' });
    await confirm(() => nextDay.click(), false, /unsaved task/);
    assert.equal(await taskTitle.inputValue(), 'Keep this task draft');
    await confirm(() => nextDay.click(), true, /unsaved task/);
    await page.waitForURL(url => url.searchParams.get('date') === '2026-12-22');
    await page.getByRole('heading', { name: 'Tuesday, December 22, 2026' }).waitFor();
    assert.equal(await taskTitle.inputValue(), '');
    await page.getByRole('button', { name: 'Edit Saved task' }).click();
    await page.getByLabel('Task name').fill('Edited task');
    await confirm(() => page.getByRole('button', { name: 'Weekly', exact: true }).click(), false, /unsaved task/);
    assert.equal(await page.getByLabel('Task name').inputValue(), 'Edited task');
    await confirm(() => page.getByRole('button', { name: 'Cancel' }).click(), true, /unsaved task/);

    await open('finance?view=budgets');
    const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: category }) });
    const planned = row.getByRole('textbox', { name: /planned expense/ });
    const save = row.getByRole('button', { name: /Save.*planned expense/ });
    await row.scrollIntoViewIfNeeded();
    await noOverflow();
    assert.equal(await row.getByRole('cell').nth(1).textContent(), 'Actual-$1,234,567,890.12');
    await planned.fill('200');
    const saveBox = await save.boundingBox();
    assert.ok(saveBox.x >= 0 && saveBox.x + saveBox.width <= 321 && saveBox.height >= 44, JSON.stringify(saveBox));
    const styles = await save.evaluate(element => ({
      foreground: getComputedStyle(element).color,
      background: getComputedStyle(element).backgroundColor,
      border: getComputedStyle(element).borderColor,
    }));
    const luminance = color => color.match(/\d+/g).map(Number)
      .map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const contrast = (a, b) => {
      const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (values[0] + .05) / (values[1] + .05);
    };
    assert.ok(contrast(styles.foreground, styles.background) >= 4.5);
    assert.ok(contrast(styles.border, styles.background) >= 3);
    const yearly = page.getByRole('button', { name: 'Yearly', exact: true });
    await confirm(() => yearly.click(), false, /unsaved budget/);
    assert.equal(await planned.inputValue(), '200');
    failSave = true;
    await save.click();
    await page.getByRole('alert').getByText('Fixture save failed').waitFor();
    assert.equal(await planned.inputValue(), '200');
    await confirm(() => page.getByLabel('History year').selectOption('2025'), true, /unsaved budget/);
    await page.waitForURL(url => url.searchParams.get('year') === '2025');
    await page.waitForFunction(label => [...document.querySelectorAll('input')].find(input =>
      input.getAttribute('aria-label') === label)?.value === '100.00', `${category} planned expense`);
    assert.equal(await planned.inputValue(), '100.00');
    assert.equal(writes.filter(([path]) => path === '/budgets/planner').length, 1);
    await yearly.click();
    const rollup = page.locator('.budget-rollup-details').getByText(category, { exact: true });
    await rollup.click();
    const expanded = rollup.locator('xpath=ancestor::details');
    await expanded.getByText('Dec', { exact: true }).waitFor();
    assert.match(await expanded.locator('dd').nth(11).textContent(), /-\$1,234,567,890\.12/);
    await noOverflow();
    failSave = false;

    await open('health?view=logs');
    await page.getByText('Sleep: 0 h', { exact: true }).waitFor();
    await page.getByText('Energy: Not logged', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Edit log' }).click();
    const sleep = page.getByLabel('Sleep (hours)', { exact: true });
    await sleep.fill('7');
    await confirm(() => page.getByRole('button', { name: 'Today', exact: true }).click(), false, /unsaved health log/);
    assert.equal(await sleep.inputValue(), '7');
    await sleep.fill('0');
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByRole('button', { name: 'Log today', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await page.getByRole('button', { name: 'New Goal' }).click();
    await page.getByLabel('Title *').fill('Draft health goal');
    await confirm(() => page.getByRole('button', { name: 'History', exact: true }).click(), false, /unsaved health goal/);
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Draft health goal');
    await confirm(() => page.getByRole('button', { name: 'Cancel' }).click(), true, /unsaved health goal/);

    await open('personal');
    const reflection = page.getByRole('textbox').first();
    await reflection.fill('Remember this reflection');
    await confirm(() => page.getByLabel('History year').selectOption('2025'), false, /unsaved reflections/);
    assert.equal(await reflection.inputValue(), 'Remember this reflection');
    await confirm(() => page.getByLabel('History year').selectOption('2025'), true, /unsaved reflections/);
    await page.waitForURL(url => url.searchParams.get('year') === '2025');
    assert.equal(await reflection.inputValue(), '');

    await open('quarterly-audit?pillar=identity');
    const gap = page.getByRole('textbox', { name: 'Gap', exact: true });
    await gap.fill('Keep this quarterly draft');
    const pillars = page.getByRole('navigation', { name: 'Audit pillars' });
    await pillars.getByRole('button', { name: /Employment/ }).click();
    assert.equal(await gap.inputValue(), '');
    await pillars.getByRole('button', { name: /Identity/ }).click();
    assert.equal(await gap.inputValue(), 'Keep this quarterly draft');
    await confirm(() => page.getByLabel('History year').selectOption('2025'), false, /unsaved quarterly/);
    await gap.fill('');
    await page.getByLabel('History year').selectOption('2025');
    await page.waitForURL(url => url.searchParams.get('year') === '2025');

    await open('habits?view=calendar');
    const habit = page.getByRole('button', { name: 'Walk outside, December 21, 2026: Not logged' });
    await habit.focus();
    await page.keyboard.press('Enter');
    const habitDialog = page.getByRole('dialog', { name: 'Log Habit Status' });
    await habitDialog.waitFor();
    await page.keyboard.press('Tab');
    assert.ok(await habitDialog.evaluate(element => element.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await habitDialog.waitFor({ state: 'hidden' });
    assert.ok(await habit.evaluate(element => element === document.activeElement));
    await noOverflow();

    await open('documents');
    await page.getByRole('button', { name: 'Records', exact: true }).click();
    const folderFilter = page.getByLabel('Search this folder');
    await folderFilter.fill('Local');
    const searchAll = page.getByRole('button', { name: 'Search all folders' });
    await searchAll.click();
    await page.getByRole('textbox', { name: 'Search all documents' }).fill('Outside');
    await page.getByRole('button', { name: /Outside folder PDF/ }).click();
    await page.getByRole('link', { name: 'Open preview (new tab)' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await folderFilter.inputValue(), 'Local');
    await page.getByRole('button', { name: 'Local note', exact: true }).waitFor();
    assert.ok(await searchAll.evaluate(element => element === document.activeElement));
    await noOverflow();

    await open('identity');
    await page.getByRole('button', { name: 'Edit statement' }).click();
    await page.getByRole('textbox', { name: 'Statement', exact: true }).fill('Private draft, never persisted');
    await page.clock.fastForward(6 * 60_000 + 1000);
    await page.waitForURL('**/login?**');
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('Private draft, never persisted')), false);
    console.log('Accessible editing verified: narrow budget, labeled errors, discard/retry, keyboard dialogs, document return, and session expiry.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
