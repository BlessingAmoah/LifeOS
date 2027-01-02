const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, rmSync } = require('node:fs');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const express = require('express');
require('tsx/cjs');

test('Compensation currencies, case deletes, deadline reminders, and document uploads', async t => {
  // Disposable PostgreSQL cluster with only a private Unix socket; never use DATABASE_URL from the environment.
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = resolve(`.employment-immigration-${process.pid}`);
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
  await pool.query(`INSERT INTO users (id, email, password_hash, is_verified) VALUES
    ($1, 'career@example.test', 'x', true), ($2, 'peer@example.test', 'x', true)`, [user, other]);
  let current = user;
  for (const [path, exports] of [
    ['../src/config/db', pool],
    ['../src/config/azure', { getContainerClient() { throw new Error('No blob storage in tests'); }, generateBlobSASUrl: () => '' }],
    ['../src/middleware/auth.middleware', { authenticate(req, res, next) { req.userId = current; next(); } }],
  ]) require.cache[require.resolve(path)] = { exports, loaded: true };
  const { memoryUpload } = require('../src/utils/memoryUpload');
  const app = express().use(express.json())
    .use('/promotion', require('../src/routes/promotion').default)
    .use('/status-timeline', require('../src/routes/status-timeline').default)
    .use('/deadlines-reminders', require('../src/routes/deadlines-reminders').default)
    .use('/uploaded-documents', require('../src/routes/uploaded-documents').default)
    .post('/upload-name', memoryUpload().single('file'), (req, res) => res.json({ name: req.file.originalname }));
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

  // Compensation, bonuses, and grants use the Finance currency list; an older saved code can still be edited.
  const review = { cycle: 'FY27 review', effective_date: '2027-04-01', currency: 'usd', level: '62', reward_rating: '', notes: '' };
  const saved = await call('/promotion/compensation', 'POST', review, 201);
  assert.equal(saved.currency, 'USD');
  await call('/promotion/compensation', 'POST', { ...review, currency: 'XYZ' }, 400);
  const { rows: [legacy] } = await pool.query(`INSERT INTO compensation_records (user_id, cycle, effective_date, currency, level, reward_rating, notes)
    VALUES ($1, 'Old review', '2020-04-01', 'SEK', '', '', '') RETURNING id`, [user]);
  await call(`/promotion/compensation/${legacy.id}`, 'PUT', { ...review, cycle: 'Old review', currency: 'SEK' }, 200);
  await call(`/promotion/compensation/${saved.id}`, 'PUT', { ...review, currency: 'SEK' }, 400);
  const bonus = { bonus_type: 'spot', received_on: '2026-12-01', amount: '500', notes: '' };
  await call('/promotion/bonuses', 'POST', { ...bonus, currency: 'GHS' }, 201);
  await call('/promotion/bonuses', 'POST', { ...bonus, currency: 'ABC' }, 400);
  const grant = { grant_type: 'refresh', granted_on: '2026-12-01', amount: '1000', first_vest_months: 6, vest_every_months: 6, vest_count: 4 };
  await call('/promotion/stock-grants', 'POST', { ...grant, currency: 'ABC' }, 400);

  // Deleting a case removes the deadlines its path created (and their reminders) but keeps ones linked by hand.
  const insertCase = async () => (await pool.query(`INSERT INTO status_timeline (user_id, case_type, current_status, start_date)
    VALUES ($1, 'F-1 STEM OPT', 'Active', '2026-01-01') RETURNING id`, [user])).rows[0].id;
  const insertDeadline = async (type, date = '2027-03-01') => (await pool.query(`INSERT INTO deadlines_reminders (user_id, deadline_type, deadline_date, title)
    VALUES ($1, $2, $3, $2) RETURNING id`, [user, type, date])).rows[0].id;
  const [caseId, otherCase] = [await insertCase(), await insertCase()];
  const pathDeadlines = [await insertDeadline('STEM OPT'), await insertDeadline('STEM OPT')];
  const sharedPathDeadline = await insertDeadline('STEM OPT');
  const manual = await insertDeadline('filing deadline');
  for (const [index, deadline] of [...pathDeadlines, sharedPathDeadline].entries()) {
    await pool.query(`INSERT INTO immigration_path_steps (user_id, case_id, path_key, path_label, step_key, position, title, deadline_id)
      VALUES ($1, $2, 'stem-opt', 'STEM OPT', $3, $4, 'Step', $5)`, [user, caseId, `step-${index}`, index, deadline]);
  }
  await pool.query(`INSERT INTO immigration_case_steps (case_id, deadline_id) VALUES ($1, $2), ($3, $4)`,
    [caseId, manual, otherCase, sharedPathDeadline]);
  await pool.query(`INSERT INTO notifications (user_id, type, title, related_module, related_id, scheduled_for)
    VALUES ($1, 'deadline', 'Reminder', 'immigration', $2, '2027-03-01')`, [user, pathDeadlines[0]]);
  const listed = await call('/deadlines-reminders', 'GET', undefined, 200);
  assert.equal(listed.find(item => item.id === pathDeadlines[0]).path_label, 'STEM OPT');
  assert.equal(listed.find(item => item.id === manual).path_label, null);
  current = other;
  await call(`/status-timeline/${caseId}/delete-impact`, 'GET', undefined, 404);
  await call(`/status-timeline/${caseId}`, 'DELETE', undefined, 404);
  current = user;
  assert.deepEqual(await call(`/status-timeline/${caseId}/delete-impact`, 'GET', undefined, 200), { path_deadlines: 2, kept_deadlines: 1 });
  assert.equal((await call(`/status-timeline/${caseId}`, 'DELETE', undefined, 200)).deleted_deadlines, 2);
  const { rows: remaining } = await pool.query('SELECT id FROM deadlines_reminders WHERE user_id = $1', [user]);
  assert.deepEqual(remaining.map(row => row.id).sort(), [sharedPathDeadline, manual].sort());
  assert.equal((await pool.query(`SELECT 1 FROM notifications WHERE related_id = $1`, [pathDeadlines[0]])).rowCount, 0);

  // A completed deadline can be marked not done again.
  await call(`/deadlines-reminders/${manual}`, 'PUT', { completed: true, completed_date: '2027-01-02' }, 200);
  const reopened = await call(`/deadlines-reminders/${manual}`, 'PUT', { completed: false, completed_date: null }, 200);
  assert.deepEqual([reopened.completed, reopened.completed_date], [false, null]);

  // The hourly job makes one reminder per deadline and date, keeps the calendar date, and deleting the deadline removes it.
  const { generateNotifications } = require('../src/jobs/generateNotifications');
  const { rows: [{ soon }] } = await pool.query(`SELECT (CURRENT_DATE + 3)::text AS soon`);
  const upcoming = await insertDeadline('biometrics', soon);
  await generateNotifications();
  await generateNotifications();
  const reminders = async () => (await pool.query(`SELECT message, scheduled_for::date::text AS day FROM notifications
    WHERE related_id = $1 ORDER BY day`, [upcoming])).rows;
  const first = await reminders();
  assert.equal(first.length, 1);
  assert.equal(first[0].day, soon);
  const [year, month, day] = soon.split('-').map(Number);
  const monthName = new Date(Date.UTC(year, month - 1, day)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  assert.equal(first[0].message, `Deadline: ${monthName} ${day}, ${year}`);
  await pool.query(`UPDATE deadlines_reminders SET deadline_date = deadline_date + 1 WHERE id = $1`, [upcoming]);
  await generateNotifications();
  assert.equal((await reminders()).length, 2, 'A moved deadline gets a reminder for its new date');
  await call(`/deadlines-reminders/${upcoming}`, 'DELETE', undefined, 200);
  assert.equal((await reminders()).length, 0);

  // Uploaded file names keep their accents, and an upload's expiry date can be cleared.
  const form = new FormData();
  form.append('file', new Blob(['hello'], { type: 'application/pdf' }), 'Résumé – José.pdf');
  const upload = await fetch(`http://127.0.0.1:${server.address().port}/upload-name`, { method: 'POST', body: form });
  assert.equal((await upload.json()).name, 'Résumé – José.pdf');
  const { rows: [file] } = await pool.query(`INSERT INTO uploaded_documents (user_id, document_type, file_name, blob_url, expiry_date)
    VALUES ($1, 'Passport', 'passport.pdf', 'https://example.test/x', '2030-01-01') RETURNING id`, [user]);
  await call(`/uploaded-documents/${file.id}`, 'PUT', { expiry_date: '2031-13-01' }, 400);
  const cleared = await call(`/uploaded-documents/${file.id}`, 'PUT', { expiry_date: null }, 200);
  assert.equal(cleared.expiry_date, null);
});
