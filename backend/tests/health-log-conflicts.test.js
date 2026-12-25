const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const socket = process.env.LIFEOS_TEST_PG_SOCKET;

test('Health date saves merge safely and require a choice for only divergent fields', { skip: !socket }, async (t) => {
  assert.ok(socket.startsWith('/'), 'Use a disposable local PostgreSQL socket');
  process.env.JWT_SECRET = 'test-only-secret';
  process.env.AZURE_STORAGE_CONNECTION_STRING =
    'DefaultEndpointsProtocol=https;AccountName=teststorage;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net';
  const { generateToken } = require('../dist/utils/jwt');
  const db = require('../dist/config/db').default;
  const app = require('../dist/app').default;
  const pg = new Pool({ host: socket, port: 55434, database: 'postgres', ssl: false });
  const schema = `health_${randomUUID().replaceAll('-', '')}`;
  await pg.query(`CREATE SCHEMA ${schema}`);
  const scoped = new Pool({ ...pg.options, options: `-c search_path=${schema}` });
  t.after(async () => {
    await scoped.end();
    await pg.query(`DROP SCHEMA ${schema} CASCADE`);
    await pg.end();
  });
  t.mock.method(db, 'query', (...args) => scoped.query(...args));
  t.mock.method(db, 'connect', () => scoped.connect());
  await scoped.query(`CREATE TABLE health_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, logged_on date NOT NULL,
    sleep_hours numeric(4,1), energy_level integer, notes text, updated_at timestamptz, UNIQUE (user_id, logged_on)
  )`);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const user = randomUUID();
  const peer = randomUUID();
  const url = `http://127.0.0.1:${server.address().port}/api/health`;
  const date = '2026-12-20';
  const request = async (path, method, body, userId = user) => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { Authorization: `Bearer ${generateToken({ userId })}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  const save = (changes, log_id, userId) => request(`/by-date/${date}`, 'PATCH', { changes, log_id }, userId);
  const values = (before, after) => ({ before, after });
  const read = async () => (await request(`?start_date=${date}&end_date=${date}`, 'GET')).data;

  const created = await Promise.all([
    save({ sleep_hours: values(null, 7.5) }),
    save({ energy_level: values(null, 8) }),
  ]);
  assert.deepEqual(created.map(res => res.status).sort(), [200, 201]);
  const [log] = await read();
  assert.equal(Number(log.sleep_hours), 7.5);
  assert.equal(log.energy_level, 8);
  assert.equal(created[0].data.id, created[1].data.id);

  const sameDateConflict = await save({ sleep_hours: values(null, 7), notes: values(null, 'Walked') });
  assert.equal(sameDateConflict.status, 409);
  assert.deepEqual(sameDateConflict.data.conflicts, [{ field: 'sleep_hours', saved: 7.5, draft: 7 }]);
  assert.equal((await read())[0].notes, null);
  assert.equal((await save({ sleep_hours: values(7.5, 6.5) }, log.id)).status, 200);
  const staleChoice = await save({ sleep_hours: values(7.5, 7), notes: values(null, 'Walked') }, log.id);
  assert.deepEqual(staleChoice, {
    status: 409,
    data: { log_id: log.id, conflicts: [{ field: 'sleep_hours', saved: 6.5, draft: 7 }] },
  });
  const staleKeepSaved = await save({ sleep_hours: values(7.5, 7.5) }, log.id);
  assert.equal(staleKeepSaved.status, 409);
  assert.deepEqual(staleKeepSaved.data.conflicts, [{ field: 'sleep_hours', saved: 6.5, draft: 7.5 }]);
  assert.equal((await read())[0].notes, null);
  const saved = await save({ sleep_hours: values(6.5, 7), notes: values(null, 'Walked') }, log.id);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.notes, 'Walked');
  assert.equal(Number(saved.data.sleep_hours), 7);
  assert.equal(saved.data.energy_level, 8);
  assert.equal((await save({ sleep_hours: values(6.5, 7) }, log.id)).status, 200, 'same intended value converges');
  assert.equal((await save({ sleep_hours: values(7, null) }, log.id)).data.sleep_hours, null);
  assert.equal((await save({ notes: { after: 'Missing base' } }, log.id)).status, 400);
  assert.equal((await save({ logged_on: values(null, '2026-12-21') }, log.id)).status, 400);
  assert.equal((await save({ notes: values(null, 'Other account') }, log.id, peer)).status, 404);
  assert.equal((await read()).length, 1);
});
