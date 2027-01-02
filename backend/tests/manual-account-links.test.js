const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
require('tsx/cjs');

test('Accounts can be linked, kept manual, or deleted, and Budget rows can be deleted', async t => {
  // Disposable PostgreSQL cluster with only a private Unix socket; never use DATABASE_URL from the environment.
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = resolve(`.manual-links-${process.pid}`);
  mkdirSync(dir, { mode: 0o700 });
  let started = false;
  const config = { host: dir, user: 'postgres', database: 'postgres', port: 5432, ssl: false };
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
  pool = new Pool(config);
  const [user, other] = [randomUUID(), randomUUID()];
  await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1, 'links@example.test', 'x'), ($2, 'other@example.test', 'x')`, [user, other]);
  let current = user;
  for (const [path, exports] of [
    ['../src/config/db', pool],
    ['../src/middleware/auth.middleware', { authenticate(req, res, next) { req.userId = current; next(); } }],
  ]) require.cache[require.resolve(path)] = { exports, loaded: true };
  const app = express().use(express.json())
    .use('/workspace', require('../src/routes/budgetWorkspace').default)
    .use('/accounts', require('../src/routes/financial-accounts').default);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const call = async (path, method = 'GET', body, status) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (status) assert.equal(response.status, status, await response.clone().text());
    return response.status === 204 ? null : response.json().catch(() => null);
  };
  const account = async (name, account_type, balance, currency = 'USD') =>
    (await call('/accounts', 'POST', { name, account_type, currency, institution_name: name, balance, balance_as_of: '2026-01-01' }, 201)).id;
  const entry = body => call('/workspace/entries/savings', 'POST',
    { currency: 'USD', period: null, balance: null, paid: true, kind: 'contribution', ...body }, 201);
  const shown = async id => (await call(`/accounts/${id}`)).account;
  const holding = async (name, currency = 'USD', accountId = null) => (await pool.query(`INSERT INTO investments
    (user_id, name, type, quantity, purchase_price, current_price, purchase_date, currency, financial_account_id, valuation_date)
    VALUES ($1, $2, 'stock', 1, 10, 100, '2026-01-01', $3, $4, '2026-01-01') RETURNING id`, [user, name, currency, accountId])).rows[0].id;

  // Manual savings accounts are never auto-linked and keep their latest tab balance as the manual base.
  const emergency = await account('Emergency', 'savings', '1000.00');
  await entry({ category: 'Emergency', account: '', amount: '200.00', date: '2026-02-01' });
  assert.equal((await shown(emergency)).balance, '1200.00');
  await call(`/accounts/${emergency}/balance-updates`, 'PUT', { manual: true }, 204);
  const manual = await shown(emergency);
  assert.deepEqual([manual.balance, manual.balance_source, manual.manual_balance, manual.tab_linked], ['1200.00', 'manual', true, false]);
  await entry({ category: 'Emergency', account: '', amount: '50.00', date: '2026-03-01' });
  assert.equal((await shown(emergency)).balance, '1200.00');
  await call('/accounts/' + emergency + '/balance-updates', 'PUT', { manual: 'yes' }, 400);
  const checking = await account('Everyday', 'checking', '10.00');
  await call(`/accounts/${checking}/balance-updates`, 'PUT', { manual: true }, 400);

  // Linking a Savings row (created on demand) turns manual off and adds later entries on top.
  const vacation = await account('Vacation', 'savings', '300.00');
  await call(`/accounts/${vacation}/balance-updates`, 'PUT', { manual: true }, 204);
  await call('/workspace/rows/savings/account', 'PUT', { category: 'Trip fund', account: 'Vacation', financial_account_id: vacation }, 404);
  await call('/workspace/rows/savings/account', 'PUT',
    { category: 'Trip fund', account: 'Vacation', financial_account_id: vacation, create: true }, 204);
  await entry({ category: 'Trip fund', account: 'Vacation', amount: '40.00', date: '2026-02-01' });
  const linked = await shown(vacation);
  assert.deepEqual([linked.balance, linked.manual_balance, linked.tab_linked], ['340.00', false, true]);

  // Holdings link to an investment account only in the same currency; manual investment accounts switch back to holdings.
  const brokerage = await account('Brokerage', 'investment', '5.00');
  const cad = await account('TFSA', 'investment', '5.00', 'CAD');
  await call(`/accounts/${brokerage}/balance-updates`, 'PUT', { manual: true }, 204);
  assert.equal((await shown(brokerage)).balance_mode, 'balance');
  const [loose, moved, foreign] = [await holding('VTI'), await holding('QQQ', 'USD', null), await holding('XIU', 'CAD', cad)];
  await call(`/accounts/${brokerage}/holdings`, 'PUT', { investment_ids: [loose, foreign] }, 400);
  current = other;
  await call(`/accounts/${brokerage}/holdings`, 'PUT', { investment_ids: [loose] }, 404);
  current = user;
  assert.deepEqual(await call(`/accounts/${brokerage}/holdings`, 'PUT', { investment_ids: [loose, moved] }, 200), { linked: 2 });
  const invested = await shown(brokerage);
  assert.deepEqual([invested.balance_mode, invested.holdings_count, invested.holdings_value], ['holdings', 2, '200.00']);

  // Deleting an account is blocked by transfers and otherwise keeps transactions and holdings without the link.
  const impact = await call(`/accounts/${brokerage}/delete-impact`, 'GET', null, 200);
  assert.deepEqual([impact.holdings, impact.balances, impact.blocked_reason], [2, 1, null]);
  await pool.query(`INSERT INTO transactions (user_id, type, amount, category, financial_account_id)
    VALUES ($1, 'expense', 5, 'Fees', $2)`, [user, brokerage]);
  await call(`/accounts/${brokerage}`, 'DELETE', null, 204);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM investments WHERE id = ANY($1) AND financial_account_id IS NULL', [[loose, moved]])).rows[0].n, 2);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM transactions WHERE category = 'Fees' AND financial_account_id IS NULL`)).rows[0].n, 1);
  await call(`/accounts/${brokerage}`, 'DELETE', null, 404);
  await pool.query(`INSERT INTO transactions (user_id, type, amount, category, financial_account_id, destination_account_id)
    VALUES ($1, 'transfer', 5, 'Transfer', $2, $3)`, [user, checking, emergency]);
  assert.match((await call(`/accounts/${checking}/delete-impact`)).blocked_reason, /transfers/);
  await call(`/accounts/${checking}`, 'DELETE', null, 409);
  assert.ok(await shown(checking));

  // Deleting a Savings row removes its entries in every period, its cells and hidden record, and keeps the account balance.
  const column = (await call('/workspace/columns/savings', 'POST', { name: 'Note' }, 201)).id;
  const rowKey = 'tracker:9:trip fund:vacation';
  await call(`/workspace/cells/${column}`, 'PUT', { row_key: rowKey, value: 'hi' }, 204);
  await call('/workspace/hidden-rows/savings', 'PUT', { row_key: rowKey, label: 'Trip fund (Vacation)', hidden: true }, 204);
  assert.deepEqual(await call('/workspace/rows/savings/usage', 'POST', { category: 'Trip fund', account: 'Vacation' }, 200),
    { entries: 1, linked_account: 'Vacation' });
  await call('/workspace/rows/savings', 'DELETE', { category: 'Trip fund', account: 'Vacation' }, 204);
  await call('/workspace/rows/savings', 'DELETE', { category: 'Trip fund', account: 'Vacation' }, 404);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM budget_workspace_entries WHERE category = 'Trip fund'`)).rows[0].n, 0);
  assert.deepEqual(await call('/workspace/hidden-rows/savings'), []);
  assert.deepEqual((await call('/workspace/columns/savings'))[0].values, {});
  const kept = await shown(vacation);
  assert.deepEqual([kept.balance, kept.balance_source, kept.tab_linked, kept.manual_balance], ['340.00', 'manual', false, true]);

  // Deleting a Budget category removes its targets in every period but never transactions.
  await pool.query(`INSERT INTO budget_plans (user_id, period, period_start, currency, entry_type, category, planned) VALUES
    ($1, 'monthly', '2026-01-01', 'USD', 'expense', 'Fees', 10), ($1, 'monthly', '2026-02-01', 'CAD', 'expense', 'fees ', 12),
    ($2, 'monthly', '2026-01-01', 'USD', 'expense', 'Fees', 10)`, [user, other]);
  assert.deepEqual(await call('/workspace/categories/usage', 'POST', { kind: 'expense', category: 'Fees' }, 200),
    { targets: 2, actuals: 0, transactions: 1 });
  await call('/workspace/categories', 'DELETE', { kind: 'expense', category: 'Fees' }, 204);
  await call('/workspace/categories', 'DELETE', { kind: 'expense', category: 'Fees' }, 404);
  assert.deepEqual((await pool.query('SELECT user_id FROM budget_plans')).rows.map(row => row.user_id), [other]);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM transactions WHERE category = 'Fees'`)).rows[0].n, 1);
});
