const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client, Pool } = require('pg');
const express = require('express');
require('tsx/cjs');

test('planner actuals preserve record precedence and longer targets stay separate from monthly plans and review', async t => {
  // Disposable PostgreSQL cluster with only a private Unix socket; never use DATABASE_URL.
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = resolve(`.budget-${process.pid}`);
  mkdirSync(dir, { mode: 0o700 });
  let started = false;
  const config = { host: dir, user: 'postgres', database: 'postgres', port: 5432, ssl: false };
  const db = new Client(config);
  const pool = new Pool(config);
  t.after(async () => {
    await pool.end();
    await db.end();
    if (started) execFileSync(resolve(bin, 'pg_ctl'), ['-D', dir, '-m', 'fast', 'stop']);
    rmSync(dir, { recursive: true });
  });
  execFileSync(resolve(bin, 'initdb'), ['-D', dir, '-U', 'postgres', '-A', 'trust', '--no-sync']);
  execFileSync(resolve(bin, 'pg_ctl'), ['-D', dir, '-l', `${dir}/log`, '-o', `-h '' -k '${dir}'`, 'start']);
  started = true;
  await db.connect();
  const user = randomUUID();
  await db.query(`CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE transactions(id uuid DEFAULT gen_random_uuid(), user_id uuid, transaction_date date,
      currency varchar(3), type varchar(20), category varchar(100), amount numeric(12,2),
      description text, statement_import_batch_id uuid, refund_of_id uuid, UNIQUE (user_id, id))`);
  await db.query('INSERT INTO users VALUES ($1)', [user]);
  for (const migration of ['064_add_budget_plans', '065_add_budget_category_groups', '073_add_budget_manual_actuals',
    '098_add_budget_workspace_tabs', '099_add_reusable_budget_rows', '113_add_finance_category_catalog']) {
    await db.query(readFileSync(resolve(__dirname, '../../database/migrations', `${migration}.sql`), 'utf8'));
  }
  for (const [path, exports] of [
    ['../src/config/db', pool],
    ['../src/middleware/auth.middleware', { authenticate(req, res, next) { req.userId = user; next(); } }],
  ]) require.cache[require.resolve(path)] = { exports, loaded: true };
  const app = express().use(express.json()).use(require('../src/routes/budgets').default);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const url = (path, period) => `http://127.0.0.1:${server.address().port}/${path}?date=2026-12-16&currency=USD&period=${period}`;
  const get = async (period = 'monthly', path = 'planner') => {
    const response = await fetch(url(path, period));
    assert.equal(response.status, 200);
    return response.json();
  };
  const put = async (amount, status = 204, period = 'monthly') => {
    const response = await fetch(url('planner/actual', period), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_type: 'expense', category: ' Food ', amount }),
    });
    assert.equal(response.status, status);
  };
  for (const bad of ['-1', '1.222', 0, '']) await put(bad, 400);
  await put('3', 400, 'yearly');
  await db.query(`INSERT INTO transactions(user_id,transaction_date,currency,type,category,amount) VALUES
    ($1,'2027-01-01','USD','expense','Food',10), ($1,'2026-12-01','EUR','expense','Food',10),
    ($1,'2026-12-01','USD','transfer','Food',10), (gen_random_uuid(),'2026-12-01','USD','expense','Food',10)`, [user]);
  await put('0');
  assert.equal((await get())[0].actual, '0.00');
  await put('12.34');
  await put('20', 204, 'weekly');
  assert.deepEqual((await get('quarterly')).map(row => row.actual), ['12.34']);
  assert.deepEqual(await get('monthly', 'review'), []);
  assert.equal((await get('weekly'))[0].period_start, '2026-12-14');
  await db.query(`INSERT INTO transactions(user_id,transaction_date,currency,type,category,amount,statement_import_batch_id,refund_of_id)
    VALUES ($1,'2026-12-01','USD','expense',' FOOD ',5,gen_random_uuid(),null),
           ($1,'2026-12-31','USD','expense','food',-5,null,gen_random_uuid())`, [user]);
  await put('99', 409);
  const [row] = await get();
  assert.equal(row.actual, '0.00');
  assert.equal(row.manual_actual, '12.34');
  assert.deepEqual(row.records.map(r => [r.date, r.source, r.amount, r.currency]),
    [['2026-12-01', 'Statement import', '5.00', 'USD'], ['2026-12-31', 'Refund', '-5.00', 'USD']]);
  await put(null);
  assert.equal((await get())[0].manual_actual, null);
  assert.deepEqual((await get())[0].records, row.records);
  assert.equal((await get('weekly'))[0].actual, '20.00');
  await put(null, 204, 'weekly');
  assert.deepEqual(await get('weekly'), []);

  const setTarget = async (period, planned) => {
    const response = await fetch(url('planner', period), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry_type: 'expense', category: ' Food ', planned }),
    });
    assert.equal(response.status, 204, await response.text());
  };
  await setTarget('monthly', '30');
  await setTarget('weekly', '5');
  await db.query(readFileSync(resolve(__dirname, '../../database/migrations/077_add_quarterly_yearly_budget_plans.sql'), 'utf8'));
  await setTarget('quarterly', '90');
  await setTarget('yearly', '400');
  const target = period => get(period, 'planner/targets');
  assert.deepEqual(await target('quarterly'), [{
    period_start: '2026-10-01', entry_type: 'expense', category: 'Food', category_key: 'food', planned: '90.00', spending_group: null,
  }]);
  assert.equal((await target('yearly'))[0].period_start, '2026-01-01');
  assert.equal((await target('yearly'))[0].planned, '400.00');
  assert.equal((await get('quarterly'))[0].planned, '30.00');
  assert.equal((await get('yearly', 'review'))[0].planned, '30.00');
  assert.equal((await get('weekly'))[0].planned, '5.00');
  await setTarget('quarterly', '0');
  assert.equal((await target('quarterly'))[0].planned, '0.00');
  await setTarget('quarterly', null);
  assert.deepEqual(await target('quarterly'), []);
  assert.equal((await target('yearly'))[0].planned, '400.00');
  assert.equal((await get())[0].planned, '30.00');
  assert.equal((await (await fetch(url('planner/targets', 'yearly').replace('currency=USD', 'currency=GHS'))).json()).length, 0);

  const bulk = async (changes, status) => {
    const response = await fetch(url('planner/bulk', 'monthly'), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }),
    });
    assert.equal(response.status, status, await response.text());
  };
  const food = { entry_type: 'expense', category: 'fOoD', previous: '30.00', planned: '42.50' };
  const rent = { entry_type: 'expense', category: 'Rent', previous: null, planned: '0' };
  await bulk([food, { ...food, category: ' FOOD ' }], 400);
  await bulk([rent, { ...food, previous: '29.00' }], 409);
  assert.deepEqual((await target('monthly')).map(({ category, planned }) => [category, planned]), [['Food', '30.00']]);
  await bulk([food, rent], 204);
  assert.deepEqual((await target('monthly')).map(({ category, planned }) => [category, planned]),
    [['Food', '42.50'], ['Rent', '0.00']]);
  await bulk([{ ...food, previous: '42.50', planned: '50' }, rent], 409);
  const finalFood = (await get()).find(line => line.category === 'Food');
  assert.equal(finalFood.planned, '42.50');
  assert.deepEqual(finalFood.records, row.records);
  assert.equal((await target('yearly'))[0].planned, '400.00');
  assert.equal((await target('weekly'))[0].planned, '5.00');
  const manual = await fetch(url('planner/actual', 'monthly').replace('2026-12-16', '2026-11-01'), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entry_type: 'expense', category: 'Insurance', amount: '5' }),
  });
  assert.equal(manual.status, 204, await manual.text());
  const sheetResponse = await fetch(`${url('planner', 'yearly')}&view=sheet`);
  assert.equal(sheetResponse.status, 200);
  const sheet = await sheetResponse.json();
  assert.deepEqual(sheet.map(({ category, period_start, planned, actual }) => [category, period_start, planned, actual]), [
    ['Insurance', '2026-11-01', null, '5.00'],
    ['Food', '2026-12-01', '42.50', '0.00'],
    ['Rent', '2026-12-01', '0.00', null],
  ]);
  assert.ok(sheet.every(line => !('records' in line)));
  assert.equal((await fetch(`${url('planner', 'monthly')}&view=sheet`)).status, 400);
  await assert.rejects(db.query(`UPDATE budget_plans SET period_start = '2026-02-01' WHERE period = 'yearly'`),
    { code: '23514', constraint: 'budget_plans_start_check' });
});
