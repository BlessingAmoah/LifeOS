import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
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
    const pictureBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBd0AAAAASUVORK5CYII=', 'base64');
    let profile = { fullName: 'Saved profile', email: 'example@example.test', phoneNumbers: ['+1 202 555 0142'] };
    const identityRecords = [];
    let failSave = true;
    const makeEntry = (field, body, date = null, id = field) => ({ id, version: 'v1', field, body, created_at: date, updated_at: date });
    const growth = [makeEntry('book_archive', 'Keep this book'), makeEntry('learning_themes', 'An earlier theme', '2026-09-15T12:00:00Z', 'earlier')];
    const faith = [makeEntry('scripture_anchors', 'Keep this anchor')];
    const currentGrowth = () => growth.find(entry => entry.id === 'learning_themes');
    let reflectionSerial = 1;
    let resetRequests = 0;
    let pictureUploads = 0;
    let resetConfirmations = 0;
    let emailConfirmations = 0;
    const writes = [];
    const healthReads = [];
    const goalWrites = [];
    const healthGoals = [
      { id: 'walk', title: 'Walk regularly', current_value: '2', target_value: '5', unit: 'walks', status: 'active' },
      { id: 'stretch', title: 'Stretch after work', status: 'paused', description: 'Leave time for a cool-down.' },
    ];
    let rejectProgress = true;
    const habitLogs = [];
    const waterTargets = { daily: null, weekly: null, monthly: null, quarterly: null, yearly: null };
    let goalSerial = 0;
    let todayWater;
    const task = { id: 'task', title: 'Saved task', notes: '', completed_at: null };
    const document = { id: 'remote-file', file_name: 'Outside folder PDF', document_type: 'file', created_at: '2026-12-20' };
    const category = 'A long editable category for a December reimbursement and supplementary tracking';
    const budget = { period_start: '2026-12-01', entry_type: 'expense', category_key: category.toLowerCase(), category,
      planned: '100.00', actual: '-1234567890.12' };
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, '');
      if (path === '/health/water-goals') {
        assert.equal(url.searchParams.get('date'), '2026-12-21');
        return route.fulfill({ json: Object.entries(waterTargets).map(([period, target_liters]) =>
          ({ period, target_liters, logged_liters: todayWater?.water_liters ?? null })) });
      }
      if (path.startsWith('/health/water-goals/')) {
        const period = path.split('/').at(-1);
        waterTargets[period] = request.postDataJSON().target_liters;
        return route.fulfill({ json: { target_liters: waterTargets[period] } });
      }
      if (path === '/health/by-date/2026-12-21' && request.method() === 'PATCH') {
        const { changes } = request.postDataJSON();
        for (const [field, { before }] of Object.entries(changes)) assert.equal(before, todayWater?.[field] ?? null);
        todayWater = { id: 'water-log', logged_on: '2026-12-21', ...todayWater,
          ...Object.fromEntries(Object.entries(changes).map(([field, { after }]) => [field, after])) };
        return route.fulfill({ json: todayWater });
      }
      if (path === '/health/water-log' && request.method() === 'DELETE') {
        todayWater = undefined;
        return route.fulfill({ json: {} });
      }
      if (path === '/profiles/avatar') {
        assert.equal(request.method(), 'POST');
        assert.match(request.postDataBuffer().toString(), /name="avatar"; filename="sample\.png"/);
        if (++pictureUploads === 1) return route.fulfill({ status: 503, json: { error: 'Fixture upload unavailable.' } });
        profile = { ...profile, profileImageUrl: `data:image/png;base64,${pictureBytes.toString('base64')}` };
        return route.fulfill({ json: { profileImageUrl: profile.profileImageUrl } });
      }
      if (path === '/auth/password-reset/request') {
        return ++resetRequests === 1
          ? route.fulfill({ status: 503, json: { error: 'Could not send reset code.' } })
          : route.fulfill({ json: {} });
      }
      if (path === '/auth/password-reset/confirm') {
        const { email, code, newPassword } = request.postDataJSON();
        assert.equal(email, profile.email);
        assert.equal(newPassword, 'Fixture-password-123');
        resetConfirmations++;
        return code === '123456'
          ? route.fulfill({ json: {} })
          : route.fulfill({ status: 400, json: { error: 'Invalid or expired reset code.' } });
      }
      if (path === '/auth/email-change/request') return route.fulfill({ json: {} });
      if (path === '/auth/email-change/confirm') {
        emailConfirmations++;
        return request.postDataJSON().code === '123456'
          ? route.fulfill({ json: {} })
          : route.fulfill({ status: 400, json: { error: 'Invalid or expired verification code.' } });
      }
      if (path === '/profiles/identity-records' && request.method() === 'POST') {
        const { period, date, ...snapshot } = request.postDataJSON();
        const record = { id: String(identityRecords.length + 1), period, starts_on: date, snapshot, created_at: new Date().toISOString() };
        identityRecords.unshift(record);
        await route.fulfill({ status: 201, json: record });
        return;
      }
      if (path.startsWith('/profiles/identity-records/')) {
        const index = identityRecords.findIndex(record => path.endsWith(`/${record.id}`));
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        if (failSave) return route.fulfill({ status: 503, json: {} });
        if (request.method() === 'PATCH') {
          identityRecords[index] = { ...identityRecords[index], snapshot: { ...identityRecords[index].snapshot, ...request.postDataJSON() } };
          return route.fulfill({ json: identityRecords[index] });
        }
      }
      if (path === '/health' && request.method() === 'GET') healthReads.push(url.search);
      if (['/health-goals', '/health-goals/tracked'].includes(path) && request.method() === 'POST') {
        const change = request.postDataJSON();
        assert.equal(path, change.metric ? '/health-goals/tracked' : '/health-goals');
        goalWrites.push(change);
        const goal = { id: `new-goal-${++goalSerial}`, current_value: change.period === 'one_time' ? 0 : null, ...change,
          unit: ['gym', 'walked', 'healthy_meals_rating'].includes(change.metric) ? 'days' : change.metric === 'steps' ? 'steps' : change.unit };
        healthGoals.unshift(goal);
        return route.fulfill({ status: 201, json: goal });
      }
      if (path.startsWith('/health-goals/')) {
        if (path.endsWith('/period-progress')) {
          const goal = healthGoals.find(goal => path === `/health-goals/${goal.id}/period-progress`);
          const { period, current_value } = request.postDataJSON();
          assert.equal(period, goal.period);
          assert.equal(url.searchParams.get('date'), '2026-12-21');
          goal.current_value = current_value;
          return route.fulfill({ json: { current_value } });
        }
        const index = healthGoals.findIndex(goal => path === `/health-goals/${goal.id}`);
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        if (request.method() === 'PUT') {
          const change = request.postDataJSON();
          goalWrites.push(change);
          if (rejectProgress) {
            rejectProgress = false;
            return route.fulfill({ status: 503, json: {} });
          }
          Object.assign(healthGoals[index], change);
          return route.fulfill({ json: healthGoals[index] });
        }
        if (request.method() === 'DELETE') {
          healthGoals.splice(index, 1);
          return route.fulfill({ json: {} });
        }
      }
      if (path === '/habits/review/logs' && request.method() === 'POST') {
        const { completed_on, status } = request.postDataJSON();
        habitLogs.push({ date: completed_on, status });
        await route.fulfill({ json: {} });
        return;
      }
      if (/^\/stewardship\/growth\/(personal_growth|christian_life)\/reflections(?:\/|$)/.test(path)) {
        const entries = path.includes('/christian_life/') ? faith : growth;
        const method = request.method();
        if (method === 'GET') return route.fulfill({ json: entries });
        const change = request.postDataJSON();
        if (failSave) return route.fulfill({ status: 503, json: {} });
        if (method === 'POST') {
          const entry = makeEntry(change.field, change.body, '2026-12-21T10:00:00.000Z');
          entries.push(entry);
          return route.fulfill({ status: 201, json: entry });
        }
        const index = entries.findIndex(entry => entry.id === path.split('/').at(-1) && entry.version === change.version);
        if (index < 0) return route.fulfill({ status: 409, json: {} });
        if (method === 'DELETE') {
          entries.splice(index, 1);
          return route.fulfill({ status: 204 });
        }
        Object.assign(entries[index], { body: change.body, version: `updated-${++reflectionSerial}`, updated_at: '2026-12-22T10:00:00Z' });
        return route.fulfill({ json: entries[index] });
      }
      if (request.method() === 'PUT') {
        writes.push([path, request.postDataJSON()]);
        if (failSave) {
          await route.fulfill({ status: 503, json: { error: 'Fixture save failed' } });
          return;
        }
        if (path === '/profiles') {
          const update = request.postDataJSON();
          if (update.full_name !== undefined) profile = { ...profile, fullName: update.full_name };
          if (update.phone_numbers !== undefined) profile = { ...profile, phoneNumbers: update.phone_numbers };
          if (update.identity_statement !== undefined) profile = { ...profile, identityStatement: update.identity_statement };
          if (update.identity_statement_notes !== undefined) profile = { ...profile, identityStatementNotes: update.identity_statement_notes };
        }
      }
      const fixtures = {
        '/profiles': profile,
        '/profiles/identity-records': identityRecords,
        '/planner-tasks': [task],
        '/budgets/planner': [budget],
        '/health': [...(todayWater ? [todayWater] : []), { id: 'log', logged_on: '2026-12-20', sleep_hours: 0, energy_level: null,
          nutrition_notes: 'Sample meal', heart_rate: 70, mental_health_notes: 'Sample note', notes: 'Walked after lunch.' },
          ...(url.searchParams.get('start_date') === '2026-11-22' ? [
            { id: 'trend1', logged_on: '2026-12-10', sleep_hours: 6, energy_level: 5 },
            { id: 'trend2', logged_on: '2026-12-11', sleep_hours: 9, energy_level: 7 },
          ] : [])].filter(log =>
          url.searchParams.get('start_date') !== '2024-01-01' && (!url.searchParams.has('start_date') ||
            url.searchParams.get('start_date') === '2025-01-01' ||
            (log.logged_on >= url.searchParams.get('start_date') && log.logged_on <= url.searchParams.get('end_date')))),
        '/health-goals': healthGoals.map(goal => {
          if (goal.metric === 'gym' || goal.metric === 'walked') {
            const duration = todayWater?.[goal.metric === 'gym' ? 'gym_minutes' : 'walking_minutes'];
            return { ...goal, current_value: todayWater?.[goal.metric] &&
              (goal.minimum_minutes == null || duration >= goal.minimum_minutes) ? 1 : 0 };
          }
          if (goal.metric === 'healthy_meals_rating') {
            return { ...goal, current_value: todayWater?.healthy_meals_rating >= goal.minimum_meals_rating ? 1 : 0 };
          }
          return goal.metric === 'steps' ? { ...goal, current_value: todayWater?.steps ?? null } : goal;
        }),
        '/habits': [
          { id: 'habit', name: 'Walk outside', frequency: 'daily', calendarDataWithStatus: [] },
          { id: 'review', name: 'Review goals', frequency: 'quarterly', calendarDataWithStatus: habitLogs },
        ],
        '/documents/folders': url.searchParams.get('parent_folder_id') === 'null' ? [{ id: 'folder', name: 'Records' }] : [],
        '/documents': [{ id: 'local', file_name: 'Local note', document_type: 'text', created_at: '2026-12-20' }],
        '/documents/remote-file': document,
        '/documents/remote-file/access': { access_url: `${origin}/example.pdf`, previewable: true },
        '/search': { total_results: 1, results: { documents: [{ ...document, name: document.file_name, type: 'document' }] } },
        '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
      };
      await route.fulfill({ json: path.startsWith('/stewardship/quarterly-audit/') ? null : fixtures[path] ?? [] });
    });

    const open = path => page.goto(`${origin}/dashboard/${path}`);
    const draftDialog = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    const confirm = async (action, decision, wording) => {
      await action();
      await draftDialog.getByText(wording).waitFor();
      await draftDialog.getByRole('button', { name: decision ? 'Continue' : 'Keep editing', exact: true }).click();
      await draftDialog.waitFor({ state: 'hidden' });
    };
    const noOverflow = async () => {
      const [width, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(width <= viewport + 1, `Page overflows: ${width} > ${viewport}`);
    };

    await open('profile');
    const fullName = page.getByLabel('Full name', { exact: true });
    await page.setViewportSize({ width: 1280, height: 844 });
    const profileNav = page.getByRole('navigation', { name: 'Settings sections' });
    const profilePicker = page.getByRole('combobox', { name: 'Settings section', exact: true });
    const desktopSettings = await profileNav.boundingBox();
    const accountHeading = page.getByRole('heading', { name: 'Account', exact: true });
    assert.ok(desktopSettings.x + desktopSettings.width <= (await accountHeading.boundingBox()).x);
    assert.equal(await fullName.count(), 0);
    assert.equal(await profilePicker.count(), 0);
    await page.setViewportSize({ width: 320, height: 844 });
    assert.equal(await profileNav.count(), 0);
    assert.deepEqual(await profilePicker.locator('option').allTextContents(), ['Account', 'Contact', 'Picture', 'Workspace', 'Password', 'Data export']);
    const avatar = await page.locator('.profile-header :is(.profile-picture, .profile-picture-placeholder)').boundingBox();
    assert.equal(avatar.width, 48);
    assert.equal(avatar.height, 48);
    await noOverflow();
    const editAccount = page.getByRole('button', { name: 'Edit account' });
    await editAccount.click();
    await fullName.fill('Draft profile');
    await confirm(() => page.keyboard.press('Escape'), false, /unsaved account/);
    assert.equal(await profilePicker.inputValue(), 'account');
    assert.equal(await fullName.inputValue(), 'Draft profile');
    const profileSave = page.getByRole('button', { name: 'Save changes' });
    await profileSave.click();
    await page.getByRole('alert').getByText(/Could not save your profile/).waitFor();
    assert.equal(await fullName.inputValue(), 'Draft profile');
    failSave = false;
    await profileSave.click();
    await page.getByRole('status').getByText('Profile updated.').waitFor();
    await editAccount.and(page.locator(':focus')).waitFor();
    assert.deepEqual(writes.filter(([path]) => path === '/profiles').at(-1)?.[1], { full_name: 'Draft profile' });
    await profilePicker.selectOption('contact');
    await page.getByRole('list', { name: 'Saved phone numbers' }).getByText('+1 202 555 0142').waitFor();
    const editPhones = page.getByRole('button', { name: 'Edit phone numbers' });
    await editPhones.click();
    await page.getByRole('button', { name: 'Add phone number' }).click();
    const newPhone = page.getByRole('textbox', { name: 'Phone number 2', exact: true });
    await newPhone.and(page.locator(':focus')).fill('+1 202 555 0184');
    await page.getByRole('button', { name: 'Remove phone number 1' }).click();
    await profileSave.click();
    await page.getByRole('list', { name: 'Saved phone numbers' }).getByText('+1 202 555 0184').waitFor();
    assert.deepEqual(profile.phoneNumbers, ['+1 202 555 0184']);
    await profilePicker.selectOption('avatar');
    const changePicture = page.getByRole('button', { name: 'Change picture' });
    await changePicture.click();
    const pictureEditor = page.getByRole('dialog', { name: 'Change picture' });
    const pictureInput = pictureEditor.getByLabel('Choose photo');
    await pictureInput.setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('Not an image') });
    await pictureEditor.getByText('Choose a JPG, PNG, or WebP file up to 5 MB.').waitFor();
    await pictureInput.setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: pictureBytes });
    await pictureEditor.locator('img[src^="blob:"]').waitFor();
    assert.equal(pictureUploads, 0);
    const savePicture = pictureEditor.getByRole('button', { name: 'Save picture' });
    await savePicture.click();
    await pictureEditor.getByText('Fixture upload unavailable.').waitFor();
    await pictureEditor.getByText('sample.png').waitFor();
    await savePicture.click();
    await page.getByRole('status').getByText('Profile picture updated.').waitFor();
    await changePicture.and(page.locator(':focus')).waitFor();
    await page.locator('.profile-header img').waitFor();
    await profilePicker.selectOption('account');
    const changeEmail = page.getByRole('button', { name: 'Change email' });
    assert.ok((await changeEmail.boundingBox()).height >= 44);
    await page.setViewportSize({ width: 390, height: 844 });
    await changeEmail.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Change email' }).getByLabel('New email address').waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await changeEmail.evaluate(element => element === document.activeElement));
    await changeEmail.click();
    const emailEditor = page.getByRole('dialog', { name: 'Change email' });
    await emailEditor.getByLabel('New email address').fill('changed@example.test');
    const closeEmail = emailEditor.getByRole('button', { name: 'Close', exact: true });
    await closeEmail.click();
    await draftDialog.getByText('Discard the new email address?').waitFor();
    assert.ok(await draftDialog.getByRole('button', { name: 'Keep editing' }).evaluate(el => el === document.activeElement));
    await page.keyboard.press('Escape');
    await draftDialog.waitFor({ state: 'hidden' });
    assert.ok(await closeEmail.evaluate(el => el === document.activeElement));
    assert.equal(await emailEditor.getByLabel('New email address').inputValue(), 'changed@example.test');
    await emailEditor.getByRole('button', { name: 'Send verification code' }).click();
    const emailVerification = page.getByRole('dialog', { name: 'Verify email change' });
    await emailVerification.getByLabel('Verification code').fill('123455');
    await emailVerification.getByRole('button', { name: 'Verify', exact: true }).click();
    await emailVerification.getByRole('alert').getByText('Invalid or expired verification code.').waitFor();
    await emailVerification.getByLabel('Verification code').fill('123456');
    await emailVerification.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForURL('**/login');
    await page.getByRole('status').getByText('Email changed. Sign in with your new email address.').waitFor();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('lifeos-auth')).state),
      { isAuthenticated: false, token: null, user: null, lastActivityAt: null });
    assert.equal(emailConfirmations, 2);

    await open('profile?view=password');
    const resetButton = page.getByRole('button', { name: 'Reset password', exact: true });
    await resetButton.click();
    const sendReset = page.getByRole('dialog', { name: 'Send a reset code' }).getByRole('button', { name: 'Send reset code' });
    assert.equal(resetRequests, 0);
    await sendReset.click();
    await page.getByRole('alert').getByText('Could not send reset code.').waitFor();
    await sendReset.click();
    const resetDialog = page.getByRole('dialog', { name: 'Reset password', exact: true });
    const password = resetDialog.getByLabel('New password', { exact: true });
    assert.equal(await password.getAttribute('type'), 'password');
    assert.equal(await resetDialog.getByRole('button', { name: 'Change email' }).count(), 0);
    await resetDialog.getByLabel('Verification code').fill('123455');
    await password.fill('Fixture-password-123');
    await resetDialog.getByRole('button', { name: 'Reset password', exact: true }).click();
    await resetDialog.getByRole('alert').getByText('Invalid or expired reset code.').waitFor();
    await resetDialog.getByLabel('Verification code').fill('123456');
    await resetDialog.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.waitForURL('**/login');
    await page.getByRole('status').getByText('Password reset. Sign in with your new password.').waitFor();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('lifeos-auth')).state),
      { isAuthenticated: false, token: null, user: null, lastActivityAt: null });
    assert.equal(resetConfirmations, 2);

    await open('planner/tasks?view=daily');
    const addActivity = page.getByRole('dialog', { name: 'Add an activity' });
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const taskTitle = addActivity.getByLabel('Task name');
    await taskTitle.fill('Keep this task draft');
    const unload = page.waitForEvent('dialog').then(async dialog => {
      assert.equal(dialog.type(), 'beforeunload');
      await dialog.dismiss();
    });
    await Promise.all([unload, page.evaluate(() => { location.reload(); })]);
    assert.equal(await taskTitle.inputValue(), 'Keep this task draft');
    await addActivity.getByRole('button', { name: 'Close', exact: true }).click();
    await addActivity.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Next day' }).click();
    await page.waitForURL(url => url.searchParams.get('date') === '2026-12-22');
    await page.getByRole('heading', { name: 'Tuesday, December 22, 2026' }).waitFor();
    const savedActions = page.getByRole('button', { name: 'Actions for Saved task' });
    await savedActions.press('Enter');
    await page.getByRole('dialog', { name: 'Actions for Saved task' }).press('Escape');
    assert.ok(await savedActions.evaluate(element => element === document.activeElement));
    await savedActions.click();
    await page.getByRole('button', { name: 'Edit Saved task' }).click();
    await page.getByLabel('Task name').fill('Edited task');
    await confirm(() => page.evaluate(() => history.back()), false, /unsaved task/);
    await page.waitForURL(url => url.searchParams.get('date') === '2026-12-22');
    await page.getByRole('navigation', { name: 'Planner views' }).getByText('More', { exact: false }).click();
    await confirm(() => page.getByRole('link', { name: 'Weekly plan', exact: true }).click(), false, /unsaved task/);
    assert.equal(await page.getByLabel('Task name').inputValue(), 'Edited task');
    await confirm(() => page.getByRole('button', { name: 'Cancel' }).click(), true, /unsaved task/);

    await open('finance?view=budgets&budget=planner');
    const row = page.locator('.budget-plan-compact').getByRole('listitem').filter({ hasText: category });
    const planned = page.getByRole('textbox', { name: /planned expense/ });
    const save = row.getByRole('button', { name: 'Save', exact: true });
    await row.scrollIntoViewIfNeeded();
    await noOverflow();
    await row.getByRole('button', { name: /-\$1,234,567,890\.12/ }).waitFor();
    await row.getByRole('button', { name: /planned expense:/ }).click();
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
    await page.locator('.budget-scope-picker > summary').click();
    const budgetPeriod = page.getByRole('combobox', { name: 'Period', exact: true });
    await budgetPeriod.focus();
    await confirm(() => budgetPeriod.selectOption('yearly'), false, /unsaved budget/);
    assert.equal(await budgetPeriod.inputValue(), 'monthly');
    assert.equal(await planned.inputValue(), '200');
    failSave = true;
    await save.click();
    await page.getByRole('alert').getByText('Fixture save failed').waitFor();
    assert.equal(await planned.inputValue(), '200');
    assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
    await confirm(() => page.getByLabel('Budget month').fill('2025-12'), true, /unsaved budget/);
    await row.getByRole('button', { name: /planned expense:/ }).click();
    assert.equal(await planned.inputValue(), '100.00');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(writes.filter(([path]) => path === '/budgets/planner').length, 1);
    await budgetPeriod.selectOption('yearly');
    await page.getByText('Monthly breakdown', { exact: true }).click();
    const rollup = page.locator('.budget-rollup-details').getByText(category, { exact: true });
    await rollup.click();
    const expanded = rollup.locator('xpath=ancestor::details[1]');
    await expanded.getByText('Dec', { exact: true }).waitFor();
    assert.match(await expanded.locator('dd').nth(11).textContent(), /-\$1,234,567,890\.12/);
    await noOverflow();
    failSave = false;

    await open('health?view=goals&year=2025');
    await page.getByRole('button', { name: 'Add goal', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /(?:add|new|create) goal/i }).count(), 1);
    const historyYear = page.getByLabel('Year', { exact: true });
    assert.equal(await historyYear.count(), 0);
    assert.deepEqual(healthReads, []);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const healthHistory = page.getByRole('region', { name: 'Health logs', exact: true });
    const healthSearch = page.getByRole('searchbox', { name: 'Search loaded logs', exact: true });
    await healthSearch.fill('not present');
    await healthHistory.getByText('No logs match this search.').waitFor();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const healthExport = page.getByRole('dialog', { name: 'Export health logs' });
    await healthExport.getByText(/Export period: 2025/).waitFor();
    const pdfModule = /\/assets\/jspdf\.es[^/]*\.js$/;
    await page.route(pdfModule, route => route.abort());
    await page.getByTitle('Export to PDF').click();
    const exportError = page.getByRole('alert').getByText(/Could not export PDF/);
    await exportError.waitFor();
    const [healthCsv] = await Promise.all([
      page.waitForEvent('download'), page.getByTitle('Export to CSV').click(),
    ]);
    assert.equal(healthCsv.suggestedFilename(), 'health-logs-export.csv');
    assert.match(await readFile(await healthCsv.path(), 'utf8'), /2026-12-20/);
    await exportError.waitFor({ state: 'hidden' });
    await page.unroute(pdfModule);
    const [healthPdf] = await Promise.all([
      page.waitForEvent('download'), page.getByTitle('Export to PDF').click(),
    ]);
    assert.equal(healthPdf.suggestedFilename(), 'health-logs-export.pdf');
    const healthReport = await readFile(await healthPdf.path(), 'latin1');
    assert.match(healthReport, /\(Health logs\) Tj/);
    assert.match(healthReport, /\(2026-12-20\) Tj/);
    await healthExport.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await historyYear.inputValue(), '2025');
    await historyYear.selectOption('');
    await healthSearch.fill('sample meal');
    const logLayout = healthHistory.getByRole('group', { name: 'Health log layout' });
    const healthLog = healthHistory.getByRole('button', { name: /^View log for Sunday, December 20/ });
    await healthLog.waitFor();
    await healthHistory.getByRole('heading', { name: 'December 2026' }).waitFor();
    await logLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await logLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    assert.equal(await healthSearch.inputValue(), 'sample meal');
    assert.equal(await historyYear.inputValue(), '');
    await noOverflow();
    await page.reload();
    await logLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    const logButton = page.getByRole('button', { name: /^View log for Sunday, December 20/ });
    const logCard = healthHistory.getByRole('listitem').filter({ has: logButton });
    await logCard.getByText('0 h', { exact: true }).waitFor();
    assert.equal(await logCard.getByText('Sample meal', { exact: true }).count(), 0);
    assert.equal(await healthLog.getAttribute('aria-label'), 'View log for Sunday, December 20th, 2026');
    assert.equal(await healthHistory.getByRole('button', { name: /^Log (?:Saturday|Wednesday|Thursday)/ }).count(), 0,
      'Days before the oldest loaded log and future days are not fill-in targets');
    const fillToday = healthHistory.getByRole('button', { name: 'Log Monday, December 21', exact: true });
    await fillToday.click();
    await page.getByRole('heading', { name: 'Add past log' }).and(page.locator(':focus')).waitFor();
    assert.equal(await page.getByLabel('Date', { exact: true }).inputValue(), '2026-12-21');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await fillToday.and(page.locator(':focus')).waitFor();
    await logLayout.getByRole('button', { name: 'List', exact: true }).click();
    const logRow = healthHistory.getByRole('listitem').filter({ has: logButton });
    assert.equal(await healthLog.textContent(), 'View log for Sunday, December 20, 2026');
    assert.deepEqual(await logRow.locator('dt').allTextContents(), ['Sleep']);
    assert.equal(await logRow.locator('dd').textContent(), '0 h');
    await logRow.getByText('“Walked after lunch.”', { exact: true }).waitFor();
    assert.equal(await logRow.getByText(/Not logged|Not rated|Sample meal/).count(), 0);
    await healthHistory.getByText(/^1 log$/).first().waitFor();
    const logActions = logRow.getByRole('button', { name: 'Actions for Sunday, December 20th, 2026', exact: true });
    await logActions.click();
    await page.getByRole('dialog', { name: 'Log for Sunday, December 20th, 2026' }).getByRole('button', { name: 'Edit log' }).click();
    await page.getByRole('heading', { name: 'Edit health log' }).and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await logActions.and(page.locator(':focus')).waitFor();
    await logLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    await healthLog.click();
    const healthDetails = page.getByRole('dialog', { name: 'Sunday, December 20th, 2026', exact: true });
    await healthDetails.getByText('0 h', { exact: true }).waitFor();
    await healthDetails.getByText('Not recorded', { exact: true }).first().waitFor();
    await healthDetails.getByText('Sample meal', { exact: true }).waitFor();
    await healthDetails.getByText('70 bpm', { exact: true }).waitFor();
    await healthDetails.getByText('Sample note', { exact: true }).waitFor();
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme });
      const ratios = await healthDetails.locator('.health-history-note').evaluateAll(sections => {
        const luminance = rgb => {
          const [r, g, b] = rgb.match(/\d+/g).map(Number).map(v => v / 255)
            .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
          return .2126 * r + .7152 * g + .0722 * b;
        };
        return sections.map(section => {
          const style = getComputedStyle(section);
          const a = luminance(style.color), b = luminance(style.backgroundColor);
          return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        });
      });
      assert.equal(ratios.length, 3);
      assert.ok(ratios.every(ratio => ratio >= 4.5), `${colorScheme} health history: ${ratios}`);
    }
    await healthDetails.getByRole('button', { name: 'Edit log' }).click();
    await page.getByRole('heading', { name: 'Edit health log' }).and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await healthLog.and(page.locator(':focus')).waitFor();
    await healthLog.click();
    await healthDetails.getByRole('button', { name: 'Edit log' }).click();
    const sleep = page.getByLabel('Sleep (hours)', { exact: true });
    await sleep.fill('7');
    await confirm(() => page.getByRole('button', { name: 'Today', exact: true }).click(), false, /unsaved health log/);
    assert.equal(await sleep.inputValue(), '7');
    await sleep.fill('0');
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByRole('button', { name: 'Log today', exact: true }).waitFor();
    assert.equal(await historyYear.count(), 0);
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await page.getByRole('button', { name: 'Add goal', exact: true }).click();
    await page.getByLabel('Title *').fill('Draft health goal');
    await confirm(() => page.getByRole('button', { name: 'History', exact: true }).click(), false, /unsaved health goal/);
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Draft health goal');
    await confirm(() => page.getByRole('button', { name: 'Cancel' }).click(), true, /unsaved health goal/);
    const goals = page.getByRole('region', { name: 'Health goals', exact: true });
    const goalLayout = goals.getByRole('group', { name: 'Goal layout' });
    const goalStatus = goals.getByRole('group', { name: 'Goal status' });
    const updateWalk = goals.getByRole('button', { name: 'Update progress for Walk regularly', exact: true });
    const walkActions = goals.getByRole('button', { name: 'Actions for Walk regularly', exact: true });
    const walkMenu = page.getByRole('dialog', { name: 'Actions for Walk regularly' });
    const editWalk = walkMenu.getByRole('button', { name: 'Edit Walk regularly', exact: true });
    const deleteWalk = walkMenu.getByRole('button', { name: 'Delete Walk regularly', exact: true });
    await goals.getByRole('heading', { name: 'Walk regularly' }).waitFor();
    await goalLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await goals.getByRole('listitem').filter({ hasText: 'Walk regularly' }).getByText('40%', { exact: true }).waitFor();
    const goalDetails = goals.getByText('Goal details', { exact: true });
    const goalNote = goals.getByText('Leave time for a cool-down.', { exact: true });
    assert.equal(await goalNote.isVisible(), false);
    await goalDetails.press('Enter');
    await goalNote.waitFor();
    await goalDetails.press('Enter');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const name of ['List', 'Grid']) {
        await goalLayout.getByRole('button', { name, exact: true }).click();
        const [walk, stretch] = await goals.getByRole('listitem').evaluateAll(cards =>
          cards.map(card => card.getBoundingClientRect().top));
        if (width >= 390 && name === 'Grid') assert.equal(walk, stretch);
        else assert.ok(stretch > walk, `${name} should stack cards at ${width}px`);
        await noOverflow();
      }
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await goalStatus.getByRole('button', { name: 'Active (1)', exact: true }).click();
    assert.equal(await goals.getByRole('listitem').count(), 1);
    assert.equal(await updateWalk.textContent(), '');
    await updateWalk.press('Enter');
    const progress = goals.getByRole('form', { name: 'Update progress: Walk regularly' });
    const currentValue = progress.getByLabel('Current value (walks)', { exact: true });
    await currentValue.fill('5');
    await progress.getByRole('button', { name: 'Save progress' }).click();
    await progress.getByRole('alert').getByText(/Could not save your health goal/).waitFor();
    assert.equal(await currentValue.inputValue(), '5');
    await progress.getByRole('button', { name: 'Save progress' }).click();
    await goals.getByText('Progress saved.', { exact: true }).waitFor();
    await updateWalk.and(page.locator(':focus')).waitFor();
    assert.deepEqual(goalWrites, [{ current_value: 5 }, { current_value: 5 }]);
    assert.equal(healthGoals.find(goal => goal.id === 'walk').status, 'active');
    await walkActions.click();
    await editWalk.click();
    const goalEdit = goals.getByRole('form', { name: 'Edit health goal' });
    await goalEdit.getByLabel('Status', { exact: true }).selectOption('completed');
    await goalEdit.getByRole('button', { name: 'Save goal', exact: true }).click();
    await goalStatus.getByRole('button', { name: 'Completed (1)', exact: true }).click();
    assert.deepEqual(goalWrites.at(-1), { status: 'completed' });
    await walkActions.click();
    await deleteWalk.click();
    const deleteGoal = page.getByRole('alertdialog', { name: /Delete “Walk regularly”/ });
    await deleteGoal.getByRole('button', { name: 'Cancel', exact: true }).click();
    await walkActions.and(page.locator(':focus')).waitFor();
    await walkActions.click();
    await deleteWalk.click();
    await deleteGoal.getByRole('button', { name: 'Delete goal' }).click();
    await goals.getByText('No completed goals.', { exact: true }).waitFor();
    await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goals.getByLabel('Title *').fill('Evening walk');
    await goals.getByRole('button', { name: 'Create goal', exact: true }).click();
    await goals.getByRole('heading', { name: 'Evening walk', exact: true }).waitFor();
    await goals.getByRole('listitem').filter({ hasText: 'Evening walk' }).getByText('No numeric target set', { exact: true }).waitFor();
    for (const key of ['current_value', 'target_value', 'target_date']) assert.ok(!(key in goalWrites.at(-1)));
    await open('health?view=goals&goal=stretch');
    await goalLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await goals.getByRole('listitem').filter({ hasText: 'Stretch after work' }).and(page.locator(':focus')).waitFor();

    await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
    const healthPeriod = goals.getByLabel('Goal period', { exact: true });
    assert.deepEqual(await healthPeriod.locator('option').allTextContents(), ['One-time', 'Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly']);
    await healthPeriod.selectOption('weekly');
    await goals.getByLabel('Title *').fill('Strength sessions');
    await goals.getByLabel('Target value').fill('3');
    await goals.getByLabel('Unit', { exact: true }).fill('sessions');
    assert.equal(await goals.getByLabel('Target date').count(), 0);
    await goals.getByRole('button', { name: 'Create goal' }).click();
    const recurringGoal = goals.getByRole('listitem').filter({ hasText: 'Strength sessions' });
    await recurringGoal.getByText('Weekly · Manual progress', { exact: true }).waitFor();
    await recurringGoal.getByRole('button', { name: 'Update progress for Strength sessions' }).click();
    await goals.getByText(/weekly period that includes/).waitFor();
    await goals.getByLabel('Current value (sessions)').fill('2');
    await goals.getByRole('button', { name: 'Save progress' }).click();
    await recurringGoal.getByText('2 / 3 sessions').waitFor();

    const healthNav = page.getByRole('navigation', { name: 'Health views' });
    const insights = healthNav.getByRole('button', { name: 'Insights', exact: true });
    const healthViewTops = await healthNav.locator('.grouped-views-tabs > button').evaluateAll(items =>
      items.map(item => item.getBoundingClientRect().top));
    assert.equal(healthViewTops.length, 4);
    assert.ok(Math.max(...healthViewTops) - Math.min(...healthViewTops) < 2,
      `Health views fit on one row at 320px: ${healthViewTops.join(', ')}`);
    await insights.tap();
    await page.waitForURL(url => url.searchParams.get('view') === 'insights');
    await page.getByRole('heading', { name: 'Health insights' }).waitFor();
    const insightRange = page.getByRole('region', { name: 'Date range', exact: true });
    const insightMetrics = page.getByRole('region', { name: 'At a glance' });
    const insightTrends = page.getByRole('region', { name: 'Health trends' });
    await insightMetrics.getByText('0.0 h', { exact: true }).waitFor();
    await insightMetrics.getByText('1 / 7', { exact: true }).waitFor();
    await insightTrends.getByText('No energy measurements logged.').waitFor();
    assert.equal(await page.getByLabel('Metric', { exact: true }).inputValue(), 'overview');
    await insightTrends.getByRole('heading', { name: 'Healthy meals', exact: true }).waitFor();
    const breakdown = page.getByText('Daily breakdown', { exact: true });
    await breakdown.press('Enter');
    const trend = page.getByRole('table', { name: 'Daily sleep and energy' });
    await trend.getByRole('row', { name: 'Dec 20, 2026 0 h Not logged' }).waitFor();
    assert.equal(await trend.getByRole('row').count(), 2);
    await page.getByText('Notes and observations (1)', { exact: true }).click();
    await page.getByText('Walked after lunch.', { exact: true }).waitFor();
    await insightRange.getByRole('button', { name: 'Last 30 days' }).click();
    await insightMetrics.getByText('3 / 30', { exact: true }).waitFor();
    const sleepChart = insightTrends.getByRole('figure').filter({ has: page.getByRole('heading', { name: 'Sleep', exact: true }) });
    assert.deepEqual(await sleepChart.locator('svg g').evaluateAll(groups =>
      groups.map(group => group.querySelectorAll('line').length)), [2, 1]);
    assert.ok(healthReads.some(read => read.includes('start_date=2026-11-22') && read.includes('end_date=2026-12-21')));
    await insightRange.getByRole('button', { name: 'Custom', exact: true }).press('Enter');
    const from = insightRange.getByLabel('From', { exact: true });
    const to = insightRange.getByLabel('To', { exact: true });
    await from.and(page.locator(':focus')).waitFor();
    const beforeApply = healthReads.length;
    await from.fill('2026-12-21');
    await to.fill('2026-12-20');
    await insightRange.getByRole('button', { name: 'Apply range' }).click();
    await insightRange.getByRole('alert').getByText(/Choose a start date/).waitFor();
    assert.equal(healthReads.length, beforeApply);
    await to.fill('2026-12-21');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(width => document.documentElement.scrollWidth <= width + 1, width),
        `Health insights should fit at ${width}px`);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await insightRange.getByRole('button', { name: 'Apply range' }).click();
    await page.getByText('No health logs in this date range.', { exact: true }).waitFor();
    assert.equal(await page.getByText('0.0 h', { exact: true }).count(), 0);
    await open('health?view=summary');
    await page.getByRole('heading', { name: 'Health insights' }).waitFor();
    assert.equal(await insights.getAttribute('aria-pressed'), 'true');
    await noOverflow();
    await open('health?view=logs&year=2024');
    const historyEmpty = page.getByText('No health logs for 2024.', { exact: true });
    await historyEmpty.waitFor();
    const addPastLog = page.getByRole('button', { name: 'Add past log', exact: true });
    await addPastLog.click();
    await page.getByRole('heading', { name: 'Add past log' }).waitFor();
    assert.equal(await historyEmpty.count(), 0);

    await open('health?view=goals');
    const goalSource = goals.getByLabel('Track progress from');
    const goalPeriod = goals.getByLabel('Goal period', { exact: true });
    const goalItem = name => goals.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const addWater = async (period, target) => {
      await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
      await goalSource.selectOption('water');
      assert.deepEqual(await goalPeriod.locator('option').allTextContents(), ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly']);
      await goalPeriod.selectOption(period);
      await goals.getByLabel('Target (L)').fill(target);
      await goals.getByRole('button', { name: 'Create goal' }).click();
      await goals.getByText('Health goal saved.').waitFor();
    };
    await addWater('daily', '2');
    await goalItem('Daily water intake').getByText('Not logged / 2 L').waitFor();
    assert.equal(await page.getByRole('region', { name: 'Water goals', exact: true }).count(), 0);
    await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goalSource.selectOption('gym');
    assert.equal(await goalPeriod.inputValue(), 'weekly');
    const gymTarget = goals.getByLabel('Gym days each week');
    assert.deepEqual(await gymTarget.locator('option').allTextContents(), ['3 days', '4 days']);
    await gymTarget.selectOption('4');
    await goals.getByLabel('Minimum minutes per gym day').selectOption('45');
    await goals.getByLabel('Title *').fill('Gym routine');
    await goals.getByRole('button', { name: 'Create goal' }).click();
    await goalItem('Gym routine').getByText('0 / 4 days').waitFor();
    assert.deepEqual(goalWrites.at(-1), { title: 'Gym routine', description: '', unit: '', status: 'active', period: 'weekly', target_value: 4, metric: 'gym', minimum_minutes: 45 });
    await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goalSource.selectOption('walked');
    await goals.getByLabel('Title *').fill('Daily walk');
    assert.equal(await goals.getByLabel('Minimum minutes per walking day').inputValue(), '30');
    assert.equal(await goals.getByLabel('Walking days in this period').inputValue(), '1');
    await goals.getByRole('button', { name: 'Create goal' }).click();
    await goalItem('Daily walk').getByText('At least 30 minutes per day').waitFor();
    await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goalSource.selectOption('healthy_meals_rating');
    await goals.getByLabel('Title *').fill('Meals on plan');
    assert.equal(await goalPeriod.inputValue(), 'weekly');
    assert.equal(await goals.getByLabel('Minimum daily meals rating').inputValue(), '4');
    await goals.getByLabel('Days at or above the rating each week').fill('3');
    await goals.getByRole('button', { name: 'Create goal' }).click();
    await goalItem('Meals on plan').getByText('At least 4/5 per day').waitFor();
    assert.equal(goalWrites.at(-1).minimum_meals_rating, 4);
    await goals.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goalSource.selectOption('steps');
    await goals.getByLabel('Title *').fill('Daily steps');
    await goals.getByLabel('Target value').fill('8000');
    await goals.getByRole('button', { name: 'Create goal' }).click();
    await goalItem('Daily steps').getByText('Not logged / 8000 steps').waitFor();
    await goalItem('Meals on plan').getByRole('link', { name: 'Update Meals on plan from daily log' }).click();
    await page.getByText('Meals and notes', { exact: true }).click();
    await page.getByLabel('Healthy meals rating', { exact: true }).selectOption('4');
    await page.getByLabel('Food notes (optional)', { exact: true }).fill('Lunch was planned ahead.');
    const mood = page.getByLabel('Mood', { exact: true });
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok((await mood.boundingBox()).y < (await sleep.boundingBox()).y, 'Mood belongs above the measurement grid');
      await noOverflow();
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await mood.selectOption({ label: '😌 Calm' });
    await sleep.fill('5.28');
    assert.ok(await sleep.evaluate(input => input.checkValidity()));
    await page.getByLabel('Water intake (L)').fill('1.5');
    const movement = page.getByText('Movement', { exact: true });
    await movement.click();
    await page.getByLabel('Steps for the day').fill('0');
    await page.getByLabel('Move (active calories)', { exact: true }).fill('320');
    await page.getByLabel('Exercise minutes', { exact: true }).fill('42');
    await page.getByLabel('Stand hours', { exact: true }).fill('10');
    await page.getByRole('checkbox', { name: 'Gym', exact: true }).check();
    await page.getByRole('checkbox', { name: 'Walk', exact: true }).check();
    await page.getByLabel('Gym minutes').fill('45');
    await page.getByLabel('Walking minutes').fill('29');
    await page.getByText('Vitals and wellbeing', { exact: true }).click();
    await noOverflow();
    await page.getByLabel('Weight', { exact: true }).fill('72');
    await page.getByLabel('Weight', { exact: true }).fill('1000');
    await page.getByText('Vitals and wellbeing', { exact: true }).click();
    const saveCheckIn = page.getByRole('button', { name: 'Save check-in', exact: true });
    await saveCheckIn.click();
    await page.getByLabel('Weight', { exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByLabel('Weight', { exact: true }).fill('72');
    await saveCheckIn.click();
    await page.getByText('Health log saved.', { exact: true }).waitFor();
    const checkIn = page.getByRole('region', { name: 'Today’s check-in' });
    const moodSummary = checkIn.locator('.health-mood-summary');
    await moodSummary.getByText('Calm', { exact: true }).waitFor();
    await checkIn.getByText('5.28 h', { exact: true }).waitFor();
    assert.equal(await checkIn.getByText('320 kcal', { exact: true }).isVisible(), false);
    await checkIn.getByText('More recorded details', { exact: true }).click();
    for (const reading of ['320 kcal', '42 min', '10 h']) await checkIn.getByText(reading, { exact: true }).waitFor();
    await checkIn.getByText('72 (unit not stored)', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await goalItem('Daily water intake').getByText('1.5 / 2 L').waitFor();
    await goalItem('Daily steps').getByText('0 / 8000 steps').waitFor();
    await goalItem('Gym routine').getByText('1 / 4 days').waitFor();
    await goalItem('Daily walk').getByText('0 / 1 days').waitFor();
    await goalItem('Meals on plan').getByText('1 / 3 days').waitFor();
    await page.reload();
    await goalItem('Daily water intake').getByText('1.5 / 2 L').waitFor();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByRole('button', { name: 'Update today’s log' }).click();
    assert.equal(await sleep.inputValue(), '5.28');
    assert.equal(await mood.inputValue(), '😌');
    await sleep.fill('5.3');
    assert.ok(await sleep.evaluate(input => input.checkValidity()));
    assert.equal(await page.getByLabel('Water intake (L)').inputValue(), '1.5');
    assert.equal(await page.getByLabel('Steps for the day').inputValue(), '0');
    assert.equal(await page.getByLabel('Move (active calories)', { exact: true }).inputValue(), '320');
    assert.equal(await page.getByLabel('Exercise minutes', { exact: true }).inputValue(), '42');
    assert.equal(await page.getByLabel('Stand hours', { exact: true }).inputValue(), '10');
    assert.ok(await page.getByRole('checkbox', { name: 'Gym', exact: true }).isChecked());
    assert.equal(await page.getByLabel('Gym minutes').inputValue(), '45');
    assert.equal(await page.getByLabel('Walking minutes').inputValue(), '29');
    assert.equal(await page.getByLabel('Healthy meals rating', { exact: true }).inputValue(), '4');
    await page.getByLabel('Walking minutes').fill('30');
    await page.getByLabel('Water intake (L)').fill('2');
    await page.getByLabel('Steps for the day').fill('6500');
    await saveCheckIn.click();
    await page.getByText('Health log saved.', { exact: true }).waitFor();
    await checkIn.getByText('5.3 h', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Insights', exact: true }).click();
    for (const [metricValue, title, reading] of [
      ['active_energy_kcal', 'Move (active energy)', '320 kcal'],
      ['exercise_minutes', 'Exercise minutes', '42 min'],
      ['stand_hours', 'Stand hours', '10 h'],
    ]) {
      await page.getByLabel('Metric', { exact: true }).selectOption(metricValue);
      await page.getByRole('region', { name: title, exact: true }).getByText(reading, { exact: true }).first().waitFor();
    }
    await page.getByLabel('Metric', { exact: true }).selectOption('steps');
    const stepsInsights = page.getByRole('region', { name: 'Steps', exact: true });
    await stepsInsights.getByText('6,500 steps', { exact: true }).first().waitFor();
    await page.getByText('Daily breakdown', { exact: true }).click();
    const stepsBreakdown = page.getByRole('table', { name: 'Daily metric breakdown' });
    await stepsBreakdown.getByRole('row', { name: /Dec 20/ }).getByText('Not logged', { exact: true }).waitFor();
    await page.getByLabel('Metric', { exact: true }).selectOption('gym');
    await page.getByLabel('Calendar period', { exact: true }).selectOption('weekly');
    const insightGoals = page.getByRole('region', { name: 'Goal progress', exact: true });
    await insightGoals.getByText(/Gym routine: 1 of 4 days/).waitFor();
    await page.getByLabel('Metric', { exact: true }).selectOption('walked');
    await page.getByLabel('Calendar period', { exact: true }).selectOption('daily');
    await insightGoals.getByText(/Daily walk: 1 of 1 days · At least 30 min per day · Target reached/).waitFor();
    await page.getByLabel('Metric', { exact: true }).selectOption('healthy_meals_rating');
    await page.getByLabel('Calendar period', { exact: true }).selectOption('');
    await insightGoals.getByText(/Meals on plan: 1 of 3 days · At least 4\/5 per day/).waitFor();
    const mealsBreakdown = page.getByRole('table', { name: 'Daily metric breakdown' });
    if (!await mealsBreakdown.isVisible()) await page.getByText('Daily breakdown', { exact: true }).click();
    await mealsBreakdown.getByRole('row', { name: /Dec 20/ }).getByText('Not rated', { exact: true }).waitFor();
    await mealsBreakdown.getByText('Counts toward goal', { exact: true }).waitFor();
    await page.getByLabel('Calendar period', { exact: true }).selectOption('weekly');
    await page.getByLabel('Metric', { exact: true }).selectOption('weight');
    await page.getByRole('region', { name: 'Weight', exact: true }).getByText('72', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await goalItem('Daily water intake').getByText('Target met', { exact: true }).waitFor();
    await goalItem('Daily water intake').getByRole('progressbar', { name: 'Progress for Daily water intake' }).waitFor();
    await addWater('weekly', '14');
    await addWater('yearly', '730');
    await noOverflow();
    const goalAction = async (name, action) => {
      await goalItem(name).getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
      await page.getByRole('dialog', { name: `Actions for ${name}` }).getByRole('button', { name: `${action} ${name}`, exact: true }).click();
    };
    await goalAction('Weekly water intake', 'Edit');
    await goals.getByLabel('Target (L)').fill('15');
    await goals.getByRole('button', { name: 'Save goal', exact: true }).click();
    await goalItem('Weekly water intake').getByText('2 / 15 L').waitFor();
    await goalAction('Daily water intake', 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete goal' }).click();
    await goalItem('Daily water intake').waitFor({ state: 'detached' });
    await page.reload();
    await goalItem('Weekly water intake').getByText('2 / 15 L').waitFor();
    await goalItem('Yearly water intake').getByText('2 / 730 L').waitFor();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByText('2 L', { exact: true }).waitFor();
    assert.equal(todayWater.water_liters, 2);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await logLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await page.getByRole('button', { name: /View log for Monday, December 21/ }).click();
    const waterHistory = page.getByRole('dialog', { name: /Monday, December 21/ });
    await waterHistory.getByText('2 L', { exact: true }).waitFor();
    await waterHistory.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const csvDownloaded = page.waitForEvent('download');
    await healthExport.getByRole('button', { name: /CSV/ }).click();
    const csv = await readFile(await (await csvDownloaded).path(), 'utf8');
    const [healthHeaders, ...healthRows] = csv.trim().split(/\r?\n/);
    const headers = healthHeaders.split(',').map(header => header.replaceAll('"', ''));
    const savedRow = healthRows.find(row => row.includes('2026-12-21')).split(',').map(field => field.replaceAll('"', ''));
    for (const [field, value] of [['Water (L)', '2'], ['Steps', '6500'], ['Walk', 'Yes'], ['Gym', 'Yes'], ['Healthy Meals Rating (1–5)', '4']]) {
      assert.equal(savedRow[headers.indexOf(field)], value, field);
    }
    const pdfDownloaded = page.waitForEvent('download');
    await healthExport.getByRole('button', { name: /PDF/ }).click();
    assert.match((await pdfDownloaded).suggestedFilename(), /\.pdf$/);
    await healthExport.getByRole('button', { name: 'Close', exact: true }).click();
    const viewWaterLog = page.getByRole('button', { name: /^View log for Monday, December 21/ });
    await viewWaterLog.click();
    await waterHistory.getByRole('button', { name: 'Delete log', exact: true }).click();
    const confirmDeleteLog = page.getByRole('alertdialog', { name: /^Delete log for Monday, December 21/ });
    await confirmDeleteLog.getByRole('button', { name: 'Cancel' }).click();
    await viewWaterLog.and(page.locator(':focus')).waitFor();
    await viewWaterLog.click();
    await waterHistory.getByRole('button', { name: 'Delete log', exact: true }).click();
    await confirmDeleteLog.getByRole('button', { name: 'Delete log', exact: true }).click();
    await page.getByText('Health log deleted.', { exact: true }).waitFor();
    await viewWaterLog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Log Monday, December 21', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await goalItem('Meals on plan').getByText('0 / 3 days').waitFor();

    await open('personal?section=learning');
    const writeAnother = page.getByRole('button', { name: 'Write another', exact: true });
    await writeAnother.press('Enter');
    const reflection = page.getByRole('textbox', { name: 'Learning themes', exact: true });
    await reflection.and(page.locator(':focus')).waitFor();
    assert.equal(await reflection.inputValue(), '');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await writeAnother.and(page.locator(':focus')).waitFor();
    await writeAnother.click();
    await reflection.fill('Remember this reflection');
    await confirm(() => page.keyboard.press('Escape'), false, /unsaved reflections/);
    assert.equal(await reflection.inputValue(), 'Remember this reflection');
    const saveReflection = page.getByRole('button', { name: 'Save reflection' });
    failSave = true;
    await saveReflection.click();
    await page.getByText(/Not saved. Your draft/).waitFor();
    assert.equal(await reflection.inputValue(), 'Remember this reflection');
    failSave = false;
    await saveReflection.click();
    await page.getByText('New reflection saved. Earlier entries were kept.').waitFor();
    await page.reload();
    await page.getByText('Remember this reflection', { exact: true }).waitFor();
    assert.equal(await page.getByText('An earlier theme', { exact: true }).count(), 0);
    const reflectionPeriod = page.getByRole('combobox', { name: 'View entries' });
    await reflectionPeriod.selectOption('all');
    await page.getByText('An earlier theme', { exact: true }).waitFor();
    assert.equal(await writeAnother.count(), 0);
    for (const filter of ['weekly', 'monthly', 'quarterly', 'yearly']) {
      await reflectionPeriod.selectOption(filter);
      await page.getByLabel('Choose a date in the period').fill('2026-09-15');
      await page.getByText('An earlier theme', { exact: true }).waitFor();
      assert.equal(await page.getByText('Remember this reflection', { exact: true }).count(), filter === 'yearly' ? 1 : 0);
      assert.equal(await page.getByText('Keep this book', { exact: true }).count(), 0);
    }
    await reflectionPeriod.selectOption('current');
    const learningReader = page.getByRole('dialog', { name: 'Learning themes reflection' });
    await page.getByRole('button', { name: 'Read reflection: Learning themes' }).click();
    await learningReader.getByRole('button', { name: 'Edit reflection' }).click();
    assert.equal(await reflection.inputValue(), 'Remember this reflection');
    await reflection.fill('Updated reflection');
    Object.assign(currentGrowth(), { body: 'Edited elsewhere', version: 'remote-1' });
    await saveReflection.click();
    await page.getByText(/This reflection changed in another tab/).waitFor();
    assert.equal(await reflection.inputValue(), 'Updated reflection');
    await page.getByRole('button', { name: 'Review latest saved version' }).click();
    await page.getByText(/Latest saved version:.*Edited elsewhere/).waitFor();
    assert.equal(currentGrowth().body, 'Edited elsewhere');
    await page.getByRole('button', { name: 'Keep editing my draft' }).click();
    assert.equal(await reflection.inputValue(), 'Updated reflection');
    await saveReflection.click();
    await page.getByText('Reflection updated.').waitFor();
    assert.equal(currentGrowth().body, 'Updated reflection');
    assert.equal(await learningReader.locator('time').first().getAttribute('datetime'), '2026-12-21T10:00:00.000Z');
    await learningReader.getByRole('button', { name: 'Edit reflection' }).click();
    await reflection.fill('Draft to review before discarding');
    Object.assign(currentGrowth(), { body: 'First remote version', version: 'remote-2' });
    await saveReflection.click();
    await page.getByRole('button', { name: 'Review latest saved version' }).click();
    await page.getByText(/Latest saved version:.*First remote version/).waitFor();
    const discardDraft = page.getByRole('button', { name: 'Discard my draft' });
    await confirm(() => discardDraft.click(), false, /unsaved reflections/);
    Object.assign(currentGrowth(), { body: 'Updated reflection', version: 'remote-3' });
    await page.getByRole('button', { name: 'Review latest saved version' }).click();
    await page.getByText(/Latest saved version:.*Updated reflection/).waitFor();
    assert.equal(await reflection.inputValue(), 'Draft to review before discarding');
    await confirm(() => discardDraft.click(), true, /unsaved reflections/);
    await reflection.waitFor({ state: 'hidden' });
    await learningReader.getByText('Updated reflection', { exact: true }).waitFor();
    const remove = learningReader.getByRole('button', { name: 'Delete reflection' });
    const removeReflection = page.getByRole('dialog', { name: 'Delete this reflection?' });
    await remove.click();
    await removeReflection.getByRole('button', { name: 'Keep reflection' }).click();
    assert.equal(currentGrowth().body, 'Updated reflection');
    await remove.click();
    await removeReflection.getByRole('button', { name: 'Delete reflection' }).click();
    await page.getByText('Reflection deleted.').waitFor();
    assert.deepEqual(growth.map(entry => entry.body), ['Keep this book', 'An earlier theme']);

    await page.setViewportSize({ width: 1280, height: 844 });
    await open('christian-life');
    await page.getByRole('link', { name: 'Personal growth', exact: true }).click();
    await page.getByRole('button', { name: 'Write new: Character formation notes' }).click();
    await page.getByRole('textbox', { name: 'Character formation notes' }).fill('A draft for Personal Growth only');
    await confirm(() => page.evaluate(() => history.back()), true, /unsaved reflections/);
    await page.getByRole('heading', { name: 'Christian life', exact: true }).waitFor();
    const writeUpward = page.getByRole('button', { name: 'Write new: Upward' });
    await writeUpward.click();
    const upward = page.getByRole('textbox', { name: 'Upward' });
    assert.equal(await upward.inputValue(), '');
    await upward.fill('A reflection for Christian Life only');
    await confirm(() => page.keyboard.press('Escape'), false, /unsaved reflections/);
    assert.equal(await upward.inputValue(), 'A reflection for Christian Life only');
    await saveReflection.click();
    const upwardReader = page.getByRole('dialog', { name: 'Upward reflection' });
    await upwardReader.getByText('A reflection for Christian Life only').waitFor();
    assert.equal(faith.find(entry => entry.field === 'upward').body, 'A reflection for Christian Life only');
    await upwardReader.getByRole('button', { name: 'Delete reflection' }).click();
    const deleteUpward = page.getByRole('dialog', { name: 'Delete this reflection?' });
    await deleteUpward.getByRole('button', { name: 'Keep reflection' }).click();
    assert.equal(faith.find(entry => entry.field === 'upward').body, 'A reflection for Christian Life only');
    await upwardReader.getByRole('button', { name: 'Delete reflection' }).click();
    await deleteUpward.getByRole('button', { name: 'Delete reflection' }).click();
    await writeUpward.and(page.locator(':focus')).waitFor();
    assert.deepEqual(faith.map(entry => entry.body), ['Keep this anchor']);
    await writeUpward.click();
    await upward.fill('A draft for Christian Life only');
    await confirm(() => page.evaluate(() => history.forward()), true, /unsaved reflections/);
    await page.getByRole('heading', { name: 'Personal growth', exact: true }).waitFor();
    await page.getByRole('navigation', { name: 'Growth sections' }).getByRole('link', { name: 'Reflections', exact: true }).click();
    await page.getByRole('button', { name: 'Write new: Character formation notes' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Character formation notes' }).inputValue(), '');
    await page.getByRole('textbox', { name: 'Character formation notes' }).fill('A saved note for this section');
    await saveReflection.click();
    const characterReader = page.getByRole('dialog', { name: 'Character formation notes reflection' });
    await characterReader.getByText('A saved note for this section').waitFor();
    await characterReader.getByRole('button', { name: 'Close reflection' }).click();
    await page.getByRole('button', { name: 'Read reflection: Character formation notes' }).and(page.locator(':focus')).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('section'), 'reflections');
    await page.setViewportSize({ width: 390, height: 844 });

    await open('quarterly-audit?pillar=identity');
    const gap = page.getByRole('textbox', { name: 'Gap', exact: true });
    await gap.fill('Keep this quarterly draft');
    const pillars = page.getByRole('combobox', { name: 'Current pillar' });
    await pillars.selectOption('employment');
    assert.equal(await gap.inputValue(), '');
    await pillars.selectOption('identity');
    assert.equal(await gap.inputValue(), 'Keep this quarterly draft');
    await confirm(() => page.getByRole('group', { name: 'Audit period' }).getByLabel('Year', { exact: true }).selectOption('2025'), false, /unsaved quarterly/);
    await gap.fill('');
    await page.getByRole('group', { name: 'Audit period' }).getByLabel('Year', { exact: true }).selectOption('2025');
    await page.waitForURL(url => url.searchParams.get('year') === '2025');

    await open('planner/habits');
    await page.getByRole('heading', { name: 'Habits', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Export habits', exact: true }).click();
    const [habitsPdf] = await Promise.all([
      page.waitForEvent('download'), page.getByTitle('Export to PDF').click(),
    ]);
    assert.equal(habitsPdf.suggestedFilename(), 'habits-export.pdf');
    assert.equal((await readFile(await habitsPdf.path())).subarray(0, 5).toString(), '%PDF-');
    await open('planner/habits?view=check-ins');
    await page.getByRole('heading', { name: 'Habit check-ins', exact: true }).waitFor();
    await historyYear.waitFor();
    const calendar = page.getByRole('region', { name: 'Habit calendar dates' });
    const picker = page.getByLabel('Habit', { exact: true });
    const legend = page.getByRole('list', { name: 'Calendar status legend' });
    const legendHelp = page.getByRole('button', { name: 'About calendar statuses' });
    await legend.waitFor();
    assert.deepEqual(await legend.getByRole('listitem').allTextContents(), ['✓Done', '✕Missed', '◐Partial', 'SSkipped', 'Not logged', 'Not scheduled']);
    assert.equal(await picker.inputValue(), 'habit');
    assert.equal(await calendar.getByRole('button', { name: /^Review goals/ }).count(), 0);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await legend.isVisible());
      assert.deepEqual(await calendar.locator('.habit-calendar-weekday').allTextContents(), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
      const firstWeek = await calendar.getByRole('button').evaluateAll(elements => elements.slice(0, 7).map(element => {
        const { left, right, width, height } = element.getBoundingClientRect();
        return { left, right, width, height };
      }));
      assert.equal(firstWeek.length, 7);
      assert.ok(firstWeek.every(day => day.left >= 0 && day.right <= width && day.width >= 44 && day.height >= 44));
      assert.equal(await calendar.evaluate(region => region.scrollWidth > region.clientWidth), false);
      await noOverflow();
    }
    await legendHelp.tap();
    await page.getByRole('tooltip').getByText(/Dashed dates and dots have no scheduled check-in/).waitFor();
    await noOverflow();
    await legendHelp.press('Escape');
    await page.getByRole('tooltip').waitFor({ state: 'hidden' });
    await legendHelp.tap();
    await page.getByRole('tooltip').waitFor();
    await legendHelp.tap();
    await page.getByRole('tooltip').waitFor({ state: 'hidden' });
    const habit = page.getByRole('button', { name: 'Walk outside, December 21, 2026: Not logged' });
    await habit.focus();
    await page.keyboard.press('Enter');
    const habitDialog = page.getByRole('dialog', { name: 'Log habit status' });
    await habitDialog.waitFor();
    const sheet = await habitDialog.boundingBox();
    assert.ok(sheet && sheet.y + sheet.height >= 843 && sheet.width === 390, JSON.stringify(sheet));
    await page.keyboard.press('Tab');
    assert.ok(await habitDialog.evaluate(element => element.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await habitDialog.waitFor({ state: 'hidden' });
    assert.ok(await habit.evaluate(element => element === document.activeElement));
    await habit.scrollIntoViewIfNeeded();
    const scrollBeforeCheckIn = await page.evaluate(() => scrollY);
    await habit.tap();
    await habitDialog.getByRole('button', { name: 'Close', exact: true }).tap();
    await habitDialog.waitFor({ state: 'hidden' });
    assert.ok(await habit.evaluate(element => element === document.activeElement));
    assert.equal(await page.evaluate(() => scrollY), scrollBeforeCheckIn);
    assert.equal(habitLogs.length, 0, 'Closing a check-in without choosing a status must not save');
    await picker.selectOption('review');
    assert.equal(await calendar.getByRole('button', { name: /^Walk outside/ }).count(), 0);
    assert.equal(await calendar.getByRole('button', { name: /^Review goals/ }).count(), 0);
    await page.getByRole('button', { name: 'Next month' }).click();
    const quarterly = calendar.getByRole('button', { name: /^Review goals/ });
    await quarterly.waitFor();
    assert.equal(await quarterly.count(), 1);
    await calendar.getByRole('button', { name: 'Review goals, January 1, 2027: Not logged' }).tap();
    await habitDialog.getByText('Review goals · Jan 1, 2027').waitFor();
    await habitDialog.getByRole('button', { name: 'Yes', exact: true }).click();
    await calendar.getByRole('button', { name: 'Review goals, January 1, 2027: Yes' }).waitFor();
    assert.deepEqual(habitLogs, [{ date: '2027-01-01', status: 'completed' }]);
    await page.setViewportSize({ width: 1280, height: 844 });
    await picker.selectOption('');
    await calendar.getByRole('button', { name: 'Walk outside, January 2, 2027: Not logged' }).waitFor();
    await calendar.getByRole('button', { name: 'Review goals, January 1, 2027: Yes' }).waitFor();
    assert.equal(await quarterly.count(), 1);
    await page.setViewportSize({ width: 320, height: 844 });
    await noOverflow();

    await open('documents');
    await page.getByRole('button', { name: 'Records', exact: true }).click();
    const folderFilter = page.getByLabel('Search documents', { exact: true });
    await folderFilter.fill('Local');
    await page.getByRole('button', { name: 'Local note', exact: true }).waitFor();
    await page.getByLabel('Search scope').selectOption('all');
    await folderFilter.fill('Outside');
    await page.getByRole('button', { name: 'Outside folder PDF', exact: true }).click();
    await page.getByRole('link', { name: 'Open preview (new tab)' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await folderFilter.inputValue(), 'Outside');
    await page.locator('.document-card:focus[aria-current=true]').waitFor();
    await noOverflow();

    await open('identity');
    profile = { ...profile, coreValues: [{ value: 'Patience', description: 'Listen first' }, { value: 'Courage' }] };
    await page.reload();
    const identity = page.getByRole('region', { name: 'Identity statement' });
    const tabs = page.getByRole('tablist', { name: 'Core identity sections' });
    const period = page.getByRole('combobox', { name: 'Period', exact: true });
    const identityButton = name => page.getByRole('button', { name, exact: true });
    const currentIdentity = identityButton('Current identity');
    const datedIdentity = identityButton('Dated records');
    await currentIdentity.and(page.locator('[aria-current=page]')).waitFor();
    assert.equal(await period.count(), 0);
    assert.deepEqual(await tabs.getByRole('tab').allTextContents(),
      ['Identity statement', 'Core values', 'Life pillars', 'Rules & principles', 'Strengths', 'Growth areas']);
    for (const [width, columns] of [[320, 2], [390, 2], [700, 3], [1280, 6]]) {
      await page.setViewportSize({ width, height: 844 });
      const boxes = await tabs.getByRole('tab').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      for (const [index, box] of boxes.entries()) {
        const rowStart = boxes[index - index % columns];
        const firstRowCell = boxes[index % columns];
        assert.ok(box.height >= 44 && Math.abs(box.width - boxes[0].width) < 1,
          `Identity tab ${index + 1} at ${width}px should be equally wide and at least 44px tall; got ${box.width} × ${box.height}`);
        assert.equal(box.top, rowStart.top, `Identity tabs should form complete ${columns}-column rows at ${width}px`);
        assert.equal(box.left, firstRowCell.left, 'Identity tabs should align across rows');
        if (index % columns) {
          const gap = box.left - boxes[index - 1].right;
          assert.ok(gap > 0 && gap <= 8, `Identity tab gap should be compact at ${width}px; got ${gap}px`);
        } else if (index) {
          assert.ok(box.top > boxes[index - 1].bottom, 'Identity tabs should wrap between complete rows');
        }
      }
      await noOverflow();
    }
    await datedIdentity.click();
    assert.deepEqual(await period.getByRole('option').allTextContents(), ['Weekly', 'Monthly', 'Quarterly', 'Yearly']);
    await currentIdentity.click();
    const selectView = async label => {
      if (label === 'Current') await currentIdentity.click();
      else {
        if (!await period.count()) await datedIdentity.click();
        await period.selectOption({ label });
      }
    };
    const selectSection = name => tabs.getByRole('tab', { name, exact: true }).click();
    const values = page.getByRole('region', { name: 'Core values' });
    await selectSection('Core values');
    const valueCards = values.getByRole('listitem').filter({ hasText: /Patience|Courage/ });
    const identityGrid = page.getByRole('group', { name: 'Record layout' }).getByRole('button', { name: 'Grid' });
    await identityGrid.click();
    await page.reload();
    await identityGrid.and(page.locator('[aria-pressed=true]')).waitFor();
    await selectSection('Core values');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await valueCards.last().waitFor();
      const [first, second] = await valueCards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      assert.ok(first && second);
      if (width === 1280) {
        assert.ok(first.y === second.y && first.right < second.left, 'Values should sit side by side on desktop');
      } else {
        assert.ok(first.bottom < second.top, `Values should stack at ${width}px`);
      }
      await noOverflow();
    }
    const valueCardWidth = (await valueCards.first().boundingBox()).width;
    await selectSection('Identity statement');
    const statementReader = page.getByRole('dialog', { name: 'Identity statement', exact: true });
    const statementEditor = page.getByRole('dialog', { name: /^(Edit|Add) statement$/ });
    const saveStatement = statementEditor.getByRole('button', { name: 'Save statement' });
    const statement = statementEditor.getByRole('textbox', { name: 'Statement', exact: true });
    const notes = statementEditor.getByRole('textbox', { name: 'Notes', exact: true });
    const revealEditorNotes = () => statementEditor.getByText('Statement notes (optional)', { exact: true }).click();
    const closeReader = reader => reader.getByRole('button', { name: 'Close', exact: true }).click();
    await identity.getByRole('button', { name: 'Add statement', exact: true }).click();
    await statement.and(page.locator(':focus')).waitFor();
    await statement.fill('Be present');
    await revealEditorNotes();
    await notes.fill('A private note for the current statement');
    await saveStatement.click();
    await statementReader.waitFor();
    assert.equal(await statementReader.getByText('A private note for the current statement', { exact: true }).isVisible(), false);
    await statementReader.getByText('Read statement notes', { exact: true }).click();
    await statementReader.getByText('A private note for the current statement', { exact: true }).waitFor();
    await closeReader(statementReader);
    const currentDetails = identity.getByRole('button', { name: 'Statement details' });
    assert.equal(await identity.getByText('A private note for the current statement', { exact: true }).count(), 0);
    await currentDetails.click();
    await page.keyboard.press('Escape');
    await currentDetails.and(page.locator(':focus')).waitFor();
    await identity.getByRole('button', { name: 'Edit statement' }).waitFor();
    const statementBox = await identity.getByRole('article').boundingBox();
    assert.ok(statementBox && Math.abs(statementBox.width - valueCardWidth) < 1,
      'A single Current statement should use the same grid width as a Core values card');
    await page.setViewportSize({ width: 320, height: 844 });
    await selectView('Weekly');
    assert.equal(await identity.getByText('Be present', { exact: true }).count(), 0);
    const week = identity.getByLabel('Choose a day in the week');
    await week.fill('2027-01-02');
    await identity.getByText('Week starts Monday, Dec 28, 2026').waitFor();
    await identity.getByRole('button', { name: 'Add statement', exact: true }).click();
    await statement.fill('Show up for others');
    await revealEditorNotes();
    await notes.fill('An example dated note');
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/profiles/identity-records')
        && response.request().method() === 'POST' && response.ok()),
      saveStatement.click(),
    ]);
    await statementReader.getByText('Show up for others', { exact: true }).waitFor();
    await statementReader.getByText('Read statement notes', { exact: true }).click();
    await statementReader.getByText('An example dated note').waitFor();
    await closeReader(statementReader);
    assert.equal(identityRecords[0].starts_on, '2026-12-28');
    await selectSection('Core values');
    assert.equal(await page.getByText('Show up for others', { exact: true }).count(), 0);
    await values.getByRole('button', { name: 'Add value' }).click();
    const valueEditor = page.getByRole('dialog', { name: /^(Edit|Add) value$/ });
    await valueEditor.getByRole('textbox', { name: 'Name', exact: true }).fill('Kindness');
    await valueEditor.getByRole('button', { name: 'Save value' }).click();
    await closeReader(page.getByRole('dialog', { name: 'Kindness', exact: true }));
    await values.getByText('Kindness', { exact: true }).waitFor();
    assert.equal(identityRecords.length, 1);
    assert.equal(identityRecords[0].snapshot.identity_statement, 'Show up for others');
    await values.getByRole('button', { name: 'Read details: Kindness', exact: true }).click();
    await identityButton('Edit').click();
    await valueEditor.getByRole('textbox', { name: 'Name', exact: true }).fill('Generosity');
    await valueEditor.getByRole('button', { name: 'Save value' }).click();
    await closeReader(page.getByRole('dialog', { name: 'Generosity', exact: true }));
    await values.getByText('Generosity', { exact: true }).waitFor();
    await selectSection('Identity statement');
    await selectView('Monthly');
    await identity.getByLabel('Month', { exact: true }).selectOption('2');
    await identity.getByLabel('Year', { exact: true }).fill('2025');
    await identity.getByText('No saved entries for February 2025.').waitFor();
    await selectView('Quarterly');
    assert.equal(await identity.getByLabel('Month', { exact: true }).count(), 0);
    await identity.getByLabel('Quarter', { exact: true }).selectOption('2');
    await identity.getByLabel('Year', { exact: true }).fill('2025');
    await identity.getByText('No saved entries for Q2 2025.').waitFor();
    await selectView('Yearly');
    await identity.getByLabel('Year', { exact: true }).fill('2027');
    await identity.getByText('No saved entries for 2027.').waitFor();
    await identity.getByRole('button', { name: 'Add statement', exact: true }).click();
    await statement.fill('  Serve consistently  ');
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/profiles/identity-records')
        && response.request().method() === 'POST' && response.ok()),
      saveStatement.click(),
    ]);
    await statementReader.getByText('Serve consistently', { exact: true }).waitFor();
    await closeReader(statementReader);
    assert.deepEqual(identityRecords.map(({ period, snapshot }) => [period, snapshot.identity_statement]),
      [['yearly', 'Serve consistently'], ['weekly', 'Show up for others']]);
    assert.equal(identityRecords[0].starts_on, '2027-01-01');
    assert.equal(profile.identityStatement, 'Be present');
    identityRecords.push({ id: 'older-year', period: 'yearly', starts_on: '2026-01-01',
      snapshot: { identity_statement: 'Make time to reflect' } });
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.reload();
    await selectView('Yearly');
    await identity.getByLabel('Year', { exact: true }).fill('2027');
    const yearlyCards = identity.getByRole('article');
    await yearlyCards.getByText('Serve consistently', { exact: true }).waitFor();
    const singleYearly = await yearlyCards.boundingBox();
    assert.ok(singleYearly && Math.abs(singleYearly.width - valueCardWidth) < 1,
      'A single dated statement should also use the Core Identity grid width');
    await identityButton('All dates').click();
    await yearlyCards.getByText('Make time to reflect', { exact: true }).waitFor();
    const [newer, older] = await yearlyCards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    assert.ok(newer.y < older.y && Math.abs(newer.width - singleYearly.width) < 1,
      'Dated history should group and sort newest first without stretching single cards');
    identityRecords.pop();
    await page.setViewportSize({ width: 320, height: 844 });
    await page.reload();
    await selectView('Weekly');
    await week.fill('2027-01-04');
    await identityButton('All dates').click();
    await identity.getByRole('heading', { name: 'Week of Dec 28, 2026' }).waitFor();
    await identity.getByText('Show up for others', { exact: true }).waitFor();
    await identity.getByRole('button', { name: 'Statement details' }).click();
    await statementReader.getByRole('button', { name: 'Edit statement' }).click();
    await revealEditorNotes();
    assert.equal(await notes.inputValue(), 'An example dated note');
    await statement.fill('Be present and listen');
    failSave = true;
    await saveStatement.click();
    await page.getByText('Could not save your identity changes.').waitFor();
    assert.equal(await statement.inputValue(), 'Be present and listen');
    failSave = false;
    await saveStatement.click();
    await statementReader.getByText('Be present and listen', { exact: true }).waitFor();
    await statementReader.getByRole('button', { name: 'Delete statement' }).click();
    await page.keyboard.press('Escape');
    await statementReader.getByText('Be present and listen', { exact: true }).waitFor();
    await statementReader.getByRole('button', { name: 'Delete statement' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete statement' }).click();
    await identity.getByText('No saved entries for any date.').waitFor();
    await selectSection('Core values');
    await values.getByRole('button', { name: 'Read details: Generosity', exact: true }).click();
    await page.getByRole('dialog', { name: 'Generosity', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete entry' }).click();
    await values.getByText('No saved entries for any date.').waitFor();
    await selectSection('Identity statement');
    await noOverflow();
    await selectView('Current');
    assert.equal(await identityButton('All dates').count(), 0);
    await identity.getByRole('button', { name: 'Edit statement' }).click();
    await statement.fill('Be curious');
    await saveStatement.click();
    await statementReader.getByText('Be curious', { exact: true }).waitFor();
    await statementReader.getByRole('button', { name: 'Delete statement' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete statement' }).click();
    await identity.getByText('No statement saved yet.').waitFor();
    assert.equal(identityRecords[0].snapshot.identity_statement, 'Serve consistently');
    await identity.getByRole('button', { name: 'Add statement', exact: true }).click();
    await page.getByRole('textbox', { name: 'Statement', exact: true }).fill('Private draft, never persisted');
    await page.clock.fastForward(6 * 60_000 + 1000);
    await page.waitForURL('**/login?**');
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('Private draft, never persisted')), false);
    console.log('Accessible editing verified: narrow budget, labeled errors, discard/retry, keyboard dialogs, document return, Identity dropdown and card layout, and session expiry.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
