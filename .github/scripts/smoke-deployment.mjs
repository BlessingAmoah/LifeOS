import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [target, origin] = process.argv.slice(2);
const attempts = 10;

async function check(label, probe) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await probe();
      console.log(`${label}: passed`);
      return;
    } catch (error) {
      console.error(`${label} (${attempt}/${attempts}): ${error.message}`);
      if (attempt === attempts) throw new Error(`${label}: failed after ${attempts} attempts`);
      await delay(5000);
    }
  }
}

function request(path, headers) {
  return fetch(new URL(path, origin), {
    signal: AbortSignal.timeout(8000),
    redirect: 'manual',
    headers: { 'Cache-Control': 'no-cache', ...headers },
  });
}

if (target === 'frontend') {
  const index = await readFile(new URL('../../frontend/dist/index.html', import.meta.url), 'utf8');
  const entry = index.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(entry, 'Built index does not contain a JavaScript entry bundle');

  await check('Frontend sign-in URL and deployed bundle', async () => {
    const login = await request('/login');
    assert.equal(login.status, 200, 'Sign-in URL must return HTTP 200');
    const html = await login.text();
    assert.ok(html.includes('id="root"') && html.includes(`src="${entry}"`),
      'Sign-in URL did not serve the expected LifeOS build');
    const bundle = await request(entry, { 'Accept-Encoding': 'gzip' });
    assert.equal(bundle.status, 200, 'Entry bundle must return HTTP 200');
    assert.match(bundle.headers.get('content-type') ?? '', /javascript/i, 'Entry bundle must be served as JavaScript');
    assert.equal(bundle.headers.get('content-encoding'), 'gzip', 'The JavaScript response must negotiate compression');
    assert.match(bundle.headers.get('vary') ?? '', /\bAccept-Encoding\b/i);
    assert.ok((await bundle.arrayBuffer()).byteLength > 0);
  });
} else if (target === 'backend') {
  await check('Backend liveness', async () => {
    const health = await request('/health');
    assert.equal(health.status, 200, 'Health endpoint must return HTTP 200');
    assert.equal((await health.json()).status, 'ok', 'Health endpoint did not report ok');
  });
  await check('Backend database readiness', async () => {
    const ready = await request('/ready');
    assert.equal(ready.status, 200, 'Readiness endpoint must return HTTP 200');
    assert.equal((await ready.json()).status, 'ready', 'Readiness endpoint did not report ready');
  });
  await check('Finance export requires sign-in', async () => {
    const financeExport = await request('/api/finance-export');
    assert.equal(financeExport.status, 401, 'Signed-out export must return HTTP 401');
    assert.ok((await financeExport.json()).error === 'Authentication required',
      'Finance export did not return the application authentication error');
  });
  await check('Saved review rollup requires sign-in', async () => {
    const rollup = await request('/api/budgets/review/manual/rollup?period=monthly&date=2026-01-01&currency=USD');
    assert.equal(rollup.status, 401, 'Signed-out rollup must return HTTP 401');
    assert.equal((await rollup.json()).error, 'Authentication required');
  });
} else {
  throw new Error('Usage: smoke-deployment.mjs <frontend|backend> <origin>');
}
