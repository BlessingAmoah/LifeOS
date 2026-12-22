const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');

process.env.DATABASE_URL = 'postgresql://127.0.0.1:1/fixture';
process.env.AZURE_STORAGE_CONNECTION_STRING =
  'DefaultEndpointsProtocol=https;AccountName=teststorage;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net';
const app = require('../dist/app').default;
const pool = require('../dist/config/db').default;
const { stopReadiness } = require('../dist/config/readiness');

test('liveness does not depend on PostgreSQL; readiness is bounded and recovers', async t => {
  let state = 'offline';
  let checkouts = 0;
  let destroyed = 0;
  t.mock.method(pool, 'connect', async () => {
    checkouts++;
    if (state === 'offline') throw new Error('confidential fixture database failure');
    let rejectQuery;
    return {
      query: () => state === 'stuck' ? new Promise((_, reject) => { rejectQuery = reject; }) : Promise.resolve(),
      release: destroy => {
        if (destroy) {
          destroyed++;
          rejectQuery(new Error('connection closed'));
        }
      },
    };
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const get = path => fetch(`http://127.0.0.1:${server.address().port}${path}`);

  assert.equal((await get('/health')).status, 200);
  assert.equal(checkouts, 0);
  const failed = await get('/ready');
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { status: 'not_ready' });
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  assert.match(failed.headers.get('x-request-id'), /^[a-f0-9-]{36}$/);

  state = 'stuck';
  const start = performance.now();
  const probes = await Promise.all([get('/ready'), get('/ready'), get('/ready')]);
  assert.ok(performance.now() - start < 3000, 'Readiness must respond before the pool connection timeout');
  assert.deepEqual(probes.map(response => response.status), [503, 503, 503]);
  assert.equal(checkouts, 2, 'Concurrent probes should coalesce');
  assert.equal(destroyed, 1, 'A stalled database connection must be discarded');

  state = 'online';
  const recovered = await get('/ready');
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { status: 'ready' });
  stopReadiness();
  assert.equal((await get('/ready')).status, 503);
  assert.equal((await get('/health')).status, 200);
});
