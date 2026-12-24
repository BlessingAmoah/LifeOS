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
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', email, is_verified: true },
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
        await sections.getByRole('link', { name: 'Tasks' }).waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await sectionToggle.getAttribute('aria-expanded'), 'false');
        assert.ok(await sectionToggle.evaluate(element => element === document.activeElement));
        await sectionToggle.press('Enter');
      }
      await sections.getByRole('link', { name: 'Tasks' }).click();
      if (mobile) assert.equal(await sectionToggle.getAttribute('aria-expanded'), 'false');
      else {
        assert.deepEqual(await sections.getByRole('link').allTextContents().then(labels => labels.map(label => label.replace(/^[^\p{L}]+/u, ''))),
          ['Dashboard', 'Tasks', 'Habits', 'Journal', 'Health', 'Finance', 'Employment', 'Documents', 'Immigration', 'Identity', 'Christian Life', 'Personal Growth']);
        for (const [group, count] of [['Daily', 4], ['Management', 4], ['Growth', 3]]) {
          assert.equal(await sections.getByRole('group', { name: group, exact: true }).getByRole('link').count(), count);
        }
        const tasks = sections.getByRole('link', { name: 'Tasks', exact: true });
        await page.getByRole('button', { name: 'To-do', exact: true }).click();
        await page.waitForURL('**/dashboard/tasks?view=todo');
        assert.equal(await tasks.getAttribute('aria-current'), 'page');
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
    console.log('Dashboard navigation verified at 320, 390, 768 and 1280 CSS px, plus half-width reflow at DPR 2.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
