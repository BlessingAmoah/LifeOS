import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchSmokeBrowser, smokeException } from './browser-diagnostics.mjs';

test('browser diagnostics identify the route and exception without private data', () => {
  const error = new TypeError("Cannot read properties of undefined (reading 'Private note')");
  error.stack = `${error}\n  at render (http://localhost:3000/assets/Immigration-Abcd1.js:24:517)`;
  assert.equal(smokeException('http://localhost:3000/dashboard/immigration/record-id?token=private#secret', error),
    '[browser exception] /dashboard/immigration: TypeError (read from null or undefined) (bundle line 24, column 517)');
  const custom = new Error('PRIVATE CONTENT');
  custom.name = 'Private name';
  assert.equal(smokeException('https://example.com/dashboard/private-folder', custom),
    '[browser exception] /dashboard/[other]: Error');
});

test('smoke browser reports both uncaught and router-caught exceptions', { timeout: 8000 }, async t => {
  const reports = [];
  const complete = Promise.withResolvers();
  const browser = await launchSmokeBrowser(undefined, message => {
    reports.push(message);
    if (reports.length === 2) complete.resolve();
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://smoke.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Smoke</title>',
  }));
  await page.goto('http://smoke.test/dashboard/immigration/record-id?token=private');
  await page.evaluate(() => {
    console.error('React Router caught the following error during render', new ReferenceError('Private message'));
    setTimeout(() => { throw new TypeError('Another private message'); }, 0);
  });
  await complete.promise;
  assert.deepEqual(reports.sort(), [
    '[browser exception] /dashboard/immigration: ReferenceError',
    '[browser exception] /dashboard/immigration: TypeError',
  ]);
});
