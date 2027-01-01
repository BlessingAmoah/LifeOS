const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const test = require('node:test');
const express = require('express');
const { Pool } = require('pg');

const socket = process.env.LIFEOS_TEST_PG_SOCKET;

test('day review guards each occurrence against concurrent changes', { skip: !socket }, async t => {
  assert.ok(socket.startsWith('/'), 'Use a disposable local PostgreSQL socket');
  process.env.JWT_SECRET = 'test-only-secret';
  const database = require('../dist/config/db').default;
  const { generateToken } = require('../dist/utils/jwt');
  const schema = `review_${randomUUID().replaceAll('-', '')}`;
  const pg = new Pool({ host: socket, port: Number(process.env.LIFEOS_TEST_PG_PORT || 55434), database: 'postgres', ssl: false, options: `-c search_path=${schema},public` });
  await pg.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => { await pg.query(`DROP SCHEMA ${schema} CASCADE`); await pg.end(); });
  t.mock.method(database, 'query', (...args) => pg.query(...args));
  t.mock.method(database, 'connect', () => pg.connect());
  await pg.query(`
    CREATE TABLE users (id uuid PRIMARY KEY);
    CREATE TABLE habits (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id),
      name text NOT NULL, category text, identity_link text, frequency text, created_at timestamp DEFAULT now()
    );
    CREATE TABLE habit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), habit_id uuid NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
      completed_on date NOT NULL, created_at timestamp DEFAULT now(), UNIQUE (habit_id, completed_on)
    );
  `);
  for (const migration of ['010_add_habit_status.sql', '070_add_planner_tasks.sql', '075_add_planner_todos.sql',
    '076_add_habit_schedule.sql', '082_add_recurring_planner_tasks.sql', '083_archive_converted_planner_activities.sql',
    '087_review_planner_overlaps.sql', '088_add_quarterly_planner_repeats.sql', '119_add_goal_status_and_promotion_tracker.sql',
    '122_add_life_area_goal_milestones.sql', '124_add_habit_weekly_target.sql', '126_add_released_goal_status.sql']) {
    await pg.query(await readFile(join(__dirname, '../../database/migrations', migration), 'utf8'));
  }
  const app = express();
  app.use(express.json());
  app.use('/planner-tasks', require('../dist/routes/planner-tasks').default);
  app.use('/habits', require('../dist/routes/habits').default);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const user = randomUUID();
  const other = randomUUID();
  await pg.query('INSERT INTO users VALUES ($1), ($2)', [user, other]);
  const call = (path, method = 'GET', data, owner = user) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { authorization: `Bearer ${generateToken({ userId: owner })}`, 'content-type': 'application/json' },
    body: data && JSON.stringify(data), signal: AbortSignal.timeout(5000),
  });
  const stale = async response => {
    assert.equal(response.status, 409, await response.clone().text());
    assert.equal((await response.json()).code, 'stale_review');
  };
  const date = '2026-12-21';
  const next = '2026-12-22';
  const after = '2026-12-23';
  const tasks = '/planner-tasks';
  const list = async (period, day = date) => (await call(`${tasks}?period=${period}&date=${day}`)).json();
  const taskPatch = (id, action, data, owner) => call(`${tasks}/${id}/${action}`, 'PATCH', data, owner);
  const complete = (id, expected_review, review_on = date, owner) =>
    taskPatch(id, 'completion', { completed: true, review_on, expected_review }, owner);
  const move = (id, expected_review, from = date, to = next) =>
    taskPatch(id, 'reschedule', { from, to, expected_review });
  const text = { title: 'Review notes', notes: '' };

  await t.test('task edits and moves are conflicts, but an independent task can still complete', async () => {
    const task = randomUUID();
    const todo = randomUUID();
    for (const [capture_id, period] of [[task, 'daily'], [todo, 'todo']]) {
      assert.equal((await call(tasks, 'POST', { ...text, period, date, due_on: period === 'todo' ? date : null, capture_id })).status, 201);
    }
    const [dayRow] = await list('daily');
    const [todoRow] = await list('todo');
    await stale(await complete(task, dayRow.review_version, date, other));

    assert.equal((await call(`${tasks}/${todo}`, 'PUT', { ...text, notes: 'Changed', period: 'todo', date, due_on: date })).status, 204);
    await stale(await move(todo, todoRow.review_version));
    assert.equal((await complete(task, dayRow.review_version)).status, 204);
    await stale(await complete(task, dayRow.review_version));
    const [edited] = await list('todo');
    assert.equal((await move(todo, edited.review_version)).status, 204);
    await stale(await move(todo, edited.review_version));
    await stale(await complete(todo, edited.review_version));
    const [moved] = await list('todo', next);
    assert.equal(moved.due_on, next);
    assert.equal(moved.completed_at, null);
    assert.equal(moved.notes, 'Changed');
  });

  await t.test('repeating occurrence ignores unrelated history but rejects its own changes and effective edits', async () => {
    const series = randomUUID();
    assert.equal((await call(`${tasks}/recurring`, 'POST', { ...text, date, repeat_rule: 'daily', capture_id: series })).status, 201);
    const id = `${series}.${date}`;
    const following = `${series}.${next}`;
    const get = async day => (await list('todo', day)).find(row => row.id === `${series}.${day}`);
    const original = await get(date);
    assert.equal((await taskPatch(following, 'completion', { completed: true })).status, 204);
    assert.equal((await move(id, original.review_version)).status, 204);
    await stale(await complete(id, original.review_version));
    const moved = (await list('todo', next)).find(row => row.id === id);
    assert.equal(moved.due_on, next);
    assert.equal((await call(`${tasks}/${id}`, 'PUT', { ...text, title: 'Updated series', period: 'todo',
      date: next, scope: 'future' })).status, 204);
    await stale(await complete(id, moved.review_version, next));
    const updated = (await list('todo', next)).find(row => row.id === id);
    assert.equal((await complete(id, updated.review_version, next)).status, 204);
  });

  await t.test('habit review checks schedule and occurrence logs, including absence, without touching other periods', async () => {
    const { id } = await (await call('/habits', 'POST', { name: 'Read', frequency: 'weekly' })).json();
    const logs = `/habits/${id}/logs`;
    const read = async () => (await (await call('/habits')).json()).find(row => row.id === id);
    const snapshot = async (from, until) => {
      const habit = await read();
      return `${habit.review_version}|${habit.calendarDataWithStatus.filter(log => log.date >= from && log.date < until)
        .map(log => `${log.date}:${log.version}`).sort().join(',')}`;
    };
    const write = (status, completed_on, expected_review) => call(logs, 'POST', { status, completed_on, expected_review });
    const until = '2026-12-28';
    const initial = await snapshot(date, until);
    assert.equal((await write('completed', '2026-12-14')).status, 201);
    assert.equal((await write('partial', next)).status, 201);
    await stale(await write('not_today', date, initial));
    assert.equal((await read()).calendarDataWithStatus.some(log => log.date === date), false);

    const latest = await snapshot(date, until);
    const results = await Promise.all([write('completed', date, latest), write('not_today', date, latest)]);
    assert.deepEqual(results.map(response => response.status).sort(), [201, 409]);
    await stale(results.find(response => response.status === 409));
    const previous = await snapshot(until, '2027-01-04');
    assert.equal((await call(`/habits/${id}`, 'PUT', { frequency: 'daily' })).status, 200);
    await stale(await write('completed', until, previous));
    assert.equal((await write('partial', after)).status, 201);
    assert.equal((await write('completed', after, await snapshot(after, '2026-12-24'))).status, 201);
  });

  await t.test('a times-per-week habit reviews each day of its week on its own', async () => {
    const { id } = await (await call('/habits', 'POST', { name: 'Gym', frequency: 'weekly', weekly_target: 3 })).json();
    const read = async () => (await (await call('/habits')).json()).find(row => row.id === id);
    const snapshot = async day => {
      const habit = await read();
      return `${habit.review_version}|${habit.calendarDataWithStatus.filter(log => log.date === day)
        .map(log => `${log.date}:${log.version}`).join(',')}`;
    };
    const write = (completed_on, expected_review, status = 'completed') =>
      call(`/habits/${id}/logs`, 'POST', { status, completed_on, expected_review });
    assert.equal((await read()).weekly_target, 3);
    const tuesday = await snapshot(next);
    assert.equal((await write(date)).status, 201);
    assert.equal((await write(next, tuesday)).status, 201, 'another logged day in the week does not make Tuesday stale');
    await stale(await write(next, tuesday, 'not_today'));
    assert.equal((await write(after, await snapshot(after))).status, 201);
    assert.deepEqual((await read()).calendarDataWithStatus.map(log => log.date).sort(), [date, next, after]);
    assert.equal((await (await call(`/habits/${id}`, 'PUT', { frequency: 'daily' })).json()).weekly_target, 1);
  });
});
