import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const email = 'fixture@example.test';
    const typo = 'typo@example.test';
    const password = 'fixture-password';
    const code = '123456';
    const user = { id: 'fixture', email, is_verified: true };
    const requests = [];
    const tasks = [];
    let newPassword;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api/, '');
      const body = request.method() === 'POST' ? request.postDataJSON() : undefined;
      if (body) requests.push({ path, body });
      if (path === '/auth/verify') {
        await route.fulfill(body.code === code && body.email === email ? { json: { token: 'fixture', user } }
          : { status: 400, json: { error: 'Invalid or expired verification code' } });
      } else if (path === '/auth/password-reset/confirm') {
        newPassword = body.newPassword;
        await route.fulfill({ json: {} });
      } else if (path === '/auth/login') {
        await route.fulfill(body.password === newPassword ? { json: { token: 'fixture', user } }
          : { status: 401, json: { error: 'Invalid credentials' } });
      } else if (path === '/planner-tasks') {
        if (body) tasks.push({ id: 'first-task', title: body.title, notes: body.notes, completed_at: null });
        await route.fulfill({ json: body ? tasks.at(-1) : tasks });
      } else {
        const fixtures = { '/profiles': {}, '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 } };
        await route.fulfill({ json: fixtures[path] ?? [] });
      }
    });

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(origin);
      for (const label of ['Get started', 'Sign in']) {
        const link = page.getByRole('link', { name: label, exact: true });
        const box = await link.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 844 && box.height >= 44);
        assert.ok(await link.evaluate(element => {
          const box = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        }));
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('link', { name: 'Get started', exact: true }).click();
    const signUp = page.getByRole('button', { name: 'Sign up', exact: true });
    await signUp.click();
    await page.getByText('Enter your email address.').waitFor();
    await page.getByLabel('Email', { exact: true }).fill(typo);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password', { exact: true }).fill(password);
    await signUp.click();
    const verification = page.getByRole('dialog', { name: 'Verify your email' });
    await verification.waitFor();
    await page.keyboard.press('Escape');
    await verification.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Enter verification code' }).click();
    const codeField = verification.getByLabel('Verification code');
    assert.equal(await codeField.getAttribute('autocomplete'), 'one-time-code');
    await codeField.fill('000000');
    await verification.getByRole('button', { name: 'Verify', exact: true }).click();
    await verification.getByRole('alert').getByText('Invalid or expired verification code').waitFor();
    await verification.getByRole('button', { name: 'Resend code' }).click();
    await verification.getByRole('status').waitFor();
    await codeField.and(page.locator(':focus')).waitFor();
    assert.equal(await codeField.inputValue(), '');
    await codeField.fill(code);
    await verification.getByRole('button', { name: 'Change email' }).click();
    const address = page.getByLabel('Email', { exact: true });
    await address.and(page.locator(':focus')).waitFor();
    assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), '');
    assert.equal(new URL(page.url()).search, '');
    await address.fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password', { exact: true }).fill(password);
    await signUp.click();
    await verification.waitFor();
    assert.equal(await codeField.inputValue(), '');
    const mailTab = await page.context().newPage();
    await mailTab.close();
    await page.bringToFront();
    await codeField.fill('123 456');
    await verification.getByRole('button', { name: 'Verify', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.getByRole('button', { name: 'Skip for now' }).click();
    const gettingStarted = page.getByText('Getting started', { exact: true });
    await gettingStarted.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: /^Home/, level: 1 }).and(page.locator(':focus')).waitFor();
    await page.reload();
    await page.getByRole('region', { name: 'Today', exact: true }).getByText('Nothing scheduled.').waitFor();
    assert.equal(await gettingStarted.count(), 0);
    await page.getByRole('link', { name: 'Open Planner' }).click();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const addActivity = page.getByRole('dialog', { name: 'Add an activity' });
    await addActivity.getByLabel('Task name', { exact: true }).fill('My first task');
    await addActivity.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Complete My first task' }).waitFor();

    await page.getByRole('button', { name: 'Account options' }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/login');
    const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
    assert.ok((await signIn.boundingBox()).height >= 44);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await signIn.click();
    await page.getByRole('alert').getByText('Invalid credentials').waitFor();
    await page.getByRole('button', { name: 'Verify email', exact: true }).click();
    await verification.getByText(email, { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    const reset = page.getByRole('dialog', { name: 'Reset password' });
    assert.equal(await reset.getByLabel('Email', { exact: true }).inputValue(), email);
    await reset.getByRole('button', { name: 'Send reset code' }).click();
    await reset.getByRole('button', { name: 'Resend code' }).click();
    await reset.getByRole('status').waitFor();
    await reset.getByLabel('Verification code').fill(code);
    await reset.getByLabel('New password').fill('new-fixture-password');
    await reset.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.getByRole('status').getByText('Password reset. Sign in with your new password.').waitFor();
    await page.getByLabel('Password', { exact: true }).fill(newPassword);
    await signIn.click();
    await page.waitForURL(url => url.pathname === '/dashboard/planner');
    assert.deepEqual(requests.filter(({ path }) => path === '/auth/register').map(({ body }) => body.email), [typo, email]);
    assert.deepEqual(requests.filter(({ path }) => path === '/auth/resend-verification').map(({ body }) => body.email), [typo]);
    assert.equal(requests.filter(({ path }) => path === '/auth/password-reset/request').length, 2);
    console.log('First visit verified: visible entry points, verification, first task, password reset and sign-in return path.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
