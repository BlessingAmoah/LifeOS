import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const [width, scale] of [[320, 1], [390, 1], [768, 1], [1280, 1], [640, 2]]) {
      const mobile = width <= 768;
      const email = `${'synthetic'.repeat(12)}@example.test`;
      const preferredName = 'Synthetic preferred name '.repeat(8).trim();
      const page = await browser.newPage({ viewport: { width, height: 844 / scale }, deviceScaleFactor: scale });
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
      await page.goto(`${origin}/dashboard/tasks`);
      const sections = page.getByRole('navigation', { name: 'Dashboard sections' });
      const brand = page.getByRole('navigation', { name: 'Dashboard header' }).getByRole('link', { name: 'LifeOS', exact: true });
      assert.equal(await brand.getAttribute('href'), '/dashboard');
      assert.equal(await page.locator('.layout-body').getByRole('heading', { name: 'LifeOS', exact: true }).count(), 0);
      const sectionToggle = page.getByRole('button', { name: 'Sections', exact: true });
      const account = page.getByRole('button', { name: 'Account options' });
      const search = page.getByRole('button', { name: 'Global Search' });
      const profile = page.getByRole('link', { name: 'Profile', exact: true });
      await search.click();
      await page.getByRole('dialog', { name: /Global Search/ }).waitFor();
      await page.keyboard.press('Escape');
      if (mobile) {
        await account.click();
        await page.getByText(`Welcome back, ${email}`, { exact: true }).filter({ visible: true }).waitFor();
        await page.keyboard.press('Escape');
        assert.ok(await account.evaluate(element => element === document.activeElement));
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await sectionToggle.click();
        await sections.getByRole('link', { name: 'Planner' }).waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await sectionToggle.getAttribute('aria-expanded'), 'false');
        assert.ok(await sectionToggle.evaluate(element => element === document.activeElement));
        await sectionToggle.press('Enter');
      }
      await sections.getByRole('link', { name: 'Planner' }).click();
      if (mobile) assert.equal(await sectionToggle.getAttribute('aria-expanded'), 'false');
      else {
        assert.deepEqual(await sections.getByRole('link').allTextContents().then(labels => labels.map(label => label.replace(/^[^\p{L}]+/u, ''))),
          ['Dashboard', 'Planner', 'Journal', 'Health', 'Finance', 'Employment', 'Documents', 'Immigration', 'Identity', 'Christian Life', 'Personal Growth']);
        for (const [group, count] of [['Daily', 3], ['Management', 4], ['Growth', 3]]) {
          assert.equal(await sections.getByRole('group', { name: group, exact: true }).getByRole('link').count(), count);
        }
        const planner = sections.getByRole('link', { name: 'Planner', exact: true });
        await page.getByRole('navigation', { name: 'Planner views' }).getByRole('link', { name: 'Tasks', exact: true }).click();
        await page.getByRole('combobox', { name: 'Show tasks' }).selectOption('unscheduled');
        await page.waitForURL('**/dashboard/planner/tasks?view=unscheduled');
        assert.equal(await planner.getAttribute('aria-current'), 'page');
        const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
        const expandedWidth = (await sections.boundingBox()).width;
        await collapse.press('Enter');
        const expand = page.getByRole('button', { name: 'Expand sidebar' });
        assert.equal(await expand.getAttribute('aria-expanded'), 'false');
        assert.ok((await sections.boundingBox()).width < expandedWidth);
        await expand.press('Tab');
        await sections.getByRole('link', { name: 'Dashboard', exact: true }).and(page.locator(':focus')).waitFor();
        await page.locator('.sidebar-section-label').getByText('Dashboard', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await page.locator('.sidebar-section-label').waitFor({ state: 'hidden' });
        await page.setViewportSize({ width, height: 380 });
        const last = sections.getByRole('link', { name: 'Personal Growth', exact: true });
        await last.focus();
        await page.locator('.sidebar-section-label').getByText('Personal Growth', { exact: true }).waitFor();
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
        await page.goto(`${origin}/dashboard/tasks`);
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
      if (mobile) await account.click();
      await page.getByText(`Welcome back, ${preferredName}`, { exact: true }).filter({ visible: true }).waitFor();
      if (!mobile) await account.click();
      if (mobile) {
        await page.keyboard.press('Tab');
        assert.ok(await profile.evaluate(element => element === document.activeElement));
        await page.keyboard.press('Enter');
      } else {
        await profile.click();
      }
      await page.waitForURL('**/dashboard/profile');
      await account.click();
      await page.getByRole('button', { name: 'Logout', exact: true }).click();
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
      await page.goto(`${origin}/dashboard/tasks`);
      const history = page.getByRole('group', { name: 'Dashboard history' });
      const back = history.getByRole('button', { name: 'Go back', exact: true });
      const forward = history.getByRole('button', { name: 'Go forward', exact: true });
      await page.getByRole('button', { name: 'To-do', exact: true }).waitFor();
      assert.equal(await history.count(), 0);

      const checkArrow = async button => {
        const size = await button.boundingBox();
        assert.ok(size.width >= 44 && size.height >= 44);
        assert.equal(await button.innerText(), '');
      };
      await page.getByRole('button', { name: 'To-do', exact: true }).click();
      await page.waitForURL('**/dashboard/tasks?view=todo');
      await checkArrow(back);
      assert.equal(await forward.count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await back.press('Enter');
      await page.waitForURL('**/dashboard/tasks');
      await checkArrow(forward);
      assert.equal(await back.count(), 0);
      await forward.click();
      await page.waitForURL('**/dashboard/tasks?view=todo');
      await page.goBack();
      await page.waitForURL('**/dashboard/tasks');
      await page.getByRole('button', { name: 'Overdue', exact: true }).click();
      await page.waitForURL('**/dashboard/tasks?view=overdue');
      await checkArrow(back);
      assert.equal(await forward.count(), 0);

      const openSection = async name => {
        if (width <= 768) await page.getByRole('button', { name: 'Sections', exact: true }).click();
        await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('link', { name, exact: true }).click();
      };
      await openSection('Journal');
      const newJournal = page.locator('.journal-heading summary').getByText('New', { exact: true });
      await newJournal.click();
      await page.getByRole('button', { name: 'Trash', exact: true }).click();
      await page.waitForURL('**/dashboard/journal?view=trash');
      const folders = page.getByRole('link', { name: 'Back to folders', exact: true });
      assert.equal(await folders.innerText(), '');
      await folders.click();
      await page.waitForURL('**/dashboard/journal');
      await openSection('Planner');
      await back.click();
      await page.waitForURL('**/dashboard/journal');
      await newJournal.click();
      await page.getByRole('button', { name: 'File', exact: true }).click();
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
      await back.click();
      await page.waitForURL(url => url.pathname === '/dashboard');
      assert.equal(await history.count(), 0);
      await page.close();
    }
    console.log('Dashboard navigation verified at 320, 390, 768 and 1280 CSS px, including sidebar favorites, history arrows and draft protection.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
