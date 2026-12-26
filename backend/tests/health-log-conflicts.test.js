const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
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
  await scoped.query(`CREATE TABLE users (id uuid PRIMARY KEY);
    CREATE TABLE health_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, logged_on date NOT NULL,
      sleep_hours numeric(4,1), energy_level integer, notes text, updated_at timestamptz, exercise text, nutrition_notes text,
      weight numeric, blood_pressure_systolic integer, blood_pressure_diastolic integer, heart_rate integer,
      mental_health_score integer, mental_health_notes text, mood text, stress_level integer, UNIQUE (user_id, logged_on)
    )`);
  await scoped.query(`CREATE FUNCTION update_updated_at_column() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END $$`);
  const migration = async (file) => scoped.query(await readFile(join(__dirname, `../../database/migrations/${file}.sql`), 'utf8'));
  await migration('005_add_health_goals');
  await migration('106_add_health_water_tracking');
  const migratedUser = randomUUID();
  await scoped.query('INSERT INTO users (id, daily_water_goal_liters) VALUES ($1, 2.5)', [migratedUser]);
  const { rows: [legacyGoal] } = await scoped.query(
    "INSERT INTO health_goals (user_id, title, current_value) VALUES ($1, 'Prior goal', 3) RETURNING id", [migratedUser]);
  await migration('107_add_health_goal_periods');
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const user = randomUUID();
  const peer = randomUUID();
  await scoped.query('INSERT INTO users VALUES ($1), ($2)', [user, peer]);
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

  await t.test('water totals distinguish missing and zero, and daily targets are private', async () => {
    assert.equal((await read())[0].water_liters, null);
    assert.equal((await save({ water_liters: values(null, -0.5) }, log.id)).status, 400);
    assert.equal((await save({ water_liters: values(null, 1.125) }, log.id)).status, 400);
    assert.equal((await save({ water_liters: values(null, 0) }, log.id)).data.water_liters, '0.00');
    assert.equal((await save({ water_liters: values(0, 1.75) }, log.id)).data.water_liters, '1.75');
    assert.deepEqual((await save({ water_liters: values(0, 2) }, log.id)).data.conflicts,
      [{ field: 'water_liters', saved: 1.75, draft: 2 }]);
    assert.equal((await request('/water-goal', 'GET')).data.target_liters, null);
    assert.equal((await request('/water-goal', 'PUT', { target_liters: 0 })).status, 400);
    assert.equal((await request('/water-goal', 'PUT', { target_liters: 2.25 })).data.target_liters, '2.25');
    assert.equal((await request('/water-goal', 'GET', undefined, peer)).data.target_liters, null);
    assert.equal((await request('/water-goal', 'PUT', { target_liters: 1.5 })).data.target_liters, '1.50');
    assert.equal((await request('/water-goal', 'PUT', { target_liters: null })).data.target_liters, null);
    assert.equal((await read())[0].water_liters, '1.75');
    assert.equal((await save({ water_liters: values(1.75, null) }, log.id)).data.water_liters, null);
    const legacyDate = '2026-12-19';
    const legacy = await request('/', 'POST', { logged_on: legacyDate, water_liters: 1.25 });
    assert.equal(legacy.status, 201);
    assert.equal(legacy.data.water_liters, '1.25');
    assert.equal((await request('/', 'POST', { logged_on: legacyDate, notes: 'Existing client' })).data.water_liters, '1.25');
    assert.equal((await request(`/${legacy.data.id}`, 'PUT', { water_liters: null })).data.water_liters, null);
  });

  await t.test('water goals use independent calendar totals, including weeks across New Year', async () => {
    const asOf = '2027-01-02';
    const periods = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];
    const targets = [2, 14, 60, 180, 720];
    for (const [i, period] of periods.entries()) {
      assert.equal((await request(`/water-goals/${period}`, 'PUT', { target_liters: targets[i] })).status, 200);
    }
    for (const [logged_on, water_liters] of [['2026-12-27', 8], ['2026-12-28', 3], ['2027-01-01', 1], [asOf, 2], ['2027-01-03', 9]]) {
      await scoped.query('INSERT INTO health_logs (user_id, logged_on, water_liters) VALUES ($1, $2, $3)', [user, logged_on, water_liters]);
    }
    await scoped.query("INSERT INTO health_logs (user_id, logged_on, water_liters) VALUES ($1, '2027-01-02', 20)", [peer]);
    const readGoals = async (date, id = user) => {
      const { status, data } = await request(`/water-goals?date=${date}`, 'GET', undefined, id);
      assert.equal(status, 200);
      return Object.fromEntries(data.map(goal => [goal.period, [goal.target_liters, goal.logged_liters]]));
    };
    const totals = await readGoals(asOf);
    assert.deepEqual(totals, {
      daily: ['2.00', '2.00'], weekly: ['14.00', '6.00'], monthly: ['60.00', '3.00'],
      quarterly: ['180.00', '3.00'], yearly: ['720.00', '3.00'],
    });
    const april = await readGoals('2027-04-01');
    assert.deepEqual(april.quarterly, ['180.00', null]);
    assert.deepEqual(april.yearly, ['720.00', '12.00']);
    assert.deepEqual((await readGoals(asOf, peer)).weekly, [null, '20.00']);
    assert.deepEqual((await readGoals(asOf, migratedUser)).daily, ['2.50', null]);
    assert.equal((await request('/water-goal', 'GET')).data.target_liters, '2.00');
    assert.equal((await request('/water-goals/weekly', 'PUT', { target_liters: null })).status, 200);
    assert.deepEqual((await readGoals(asOf)).weekly, [null, '6.00']);
    assert.deepEqual((await readGoals(asOf)).monthly, totals.monthly);
    assert.equal((await request('/water-goals/unknown', 'PUT', { target_liters: 1 })).status, 400);
    assert.equal((await request('/water-goals/daily', 'PUT', { target_liters: 100 })).status, 400);
    assert.equal((await request('/water-goals?date=2027-02-31', 'GET')).status, 400);
  });

  await t.test('custom goals keep progress per period and preserve one-time goals', async () => {
    const asOf = '?date=2027-01-02';
    const getGoal = (id, date = asOf, owner = user) => request(`-goals/${id}${date}`, 'GET', undefined, owner);
    const original = (await getGoal(legacyGoal.id, asOf, migratedUser)).data;
    assert.equal(original.period, 'one_time');
    assert.equal(original.current_value, '3.00');
    const { status, data: goal } = await request('-goals/', 'POST', { title: 'Walks', target_value: 5, period: 'weekly' });
    assert.equal(status, 201);
    assert.equal(goal.current_value, null);
    const path = `-goals/${goal.id}`;
    const progress = (date, value, owner = user) =>
      request(`${path}/period-progress?date=${date}`, 'PUT', { period: 'weekly', current_value: value }, owner);
    assert.equal((await progress('2027-01-02', 2, peer)).status, 404);
    assert.equal((await progress('2027-01-02', -1)).status, 400);
    assert.equal((await progress('2027-01-02', 2)).data.current_value, '2.00');
    assert.equal((await getGoal(goal.id, '?date=2026-12-28')).data.current_value, '2.00');
    assert.equal((await getGoal(goal.id, '?date=2027-01-04')).data.current_value, null);
    assert.equal((await progress('2027-01-04', 0)).data.current_value, '0.00');
    assert.equal((await getGoal(goal.id)).data.current_value, '2.00');
    const results = await request(`-goals/${asOf}`, 'GET');
    assert.equal(results.data[0].current_value, '2.00');
    const monthly = await request(`${path}${asOf}`, 'PUT', { period: 'monthly', target_value: 20 });
    assert.equal(monthly.data.period, 'monthly');
    assert.equal(monthly.data.current_value, null);
    assert.equal((await progress('2027-01-02', 4)).status, 404);
    assert.equal((await request(`${path}${asOf}`, 'PUT', { period: 'weekly' })).data.current_value, '2.00');
    assert.equal((await request(`${path}${asOf}`, 'PUT', { period: 'invalid' })).status, 400);
    assert.equal((await request(`${path}`, 'DELETE')).status, 200);
    assert.equal((await scoped.query('SELECT count(*) FROM health_goal_period_progress WHERE goal_id = $1', [goal.id])).rows[0].count, '0');
  });
});
