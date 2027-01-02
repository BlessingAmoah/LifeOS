const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
require('tsx/cjs');

test('Net worth snapshots and monthly targets save all or nothing', async t => {
  // Disposable PostgreSQL cluster with only a private Unix socket; never use DATABASE_URL from the environment.
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = resolve(`.finance-atomic-${process.pid}`);
  mkdirSync(dir, { mode: 0o700 });
  let started = false;
  let pool;
  t.after(async () => {
    await pool?.end();
    if (started) execFileSync(resolve(bin, 'pg_ctl'), ['-D', dir, '-m', 'fast', 'stop']);
    rmSync(dir, { recursive: true });
  });
  execFileSync(resolve(bin, 'initdb'), ['-D', dir, '-U', 'postgres', '-A', 'trust', '--no-sync']);
  execFileSync(resolve(bin, 'pg_ctl'), ['-D', dir, '-l', `${dir}/log`, '-o', `-h '' -k '${dir}'`, 'start']);
  started = true;
  execFileSync(process.execPath, [resolve(__dirname, '../../database/scripts/migrate.js')], {
    cwd: resolve(__dirname, '../../database'), stdio: 'ignore',
    env: { ...process.env, DATABASE_URL: `postgresql://postgres@localhost/postgres?host=${dir}&port=5432` },
  });
  pool = new Pool({ host: dir, user: 'postgres', database: 'postgres', port: 5432, ssl: false });
  const user = randomUUID();
  await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1, 'atomic@example.test', 'x')`, [user]);
  for (const [path, exports] of [
    ['../src/config/db', pool],
    ['../src/middleware/auth.middleware', { authenticate(req, res, next) { req.userId = user; next(); } }],
  ]) require.cache[require.resolve(path)] = { exports, loaded: true };
  const app = express().use(express.json())
    .use('/net-worth', require('../src/routes/net-worth').default)
    .use('/budgets/workspace', require('../src/routes/budgetWorkspace').default)
    .use('/budgets', require('../src/routes/budgets').default);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const call = async (path, method, body, status) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(response.status, status, `${method} ${path}: ${await response.clone().text()}`);
    return response.status === 204 ? null : response.json().catch(() => null);
  };
  const count = async (sql, args = []) => Number((await pool.query(sql, args)).rows[0].count);
  const failWhen = async (table, condition) => pool.query(`
    CREATE OR REPLACE FUNCTION test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced'; END $$;
    CREATE TRIGGER test_fail BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION test_fail();`);
  const stopFailing = table => pool.query(`DROP TRIGGER test_fail ON ${table}`);

  await call('/net-worth/not-a-uuid', 'GET', null, 400);
  await call('/net-worth/not-a-uuid', 'DELETE', null, 400);
  const snapshot = { snapshot_date: '2026-03-01', total_assets: 100, total_liabilities: 40,
    assets: [{ category: 'Cash', amount: 100 }], liabilities: [{ category: 'Card', amount: 40 }] };
  await call('/net-worth', 'POST', { ...snapshot, assets: [{ category: '', amount: 100 }] }, 400);
  await call('/net-worth', 'POST', { ...snapshot, total_assets: 1e11 }, 400);
  await failWhen('net_worth_liabilities', 'true');
  await call('/net-worth', 'POST', snapshot, 500);
  await stopFailing('net_worth_liabilities');
  assert.equal(await count('SELECT COUNT(*) FROM net_worth_snapshots'), 0, 'failed item insert must roll back the snapshot');
  const saved = await call('/net-worth', 'POST', snapshot, 201);
  assert.equal(await count('SELECT COUNT(*) FROM net_worth_assets'), 1);
  await call('/net-worth', 'POST', snapshot, 409);
  const other = await call('/net-worth', 'POST', { ...snapshot, snapshot_date: '2026-04-01' }, 201);
  await call(`/net-worth/${other.snapshot?.id ?? other.id}`, 'PUT', { snapshot_date: '2026-03-01' }, 409);
  assert.ok(saved);

  const plannerRows = () => count(`SELECT COUNT(*) FROM budget_plans WHERE user_id = $1 AND category = 'Bonus'`, [user]);
  const months = [{ month: '2026-01-01', planned: '10.00' }, { month: '2026-02-01', planned: '13.13' }];
  await failWhen('budget_plans', 'NEW.planned = 13.13');
  await call('/budgets/planner/months?currency=USD', 'PUT', { entry_type: 'income', category: 'Bonus', months }, 500);
  await stopFailing('budget_plans');
  assert.equal(await plannerRows(), 0, 'a failed month must roll back earlier months');
  await call('/budgets/planner/months?currency=USD', 'PUT', { entry_type: 'income', category: 'Bonus', months }, 204);
  assert.equal(await plannerRows(), 2);
  await call('/budgets/planner/months?currency=USD', 'PUT', { entry_type: 'income', category: 'Bonus',
    months: [{ month: '2026-01-01', planned: null }] }, 204);
  assert.equal(await plannerRows(), 1);

  const targets = () => pool.query(`SELECT entry_on::text AS month, amount::text FROM budget_workspace_entries
    WHERE user_id = $1 AND kind = 'target' ORDER BY entry_on`, [user]).then(result => result.rows);
  const row = { currency: 'USD', category: 'Reserve', account: 'Bank' };
  await call('/budgets/workspace/targets/savings', 'PUT', { ...row, months: [{ month: '2026-01-01', amount: '5.00' }] }, 204);
  await failWhen('budget_workspace_entries', 'NEW.amount = 13.13');
  await call('/budgets/workspace/targets/savings', 'PUT', { ...row,
    months: [{ month: '2026-01-01', amount: null }, { month: '2026-02-01', amount: '13.13' }] }, 500);
  await stopFailing('budget_workspace_entries');
  assert.deepEqual(await targets(), [{ month: '2026-01-01', amount: '5.00' }], 'a failed month must keep earlier months unchanged');
  await call('/budgets/workspace/targets/savings', 'PUT', { ...row,
    months: [{ month: '2026-01-01', amount: '6.00' }, { month: '2026-02-01', amount: '7.00' }] }, 204);
  assert.deepEqual(await targets(), [{ month: '2026-01-01', amount: '6.00' }, { month: '2026-02-01', amount: '7.00' }]);
  await call('/budgets/workspace/targets/debt', 'PUT', { ...row, months: [{ month: '2026-01-01', amount: '1.00' }] }, 400);
});
