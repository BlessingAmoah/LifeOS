const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const express = require('express');
const { Pool } = require('pg');
require('tsx/cjs');

test('concurrent statement retries and late deposits do not duplicate money', async t => {
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = mkdtempSync(resolve('.statement-'));
  const pool = new Pool({ host: dir, database: 'postgres', user: 'postgres', port: 5432, ssl: false, max: 3 });
  const connectionsClosed = [];
  pool.on('connect', client => {
    connectionsClosed.push(new Promise(resolve => client.once('end', resolve)));
  });
  let started = false;
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
    // The pool can finish ending before its client sockets have closed.
    await Promise.all(connectionsClosed);
    if (started) execFileSync(resolve(bin, 'pg_ctl'), ['-D', dir, '-m', 'fast', 'stop']);
    rmSync(dir, { recursive: true });
  });
  execFileSync(resolve(bin, 'initdb'), ['-D', dir, '-U', 'postgres', '-A', 'trust', '--no-sync']);
  execFileSync(resolve(bin, 'pg_ctl'), ['-D', dir, '-l', `${dir}/log`, '-o', `-h '' -k '${dir}'`, 'start']);
  started = true;
  const user = randomUUID(), account = randomUUID(), pay = randomUUID();
  await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE financial_accounts(id uuid PRIMARY KEY, user_id uuid, currency char(3), name text,
      account_type text, account_suffix text, is_archived boolean DEFAULT false, UNIQUE(user_id,id,currency));
    CREATE TABLE transactions(id uuid PRIMARY KEY, user_id uuid, type text, amount numeric(12,2),
      category text, description text, transaction_date date, currency char(3), financial_account_id uuid,
      created_at timestamptz DEFAULT CURRENT_TIMESTAMP, updated_at timestamptz DEFAULT CURRENT_TIMESTAMP,
      destination_account_id uuid, refund_of_id uuid, UNIQUE(user_id,id));
    CREATE TABLE paystub_imports(id uuid PRIMARY KEY, user_id uuid, pay_date date, summary jsonb);
    CREATE TABLE habit_logs(id uuid PRIMARY KEY);
    CREATE TABLE health_logs(id uuid PRIMARY KEY);
    CREATE TABLE journal_workspace_entries(user_id uuid, id uuid, PRIMARY KEY(user_id,id));`);
  for (const name of ['043_add_statement_import_batches', '044_add_statement_import_undo', '054_add_finance_receipt_drafts',
    '069_link_paystub_deposits', '074_add_statement_bank_ids', '084_add_habit_check_in_links', '113_add_finance_category_catalog']) {
    await pool.query(readFileSync(resolve(__dirname, '../../database/migrations', `${name}.sql`), 'utf8'));
  }
  await pool.query('INSERT INTO users VALUES ($1)', [user]);
  await pool.query(`INSERT INTO financial_accounts VALUES ($1,$2,'USD','Fixture','checking','1234',false)`, [account, user]);
  await pool.query(`INSERT INTO paystub_imports VALUES ($1,$2,'2026-01-10',$3)`,
    [pay, user, { deposits: [{ suffix: '1234', amount: '80.00' }] }]);
  for (const [path, exports] of [
    ['../src/config/db', pool],
    ['../src/middleware/auth.middleware', { authenticate(req, res, next) { req.userId = user; next(); } }],
  ]) require.cache[require.resolve(path)] = { exports, loaded: true };
  server = express().use(require('../src/routes/transactions-import').default).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const match = async () => {
    const response = await fetch(`${origin}/paystubs/${pay}/deposits`, { method: 'POST' });
    assert.equal(response.status, 200);
    return (await response.json()).auto_linked_deposits;
  };
  assert.equal(await match(), 0);
  for (const count of [100, 1000, 2000]) {
    const rows = Array.from({ length: count }, (_, i) => `2026-01-11,Payment ${count}-${i},-1.00`);
    if (count === 100) rows[0] = '2026-01-11,Payroll,80.00';
    const csv = new Blob([['Date,Description,Amount', ...rows].join('\n')], { type: 'text/csv' });
    const upload = async () => {
      const body = new FormData();
      body.set('file', csv, 'fixture.csv');
      body.set('account_id', account);
      body.set('mapping', JSON.stringify({ date: 0, description: 1, amount: 2, dateFormat: 'YYYY-MM-DD',
        mode: 'signed', negative: 'expense' }));
      body.set('selected_lines', JSON.stringify(rows.map((_, index) => index + 2)));
      const response = await fetch(`${origin}/account-import`, { method: 'POST', body });
      const report = await response.json();
      if (response.ok) assert.equal(report.imported, count);
      return response.status;
    };
    const start = performance.now();
    assert.deepEqual((await Promise.all([upload(), upload()])).sort(), [201, 409]);
    t.diagnostic(`${count} rows (${csv.size} bytes), concurrent pair: ${(performance.now() - start).toFixed(1)} ms`);
    assert.equal(await upload(), 409);
  }
  assert.deepEqual((await Promise.all([match(), match()])).sort(), [0, 1]);
  const { rows } = await pool.query(`SELECT count(*)::int AS n, count(DISTINCT description)::int AS distinct_rows,
      sum(amount) FILTER (WHERE type='income') AS income, sum(amount) FILTER (WHERE type='expense') AS expense,
      (SELECT count(*)::int FROM paystub_deposit_links) AS links FROM transactions`);
  assert.deepEqual(rows, [{ n: 3100, distinct_rows: 3100, income: '80.00', expense: '3099.00', links: 1 }]);

  const submit = async (lines, destination = account, preview = false) => {
    const body = new FormData();
    body.set('account_id', destination);
    body.set('file', new Blob([['Date,Description,Amount,FITID', ...lines].join('\n')], { type: 'text/csv' }), 'bank.csv');
    body.set('mapping', JSON.stringify({ date: 0, description: 1, amount: 2, dateFormat: 'YYYY-MM-DD',
      mode: 'signed', negative: 'expense' }));
    if (!preview) body.set('selected_lines', JSON.stringify(lines.map((_, i) => i + 2)));
    const response = await fetch(`${origin}/account-${preview ? 'preview' : 'import'}`, { method: 'POST', body });
    return { status: response.status, data: await response.json() };
  };
  const original = '2026-02-01,Salary,123.45,0001';
  const correction = '2026-02-02,Salary corrected,124.00,0001';
  const other = '2026-02-01,Salary,123.45,0002';
  const initial = await submit([original, other]);
  assert.equal(initial.status, 201);
  const preview = await submit([correction], account, true);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.blocked, 1);
  assert.equal(preview.data.valid, 0);
  assert.equal(preview.data.rows[0].bankMatch.date, '2026-02-01');
  assert.equal(preview.data.rows[0].bankMatch.amount, '123.45');
  assert.equal(preview.data.rows[0].transaction.amount, '124.00');
  assert.equal((await submit([correction, '2026-02-03,Other,12.00,0003'])).status, 409);
  assert.equal((await submit([original.replace('0001', '0003'), correction.replace('0001', '0003')])).status, 409);
  const race = await Promise.all([submit([original.replace('0001', '0003')]), submit([correction.replace('0001', '0003')])]);
  assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
  const second = randomUUID();
  await pool.query(`INSERT INTO financial_accounts VALUES ($1,$2,'USD','Second','checking','5678',false)`, [second, user]);
  const independent = await submit([correction], second);
  assert.equal(independent.status, 201);
  assert.equal((await pool.query('SELECT count(*)::int n FROM transactions')).rows[0].n, 3104);
  const saved = await pool.query('SELECT amount FROM transactions WHERE id=$1', [preview.data.rows[0].bankMatch.id]);
  assert.equal(saved.rows[0].amount, '123.45');
  const undo = id => fetch(`${origin}/batches/${id}/undo`, { method: 'POST' });
  assert.equal((await undo(independent.data.id)).status, 200);
  assert.equal((await submit([correction], second)).status, 201);
  await pool.query(`UPDATE transactions SET amount=124, updated_at=clock_timestamp() WHERE id=$1`,
    [preview.data.rows[0].bankMatch.id]);
  assert.equal((await undo(initial.data.id)).status, 409);
  const afterEdit = await submit([correction], account, true);
  assert.equal(afterEdit.data.rows[0].bankMatch.amount, '124.00');
  assert.equal((await submit([correction])).status, 409);
});
