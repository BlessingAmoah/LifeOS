import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const { LIFEOS_STAGING_URL, LIFEOS_SMOKE_EMAIL, LIFEOS_SMOKE_PASSWORD, LIFEOS_SMOKE_ACCOUNT,
  LIFEOS_SMOKE_RESTORED_DOCUMENT, LIFEOS_SMOKE_RESTORED_CONTENT } = process.env;
assert.ok(LIFEOS_STAGING_URL && LIFEOS_SMOKE_EMAIL && LIFEOS_SMOKE_PASSWORD && LIFEOS_SMOKE_ACCOUNT,
  'Configure the staging URL, dedicated test credentials, and seeded statement account before running.');
const origin = new URL(LIFEOS_STAGING_URL);
assert.ok(origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === '127.0.0.1'),
  'Use an HTTPS staging URL (or a local fixture on 127.0.0.1).');
if (LIFEOS_SMOKE_RESTORED_DOCUMENT || LIFEOS_SMOKE_RESTORED_CONTENT) {
  assert.ok(origin.hostname === '127.0.0.1' && LIFEOS_SMOKE_RESTORED_DOCUMENT && LIFEOS_SMOKE_RESTORED_CONTENT,
    'Use the restored document fixture only with the disposable local candidate.');
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ timezoneId: 'UTC', acceptDownloads: false });
  page.setDefaultTimeout(10_000);
  const title = `Staging smoke task ${randomUUID()}`;
  const task = page.getByRole('checkbox', { name: `Complete ${title}`, exact: true });
  const open = path => page.goto(new URL(path, origin).href);
  await open('/login');
  await page.getByLabel('Email', { exact: true }).fill(LIFEOS_SMOKE_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(LIFEOS_SMOKE_PASSWORD);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/dashboard');

  if (LIFEOS_SMOKE_RESTORED_DOCUMENT) {
    await open('/dashboard/documents');
    await page.getByRole('button', { name: LIFEOS_SMOKE_RESTORED_DOCUMENT, exact: true }).click();
    await page.getByText(LIFEOS_SMOKE_RESTORED_CONTENT, { exact: true }).waitFor();
    console.log('Restored text document matches its backup, not the later edit.');
  }

  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const pastPlan = `/dashboard/tasks?view=daily&date=${yesterday}`;
  const currentPlan = '/dashboard/tasks?view=daily';
  const removeTask = async () => {
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: `Delete ${title}`, exact: true }).click();
    await page.getByText('Task deleted.', { exact: true }).waitFor();
    await task.waitFor({ state: 'detached' });
  };
  let mayHaveCreated = false;
  try {
    await open(pastPlan);
    await page.getByRole('heading', { name: 'Tasks', exact: true }).waitFor();
    await page.getByLabel('New task', { exact: true }).fill(title);
    mayHaveCreated = true;
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    await task.waitFor();
    await page.getByRole('button', { name: `Move ${title} to today`, exact: true }).click();
    await page.getByRole('link', { name: 'Open plan' }).waitFor();
    await task.waitFor({ state: 'detached' });
    await page.getByRole('link', { name: 'Open plan' }).click();
    await task.waitFor();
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
