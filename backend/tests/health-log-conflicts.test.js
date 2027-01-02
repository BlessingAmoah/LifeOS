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
  await migration('108_add_health_activity_tracking');
  await scoped.query("INSERT INTO health_logs (user_id, logged_on, sleep_hours) VALUES ($1, '2026-12-17', 5.5)", [migratedUser]);
  await migration('109_increase_health_sleep_precision');
  await migration('110_add_health_activity_durations');
  await migration('111_add_health_daily_activity_totals');
  await migration('112_add_healthy_meals_and_daily_health_goals');
  await migration('133_add_lower_is_better_health_goals');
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

  await t.test('sleep hours preserve hundredths on date and legacy saves', async () => {
    const path = '/by-date/2026-12-18';
    const prior = await request('?start_date=2026-12-17&end_date=2026-12-17', 'GET', undefined, migratedUser);
    assert.equal(Number(prior.data[0].sleep_hours), 5.5);
    const created = await request(path, 'PATCH', { changes: { sleep_hours: values(null, 5.28) } });
    assert.ok([200, 201].includes(created.status));
    assert.equal(Number(created.data.sleep_hours), 5.28);
    const updated = await request(path, 'PATCH', { log_id: created.data.id, changes: { sleep_hours: values(5.28, 5.3) } });
    assert.equal(updated.status, 200);
    assert.equal(Number(updated.data.sleep_hours), 5.3);
    const tooPrecise = await request(path, 'PATCH', { log_id: created.data.id, changes: { sleep_hours: values(5.3, 5.281) } });
    assert.equal(tooPrecise.status, 400);
    const legacy = await request('/', 'POST', { logged_on: '2026-12-16', sleep_hours: '5.28' });
    assert.equal(legacy.status, 201);
    assert.equal(Number(legacy.data.sleep_hours), 5.28);
    const edited = await request(`/${legacy.data.id}`, 'PUT', { sleep_hours: 5.3 });
    assert.equal(edited.status, 200);
    assert.equal(Number(edited.data.sleep_hours), 5.3);
  });

  await t.test('daily movement totals preserve zero, validate ranges and can be cleared', async () => {
    const day = '2026-12-19';
    const fields = { active_energy_kcal: 320, exercise_minutes: 42, stand_hours: 0 };
    const changes = Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, values(null, value)]));
    const created = await request(`/by-date/${day}`, 'PATCH', { changes });
    assert.equal(created.status, 201);
    const readDay = async () => (await request(`?start_date=${day}&end_date=${day}`, 'GET')).data[0];
    const persisted = await readDay();
    for (const [field, value] of Object.entries(fields)) assert.equal(persisted[field], value);
    for (const [field, value] of Object.entries({ active_energy_kcal: -1, exercise_minutes: 1441, stand_hours: 25 })) {
      assert.equal((await request(`/by-date/${day}`, 'PATCH', {
        log_id: created.data.id, changes: { [field]: values(fields[field], value) },
      })).status, 400);
    }
    const updated = await request(`/${created.data.id}`, 'PUT', { stand_hours: 12, exercise_minutes: null });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.stand_hours, 12);
    assert.equal(updated.data.exercise_minutes, null);
    assert.equal(updated.data.active_energy_kcal, 320);
  });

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

  await t.test('activity goals use distinct log days, checked states, and calendar totals', async () => {
    const asOf = '2027-01-02';
    const createGoal = (metric, target_value, period = 'weekly', owner = user) =>
      request('-goals/tracked', 'POST', { title: metric ?? 'Missing metric', metric, target_value, period }, owner);
    assert.equal((await createGoal(undefined, 3)).status, 400);
    const gym = await createGoal('gym', 3);
    assert.equal(gym.status, 201);
    assert.equal((await createGoal('gym', 4)).status, 409);
    assert.equal((await createGoal('gym', 7, 'weekly', peer)).status, 400);
    assert.equal((await createGoal('gym', 3, 'monthly', peer)).status, 400);
    const gymPath = `-goals/${gym.data.id}`;
    assert.equal((await request(`${gymPath}?date=${asOf}`, 'PUT', { target_value: 4 })).data.target_value, '4.00');
    assert.equal((await request(`${gymPath}/period-progress?date=${asOf}`, 'PUT', { period: 'weekly', current_value: 4 })).status, 404);
    for (const [metric, target] of [['steps', 30000], ['walked', 4], ['mobility', 3], ['weight', 3]]) {
      assert.equal((await createGoal(metric, target)).status, 201);
    }

    const patch = (date, changes, log_id) => request(`/by-date/${date}`, 'PATCH', { changes, log_id });
    const readDay = async date => (await request(`?start_date=${date}&end_date=${date}`, 'GET')).data[0];
    const [sunday, monday, friday, saturday, tomorrow] = await Promise.all(
      ['2026-12-27', '2026-12-28', '2027-01-01', asOf, '2027-01-03'].map(readDay));
    for (const [saved, changes] of [
      [sunday, { gym: values(null, true), steps: values(null, 5000) }],
      [monday, { gym: values(null, true), walked: values(null, true), steps: values(null, 8000), weight: values(null, 72) }],
      [friday, { steps: values(null, 0), mobility: values(null, true) }],
      [saturday, { gym: values(null, true) }],
      [tomorrow, { gym: values(null, true), steps: values(null, 6000) }],
    ]) {
      assert.equal((await patch(saved.logged_on.slice(0, 10), changes, saved.id)).status, 200);
    }
    assert.equal((await patch(asOf, { gym: values(null, true) }, saturday.id)).status, 200);
    assert.equal((await patch(asOf, { steps: values(null, 1.5) }, saturday.id)).status, 400);
    assert.equal((await patch(asOf, { gym: values(true, 'yes') }, saturday.id)).status, 400);
    assert.equal((await readDay('2027-01-01')).steps, 0);
    assert.equal((await readDay(asOf)).steps, null);
    assert.equal((await request(`/by-date/${asOf}`, 'PATCH', { changes: { gym: values(null, true) } }, peer)).status, 200);
    const totals = async () => Object.fromEntries((await request(`-goals/?date=${asOf}`, 'GET')).data
      .filter(goal => goal.metric).map(goal => [goal.metric, Number(goal.current_value)]));
    assert.deepEqual(await totals(), { gym: 2, steps: 8000, mobility: 1, walked: 1, weight: 1 });
    const setGymMinimum = minimum_minutes => request(`${gymPath}?date=${asOf}`, 'PUT', { minimum_minutes });
    const walking = await request('-goals/tracked', 'POST', {
      title: '30-minute walk', metric: 'walked', period: 'daily', target_value: 1, minimum_minutes: 30,
    });
    assert.equal(walking.status, 201);
    const readWalking = async date => Number((await request(`-goals/${walking.data.id}?date=${date}`, 'GET')).data.current_value);
    assert.equal(await readWalking('2026-12-28'), 0, 'old check-ins have no known duration');
    assert.equal((await setGymMinimum(45)).data.minimum_minutes, 45);
    assert.equal((await setGymMinimum(45.5)).status, 400);
    assert.equal((await request('-goals/tracked', 'POST', {
      title: 'Invalid timed steps', metric: 'steps', period: 'daily', target_value: 8000, minimum_minutes: 30,
    })).status, 400);
    assert.equal((await patch('2026-12-28', { walking_minutes: values(null, 29), gym_minutes: values(null, 44) }, monday.id)).status, 200);
    assert.equal((await patch(asOf, { gym_minutes: values(null, 45) }, saturday.id)).status, 200);
    assert.equal((await patch(asOf, { gym_minutes: values(45, 1441) }, saturday.id)).status, 400);
    assert.equal((await totals()).gym, 1, 'only the day that meets the gym minimum counts');
    assert.equal(await readWalking('2026-12-28'), 0);
    assert.equal((await request(`/${monday.id}`, 'PUT', { walking_minutes: 30 })).data.walking_minutes, 30);
    assert.equal(await readWalking('2026-12-28'), 1);
    const legacy = await request('/', 'POST', { logged_on: '2027-01-03', walked: true, walking_minutes: 35 });
    assert.equal(legacy.data.walking_minutes, 35);
    assert.equal(await readWalking('2027-01-03'), 1);
    assert.equal((await setGymMinimum(null)).data.minimum_minutes, null);
    assert.equal((await totals()).gym, 2, 'removing the minimum restores checked-day tracking');
    assert.equal((await patch(asOf, { gym: values(true, null) }, saturday.id)).data.gym, null);
    assert.equal((await totals()).gym, 1);
    assert.equal((await request(`${gymPath}?date=2027-01-04`, 'GET')).data.current_value, '0');
    assert.equal((await request(`${gymPath}?date=${asOf}`, 'GET', undefined, peer)).status, 404);
  });

  await t.test('healthy meals goals count only qualifying ratings and recalculate after edits and deletes', async () => {
    const asOf = '2027-01-02';
    const owner = migratedUser;
    const create = (metric, period, target_value, extra = {}) => request('-goals/tracked', 'POST',
      { title: metric, metric, period, target_value, ...extra }, owner);
    const write = (date, metrics, userId = owner) => request('/by-date/' + date, 'PATCH', {
      changes: Object.fromEntries(Object.entries(metrics).map(([field, value]) => [field, values(null, value)])),
    }, userId);
    const mealsMetric = 'healthy_meals_rating';
    assert.equal((await create(mealsMetric, 'weekly', 3)).status, 400);
    assert.equal((await create(mealsMetric, 'weekly', 3, { minimum_meals_rating: 6 })).status, 400);
    assert.equal((await create(mealsMetric, 'daily', 2, { minimum_meals_rating: 4 })).status, 400);
    const weekly = await create(mealsMetric, 'weekly', 3, { minimum_meals_rating: 4 });
    const daily = await create(mealsMetric, 'daily', 1, { minimum_meals_rating: 4 });
    const move = await create('active_energy_kcal', 'weekly', 800);
    const exercise = await create('exercise_minutes', 'weekly', 75);
    const sleep = await create('sleep_hours', 'daily', 5.28);
    const stand = await create('stand_hours', 'daily', 12);
    for (const goal of [weekly, daily, move, exercise, sleep, stand]) assert.equal(goal.status, 201);
    assert.equal((await create('stand_hours', 'weekly', 12)).status, 400);
    assert.equal((await create('sleep_hours', 'daily', 5.281)).status, 400);
    assert.equal((await write('2026-12-27', { [mealsMetric]: 5, active_energy_kcal: 600 })).status, 201);
    assert.equal((await write('2026-12-28', { [mealsMetric]: 3, active_energy_kcal: 100, exercise_minutes: 15 })).status, 201);
    assert.equal((await write('2026-12-29', { [mealsMetric]: 0 })).status, 400);
    assert.equal((await write('2026-12-29', { exercise_minutes: 10 })).status, 201);
    const log = await write(asOf, { [mealsMetric]: 4, active_energy_kcal: 320, exercise_minutes: 42, sleep_hours: 5.28, stand_hours: 10 });
    assert.equal(log.data[mealsMetric], 4);
    assert.equal((await write('2026-12-30', { [mealsMetric]: 5 }, peer)).status, 201);
    const path = goal => `-goals/${goal.data.id}?date=${asOf}`;
    const progress = async goal => Number((await request(path(goal), 'GET', undefined, owner)).data.current_value);
    assert.deepEqual(await Promise.all([weekly, daily, move, exercise, sleep, stand].map(progress)), [1, 1, 420, 67, 5.28, 10]);
    assert.equal(Number((await request(path(weekly), 'PUT', { minimum_meals_rating: 3 }, owner)).data.current_value), 2);
    assert.equal((await request(`/${log.data.id}`, 'DELETE', undefined, peer)).status, 404);
    assert.equal((await request(`/${log.data.id}`, 'DELETE', undefined, owner)).status, 200);
    assert.equal(await progress(weekly), 1);
    assert.equal(await progress(daily), 0);
  });
});
