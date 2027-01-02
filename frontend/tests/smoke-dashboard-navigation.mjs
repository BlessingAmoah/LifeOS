import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const [width, scale] of [[320, 1], [390, 1], [768, 1], [1280, 1], [640, 2]]) {
      const mobile = width <= 768;
      const email = `${'synthetic'.repeat(12)}@example.test`;
      const preferredName = 'Synthetic preferred name '.repeat(8).trim();
      const page = await browser.newPage({ viewport: { width, height: 844 / scale }, deviceScaleFactor: scale, hasTouch: mobile });
      page.setDefaultTimeout(5000);
      let profileReady;
      const profileGate = new Promise(resolve => { profileReady = resolve; });
      await page.route('**/api/**', async route => {
        if (new URL(route.request().url()).pathname === '/api/profiles') {
          await profileGate;
          await route.fulfill({ json: { preferred_name: preferredName } });
        } else {
          await route.fulfill({ json: [] });
        }
      });
      await page.addInitScript(email => {
        const id = localStorage.getItem('fixture-user') ?? 'fixture';
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id, email, is_verified: true },
            lastActivityAt: Date.now() },
          version: 0,
        }));
      }, email);
      await page.goto(`${origin}/dashboard/planner/tasks`);
      const sections = page.getByRole('navigation', { name: 'Dashboard sections' });
      const bottom = page.getByRole('navigation', { name: 'Mobile navigation' });
      const sheet = page.getByRole('dialog', { name: 'More sections' });
      const brand = page.getByRole('navigation', { name: 'Dashboard header' }).getByRole('link', { name: 'LifeOS', exact: true });
      assert.equal(await brand.getAttribute('href'), '/dashboard');
      assert.equal(await page.locator('.layout-body').getByRole('heading', { name: 'LifeOS', exact: true }).count(), 0);
      const sectionToggle = bottom.getByRole('button', { name: 'More', exact: true });
      const account = page.getByRole('button', { name: 'Account options' });
      const search = page.getByRole('button', { name: 'Global search' });
      const profile = page.locator('#navbar-account-options').getByRole('link', { name: 'Settings', exact: true });
      await search.click();
      await page.getByRole('dialog', { name: /Global search/ }).waitFor();
      await page.keyboard.press('Escape');
      await search.and(page.locator(':focus')).waitFor();
      if (!mobile) {
        await search.getByText('Search LifeOS', { exact: true }).waitFor();
        await page.keyboard.press('Control+k');
        await page.getByRole('dialog', { name: 'Global search' }).getByRole('textbox', { name: 'Search LifeOS' }).and(page.locator(':focus')).waitFor();
        await page.keyboard.press('Escape');
      }
      if (mobile) {
        await account.click();
        await page.getByText(`Welcome back, ${email}`, { exact: true }).filter({ visible: true }).waitFor();
        await page.keyboard.press('Escape');
        assert.ok(await account.evaluate(element => element === document.activeElement));
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        for (const control of await bottom.locator('a, button').all()) {
          const bounds = await control.boundingBox();
          assert.ok(bounds.width >= 44 && bounds.height >= 44 && bounds.y + bounds.height <= 844 / scale + 1);
        }
        await sectionToggle.tap();
        await sheet.getByRole('link', { name: 'Documents' }).waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await sectionToggle.getAttribute('aria-expanded'), 'false');
        assert.ok(await sectionToggle.evaluate(element => element === document.activeElement));
        await sectionToggle.press('Enter');
        await sheet.getByText('Current: Planner · Tasks', { exact: true }).waitFor();
        for (const name of ['Health', 'Employment', 'Documents', 'Immigration', 'Identity', 'Christian life', 'Personal growth', 'Grace Log', 'Quarterly audit', 'Settings']) {
          const link = sheet.getByRole('link', { name, exact: true });
          const box = await link.boundingBox();
          assert.ok(await link.getAttribute('href') && box.height >= 44 && box.width >= 44);
        }
        await sheet.getByRole('button', { name: 'Close', exact: true }).click();
        if (width === 390) {
          await sectionToggle.click();
          const sectionSearch = sheet.getByRole('searchbox', { name: 'Search sections and views' });
          await sectionSearch.fill('planner calendar');
          const result = sheet.getByRole('link', { name: /^Planner calendar/ });
          await result.click();
          await page.waitForURL('**/dashboard/planner/calendar');
          await sheet.waitFor({ state: 'hidden' });
          await sectionToggle.click();
          await sheet.getByRole('link', { name: 'Health', exact: true }).click();
          await page.waitForURL('**/dashboard/health');
          await sectionToggle.click();
          await sheet.getByText('Current: Health', { exact: true }).waitFor();
          assert.equal(await sheet.getByRole('link', { name: 'Health', exact: true }).getAttribute('aria-current'), 'page');
          await sheet.getByRole('button', { name: 'Close', exact: true }).click();
        }
      }
      await (mobile ? bottom : sections).getByRole('link', { name: 'Planner', exact: true }).click();
      const activePlanner = (mobile ? bottom : sections).getByRole('link', { name: 'Planner', exact: true });
      await activePlanner.locator('svg[aria-hidden="true"]').waitFor();
      assert.ok(await activePlanner.locator('.nav-label, span:not([aria-hidden])').last().evaluate(node =>
        getComputedStyle(node).textDecorationLine.includes('underline')));
      if (mobile) assert.equal(await sectionToggle.getAttribute('aria-expanded'), 'false');
      else {
        const find = sections.getByRole('button', { name: 'Find a section' });
        await find.press('Enter');
        const finder = page.getByRole('dialog', { name: 'Find a section' });
        const field = finder.getByRole('searchbox', { name: 'Search sections and views' });
        await field.and(page.locator(':focus')).waitFor();
        await field.fill('unknown synthetic section');
        await finder.getByText('No matching sections or views.').waitFor();
        await field.fill('finance manual review');
        assert.equal(await finder.getByRole('link', { name: /^Manual review/ }).getAttribute('href'), '/dashboard/finance?view=review');
        await field.press('Escape');
        await find.and(page.locator(':focus')).waitFor();
        assert.deepEqual(await sections.getByRole('link').allTextContents().then(labels => labels.map(label => label.replace(/^[^\p{L}]+/u, ''))),
          ['Dashboard', 'Planner', 'Journal', 'Health', 'Finance', 'Employment', 'Documents', 'Immigration', 'Identity', 'Christian life', 'Personal growth', 'Settings']);
        for (const [group, count] of [['Daily', 3], ['Management', 4], ['Growth', 3]]) {
          assert.equal(await sections.getByRole('group', { name: group, exact: true }).getByRole('link').count(), count);
        }
        const planner = sections.getByRole('link', { name: 'Planner', exact: true });
        await page.getByRole('navigation', { name: 'Planner views' }).getByRole('link', { name: 'Tasks', exact: true }).click();
        await page.getByRole('group', { name: 'Show tasks' }).getByRole('button', { name: 'Unscheduled', exact: true }).click();
        await page.waitForURL('**/dashboard/planner/tasks?view=unscheduled');
        assert.equal(await planner.getAttribute('aria-current'), 'page');
        const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
        const expandedWidth = (await sections.boundingBox()).width;
        await collapse.press('Enter');
        const expand = page.getByRole('button', { name: 'Expand sidebar' });
        assert.equal(await expand.getAttribute('aria-expanded'), 'false');
        assert.ok((await sections.boundingBox()).width < expandedWidth);
        await expand.press('Tab');
        const focused = sections.getByRole('link', { name: 'Dashboard', exact: true }).and(page.locator(':focus-visible'));
        await focused.waitFor();
        assert.ok(await focused.evaluate(node => getComputedStyle(node).outlineStyle !== 'none'));
        await page.locator('.sidebar-section-label').getByText('Dashboard', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await page.locator('.sidebar-section-label').waitFor({ state: 'hidden' });
        await page.setViewportSize({ width, height: 380 });
        const last = sections.getByRole('link', { name: 'Personal growth', exact: true });
        await last.focus();
        await page.locator('.sidebar-section-label').getByText('Personal growth', { exact: true }).waitFor();
        const [sidebar, link] = await Promise.all([page.locator('.sidebar').boundingBox(), last.boundingBox()]);
        assert.ok(link.y >= sidebar.y && link.y + link.height <= 380 && link.height >= 44,
          'Keyboard focus should scroll the last destination into a short viewport');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.setViewportSize({ width, height: 844 });
        await expand.press('Enter');
        assert.equal(await collapse.getAttribute('aria-expanded'), 'true');
        const favorites = sections.getByRole('group', { name: 'Favorites', exact: true });
        const manage = favorites.getByText('Manage favorites', { exact: true });
        await manage.press('Enter');
        const choice = favorites.getByRole('combobox', { name: 'Section to pin' });
        const pin = favorites.getByRole('button', { name: 'Pin favorite', exact: true });
        for (const path of ['finance', 'planner']) {
          await choice.selectOption(path);
          await pin.press('Enter');
          await manage.and(page.locator(':focus')).waitFor();
        }
        const movePlanner = favorites.getByRole('button', { name: 'Move Planner up' });
        await movePlanner.press('Enter');
        await movePlanner.and(page.locator(':focus')).waitFor();
        assert.equal(await movePlanner.getAttribute('aria-disabled'), 'true');
        const movePlannerDown = favorites.getByRole('button', { name: 'Move Planner down' });
        await movePlannerDown.press('Enter');
        await movePlannerDown.and(page.locator(':focus')).waitFor();
        await movePlanner.press('Enter');
        assert.deepEqual(await favorites.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('href'))),
          ['/dashboard/planner', '/dashboard/finance']);
        assert.equal(await sections.getByRole('group', { name: 'Management' }).getByRole('link', { name: 'Finance' }).count(), 1);
        assert.equal(await sections.locator('[aria-current="page"]').count(), 1);
        await collapse.press('Enter');
        await page.reload();
        await expand.waitFor();
        await favorites.getByRole('link', { name: 'Planner', exact: true }).waitFor();
        await favorites.getByRole('link', { name: 'Finance', exact: true }).click();
        await page.waitForURL('**/dashboard/finance');
        await page.evaluate(() => localStorage.setItem('fixture-user', 'another-account'));
        await page.goto(`${origin}/dashboard/planner/tasks`);
        await collapse.waitFor();
        assert.equal(await favorites.getByRole('link').count(), 0);
        await page.evaluate(() => localStorage.removeItem('fixture-user'));
        await page.reload();
        await expand.waitFor();
        assert.deepEqual(await favorites.getByRole('link').evaluateAll(links => links.map(link => link.getAttribute('aria-label'))),
          ['Planner', 'Finance']);
        await expand.press('Enter');
        await manage.press('Enter');
        await favorites.getByRole('button', { name: 'Unpin Planner' }).press('Enter');
        await manage.and(page.locator(':focus')).waitFor();
        assert.equal(await favorites.getByRole('link', { name: 'Planner' }).count(), 0);
        assert.equal(await sections.getByRole('group', { name: 'Daily' }).getByRole('link', { name: 'Planner' }).count(), 1);
      }
      profileReady();
      if (!mobile) {
        await account.getByText('Welcome back', { exact: true }).waitFor();
        await account.getByText(preferredName, { exact: true }).waitFor();
      }
      await account.click();
      await page.getByText(`Welcome back, ${preferredName}`, { exact: true }).filter({ visible: true }).waitFor();
      if (mobile) {
        await page.keyboard.press('Tab');
        assert.ok(await profile.evaluate(element => element === document.activeElement));
        await page.keyboard.press('Enter');
      } else {
        await profile.click();
      }
      await page.waitForURL('**/dashboard/profile');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await account.click();
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await page.waitForURL(url => url.pathname === '/login');
      await page.close();
    }
    for (const [width, useFallback] of [[320, false], [1280, true]]) {
      const page = await browser.newPage({ viewport: { width, height: 840 } });
      page.setDefaultTimeout(5000);
      await page.addInitScript(useFallback => {
        if (useFallback) Object.defineProperty(window, 'navigation', { value: undefined });
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id: 'history-fixture', is_verified: true },
            lastActivityAt: Date.now() },
          version: 0,
        }));
      }, useFallback);
      await page.route('**/api/**', route => route.fulfill({
        json: new URL(route.request().url()).pathname.endsWith('/journal/entries/search')
          ? { entries: [], hasMore: false } : [],
      }));
      await page.goto(`${origin}/dashboard/planner/tasks`);
      const history = page.getByRole('group', { name: 'Dashboard history' });
      const back = history.getByRole('button', { name: 'Go back', exact: true });
      const forward = history.getByRole('button', { name: 'Go forward', exact: true });
      await page.getByRole('button', { name: 'Unscheduled', exact: true }).waitFor();
      assert.equal(await history.count(), 0);

      const checkArrow = async button => {
        const size = await button.boundingBox();
        assert.ok(size.width >= 44 && size.height >= 44);
        assert.equal(await button.innerText(), '');
      };
      await page.getByRole('button', { name: 'Unscheduled', exact: true }).click();
      await page.waitForURL('**/dashboard/planner/tasks?view=unscheduled');
      await checkArrow(back);
      assert.equal(await forward.count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await back.press('Enter');
      await page.waitForURL('**/dashboard/planner/tasks');
      await checkArrow(forward);
      assert.equal(await back.count(), 0);
      await forward.click();
      await page.waitForURL('**/dashboard/planner/tasks?view=unscheduled');
      await page.goBack();
      await page.waitForURL('**/dashboard/planner/tasks');
      await page.getByRole('button', { name: 'Overdue', exact: true }).click();
      await page.waitForURL('**/dashboard/planner/tasks?view=overdue');
      await checkArrow(back);
      assert.equal(await forward.count(), 0);

      const openSection = async name => {
        if (width <= 768) {
          const nav = page.getByRole('navigation', { name: 'Mobile navigation' });
          if (['Journal', 'Finance', 'Planner'].includes(name)) {
            await nav.getByRole('link', { name, exact: true }).click();
          } else {
            await nav.getByRole('button', { name: 'More', exact: true }).click();
            await page.getByRole('dialog', { name: 'More sections' }).getByRole('link', { name, exact: true }).click();
          }
        } else await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('link', { name, exact: true }).click();
      };
      await openSection('Journal');
      const startWriting = page.getByRole('region', { name: 'Start writing' });
      const blankFile = startWriting.getByRole('button', { name: /^Blank file/ });
      await page.getByRole('link', { name: 'Trash', exact: true }).click();
      await page.waitForURL('**/dashboard/journal?view=trash');
      const folders = page.getByRole('link', { name: 'Back to folders', exact: true });
      assert.equal(await folders.innerText(), 'Journal');
      await folders.click();
      await page.waitForURL('**/dashboard/journal');
      await openSection('Planner');
      await back.click();
      await page.waitForURL('**/dashboard/journal');
      for (const [kind, prompt] of [
        ['Diary', 'What happened today, and how did it feel?'],
        ['Reflection', 'What did I learn, and what would I do differently?'],
        ['Meditation', 'What did I notice during my practice today?'],
      ]) {
        const start = startWriting.getByRole('button', { name: new RegExp(`^${kind}`) });
        await start.press('Enter');
        const editor = page.getByRole('region', { name: 'Entry editor' });
        await editor.getByText(`Optional prompt: ${prompt}`, { exact: true }).waitFor();
        await editor.getByRole('button', { name: 'Back to folders' }).click();
        await start.and(page.locator(':focus')).waitFor();
      }
      await blankFile.click();
      assert.equal(await page.getByText(/^Optional prompt:/).count(), 0);
      const title = page.getByRole('textbox', { name: 'Title', exact: true });
      await title.fill('Unsaved navigation test');
      const confirmation = page.getByRole('alertdialog', { name: 'Unsaved changes' });
      await back.click();
      await confirmation.getByRole('button', { name: 'Keep editing' }).click();
      assert.equal(await title.inputValue(), 'Unsaved navigation test');
      await forward.click();
      await confirmation.getByRole('button', { name: 'Continue' }).click();
      await page.waitForURL('**/dashboard/planner');
      await back.click();
      await page.waitForURL('**/dashboard/journal');
      await page.getByRole('heading', { name: 'Journal', exact: true }).waitFor();
      assert.equal(await title.count(), 0);
      await page.getByRole('navigation', { name: 'Dashboard header' }).getByRole('link', { name: 'LifeOS' }).click();
      await page.waitForURL(url => url.pathname === '/dashboard');
      assert.equal(await history.count(), 0);
      await openSection('Planner');
      await history.getByRole('button', { name: 'Back to Home', exact: true }).click();
      await page.waitForURL(url => url.pathname === '/dashboard');
      assert.equal(await history.count(), 0);
      await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
    page.setDefaultTimeout(5000);
    const created = '46d3d734-b991-4c84-b759-501653420331';
    const folder = '46d3d734-b991-4c84-b759-501653420332';
    const savings = '46d3d734-b991-4c84-b759-501653420333';
    const secondEntry = '46d3d734-b991-4c84-b759-501653420334';
    const record = { id: created, title: 'Fixture entry', kind: 'note', subtitle: '', revision: 1, folder_id: null,
      created_at: '2026-12-24T12:00:00Z', updated_at: '2026-12-24T12:00:00Z', trashed_at: null,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fixture text' }] }] } };
    await page.clock.setFixedTime(new Date('2026-12-24T12:00:00Z'));
    await page.addInitScript(() => {
      const id = localStorage.getItem('fixture-user') ?? 'fixture';
      if (id === 'signed-out') return;
      localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture', user: { id, is_verified: true }, lastActivityAt: Date.now() }, version: 0,
      }));
    });
    let journalWrites = 0;
    let taskCompleted = false;
    let plansUnavailable = true;
    let journalSearchMissing = false;
    let growthWrites = 0;
    const growth = [];
    const goalsRequests = [];
    const sourceMilestones = [];
    const milestoneWrites = [];
    const statusWrites = [];
    const strengthProgress = quarter => ({ goal_type: 'health_goal', goal_id: 'strength', quarter,
      status: quarter === 3 ? 'partial' : quarter === 4 ? 'in_progress' : null, live: quarter === 4,
      value: quarter === 3 ? 30 : quarter === 4 ? 20 : null, target: 39 });
    let savedAmount = '25';
    let savingsProgress = {};
    const savingsWrites = [];
    const overviewTask = { id: 'overview-task', title: 'Fixture overview task', period: 'todo' };
    await page.route('**/api/**', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api/, '');
      if (['/financial-plans', '/savings-goals', '/career-goals', '/health-goals'].includes(path)) goalsRequests.push(path);
      if (path === '/financial-plans' && plansUnavailable) return route.fulfill({ status: 503, json: { error: 'Synthetic source failure' } });
      if (path === `/savings-goals/${savings}` && request.method() === 'PUT') {
        const body = request.postDataJSON();
        savingsWrites.push(body);
        if (body.current_amount !== undefined) savedAmount = String(body.current_amount);
        const auto = !!(body.linked_account_id || body.progress_budget_category);
        savingsProgress = { linked_account_id: body.linked_account_id, auto_progress: auto,
          progress_budget_category: body.progress_budget_category, progress_start_amount: String(body.progress_start_amount),
          progress_from: body.progress_from };
        if (auto) savedAmount = '60';
        return route.fulfill({ status: 204 });
      }
      if (path.startsWith('/goal-milestones/') && request.method() === 'PATCH') {
        const [goal_type, goal_id, , quarter] = path.split('/').slice(2);
        const { status } = request.postDataJSON();
        statusWrites.push(`${quarter}:${status}`);
        const existing = sourceMilestones.find(row => row.goal_id === goal_id && row.quarter === Number(quarter));
        const milestone = { quarter: Number(quarter), title: existing?.title ?? null, target: existing?.target ?? null,
          status: status === 'auto' ? 'in_progress' : status, status_manual: status !== 'auto' };
        if (existing) Object.assign(existing, milestone); else sourceMilestones.push({ ...milestone, goal_type, goal_id });
        return route.fulfill({ json: milestone });
      }
      if (path.startsWith('/goal-milestones/') && request.method() === 'PUT') {
        const [goal_type, goal_id, , quarter] = path.split('/').slice(2);
        const milestone = { quarter: Number(quarter), title: request.postDataJSON().title, status: 'in_progress' };
        milestoneWrites.push(path);
        sourceMilestones.push({ ...milestone, goal_type, goal_id });
        return route.fulfill({ json: milestone });
      }
      if (path === `/planner-tasks/${overviewTask.id}/completion` && request.method() === 'PATCH') {
        taskCompleted = request.postDataJSON().completed;
        return route.fulfill({ json: {} });
      }
      if (request.method() === 'PUT' && path.startsWith('/journal/entries/')) {
        journalWrites++;
        if (path.endsWith(secondEntry)) return route.fulfill({
          json: { ...record, ...request.postDataJSON(), id: secondEntry, revision: 2 },
        });
        return route.fulfill({ status: 503, json: { error: 'Synthetic offline write' } });
      }
      if (path === '/stewardship/growth/personal_growth/reflections' && request.method() === 'POST') {
        growthWrites++;
        const entry = { ...request.postDataJSON(), id: 'book', version: 'v1', created_at: '2026-12-24T12:00:00Z' };
        growth.push(entry);
        return route.fulfill({ json: entry });
      }
      const entries = {
        '/profiles': {},
        '/goal-milestones': sourceMilestones,
        '/goal-milestones/progress': [1, 2, 3, 4].map(strengthProgress),
        '/stewardship/growth/personal_growth': { reflection_count: growth.length },
        '/stewardship/growth/personal_growth/reflections': growth,
        '/stewardship/growth/christian_life': { reflection_count: 1 },
        '/stewardship/growth/christian_life/reflections': [{ id: 'upward', field: 'upward', body: 'Saved Christian Life reflection', created_at: null }],
        '/journal/entries/search': { entries: [record], hasMore: false },
        [`/journal/entries/${created}`]: record,
        [`/journal/entries/${secondEntry}`]: { ...record, id: secondEntry, title: 'Other entry' },
        '/documents/folders': [{ id: folder, name: 'Fixture documents', parent_folder_id: null }],
        [`/documents/folders/${folder}/path`]: [{ id: folder, name: 'Fixture documents', parent_folder_id: null }],
        '/savings-goals': [{ id: savings, name: 'Emergency reserve', currency: 'USD', current_amount: savedAmount, target_amount: '100', status: 'active', ...savingsProgress }],
        '/financial-accounts': [{ id: 'reserve-account', name: 'Reserve savings', account_type: 'savings', currency: 'USD', institution_name: 'Fixture Bank', is_archived: false },
          { id: 'euro-account', name: 'Euro savings', account_type: 'savings', currency: 'EUR', institution_name: null, is_archived: false }],
        '/savings-goals/progress-sources': { budget_categories: [{ category: 'Emergency', currency: 'USD' }, { category: 'Travel', currency: 'EUR' }] },
        [`/savings-goals/${savings}/contributions`]: [{ entry_on: '2026-12-15', amount: 25, source: 'check', expected: 30 },
          { entry_on: '2026-12-01', amount: 35, source: 'both', expected: 35 }],
        '/career-goals': [{ id: 'renew', title: 'Renew certification', status: 'active', target_date: '2026-12-18' },
          { id: 'portfolio', title: 'Publish portfolio', status: 'active', target_date: '2025-10-01' }],
        '/health-goals': [
          { id: 'strength', title: 'Strength sessions', status: 'active', period: 'weekly', current_value: '2', target_value: '3', unit: 'sessions' },
          { id: 'paused', title: 'Stretch break', status: 'paused', period: 'one_time', target_date: '2026-12-18' },
          { id: 'walk', title: 'Monthly walks', status: 'active', period: 'monthly', current_value: null, target_value: '15', unit: 'walks' },
        ],
        '/financial-plans': [
          { id: savings, title: 'Emergency reserve', plan_type: 'debt_payoff', current_amount: '10', target_amount: '80', status: 'active' },
          { id: 'finished-plan', title: 'Completed plan', plan_type: 'purchase', current_amount: '100', target_amount: '100', status: 'completed' },
          { id: 'cancelled-plan', title: 'Cancelled plan', plan_type: 'purchase', current_amount: '5', target_amount: '100', status: 'cancelled' },
          { id: 'car-plan', title: 'Paid off car', plan_type: 'debt_payoff', current_amount: '90', target_amount: '90', status: 'completed',
            target_date: '2025-06-30' },
        ],
        '/stewardship/commitment-actions/Q4/2026': [
          { id: 'action1', destination: 'savings_goal', record_id: savings, title: 'Emergency reserve', progress: 'active',
            commitment: 'Set aside the first $25' },
          { id: 'action2', destination: 'task', record_id: 'action-record', title: 'Review next steps', progress: 'Open',
            commitment: 'Book the certification exam' },
          { id: 'action3', destination: 'habit', record_id: 'habit-record', title: 'Practice piano weekly',
            frequency: 'weekly', progress: '3 completed check-ins in the next quarter', commitment: 'Make time to practice' },
        ],
        '/planner-tasks': [{ id: 'resolution', title: 'Fixture resolution', completed_at: null }],
        '/planner-tasks/overview': [{ ...overviewTask, completed_at: taskCompleted ? record.created_at : null }],
        '/search': { total_results: journalSearchMissing ? 2 : 3, results: {
          journals: journalSearchMissing ? [] : [{ id: created, title: record.title, description: 'Fixture text', created_at: record.created_at, type: 'journal' }],
          tasks: [{ id: 'task', title: 'Fixture task', created_at: record.created_at, type: 'task', period: 'todo' }],
          habits: [{ id: 'habit', title: 'Fixture habit', created_at: record.created_at, type: 'habit', frequency: 'monthly' }],
        } },
      };
      return route.fulfill({ json: entries[path] ?? [] });
    });
    const go = section => page.goto(`${origin}/dashboard/${section}`);
    const sidebar = page.getByRole('navigation', { name: 'Dashboard sections' });
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 568 });
    await go('profile');
    const findSetting = page.getByRole('searchbox', { name: 'Find a setting' });
    await findSetting.fill('not a setting');
    await page.getByText('No matching setting. Try a different word.', { exact: true }).waitFor();
    await findSetting.fill('dark mode');
    await findSetting.press('Enter');
    await page.waitForURL('**/profile?view=workspace');
    const preferences = page.getByRole('region', { name: 'Workspace', exact: true });
    const appearance = preferences.getByRole('combobox', { name: 'Appearance' });
    const spacing = preferences.getByRole('combobox', { name: 'Workspace spacing' });
    await appearance.and(page.locator(':focus')).waitFor();
    await appearance.selectOption('dark');
    await preferences.getByText('Dark appearance · Comfortable spacing', { exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark');
    await spacing.selectOption('compact');
    const recover = preferences.getByRole('checkbox', { name: 'Recover unsaved Journal drafts' });
    const hide = preferences.getByRole('checkbox', { name: 'Hide financial balances on Home' });
    await recover.check();
    await hide.check();
    await preferences.getByText('On for this browser', { exact: true }).waitFor();
    await preferences.getByText('Hidden on Home', { exact: true }).waitFor();
    await preferences.getByText('Dark appearance · Compact spacing', { exact: true }).waitFor();
    assert.ok(await preferences.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await page.setViewportSize(desktop);
    await page.reload();
    await preferences.getByText('Hidden on Home', { exact: true }).waitFor();
    assert.equal(await recover.isChecked(), true);
    assert.equal(await spacing.inputValue(), 'compact');
    assert.equal(await page.locator('.layout').getAttribute('data-density'), 'compact');
    const accountMenu = page.getByRole('button', { name: 'Account options' });
    const headerAppearance = page.getByRole('navigation', { name: 'Dashboard header' }).getByRole('combobox', { name: 'Appearance' });
    await accountMenu.click();
    assert.equal(await headerAppearance.inputValue(), 'dark');
    await headerAppearance.selectOption('light');
    assert.equal(await appearance.inputValue(), 'light');
    await headerAppearance.selectOption('system');
    await headerAppearance.press('Escape');
    await findSetting.fill('finance zip');
    await findSetting.press('Enter');
    await page.getByRole('heading', { name: 'Data export', exact: true }).and(page.locator(':focus')).waitFor();
    await go('documents');
    await page.getByRole('button', { name: 'Actions for Fixture documents' }).click();
    await page.getByRole('button', { name: 'Pin folder' }).click();
    const favorite = sidebar.getByRole('group', { name: 'Favorites' }).getByRole('link', { name: 'Fixture documents' });
    await favorite.click();
    await page.waitForURL(`**/documents?folder=${folder}`);
    await page.reload();
    await page.locator('[aria-current="location"]').getByText('Fixture documents').waitFor();
    await page.getByRole('button', { name: 'Global search' }).click();
    await page.getByRole('textbox', { name: 'Search LifeOS' }).fill('Fixture');
    const search = page.getByRole('dialog', { name: 'Global search' });
    const planner = search.locator('.search-results-group').filter({ has: page.getByRole('heading', { name: 'Planner' }) });
    const plannerFilter = search.getByRole('button', { name: /Planner/ });
    const journalFilter = search.getByRole('button', { name: /Journal/ });
    await plannerFilter.click();
    await journalFilter.click();
    await search.getByRole('link', { name: /Fixture habit/ }).waitFor();
    assert.equal(await planner.getByRole('link').count(), 2);
    assert.match(await planner.getByRole('link', { name: /Fixture habit/ }).getAttribute('href'), /frequency=monthly/);
    const searchEntry = search.getByRole('link', { name: /Fixture entry/ });
    await searchEntry.click();
    await page.getByRole('textbox', { name: 'Entry body' }).waitFor();
    await page.getByRole('button', { name: 'Back to search results' }).click();
    await searchEntry.and(page.locator(':focus')).waitFor();
    assert.equal(await search.getByRole('textbox', { name: 'Search LifeOS' }).inputValue(), 'Fixture');
    assert.equal(await plannerFilter.getAttribute('aria-pressed'), 'true');
    assert.equal(await journalFilter.getAttribute('aria-pressed'), 'true');
    const searchOrigin = page.url();
    journalSearchMissing = true;
    await searchEntry.click();
    await search.getByText(/The previous result is no longer available/).waitFor();
    await search.getByRole('link', { name: /Fixture task/ }).and(page.locator(':focus')).waitFor();
    assert.equal(page.url(), searchOrigin);
    journalSearchMissing = false;
    await search.getByRole('textbox', { name: 'Search LifeOS' }).fill('Fixture again');
    await searchEntry.click();
    await page.getByRole('textbox', { name: 'Entry body' }).waitFor();
    await page.getByRole('button', { name: 'Back to folders' }).click();
    await searchEntry.and(page.locator(':focus')).waitFor();
    await searchEntry.click();
    await page.getByRole('textbox', { name: 'Entry body' }).waitFor();
    journalSearchMissing = true;
    await page.goBack();
    await search.getByText(/The previous result is no longer available/).waitFor();
    await search.getByRole('link', { name: /Fixture task/ }).and(page.locator(':focus')).waitFor();
    assert.notEqual(new URL(page.url()).pathname, '/dashboard');
    journalSearchMissing = false;
    await search.getByRole('button', { name: 'Close search' }).click();
    await page.getByRole('button', { name: 'Global search' }).click();
    await search.getByRole('textbox', { name: 'Search LifeOS' }).fill('Fixture');
    await searchEntry.click();
    await page.getByRole('textbox', { name: 'Entry body' }).waitFor();
    await page.getByRole('button', { name: 'Focus mode' }).click();
    await sidebar.waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await sidebar.waitFor();
    await sidebar.getByText('Recent records', { exact: true }).click();
    await sidebar.getByRole('link', { name: 'Fixture entry' }).waitFor();
    const body = page.getByRole('textbox', { name: 'Entry body' });
    await body.press('ControlOrMeta+a');
    await page.keyboard.insertText('Unsaved fixture draft');
    await page.locator('.journal-save-status').getByRole('status').getByText('Not saved', { exact: true }).waitFor();
    const failedJournalWrites = journalWrites;
    assert.ok(failedJournalWrites >= 1);
    await page.getByRole('button', { name: 'Account options' }).click();
    await page.evaluate(() => localStorage.setItem('fixture-user', 'signed-out'));
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL('**/login*');
    assert.equal(await sidebar.count(), 0);
    await page.evaluate(() => localStorage.setItem('fixture-user', 'second'));
    await go('journal');
    await page.getByRole('heading', { name: 'Journal', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Resume draft' }).count(), 0);
    assert.equal(await sidebar.getByText('Recent records', { exact: true }).count(), 0);
    assert.equal(await favorite.count(), 0);
    assert.equal(await page.locator('.layout').getAttribute('data-density'), 'comfortable');
    await page.evaluate(() => localStorage.removeItem('fixture-user'));
    await go(`journal?entry=${secondEntry}`);
    const entryTitle = page.getByRole('textbox', { name: 'Title', exact: true });
    const checkEntryTitle = async title => {
      await entryTitle.waitFor();
      assert.equal(await entryTitle.inputValue(), title);
    };
    await checkEntryTitle('Other entry');
    await body.press('End');
    await page.keyboard.insertText(' updated');
    await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor();
    assert.equal(journalWrites, failedJournalWrites + 1);
    await go('journal');
    await page.getByRole('button', { name: 'Resume draft' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Entry body' }).innerText(), 'Unsaved fixture draft');
    await page.getByRole('button', { name: 'Back to folders' }).click();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: 'Resume draft' }).waitFor({ state: 'hidden' });
    await go('planner?view=goals');
    const goals = page.getByRole('region', { name: 'My goals' });
    await goals.getByRole('link', { name: 'Review next steps' }).waitFor();
    await goals.getByText('Could not load financial plans. Available goals are shown.', { exact: true }).waitFor();
    assert.equal(await goals.getByRole('link', { name: 'Emergency reserve' }).count(), 1);
    plansUnavailable = false;
    goalsRequests.length = 0;
    await goals.getByRole('button', { name: 'Retry financial plans', exact: true }).click();
    await goals.getByText(/Paid down:/).waitFor();
    assert.deepEqual(goalsRequests, ['/financial-plans']);
    assert.equal(await goals.getByRole('link', { name: 'Emergency reserve' }).count(), 2);
    await goals.getByText('Audit commitment: Book the certification exam').waitFor();
    await goals.getByRole('listitem').filter({ hasText: 'Practice piano weekly' })
      .getByText('3 completed check-ins in the next quarter', { exact: true }).waitFor();
    const goalLayout = goals.getByRole('group', { name: 'Goal layout' });
    const goalStatus = goals.getByRole('group', { name: 'Goal status' });
    const goalSearch = goals.getByRole('searchbox', { name: 'Search goals' });
    const attention = goals.getByRole('region', { name: 'Needs attention (2)' });
    await attention.getByRole('link', { name: 'Renew certification' }).waitFor();
    await attention.getByRole('link', { name: 'Publish portfolio' }).waitFor();
    assert.equal(await goals.locator('.planner-goal-row', { hasText: 'Paid off car' }).count(), 0, 'A goal completed in an earlier year stays in that year');
    const goalYear = goals.getByRole('combobox', { name: 'Year', exact: true });
    await goalYear.selectOption('2025');
    await goals.getByRole('region', { name: 'Completed (1)', exact: true }).waitFor();
    assert.equal(await goals.locator('.planner-goal-row', { hasText: 'Paid off car' }).count(), 1);
    assert.equal(await goals.getByRole('link', { name: 'Publish portfolio' }).count(), 1);
    assert.equal(await goals.getByText('Strength sessions').count(), 0, 'Undated goals appear only in the current year');
    assert.equal(await goals.getByText('Renew certification').count(), 0);
    await goalYear.selectOption('2027');
    await goals.getByText('No goals match these filters.').waitFor();
    await goalYear.selectOption('2026');
    await goalStatus.getByRole('button', { name: 'Paused (1)' }).click();
    await goals.getByRole('region', { name: 'Paused (1)' }).getByRole('link', { name: 'Stretch break' }).waitFor();
    assert.equal(await goals.getByRole('region', { name: 'Life areas in 2026' })
      .getByRole('button', { name: 'Health & Wellness 3 goals, 2 on track', exact: true, includeHidden: true }).count(), 1, 'A paused goal is not on track');
    await goals.getByRole('button', { name: 'Clear filters' }).click();
    await goals.getByRole('combobox', { name: 'Life area', exact: true }).selectOption({ label: 'Health & Wellness' });
    await goals.getByRole('listitem').filter({ hasText: 'Monthly walks' }).getByText('No progress logged').waitFor();
    await goalSearch.fill('strength');
    assert.equal(await goals.getByRole('link').count(), 1);
    const strength = goals.locator('.planner-goal-row').filter({ hasText: 'Strength sessions' });
    await strength.getByText('Dec 21 – Dec 27', { exact: true }).waitFor();
    assert.equal(await strength.getByRole('progressbar').getAttribute('value'), '2');
    await strength.getByRole('button', { name: /^Q4 milestone for Strength sessions: not set/ }).click();
    const strengthDrawer = page.getByRole('dialog', { name: 'Strength sessions' });
    await strengthDrawer.getByRole('button', { name: 'Add Q4 milestone for Strength sessions' }).click();
    await strengthDrawer.getByRole('textbox', { name: 'Q4 milestone for Strength sessions' }).fill('Three sessions a week');
    await strengthDrawer.getByRole('button', { name: 'Save Q4 milestone for Strength sessions' }).click();
    await strengthDrawer.getByText('Three sessions a week', { exact: true }).waitFor();
    assert.deepEqual(milestoneWrites, ['/goal-milestones/health_goal/strength/2026/4'], 'Health goals save Q1–Q4 milestones for the shown year');
    await strengthDrawer.getByRole('button', { name: 'Close', exact: true }).click();
    await strength.getByRole('button', { name: /^Q4 milestone for Strength sessions: Three sessions a week, In progress automatically, 20 sessions of 39 sessions/ }).waitFor();
    const q3 = strength.getByRole('button', { name: 'Q3 milestone for Strength sessions: not set, Partial automatically, 30 sessions of 39 sessions' });
    assert.equal(await q3.getAttribute('data-milestone'), 'partial', 'Past quarters are marked from logged progress');
    assert.equal(await q3.getAttribute('data-automatic'), 'true');
    assert.equal(await strength.getByRole('button', { name: 'Q1 milestone for Strength sessions: not set' }).getAttribute('data-milestone'), 'none');
    await q3.click();
    await strengthDrawer.getByText('Q3 result').waitFor();
    await strengthDrawer.getByRole('button', { name: 'About Q3 progress for Strength sessions' }).waitFor();
    const q3Status = strengthDrawer.getByRole('combobox', { name: 'Q3 milestone status for Strength sessions' });
    assert.equal(await q3Status.inputValue(), 'auto');
    await q3Status.selectOption('completed');
    await strengthDrawer.getByRole('button', { name: 'Close', exact: true }).click();
    const q3Manual = strength.getByRole('button', { name: 'Q3 milestone for Strength sessions: not set, Completed' });
    assert.equal(await q3Manual.getAttribute('data-automatic'), null, 'A manual status overrides the calculated one');
    await q3Manual.click();
    await q3Status.selectOption('auto');
    await strengthDrawer.getByRole('button', { name: 'Close', exact: true }).click();
    await q3.waitFor();
    assert.deepEqual(statusWrites, ['3:completed', '3:auto']);
    assert.equal(await strength.getByRole('link', { name: 'Strength sessions', exact: true }).getAttribute('href'),
      '/dashboard/health?view=goals&goal=strength');
    assert.equal(await goals.getByRole('button', { name: /^View / }).count(), 0, 'The linked title opens a goal; no duplicate View goal panel');
    await goalSearch.fill('no matching goal');
    await goals.getByText('No goals match these filters.').waitFor();
    await goals.getByRole('button', { name: 'Clear filters' }).click();
    await goals.getByRole('combobox', { name: 'Life area', exact: true }).selectOption({ label: 'Finance & Wealth Building' });
    const financeLinks = goals.getByRole('region', { name: 'Active goals (2)' }).getByRole('link');
    assert.equal(await goals.getByRole('link').count(), 3, 'Completed goals stay visible in their own section');
    assert.deepEqual(await financeLinks.evaluateAll(links => links.map(link => link.getAttribute('href'))), [
      `/dashboard/finance?view=goals&goal=${savings}&goalType=savings`, `/dashboard/finance?view=goals&goal=${savings}&goalType=plan`,
    ]);
    assert.equal(await goals.getByText('Cancelled plan').count(), 0);
    await goals.getByRole('region', { name: 'Completed (1)', exact: true }).getByRole('link', { name: 'Completed plan' }).waitFor();
    const activeFinance = goals.getByRole('region', { name: 'Active goals (2)' });
    const firstTwoRows = () => activeFinance.locator('.planner-goal-row').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['List', 'Grid']) {
        await goalLayout.getByRole('button', { name: mode, exact: true }).click();
        const [first, second] = await firstTwoRows();
        assert.equal(first === second, mode === 'Grid' && width === 1280);
        assert.ok(await goals.evaluate(section => section.scrollWidth <= section.clientWidth));
      }
    }
    await page.reload();
    await goalLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await goals.getByRole('combobox', { name: 'Life area', exact: true }).selectOption({ label: 'Finance & Wealth Building' });
    await goals.getByRole('heading', { name: 'Active goals (2)', exact: true }).waitFor();
    assert.equal(await goals.getByText('Audit commitment: Set aside the first $25', { exact: true }).count(), 1);
    await activeFinance.getByRole('listitem').filter({ hasText: 'Paid down:' }).getByRole('link', { name: 'Emergency reserve' }).click();
    const highlighted = page.locator('.finance-record[data-highlighted="true"]');
    await highlighted.getByText(/^Paid down:/).waitFor();
    assert.equal(await highlighted.count(), 1);
    await page.goBack();
    await goals.locator('a[href$="goalType=savings"]').click();
    await highlighted.getByText(/^Manual savings:/).waitFor();
    assert.equal(await highlighted.count(), 1);
    await highlighted.getByRole('button', { name: 'Actions for Emergency reserve' }).click();
    await page.getByRole('dialog', { name: 'Actions for Emergency reserve' }).getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('input[name="current_amount"]').fill('40');
    await page.getByRole('button', { name: 'Update goal', exact: true }).click();
    await highlighted.getByText(/^Manual savings: \$40\.00/).waitFor();
    await highlighted.getByRole('button', { name: 'Actions for Emergency reserve' }).click();
    await page.getByRole('dialog', { name: 'Actions for Emergency reserve' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const linkedAccount = page.getByRole('combobox', { name: 'Linked account' });
    assert.deepEqual(await linkedAccount.locator('option').allTextContents(), ['No linked account', 'Reserve savings (Fixture Bank)'],
      'Only accounts in the goal currency can be linked');
    await page.getByText('Manual', { exact: true }).waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Update automatically' }).count(), 0, 'Automatic progress is not opt-in');
    await linkedAccount.selectOption({ label: 'Reserve savings (Fixture Bank)' });
    await page.getByText('⟳ Updates automatically').waitFor();
    assert.equal(await page.locator('input[name="current_amount"]').count(), 0, 'Automatic goals hide the manual amount');
    assert.deepEqual(await page.getByRole('combobox', { name: 'Budget savings category' }).locator('option').allTextContents(),
      ['Linked account only', 'Emergency']);
    await page.getByRole('combobox', { name: 'Budget savings category' }).selectOption('Emergency');
    await page.getByLabel('Starting amount').fill('10');
    await page.getByLabel('Count contributions from').fill('2026-11-01');
    await page.getByRole('button', { name: 'Update goal', exact: true }).click();
    await highlighted.getByText(/^Saved: \$60\.00/).waitFor();
    const autoWrite = savingsWrites.at(-1);
    assert.equal(autoWrite.current_amount, undefined, 'Automatic goals do not send a manual amount');
    assert.deepEqual([autoWrite.linked_account_id, autoWrite.auto_progress, autoWrite.progress_budget_category,
      autoWrite.progress_start_amount, autoWrite.progress_from], ['reserve-account', undefined, 'Emergency', 10, '2026-11-01']);
    await highlighted.getByText('⟳ Auto').waitFor();
    await highlighted.locator('.finance-record-trigger').click();
    const reserveDetails = page.getByRole('dialog', { name: 'Emergency reserve' });
    await reserveDetails.getByText('Linked account: Reserve savings').waitFor();
    await reserveDetails.getByRole('button', { name: 'Show contributions' }).click();
    const feed = reserveDetails.getByRole('list', { name: 'Contributions counted toward this goal' });
    await feed.getByRole('listitem').nth(1).waitFor();
    assert.deepEqual(await feed.getByRole('listitem').allInnerTexts().then(rows => rows.map(row => row.replace(/\s+/g, ' ').trim())),
      ['Dec 15, 2026 Check amountⓘ $25.00', 'Dec 1, 2026 Upcoming + Budget $35.00']);
    await feed.getByRole('button', { name: 'About contribution on 2026-12-15' }).click();
    await feed.getByRole('tooltip').getByText('Upcoming expected $30.00; the Budget entry amount is counted.').waitFor();
    await reserveDetails.getByRole('button', { name: 'Close', exact: true }).click();
    await highlighted.getByRole('button', { name: 'Actions for Emergency reserve' }).click();
    await page.getByRole('dialog', { name: 'Actions for Emergency reserve' }).getByRole('button', { name: 'Edit', exact: true }).click();
    await linkedAccount.selectOption({ label: 'No linked account' });
    await page.getByRole('combobox', { name: 'Budget savings category' }).selectOption({ label: 'None' });
    await page.locator('input[name="current_amount"]').fill('40');
    await page.getByRole('button', { name: 'Update goal', exact: true }).click();
    await highlighted.getByText(/^Manual savings: \$40\.00/).waitFor();
    assert.deepEqual([savingsWrites.at(-1).progress_budget_category, savingsWrites.at(-1).progress_from, savingsWrites.at(-1).linked_account_id],
      [null, null, null], 'Removing every progress source makes the goal manual');
    await page.goBack();
    await goals.getByText(/Saved: \$40\.00 of \$100\.00/).waitFor();
    await page.reload();
    await goals.getByText(/Saved: \$40\.00 of \$100\.00/).waitFor();
    assert.equal(await goals.locator('a[href$="goalType=savings"]').count(), 1);
    await go('planner/tasks');
    const markComplete = page.getByRole('checkbox', { name: 'Complete Fixture overview task' });
    await markComplete.click();
    await page.getByRole('button', { name: 'Undo completion' }).click();
    await markComplete.waitFor();
    assert.equal(taskCompleted, false);
    await page.setViewportSize({ width: 390, height: 844 });
    await go('personal');
    await page.getByRole('button', { name: 'Open core identity' }).click();
    await page.getByRole('heading', { name: 'Core identity' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Reflection archive' }).count(), 0);
    await page.getByRole('navigation', { name: 'Growth sections' }).getByRole('link', { name: 'Books', exact: true }).click();
    await page.getByRole('button', { name: 'Write new: Book archive' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Write new: Learning themes' }).count(), 0);
    await page.getByRole('button', { name: 'Write new: Book archive' }).click();
    await page.getByRole('textbox', { name: 'Book archive' }).fill('A saved book reflection');
    await page.getByRole('button', { name: 'Save reflection' }).click();
    await page.getByRole('dialog', { name: 'Book archive reflection' }).getByRole('button', { name: 'Close reflection' }).click();
    const resumeBook = page.getByRole('button', { name: 'Read latest reflection' });
    await resumeBook.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('section'), 'books');
    await resumeBook.click();
    await page.getByRole('dialog', { name: 'Book archive reflection' }).getByRole('button', { name: 'Edit reflection' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Book archive' }).inputValue(), 'A saved book reflection');
    await page.getByRole('textbox', { name: 'Book archive' }).fill('Private unsaved book draft');
    await page.evaluate(() => history.back());
    await page.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Book archive' }).inputValue(), 'Private unsaved book draft');
    await page.keyboard.press('Escape');
    await page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('dialog', { name: 'Book archive reflection' }).getByRole('button', { name: 'Close reflection' }).click();
    await page.setViewportSize(desktop);
    await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('link', { name: 'Christian life', exact: true }).click();
    const lastReflection = page.getByRole('region', { name: 'Last reflection' });
    await lastReflection.getByText('Rule of life · Upward').waitFor();
    await lastReflection.getByRole('button', { name: 'Read latest reflection' }).waitFor();
    const writeFollowup = lastReflection.getByRole('button', { name: 'Write another', exact: true });
    await writeFollowup.click();
    const upwardDraft = page.getByRole('dialog', { name: 'Write: Upward' });
    assert.equal(await upwardDraft.getByRole('textbox', { name: 'Upward' }).inputValue(), '');
    await upwardDraft.getByRole('button', { name: 'Cancel', exact: true }).click();
    await writeFollowup.and(page.locator(':focus')).waitFor();
    await page.getByRole('navigation', { name: 'Faith sections' }).getByRole('link', { name: 'Faith notes', exact: true }).click();
    assert.equal(await writeFollowup.count(), 0);
    assert.equal(await page.getByText('Private unsaved book draft').count(), 0);
    assert.equal(growthWrites, 1);
    await page.getByRole('group', { name: 'Dashboard history' }).getByRole('button', { name: 'Go back' }).click();
    await lastReflection.getByText('Rule of life · Upward').waitFor();
    assert.equal(await page.getByRole('navigation', { name: 'Faith sections' }).getByRole('link', { name: 'Overview', exact: true }).getAttribute('aria-current'), 'page');
    await page.getByRole('group', { name: 'Dashboard history' }).getByRole('button', { name: 'Go back' }).click();
    await resumeBook.waitFor();
    await page.getByRole('region', { name: 'Last reflection' }).getByText('Books · Book archive').waitFor();
    await page.getByRole('group', { name: 'Dashboard history' }).getByRole('button', { name: 'Go back' }).click();
    await page.getByRole('heading', { name: 'Core identity' }).waitFor();
    const shortcut = async name => {
      await go('documents');
      await page.locator('summary[aria-label="Global add"]').press('Enter');
      await page.locator('.workspace-add').getByRole(['Task', 'Expense', 'Journal entry'].includes(name) ? 'button' : 'link',
        { name, exact: true }).click();
    };
    const captures = new Map();
    await page.route(/\/api\/(?:planner-tasks\/recurring|transactions|journal\/entries\/[\da-f-]{36})$/, async route => {
      const request = route.request();
      if (!['POST', 'PUT'].includes(request.method())) return route.fallback();
      const data = request.postDataJSON();
      const key = data.capture_id ?? new URL(request.url()).pathname.split('/').at(-1);
      assert.match(key, /^[\da-f-]{36}$/);
      if (!captures.has(key)) {
        captures.set(key, data);
        return route.abort('failed');
      }
      assert.deepEqual(data, captures.get(key));
      return route.fulfill({ status: 201, json: { id: key, revision: 1 } });
    });
    const saveCapture = async (editor, field, value, notice) => {
      const submit = editor.locator('button[type=submit]');
      await submit.click();
      await editor.getByRole('alert').waitFor();
      assert.equal(await field.inputValue(), value);
      await submit.click();
      await page.getByRole('status').filter({ hasText: notice }).waitFor();
      await page.locator('summary[aria-label="Global add"]').and(page.locator(':focus')).waitFor();
      await page.waitForURL('**/dashboard/documents');
    };
    for (const [name, type] of [['Task', 'task'], ['Habit', 'habit']]) {
      await shortcut(name);
      const editor = page.getByRole('dialog', { name: 'Add an activity' });
      assert.equal(await editor.getByLabel('Activity type').inputValue(), type);
      if (type === 'task') {
        await page.waitForURL('**/dashboard/documents');
        await editor.getByLabel('Activity type').selectOption('repeat');
        const title = editor.getByLabel('Task name', { exact: true });
        await editor.getByLabel('Task suggestions (optional)').selectOption('Quarterly review');
        await editor.locator('input[type=date]').fill('2027-01-31');
        assert.equal(await editor.getByLabel('Repeat', { exact: true }).inputValue(), 'quarterly');
        await saveCapture(editor, title, 'Quarterly review', 'Task added.');
      } else await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    await shortcut('Expense');
    const transaction = page.getByRole('dialog', { name: 'Log an expense' });
    const amount = transaction.getByLabel('Amount (USD)');
    await amount.fill('12.50');
    await transaction.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Groceries & Food Essentials');
    await page.waitForURL('**/dashboard/documents');
    await saveCapture(transaction, amount, '12.50', 'Expense saved.');
    await shortcut('Journal entry');
    const thought = page.getByRole('dialog', { name: 'Capture a thought' });
    const thoughtBody = thought.getByLabel('Thought');
    await thoughtBody.fill('A thought worth keeping.');
    await page.waitForURL('**/dashboard/documents');
    await saveCapture(thought, thoughtBody, 'A thought worth keeping.', 'Journal entry saved.');
    assert.equal(captures.size, 3);
    await shortcut('Health log');
    await page.getByRole('heading', { name: 'Quick check-in', exact: true }).waitFor();
    await shortcut('Writing destinations');
    await page.getByRole('button', { name: 'Prayer', exact: true }).click();
    await checkEntryTitle('Prayer');
    await body.waitFor();
    await page.close();
    console.log('Dashboard navigation verified at 320, 390, 768 and 1280 CSS px, including sidebar favorites, history arrows and draft protection.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
