const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
require('tsx/cjs');

test('Grace Log, quarterly audits, and prayer answers validate input and report missing rows', async t => {
  // Disposable PostgreSQL cluster with only a private Unix socket; never use DATABASE_URL from the environment.
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = resolve(`.christian-growth-${process.pid}`);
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
  const [user, other] = [randomUUID(), randomUUID()];
  await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1, 'grace@example.test', 'x'), ($2, 'peer@example.test', 'x')`, [user, other]);
  let current = user;
  for (const [path, exports] of [
    ['../src/config/db', pool],
    ['../src/middleware/auth.middleware', { authenticate(req, res, next) { req.userId = current; next(); } }],
  ]) require.cache[require.resolve(path)] = { exports, loaded: true };
  const app = express().use(express.json())
    .use('/stewardship', require('../src/modules/stewardship/stewardship.routes').default)
    .use('/prayer-requests', require('../src/routes/prayer-requests').default);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const call = async (path, method = 'GET', body, status) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (status) assert.equal(response.status, status, `${method} ${path}: ${await response.clone().text()}`);
    return response.status === 204 ? null : response.json().catch(() => null);
  };

  // Grace Log: the client's local quarter is kept; bad titles and periods are 400s, not 500s.
  const grace = { pillar: 'finance', title: 'Provision for rent', description: 'Rent was covered.' };
  const entry = await call('/stewardship/evidence-of-grace', 'POST', { ...grace, quarter: 'Q4', year: 2026 }, 201);
  assert.deepEqual([entry.quarter, entry.year], ['Q4', 2026]);
  await call('/stewardship/evidence-of-grace', 'POST', { ...grace, title: 'x'.repeat(256) }, 400);
  await call('/stewardship/evidence-of-grace', 'POST', { ...grace, quarter: 'Q9', year: 2026 }, 400);
  await call('/stewardship/evidence-of-grace', 'POST', { ...grace, quarter: 'Q1' }, 400);
  await call('/stewardship/evidence-of-grace', 'POST', { ...grace, quarter: 'Q1', year: 99999 }, 400);
  const edited = await call(`/stewardship/evidence-of-grace/${entry.id}`, 'PUT',
    { ...grace, pillar: 'hobbies', title: 'Rent provided', testimony: 'God provided.' }, 200);
  assert.deepEqual([edited.pillar, edited.title, edited.testimony, edited.quarter], ['hobbies', 'Rent provided', 'God provided.', 'Q4']);
  await call(`/stewardship/evidence-of-grace/${entry.id}`, 'PUT', { ...grace, title: '' }, 400);
  current = other;
  await call(`/stewardship/evidence-of-grace/${entry.id}`, 'PUT', grace, 404);
  await call(`/stewardship/evidence-of-grace/${entry.id}`, 'DELETE', undefined, 404);
  current = user;

  // A linked prayer keeps its answer when its testimony entry is deleted.
  const prayer = await call('/prayer-requests', 'POST', { title: 'Job offer', started_on: '2026-03-01' }, 201);
  await call(`/prayer-requests/${prayer.id}/answer`, 'PUT', { answered_on: '2026-02-28', answer: 'Too early' }, 400);
  await call(`/prayer-requests/${prayer.id}/answer`, 'PUT', { answered_on: '9998-01-01', answer: 'Future' }, 400);
  current = other;
  await call(`/prayer-requests/${prayer.id}/answer`, 'PUT', { answered_on: '2026-03-03', answer: 'x' }, 404);
  current = user;
  await call(`/prayer-requests/${prayer.id}/answer`, 'PUT', { answered_on: '2026-03-01', answer: 'Offer from Contoso' }, 200);
  await call(`/prayer-requests/${prayer.id}/testimony`, 'PUT', { testimony_entry_id: entry.id }, 200);
  await call(`/stewardship/evidence-of-grace/${entry.id}`, 'DELETE', undefined, 204);
  await call(`/stewardship/evidence-of-grace/${entry.id}`, 'DELETE', undefined, 404);
  const [kept] = await call('/prayer-requests');
  assert.deepEqual([kept.answered_on, kept.answer, kept.testimony_entry_id], ['2026-03-01', 'Offer from Contoso', null]);

  // Quarterly audits: validated bodies, one row per pillar and period, and Not found for completing a missing audit.
  const { quarter, year } = await call('/stewardship/current-quarter');
  const audit = `/stewardship/quarterly-audit/finance/${quarter}/${year}`;
  await call(`${audit}/complete`, 'POST', undefined, 404);
  await call(audit, 'POST', { vision: 42 }, 400);
  await call(audit, 'POST', { stopItems: 'not a list' }, 400);
  await call(audit, 'POST', { stopItems: ['ok', { item: 1 }] }, 400);
  await call(audit, 'POST', { stopItems: Array.from({ length: 101 }, () => 'x') }, 400);
  await Promise.all(['First', 'Second', 'Third'].map(vision => call(audit, 'POST', { vision, stopItems: [' Late nights '] }, 200)));
  const { rows } = await pool.query('SELECT stop_items FROM quarterly_audits WHERE user_id = $1 AND pillar = $2', [user, 'finance']);
  assert.deepEqual(rows.map(row => row.stop_items), [['Late nights']]);
  await call(`${audit}/complete`, 'POST', undefined, 200);
  const past = `/stewardship/quarterly-audit/finance/${quarter}/${year - 1}`;
  await call(past, 'POST', { vision: 'Rewrite history' }, 409);
  await call(`${past}/complete`, 'POST', undefined, 409);
});
