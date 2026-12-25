const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const test = require('node:test');
const express = require('express');
const { Pool } = require('pg');

const socket = process.env.LIFEOS_TEST_PG_SOCKET;

test('guided planner period reviews', { skip: !socket }, async t => {
  assert.ok(socket.startsWith('/'), 'Use a disposable local PostgreSQL socket');
  process.env.JWT_SECRET = 'test-only-secret';
  const database = require('../dist/config/db').default;
  const { generateToken } = require('../dist/utils/jwt');
  const schema = `period_review_${randomUUID().replaceAll('-', '')}`;
  const pg = new Pool({ host: socket, port: Number(process.env.LIFEOS_TEST_PG_PORT || 55434), database: 'postgres', ssl: false, options: `-c search_path=${schema},public` });
  await pg.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => { await pg.query(`DROP SCHEMA ${schema} CASCADE`); await pg.end(); });
  t.mock.method(database, 'query', (...args) => pg.query(...args));
  await pg.query('CREATE TABLE users (id uuid PRIMARY KEY); CREATE TABLE habits (id uuid PRIMARY KEY, user_id uuid REFERENCES users(id));');
  for (const migration of ['070_add_planner_tasks.sql', '075_add_planner_todos.sql', '082_add_recurring_planner_tasks.sql',
    '083_archive_converted_planner_activities.sql', '087_review_planner_overlaps.sql', '088_add_quarterly_planner_repeats.sql']) {
    await pg.query(await readFile(join(__dirname, '../../database/migrations', migration), 'utf8'));
  }
  const app = express();
  app.use(express.json());
  app.use('/planner-tasks', require('../dist/routes/planner-tasks').default);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const user = randomUUID();
  const other = randomUUID();
  await pg.query('INSERT INTO users VALUES ($1), ($2)', [user, other]);
  const call = (path, { body, owner = user } = {}) => fetch(`http://127.0.0.1:${server.address().port}/planner-tasks${path}`, {
    method: body ? 'PATCH' : 'GET', headers: { authorization: `Bearer ${generateToken({ userId: owner })}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  const review = async (period, date) => {
    const response = await call(`/period-review?period=${period}&date=${date}`);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const add = async (period, date, { owner = user, completed = false, archived = false } = {}) => {
    const { rows: [{ id }] } = await pg.query(`
      INSERT INTO planner_tasks (user_id, period, starts_on, due_on, title, notes, completed_at, converted_at)
      VALUES ($1, $2, CASE WHEN $2 NOT IN ('todo', 'resolution') THEN $3::date END,
        CASE WHEN $2 = 'todo' THEN $3::date END, $2, 'Keep these notes',
        CASE WHEN $4 THEN NOW() END, CASE WHEN $5 THEN NOW() END) RETURNING id`,
    [owner, period, date, completed, archived]);
    return id;
  };
  const bucket = (date, total, completed) => ({ date, total, completed });

  await t.test('normalizes selected periods and separates dated activity from child plans', async () => {
    const monthly = await add('monthly', '2027-01-01', { completed: true });
    const quarterly = await add('quarterly', '2027-01-01', { completed: true });
    const yearly = await add('yearly', '2027-01-01');
    const weekly = await add('weekly', '2026-12-28');
    for (const [period, date, flags] of [
      ['monthly', '2026-12-01'], ['monthly', '2027-02-01'],
      ['monthly', '2027-01-01', { owner: other }], ['monthly', '2027-01-01', { archived: true }],
      ['weekly', '2027-01-04'], ['weekly', '2027-01-04', { completed: true }],
      ['weekly', '2027-01-04', { owner: other }], ['weekly', '2027-01-04', { archived: true }],
      ['weekly', '2027-01-25', { completed: true }], ['weekly', '2027-02-01'],
      ['quarterly', '2026-10-01'], ['quarterly', '2027-04-01'],
      ['resolution', null, { completed: true }], ['todo', null],
      ['daily', '2026-12-31', { completed: true }], ['daily', '2027-01-01', { completed: true }],
      ['daily', '2027-01-31'], ['daily', '2027-02-01', { completed: true }],
      ['todo', '2027-01-04', { completed: true }], ['todo', '2027-01-31'], ['todo', '2027-02-01', { completed: true }],
      ['daily', '2027-01-05', { owner: other }], ['todo', '2027-01-05', { archived: true }],
    ]) await add(period, date, flags);

    const { rows: [{ id: series_id }] } = await pg.query(`
      INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes, ends_before)
      VALUES ($1, '2026-12-30', 'daily', 'Repeat', '', '2027-01-05') RETURNING id`, [user]);
    await pg.query(`
      INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes, converted_at)
      VALUES ($1, '2027-01-01', 'daily', 'Other user', '', NULL), ($2, '2027-01-01', 'daily', 'Archived', '', NOW())`,
    [other, user]);
    await pg.query(`INSERT INTO planner_task_occurrences (series_id, scheduled_on, due_on, completed_at, deleted) VALUES
      ($1, '2026-12-30', '2027-01-02', NOW(), false),
      ($1, '2027-01-01', '2027-01-10', NULL, false),
      ($1, '2027-01-02', '2027-01-02', NULL, true),
      ($1, '2027-01-03', '2027-02-01', NULL, false),
      ($1, '2027-01-04', '2027-01-04', NOW(), false)`, [series_id]);

    const month = await review('monthly', '2027-01-15');
    assert.deepEqual(month.items.map(item => item.id), [monthly]);
    assert.deepEqual(Object.keys(month.items[0]).sort(), ['completed_at', 'id', 'notes', 'review_version', 'title']);
    assert.match(month.items[0].review_version, /^r:\d+$/);
    assert.ok(Number.isFinite(Date.parse(month.items[0].completed_at)));
    assert.deepEqual(month.dated, { total: 7, completed: 4 });
    assert.deepEqual(month.breakdown, [
      bucket('2027-01-04', 2, 1), bucket('2027-01-11', 0, 0), bucket('2027-01-18', 0, 0), bucket('2027-01-25', 1, 1),
    ]);
    for (const [period, date, id, dated, breakdown] of [
      ['weekly', '2027-01-03', weekly, { total: 4, completed: 3 }, []],
      ['quarterly', '2027-03-31', quarterly, { total: 10, completed: 6 }, []],
      ['yearly', '2027-12-31', yearly, { total: 10, completed: 6 }, [
        bucket('2027-01-01', 1, 1), bucket('2027-04-01', 1, 0), bucket('2027-07-01', 0, 0), bucket('2027-10-01', 0, 0),
      ]],
    ]) {
      const result = await review(period, date);
      assert.deepEqual(result.items.map(item => item.id), [id]);
      assert.deepEqual(result.dated, dated);
      assert.deepEqual(result.breakdown, breakdown);
    }
    assert.deepEqual(await review('weekly', '2027-03-15'), { items: [], dated: { total: 0, completed: 0 }, breakdown: [] });
    for (const query of ['period=daily&date=2027-01-15', 'period=monthly&date=2027-02-29']) {
      assert.equal((await call(`/period-review?${query}`)).status, 400);
    }
  });

  await t.test('only normalized, current, open owner plan items can be completed or moved', async () => {
    const from = '2027-05-03';
    const to = '2027-05-17';
    const id = await add('weekly', from);
    const [item] = (await review('weekly', from)).items;
    const patch = (overrides, owner, task = id) => call(`/${task}/period-review`, { owner, body: {
      period: 'weekly', action: 'complete', from, expected_review: item.review_version, ...overrides,
    } });
    const stale = async response => {
      assert.equal(response.status, 409, await response.clone().text());
      assert.equal((await response.json()).code, 'stale_review');
    };
    for (const overrides of [
      { period: 'daily' }, { from: '2027-05-04' }, { expected_review: undefined }, { expected_review: 's:3:0' },
      { action: 'move' }, { action: 'move', to: from }, { action: 'move', to: '2027-04-26' },
      { action: 'move', to: '2027-05-18' }, { to },
    ]) assert.equal((await patch(overrides)).status, 400);
    await stale(await patch({}, other));
    await stale(await patch({ period: 'monthly', from: '2027-05-01' }));
    await stale(await patch({ from: '2027-04-26' }));
    assert.equal((await patch({ action: 'move', to })).status, 204);
    await stale(await patch({ action: 'move', to }));
    assert.deepEqual((await review('weekly', from)).items, []);
    const [moved] = (await review('weekly', to)).items;
    assert.deepEqual(moved, { ...item, review_version: moved.review_version });
    assert.notEqual(moved.review_version, item.review_version);

    const completeMoved = options => patch({ from: to, expected_review: moved.review_version, ...options });
    const results = await Promise.all([completeMoved(), completeMoved({ action: 'move', to: '2027-05-24' })]);
    assert.deepEqual(results.map(response => response.status).sort(), [204, 409]);
    await stale(results.find(response => response.status === 409));
    const currentDate = results[0].status === 204 ? to : '2027-05-24';
    const [current] = (await review('weekly', currentDate)).items;
    if (!current.completed_at) {
      assert.equal((await patch({ from: currentDate, expected_review: current.review_version })).status, 204);
    }
    const [completed] = (await review('weekly', currentDate)).items;
    assert.ok(completed.completed_at);
    await stale(await patch({ action: 'move', from: currentDate, to: '2027-05-31', expected_review: completed.review_version }));

    const edit = await add('weekly', from);
    const [original] = (await review('weekly', from)).items;
    await pg.query(`UPDATE planner_tasks SET notes = 'Edited' WHERE id = $1`, [edit]);
    await stale(await patch({ expected_review: original.review_version }, user, edit));
    const { rows: [{ version }] } = await pg.query(`UPDATE planner_tasks SET converted_at = NOW() WHERE id = $1
      RETURNING 'r:' || xmin::text AS version`, [edit]);
    await stale(await patch({ expected_review: version }, user, edit));
    const { rows: [{ id: series }] } = await pg.query(`INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes)
      VALUES ($1, $2, 'weekly', 'Repeat', '') RETURNING id`, [user, from]);
    assert.equal((await patch({}, user, `${series}.${from}`)).status, 400);
    assert.equal((await pg.query('SELECT 1 FROM planner_task_occurrences WHERE series_id = $1', [series])).rowCount, 0);
  });

  await t.test('the last supported review week excludes dates outside the supported calendar', async () => {
    const owner = randomUUID();
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    await add('daily', '9998-12-31', { owner, completed: true });
    await add('daily', '9999-01-01', { owner });
    const response = await call('/period-review?period=weekly&date=9998-12-31', { owner });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).dated, { total: 1, completed: 1 });
  });
});
