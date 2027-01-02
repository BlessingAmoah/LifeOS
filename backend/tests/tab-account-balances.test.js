const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
require('tsx/cjs');

test('Savings and Debt tab entries keep linked account balances current, with manual corrections as the base', async t => {
  // Disposable PostgreSQL cluster with only a private Unix socket; never use DATABASE_URL from the environment.
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = resolve(`.tab-balances-${process.pid}`);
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
  await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1, 'tab@example.test', 'x'), ($2, 'other@example.test', 'x')`, [user, other]);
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
  const account = async (name, account_type, institution_name, balance, balance_as_of) =>
    (await call('/accounts', 'POST', { name, account_type, currency: 'USD', institution_name, balance, balance_as_of }, 201)).id;
  const entry = (tracker, body) => call(`/workspace/entries/${tracker}`, 'POST',
    { currency: 'USD', period: null, balance: null, paid: true, ...body }, 201);
  const shown = async id => (await call(`/accounts/${id}`)).account;

  const savings = await account('Emergency fund', 'savings', 'Ally', '1000.00', '2026-01-01');
  const loan = await account('Car loan', 'loan', 'Toyota Financial', '5000.00', '2026-01-01');
  await account('Everyday', 'checking', 'Ally', '50.00', '2026-01-01');
  await entry('savings', { kind: 'contribution', category: 'Emergency fund', account: 'Ally', amount: '200.00', date: '2026-02-01' });
  await entry('savings', { kind: 'withdrawal', category: 'Emergency fund', account: 'Ally', amount: '30.00', date: '2026-03-01' });
  await entry('savings', { kind: 'contribution', category: 'Emergency fund', account: 'Ally', amount: '999.00', date: '2999-01-01' });
  await entry('debt', { kind: 'payment', category: 'Toyota Financial', account: 'Toyota Financial', amount: '300.00', balance: '4700.00', date: '2026-02-15' });

  const savingsRows = await call('/workspace/rows/savings', 'GET', null, 200);
  assert.equal(savingsRows.find(row => row.category === 'Emergency fund').financial_account_id, savings);
  assert.equal((await shown(savings)).balance, '1170.00');
  assert.equal((await shown(savings)).balance_source, 'savings_tab');
  assert.equal((await shown(loan)).balance, '4700.00');
  assert.equal((await shown(loan)).balance_source, 'debt_tab');
  const before = (await call(`/accounts/${savings}`)).balance_history.map(row => row.id);
  assert.deepEqual((await call(`/accounts/${savings}`)).balance_history.map(row => row.id), before, 'refresh must be idempotent');

  await call(`/accounts/${savings}/balances`, 'POST', { balance: '1500.00', balance_as_of: '2026-03-15' }, 201);
  assert.equal((await shown(savings)).balance, '1500.00');
  await entry('savings', { kind: 'contribution', category: 'Emergency fund', account: 'Ally', amount: '25.00', date: '2026-04-01' });
  assert.equal((await shown(savings)).balance, '1525.00');

  const debtBalances = await call('/workspace/debt-balances?currency=USD&as_of=2026-02-14', 'GET', null, 200);
  assert.deepEqual(debtBalances, []);
  assert.deepEqual((await call('/workspace/debt-balances?currency=USD&as_of=2999-12-31')).map(row => [row.category, row.balance, row.date]),
    [['Toyota Financial', '4700.00', '2026-02-15']]);

  const link = (body, status, tracker = 'debt') => call(`/workspace/rows/${tracker}/account`, 'PUT', body, status);
  await link({ category: 'Toyota Financial', account: 'Toyota Financial', financial_account_id: savings }, 404);
  await link({ category: 'Toyota Financial', account: 'Toyota Financial', financial_account_id: null }, 204);
  assert.equal((await shown(loan)).balance, '5000.00');
  assert.equal((await shown(loan)).balance_source, 'manual');
  current = other;
  const foreign = await account('Other loan', 'loan', 'Bank', '10.00', '2026-01-01');
  current = user;
  await link({ category: 'Toyota Financial', account: 'Toyota Financial', financial_account_id: foreign }, 404);
  await link({ category: 'Toyota Financial', account: 'Toyota Financial', financial_account_id: loan }, 204);
  assert.equal((await shown(loan)).balance, '4700.00');
  await link({ category: 'Missing', account: 'Missing', financial_account_id: loan }, 404);
});
