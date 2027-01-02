import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { verifyJournalCandidate } from './journal-candidate.mjs';
import { verifyPlannerShopping } from './planner-shopping-candidate.mjs';
import { verifyBudgetWorkspace } from './budget-workspace-candidate.mjs';
import { verifyImmigrationPaths } from './immigration-paths-candidate.mjs';
import { verifyGrowthLogs } from './growth-logs-candidate.mjs';

const [socket, pgbin] = process.argv.slice(2);
assert.ok(socket && resolve(socket) === socket && /\/lifeos-pg\.[a-zA-Z0-9]+$/.test(socket),
  'Run only against the disposable socket created by test-release-candidate.sh.');
assert.ok(pgbin && resolve(pgbin) === pgbin, 'Supply the local PostgreSQL binary directory.');
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const { Client } = requireBackend('pg');
const { hashPassword } = requireBackend('./dist/utils/password');
const fixture = { email: 'release-fixture@example.test', password: 'Local-fixture-password-42', account: 'Release fixture checking' };
const journalPeer = 'journal-peer@example.test';
const budgetFixture = { ...fixture, email: 'budget-fixture@example.test' };
const sourceDatabase = 'lifeos_candidate';
const restoredDatabase = 'lifeos_candidate_restored';
const documentName = 'Release rehearsal note';
const documentContent = 'Text saved before the recovery point.';
const documentSearchTerm = 'release archive fixture';
const pgFlags = ['-h', socket, '-p', '55434'];
const dumpFile = join(socket, 'candidate.dump');
const runPostgres = (tool, args) => execFileSync(join(pgbin, tool), [...pgFlags, ...args], { stdio: 'inherit' });
const db = new Client({ host: socket, database: sourceDatabase, port: 55434 });
let recoveryPoint;
await db.connect();
try {
  const { rows: [user] } = await db.query(
    'INSERT INTO users (email, password_hash, is_verified) VALUES ($1, $2, true) RETURNING id',
    [fixture.email, await hashPassword(fixture.password)],
  );
  await db.query('INSERT INTO users (email, password_hash, is_verified) VALUES ($1, $2, true)',
    [journalPeer, await hashPassword(fixture.password)]);
  await db.query('INSERT INTO users (email, password_hash, is_verified) VALUES ($1, $2, true)',
    [budgetFixture.email, await hashPassword(budgetFixture.password)]);
  await db.query("INSERT INTO financial_accounts (user_id, name, account_type, currency) VALUES ($1, $2, 'checking', 'USD')",
    [user.id, fixture.account]);
  await db.query(`INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on)
    VALUES ($1, 'Legacy one-time habit', 'daily', false, $2),
      ($1, 'Convert this legacy habit', 'daily', false, $2)`, [user.id, new Date().toISOString().slice(0, 10)]);
  await db.query(`INSERT INTO habits (id, user_id, name, frequency, recurring, scheduled_on)
    VALUES ('10000000-0000-4000-8000-000000000001', $1, 'Review duplicate morning routine', 'daily', true, $2::date - 1),
      ('10000000-0000-4000-8000-000000000002', $1, 'Review duplicate morning routine', 'daily', true, $2::date - 1)`,
  [user.id, new Date().toISOString().slice(0, 10)]);
  await db.query(`INSERT INTO habit_logs (habit_id, completed_on, status)
    VALUES ('10000000-0000-4000-8000-000000000001', $1, 'partial'),
      ('10000000-0000-4000-8000-000000000002', $1::date - 1, 'completed')`, [new Date().toISOString().slice(0, 10)]);
  await db.query('INSERT INTO health_logs (user_id, logged_on) VALUES ($1, $2)', [user.id, new Date().toISOString().slice(0, 10)]);
  const { rows: [document] } = await db.query(
    `INSERT INTO documents (user_id, file_name, blob_url, document_type, content, content_format)
      VALUES ($1, $2, 'text://release-rehearsal', 'text', $3, 'plain') RETURNING id`,
    [user.id, documentName, documentContent],
  );
  const { rows: [folder] } = await db.query(
    "INSERT INTO folders (user_id, name) VALUES ($1, 'Release archive') RETURNING id", [user.id]);
  await db.query(
    `INSERT INTO documents (user_id, file_name, blob_url, document_type, folder_id, content, created_at)
     VALUES ($1, 'Archived note', 'text://release-rehearsal', 'text', $2, $3, '2026-01-01')`,
    [user.id, folder.id, documentSearchTerm]);
  await db.query(
    `INSERT INTO documents (user_id, file_name, blob_url, document_type, created_at)
     SELECT $1, $2 || i, 'text://release-rehearsal', CASE WHEN i <= 5 THEN 'file' ELSE 'text' END,
            CASE WHEN i <= 5 THEN TIMESTAMP '2026-07-01' ELSE TIMESTAMP '2027-01-01' END
     FROM generate_series(1, 10) AS i`,
    [user.id, documentSearchTerm]);
  await db.query(
    `INSERT INTO documents (user_id, file_name, blob_url, document_type, folder_id, created_at)
     SELECT $1, CASE WHEN i = 25 THEN 'sort fixture | ' ELSE 'Sort fixture | ' END ||
       lpad(LEAST(24, i)::text, 2, '0'), 'text://release-rehearsal', 'text', $2,
       TIMESTAMP '2026-03-01' + i * INTERVAL '1 day'
     FROM generate_series(1, 25) AS i`,
    [user.id, folder.id]);
  recoveryPoint = new Date();
  runPostgres('pg_dump', ['--format=custom', '--file', dumpFile, '--dbname', sourceDatabase]);
  await db.query('UPDATE documents SET content = $1 WHERE id = $2', ['Change written after the recovery point.', document.id]);
} finally {
  await db.end();
}

const recoveryStarted = performance.now();
runPostgres('createdb', [restoredDatabase]);
runPostgres('pg_restore', ['--single-transaction', '--no-owner', '--no-acl', '--dbname', restoredDatabase, dumpFile]);
const previewBytes = '%PDF-1.7\nPrivate preview fixture\n';
const blobReads = [];
const blobFixture = createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.split('/').pop();
  blobReads.push([req.method, name]);
  if (!['preview.pdf', 'oversized.pdf'].includes(name)) return res.writeHead(404).end();
  const etag = '"fixture"';
  if (req.method === 'GET' && req.headers['if-match'] !== etag) return res.writeHead(412).end();
  res.writeHead(200, {
    'Content-Length': name === 'oversized.pdf' ? 21 * 1024 * 1024 : Buffer.byteLength(previewBytes),
    'Content-Type': 'application/pdf', ETag: etag,
  });
  res.end(req.method === 'GET' ? previewBytes : undefined);
});
blobFixture.listen(0, '127.0.0.1');
await once(blobFixture, 'listening');
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production',
  HOST: '127.0.0.1', PORT: '0',
  DATABASE_URL: `postgresql://${encodeURIComponent(userInfo().username)}@localhost/${restoredDatabase}?host=${encodeURIComponent(socket)}&port=55434&sslmode=disable`,
  JWT_SECRET: 'disposable-release-candidate-secret',
  AZURE_STORAGE_CONNECTION_STRING: `DefaultEndpointsProtocol=http;AccountName=teststorage;AccountKey=dGVzdA==;BlobEndpoint=http://127.0.0.1:${blobFixture.address().port}/teststorage` };
execFileSync(process.execPath, ['scripts/migrate.js', '--check'], {
  cwd: fileURLToPath(new URL('../../database/', import.meta.url)), env, stdio: 'inherit',
});
const api = spawn(process.execPath, ['dist/server.js'], { cwd: backend, env, stdio: ['ignore', 'pipe', 'inherit'] });
const exit = once(api, 'exit');
const output = createInterface({ input: api.stdout });
const listening = new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Candidate backend did not start')), 10_000);
  api.once('exit', code => { clearTimeout(timeout); reject(new Error(`Candidate exited before start (${code})`)); });
  output.on('line', line => {
    console.log(line);
    if (!line.startsWith('{"event":"server_listening"')) return;
    clearTimeout(timeout);
    resolve(JSON.parse(line).port);
  });
});
let browserServer;
let releaseStep = 'database restore and API checks';
let renewal;
try {
  const origin = `http://127.0.0.1:${await listening}`;
  const response = await fetch(`${origin}/ready`, { signal: AbortSignal.timeout(3000) });
  assert.equal(response.status, 200, 'Migrated candidate should be ready');
  const documentSearchAs = async email => {
    const login = await fetch(`${origin}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: fixture.password }),
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    assert.ok(token);
    return async (filters = {}) => {
      const params = new URLSearchParams({ q: documentSearchTerm, modules: 'documents', ...filters });
      const response = await fetch(`${origin}/api/search?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200);
      return response.json();
    };
  };
  const search = await documentSearchAs(fixture.email);
  const firstPage = await search();
  assert.equal(firstPage.results.documents.length, 10);
  assert.equal(firstPage.document_next_offset, 10);
  const secondPage = await search({ offset: '10' });
  assert.deepEqual(secondPage.results.documents.map(hit => hit.name), ['Archived note']);
  assert.equal(secondPage.document_next_offset, null);
  const namedFirst = await search({ sort: 'name' });
  const namedLast = await search({ sort: 'name', offset: String(namedFirst.document_next_offset) });
  assert.deepEqual([...namedFirst.results.documents, ...namedLast.results.documents].map(result => result.name),
    ['Archived note', `${documentSearchTerm}1`, `${documentSearchTerm}10`,
      ...Array.from({ length: 8 }, (_, index) => `${documentSearchTerm}${index + 2}`)]);
  const filtered = await search({ year: '2026', document_type: 'text' });
  assert.deepEqual(filtered.results.documents, secondPage.results.documents);
  assert.equal(filtered.document_next_offset, null);
  const [hit] = filtered.results.documents;
  assert.equal(hit.document_type, 'text');
  assert.equal(hit.folder_name, 'Release archive');
  assert.ok(hit.folder_id);
  assert.equal(hit.content, undefined);
  const peerSearch = await documentSearchAs(journalPeer);
  assert.deepEqual((await peerSearch()).results.documents, []);
  const signIn = async email => {
    const response = await fetch(`${origin}/api/auth/login`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: fixture.password }) });
    const { token } = await response.json();
    assert.ok(token);
    return async (path, method = 'GET', body) => {
      const response = await fetch(`${origin}/api${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, headers: response.headers, data: response.headers.get('content-type')?.includes('application/json')
        ? await response.json() : await response.text() };
    };
  };
  const [request, peer] = await Promise.all([signIn(fixture.email), signIn(journalPeer)]);
  const nameList = `/documents?page=true&folder_id=${hit.folder_id}&q=sort+fixture&sort=name`;
  const namedFolderPage = await request(nameList);
  assert.equal(namedFolderPage.status, 200);
  assert.equal(namedFolderPage.data.rows.length, 24);
  assert.ok(namedFolderPage.data.next_cursor.startsWith('name:sort fixture | 24|'));
  const namedFolderLast = await request(`${nameList}&cursor=${encodeURIComponent(namedFolderPage.data.next_cursor)}`);
  assert.equal(namedFolderLast.status, 200);
  assert.equal(namedFolderLast.data.next_cursor, null);
  assert.deepEqual([...namedFolderPage.data.rows, ...namedFolderLast.data.rows].map(row => row.file_name.toLowerCase()),
    Array.from({ length: 25 }, (_, index) => `sort fixture | ${String(Math.min(24, index + 1)).padStart(2, '0')}`));
  assert.ok(namedFolderPage.data.rows[23].id < namedFolderLast.data.rows[0].id);
  assert.equal((await request(`/documents?page=true&cursor=${encodeURIComponent(namedFolderPage.data.next_cursor)}`)).status, 400);
  assert.equal((await request('/documents?page=true&sort=unsupported')).status, 400);
  assert.deepEqual((await peer(nameList)).data.rows, []);
  console.log('Verified document name ordering across folder and search pages');
  const trackerDb = new Client({ connectionString: env.DATABASE_URL });
  await trackerDb.connect();
  try {
    const { rows: previewFiles } = await trackerDb.query(`INSERT INTO documents (user_id, file_name, blob_url, document_type)
      SELECT id, filename, 'https://storage.example.test/lifeos-documents/' ||
        CASE WHEN filename = 'wrong-path.pdf' THEN 'other-account' ELSE id::text END || '/' || filename, 'file'
      FROM users CROSS JOIN (VALUES ('preview.pdf'), ('oversized.pdf'), ('picture.png'), ('wrong-path.pdf')) AS names(filename)
      WHERE email = $1 RETURNING id, file_name`, [fixture.email]);
    const previewPath = filename => `/documents/${previewFiles.find(file => file.file_name === filename).id}/preview`;
    assert.equal((await peer(previewPath('preview.pdf'))).status, 404);
    assert.equal((await request(previewPath('picture.png'))).status, 415);
    assert.equal((await request(previewPath('wrong-path.pdf'))).status, 500);
    assert.deepEqual(blobReads, []);
    const privatePreview = await request(previewPath('preview.pdf'));
    assert.equal(privatePreview.status, 200);
    assert.equal(privatePreview.data, previewBytes);
    assert.equal(privatePreview.headers.get('cache-control'), 'private, no-store');
    assert.equal(privatePreview.headers.get('content-type'), 'application/pdf');
    assert.equal((await request(previewPath('oversized.pdf'))).status, 413);
    assert.deepEqual(blobReads, [['HEAD', 'preview.pdf'], ['GET', 'preview.pdf'], ['HEAD', 'oversized.pdf']]);
    const { rows: privateFiles } = await trackerDb.query(`INSERT INTO uploaded_documents (user_id, document_type, file_name, blob_url)
      SELECT id, 'Evidence', filename, 'https://storage.example.test/lifeos-documents/immigration/' ||
        CASE WHEN filename = 'wrong-path.pdf' THEN 'other-account' ELSE id::text END || '/' || filename
      FROM users CROSS JOIN (VALUES ('preview.pdf'), ('oversized.pdf'), ('picture.png'), ('wrong-path.pdf')) AS names(filename)
      WHERE email = $1 RETURNING id, file_name`, [fixture.email]);
    const privatePath = (filename, endpoint = 'preview') => `/uploaded-documents/${privateFiles.find(file => file.file_name === filename).id}/${endpoint}`;
    assert.equal((await peer(privatePath('preview.pdf'))).status, 404);
    assert.equal((await peer(privatePath('picture.png', 'access'))).status, 404);
    assert.equal((await request(privatePath('wrong-path.pdf'))).status, 500);
    assert.equal((await request(privatePath('wrong-path.pdf', 'access'))).status, 500);
    assert.equal((await request(privatePath('picture.png'))).status, 415);
    const imageAccess = await request(privatePath('picture.png', 'access'));
    assert.equal(imageAccess.status, 200);
    assert.equal(imageAccess.headers.get('cache-control'), 'no-store');
    assert.equal(imageAccess.data.previewable, true);
    const sas = new URL(imageAccess.data.access_url);
    assert.equal(sas.searchParams.get('sp'), 'r');
    assert.equal(sas.searchParams.get('rsct'), 'image/png');
    assert.match(sas.pathname, /\/immigration\/[^/]+\/picture\.png$/);
    const casePreview = await request(privatePath('preview.pdf'));
    assert.equal(casePreview.status, 200);
    assert.equal(casePreview.data, previewBytes);
    assert.equal(casePreview.headers.get('cache-control'), 'private, no-store');
    assert.equal((await request(privatePath('oversized.pdf'))).status, 413);
    assert.deepEqual(blobReads.slice(3), [['HEAD', 'preview.pdf'], ['GET', 'preview.pdf'], ['HEAD', 'oversized.pdf']]);
    console.log('Verified library and private Immigration PDF streaming, preview limits, and ownership checks');
    const { rows: [file] } = await trackerDb.query(`INSERT INTO uploaded_documents (user_id, document_type, file_name, blob_url, expiry_date)
      SELECT id, 'Passport', 'private-passport.pdf', 'http://127.0.0.1:1/teststorage/immigration/fixture/passport', '2027-01-15'
      FROM users WHERE email = $1 RETURNING id`, [fixture.email]);
    const { data: item, status: created } = await request('/document-checklist', 'POST',
      { document_name: 'Passport', status: 'submitted', expiry_date: '2027-01-14', approved: true });
    assert.equal(created, 201);
    const checklist = `/document-checklist/${item.id}`;
    const payload = { source: 'private', file_id: file.id, permission: 'confirmed' };
    assert.equal((await peer(`${checklist}/attachment`, 'PUT', payload)).status, 404);
    assert.equal((await request(`${checklist}/attachment`, 'PUT', { ...payload, permission: 'no' })).status, 400);
    const conflict = await request(`${checklist}/attachment`, 'PUT', payload);
    assert.equal(conflict.status, 409);
    assert.deepEqual(conflict.data.dates, ['2027-01-14', '2027-01-15']);
    const attached = await request(`${checklist}/attachment`, 'PUT', { ...payload, expiry_date: '2027-01-15' });
    assert.equal(attached.status, 200);
    assert.equal(attached.data.status, 'submitted');
    assert.equal(attached.data.approved, true);
    assert.equal((await request(`/uploaded-documents/${file.id}`, 'PUT', { expiry_date: '2027-02-01' })).status, 409);
    assert.equal((await request(checklist, 'PUT', { expiry_date: '2027-02-15' })).status, 200);
    const renewed = (await request('/document-checklist')).data.find(entry => entry.id === item.id);
    assert.equal(renewed.expiry_date.slice(0, 10), '2027-02-15');
    assert.equal((await request(`/uploaded-documents/${file.id}`)).data.expiry_date, null);
    assert.equal((await request('/documents/linkable-files')).data.some(entry => entry.id === file.id), false);
    assert.equal((await request(`${checklist}/attachment`, 'DELETE')).status, 200);
    assert.equal((await request(`/uploaded-documents/${file.id}`)).data.expiry_date.slice(0, 10), '2027-02-15');
    const { data: choices } = await request('/documents/linkable-files');
    const shared = choices[0];
    assert.ok(shared?.id);
    const sharedLink = { source: 'documents', file_id: shared.id, permission: 'confirmed' };
    const { data: peerItem } = await peer('/document-checklist', 'POST', { document_name: 'Peer' });
    assert.equal((await peer(`/document-checklist/${peerItem.id}/attachment`, 'PUT', sharedLink)).status, 404);
    assert.equal((await request(`${checklist}/attachment`, 'PUT', sharedLink)).status, 200);
    assert.equal((await request(`/documents/${shared.id}`, 'DELETE')).status, 409);
    assert.equal((await request(`${checklist}/attachment`, 'DELETE')).status, 200);
    assert.equal((await request(`/documents/${shared.id}`)).status, 200);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    assert.equal((await request(checklist, 'PUT', { expiry_date: tomorrow })).status, 200);
    assert.equal((await request(`${checklist}/attachment`, 'PUT', sharedLink)).status, 200);
    const { data: linked } = await request(`/documents/${shared.id}`);
    assert.equal(linked.immigration_checklist_id, item.id);
    assert.equal(linked.immigration_expiry, tomorrow);
    assert.equal((await peer(`/documents/${shared.id}`)).status, 404);
    renewal = { checklist, itemId: item.id, fileId: shared.id, expiry: tomorrow };

    const { data: { quarter, year } } = await request('/stewardship/current-quarter');
    const audit = `/stewardship/quarterly-audit/health/${quarter}/${year}`;
    const period = `/stewardship/commitment-actions/${quarter}/${year}`;
    const reflection = { vision: 'Walk regularly', nextCommitments: ['Walk each Friday', 'Set aside savings'] };
    assert.equal((await request(audit, 'POST', reflection)).status, 200);
    const action = { commitment: 'Walk each Friday', destination: 'task', title: 'Release rehearsal walk' };
    const attempts = await Promise.all(Array.from({ length: 3 }, () => request(`${period}/health`, 'POST', action)));
    assert.equal(attempts.filter(result => result.status === 201).length, 1);
    assert.ok(attempts.every(result => result.data.id === attempts[0].data.id));
    const goal = await request(`${period}/health`, 'POST', { commitment: 'Set aside savings', destination: 'savings_goal',
      title: 'Release rehearsal goal', amount: '50.00', currency: 'GHS' });
    assert.equal(goal.status, 201);
    assert.equal((await request(audit, 'POST', { ...reflection, nextCommitments: [...reflection.nextCommitments].reverse() })).status, 200);
    const { data: actions } = await request(period);
    const task = actions.find(item => item.destination === 'task');
    assert.equal(task.id, attempts[0].data.id);
    assert.equal(task.progress, 'Open');
    assert.equal((await request(`/planner-tasks/${task.record_id}/completion`, 'PATCH', { completed: true })).status, 204);
    assert.equal((await request(period)).data.find(item => item.id === task.id).progress, 'Complete');
    const linkedGoal = actions.find(item => item.destination === 'savings_goal');
    assert.ok(linkedGoal?.record_id);
    assert.equal((await request(`/savings-goals/${linkedGoal.record_id}`, 'PUT', { current_amount: '25.00' })).status, 200);
    const updatedGoals = (await request('/savings-goals')).data;
    assert.equal(Number(updatedGoals.find(item => item.id === linkedGoal.record_id).current_amount), 25);
    assert.equal((await request(audit)).data.vision, reflection.vision);
    assert.deepEqual((await peer(period)).data, []);
    const hobbies = '/stewardship/quarterly-audit/hobbies';
    assert.equal((await request(`${hobbies}/Q4/2026`, 'POST', { vision: 'Too early' })).status, 404);
    assert.equal((await request(`${hobbies}/Q1/2027`, 'POST', { vision: 'Paint each month' })).status, 200);
    assert.equal((await request(`${hobbies}/Q1/2027`)).data.vision, 'Paint each month');
    console.log('Verified document ownership, expiry conflict and renewal, safe unlink, and idempotent audit actions.');

    const loggedOn = '2024-02-03';
    const health = await request('/health', 'POST', { logged_on: loggedOn, sleep_hours: 7.5, create_only: true });
    assert.equal(health.status, 201);
    assert.ok(Date.parse(health.data.updated_at));
    const healthId = `/health/${health.data.id}`;
    const energy = await request(healthId, 'PUT', { energy_level: 8 });
    assert.equal(energy.status, 200);
    assert.equal(Number(energy.data.sleep_hours), 7.5);
    assert.equal(energy.data.energy_level, 8);
    assert.equal(energy.data.weight, null);
    assert.ok(Date.parse(energy.data.updated_at) >= Date.parse(health.data.updated_at));
    const healthHistory = (await request(`/health?start_date=${loggedOn}&end_date=${loggedOn}`)).data;
    assert.equal(healthHistory.filter(log => log.logged_on.startsWith(loggedOn)).length, 1);
    assert.equal((await request(healthId, 'PUT', { energy_level: null })).data.energy_level, null);
    assert.equal((await peer(healthId, 'PUT', { energy_level: 4 })).status, 404);

    const careerGoal = await request('/career-goals', 'POST', {
      title: 'Release rehearsal career goal', priority: 'high', target_date: '2027-01-15',
    });
    assert.equal(careerGoal.status, 201);
    assert.equal(careerGoal.data.target_date, '2027-01-15');
    const careerGoalPath = `/career-goals/${careerGoal.data.id}`;
    assert.equal((await request(careerGoalPath, 'PUT', { target_date: '' })).status, 400);
    const completedGoal = await request(careerGoalPath, 'PUT', { status: 'completed' });
    assert.equal(completedGoal.data.target_date, '2027-01-15');
    assert.equal((await request(careerGoalPath)).data.target_date, '2027-01-15');
    assert.equal((await request('/career-goals')).data.find(goal => goal.id === careerGoal.data.id).target_date, '2027-01-15');
    assert.equal((await peer(careerGoalPath, 'PUT', { target_date: null })).status, 404);
    const clearedGoal = await request(careerGoalPath, 'PUT', { target_date: null });
    assert.equal(clearedGoal.status, 200);
    assert.equal(clearedGoal.data.target_date, null);
    assert.equal(clearedGoal.data.status, 'completed');
    assert.equal(clearedGoal.data.priority, 'high');

    const savedRole = await request('/roles', 'POST', {
      title: 'Release rehearsal role', role_type: 'current', start_date: '2026-02-01', end_date: '2026-06-30',
    });
    assert.equal(savedRole.status, 201);
    assert.equal(savedRole.data.start_date, '2026-02-01');
    const rolePath = `/roles/${savedRole.data.id}`;
    assert.equal((await request(rolePath, 'PUT', { start_date: '2026-02-30' })).status, 400);
    const updatedRole = await request(rolePath, 'PUT', { start_date: '2026-04-04T00:00:00+10:00' });
    assert.equal(updatedRole.status, 200);
    assert.equal(updatedRole.data.start_date, '2026-04-04');
    const reopenedRole = (await request('/roles')).data.find(role => role.id === savedRole.data.id);
    assert.equal(reopenedRole.start_date, '2026-04-04');
    assert.equal(reopenedRole.end_date, '2026-06-30');
    const clearedRole = await request(rolePath, 'PUT', { end_date: null });
    assert.equal(clearedRole.status, 200);
    const roleAfterClear = (await request(rolePath)).data;
    assert.equal(roleAfterClear.end_date, null);
    assert.equal(roleAfterClear.start_date, '2026-04-04');
    assert.equal(roleAfterClear.title, 'Release rehearsal role');

    const feedback = await request('/feedback-notes', 'POST', { source: 'Release rehearsal peer', feedback_type: 'improvement',
      content: 'Review the handoff.', received_date: '2026-01-01T00:00:00+10:00', action_items: ['Review alerts, owners, and dates'], tags: ['Handoff'] });
    assert.equal(feedback.status, 201);
    assert.equal(feedback.data.received_date, '2026-01-01');
    const feedbackPath = `/feedback-notes/${feedback.data.id}`;
    assert.equal((await request(feedbackPath, 'PUT', { received_date: '2026-02-30' })).status, 400);
    assert.equal((await request(feedbackPath, 'PUT', { action_items: [] })).status, 200);
    const feedbackHistory = await request('/feedback-notes?start_date=2026-01-01&end_date=2026-12-31');
    const reopenedFeedback = feedbackHistory.data.find(note => note.id === feedback.data.id);
    assert.equal(reopenedFeedback.received_date, '2026-01-01');
    assert.deepEqual(reopenedFeedback.tags, ['Handoff']);
    assert.deepEqual(reopenedFeedback.action_items, []);

    const impact = await request('/impact-notes', 'POST', { title: 'Release rehearsal result', impact_type: 'metric',
      description: 'Reduced time spent preparing the release.', metrics: 'Saved 30 minutes per release',
      date_achieved: '2026-01-01T00:00:00+10:00', skills_demonstrated: ['CI, including release checks'], tags: ['Delivery'] });
    assert.equal(impact.status, 201);
    assert.equal(impact.data.date_achieved, '2026-01-01');
    const impactPath = `/impact-notes/${impact.data.id}`;
    assert.equal((await request(impactPath, 'PUT', { date_achieved: '2026-02-30' })).status, 400);
    assert.equal((await request(impactPath, 'PUT', { metrics: '', tags: [] })).status, 200);
    const impactHistory = await request('/impact-notes?start_date=2026-01-01&end_date=2026-12-31');
    const reopenedImpact = impactHistory.data.find(note => note.id === impact.data.id);
    assert.equal(reopenedImpact.date_achieved, '2026-01-01');
    assert.equal(reopenedImpact.metrics, '');
    assert.deepEqual(reopenedImpact.tags, []);
    assert.deepEqual(reopenedImpact.skills_demonstrated, ['CI, including release checks']);

    const application = {
      company: 'Release rehearsal company', role: 'Analyst', stage: 'applied', application_date: '2025-12-31',
      job_url: 'https://example.com/posting', location: 'Remote', salary_range: '$90k', notes: 'Keep the interview notes',
    };
    const savedApplication = await request('/applications', 'POST', application);
    assert.equal(savedApplication.status, 201);
    assert.equal(savedApplication.data.application_date, application.application_date);
    const applicationPath = `/applications/${savedApplication.data.id}`;
    assert.equal((await peer(applicationPath, 'PUT', { stage: 'offer' })).status, 404);
    const changedStage = await request(applicationPath, 'PUT', { stage: 'interview' });
    assert.equal(changedStage.status, 200);
    const scopedApplications = await request('/applications?start_date=2025-01-01&end_date=2025-12-31');
    const persistedApp = scopedApplications.data.find(app => app.id === savedApplication.data.id);
    for (const [field, value] of Object.entries({ ...application, stage: 'interview' })) {
      assert.deepEqual(persistedApp[field], value);
    }

    const savedMilestone = await request('/career-milestones', 'POST', {
      title: 'Release rehearsal milestone', milestone_type: 'project_completion', achieved_date: '2026-01-01T00:00:00+10:00',
      description: 'Delivered the report', impact: 'Saved time', skills_gained: ['Research, qualitative', 'Writing'],
    });
    assert.equal(savedMilestone.status, 201);
    assert.equal(savedMilestone.data.achieved_date, '2026-01-01');
    const milestonePath = `/career-milestones/${savedMilestone.data.id}`;
    assert.equal((await request(milestonePath, 'PUT', { achieved_date: '2026-02-30' })).status, 400);
    assert.equal((await peer(milestonePath, 'PUT', { skills_gained: [] })).status, 404);
    assert.equal((await request(milestonePath, 'PUT', { skills_gained: [] })).status, 200);
    const milestone = (await request('/career-milestones?start_date=2026-01-01&end_date=2026-01-01')).data
      .find(item => item.id === savedMilestone.data.id);
    assert.equal(milestone.achieved_date, '2026-01-01');
    assert.equal(milestone.description, 'Delivered the report');
    assert.equal(milestone.impact, 'Saved time');
    assert.deepEqual(milestone.skills_gained, []);

    const resumeContent = { name: 'Alex Morgan', headline: 'Senior Platform Engineer',
      summary: 'Improves deployment reliability.', experience: 'Senior Engineer\n- Cut deploy time by 35%.' };
    const savedResume = await request('/resume-versions', 'POST', { version_name: 'Platform application',
      last_updated: '2026-01-01T00:00:00+10:00', is_current: true, notes: 'Private notes', resume_content: resumeContent });
    assert.equal(savedResume.status, 201);
    assert.equal(savedResume.data.last_updated, '2026-01-01');
    assert.equal(savedResume.data.has_resume_content, true);
    const resumePath = `/resume-versions/${savedResume.data.id}`;
    const alternate = await request('/resume-versions', 'POST', { version_name: 'Backend application' });
    assert.equal(alternate.status, 201);
    assert.equal(alternate.data.has_resume_content, false);
    const alternatePath = `/resume-versions/${alternate.data.id}`;
    assert.equal((await peer(resumePath)).status, 404);
    assert.equal((await peer(resumePath, 'PUT', { is_current: true })).status, 404);
    assert.equal((await request('/resume-versions/10000000-0000-4000-8000-000000000099', 'PUT', { is_current: true })).status, 404);
    assert.equal((await request(resumePath)).data.is_current, true, 'Failed promotion must not clear the current resume');
    assert.equal((await request(resumePath, 'PUT', { last_updated: '2026-02-30' })).status, 400);
    assert.equal((await request(resumePath, 'PUT', { resume_content: { summary: 'x'.repeat(601) } })).status, 400);
    const promotions = await Promise.all([request(resumePath, 'PUT', { is_current: true }), request(alternatePath, 'PUT', { is_current: true })]);
    assert.deepEqual(promotions.map(response => response.status), [200, 200]);
    const currentResumes = await request('/resume-versions?is_current=true');
    assert.equal(currentResumes.data.length, 1);
    assert.ok(!Object.hasOwn(currentResumes.data[0], 'resume_content'));
    const persistedResume = (await request(resumePath)).data;
    assert.equal(persistedResume.last_updated, '2026-01-01');
    assert.equal(persistedResume.notes, 'Private notes');
    assert.deepEqual(persistedResume.resume_content, resumeContent);
    assert.equal((await request(resumePath, 'PUT', { resume_content: { summary: ' ' } })).data.has_resume_content, false);

    const skill = {
      name: 'Release rehearsal skill', category: 'Research', proficiency_level: 'beginner',
      target_level: 'advanced', notes: 'Keep these notes', resources: ['Guide, first edition', 'https://example.com/guide'],
    };
    const savedSkill = await request('/skills', 'POST', skill);
    assert.equal(savedSkill.status, 201);
    const skillPath = `/skills/${savedSkill.data.id}`;
    assert.equal((await request(skillPath, 'PUT', { target_level: '' })).status, 400);
    assert.equal((await peer(skillPath, 'PUT', { target_level: null })).status, 404);
    const proficiency = await request(skillPath, 'PUT', { proficiency_level: 'intermediate' });
    assert.equal(proficiency.status, 200);
    for (const [field, value] of Object.entries({ ...skill, proficiency_level: 'intermediate' })) {
      assert.deepEqual(proficiency.data[field], value);
    }
    const clearedSkill = await request(skillPath, 'PUT', { target_level: null });
    assert.equal(clearedSkill.status, 200);
    const storedSkill = await request(skillPath);
    for (const [field, value] of Object.entries({ ...skill, proficiency_level: 'intermediate', target_level: null })) {
      assert.deepEqual(storedSkill.data[field], value);
    }

    const date = '2023-01-17';
    const expense = { type: 'expense', amount: '8.25', category: 'Receipt rehearsal', description: 'Saved expense', transaction_date: date };
    const saved = await request('/transactions', 'POST', expense);
    assert.equal(saved.status, 201);
    const { rows: [receipt] } = await trackerDb.query(`INSERT INTO finance_receipt_drafts (user_id, merchant, fingerprint, currency, amount, receipt_date)
      SELECT id, 'Saved expense receipt', repeat('a', 64), 'USD', $2, $3
      FROM users WHERE email = $1 RETURNING id`, [fixture.email, expense.amount, date]);
    const comparison = await request(`/finance-receipts/${receipt.id}/matches`);
    assert.deepEqual(comparison.data.map(({ id, amount, date, account }) => ({ id, amount, date, account })),
      [{ id: saved.data.id, amount: '8.25', date, account: 'No account' }]);
    assert.equal((await request('/transactions', 'POST', { ...expense, receipt_draft_id: receipt.id })).status, 409);
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await request(`/finance-receipts/${receipt.id}/link`, 'POST', { transaction_id: saved.data.id })).status, 204);
    }
    const span = `start_date=${date}&end_date=${date}`;
    assert.equal((await request(`/transactions?view=page&${span}`)).data.rows.filter(row => row.category === expense.category).length, 1);
    const report = await request(`/transactions/summary?${span}`);
    assert.equal(report.data.expense_count, 1);
    assert.equal(report.data.expense, 8.25);
    const budget = await request(`/budgets/planner?period=monthly&date=${date}&currency=USD`);
    assert.equal(Number(budget.data.find(line => line.category === expense.category).actual), 8.25);
    const refundDate = '2023-02-03';
    const refund = await request(`/transactions/${saved.data.id}/refunds`, 'POST', { amount: '3.25', transaction_date: refundDate });
    assert.equal(refund.status, 201);
    assert.equal((await request(`/finance-receipts/${receipt.id}/link`, 'POST', { transaction_id: saved.data.id })).status, 204);
    const activity = await request(`/transactions?view=page&start_date=${date}&end_date=${refundDate}`);
    assert.deepEqual(activity.data.rows.filter(row => row.category === expense.category)
      .map(row => [row.id, Number(row.amount), row.refund_of_id]), [
      [refund.data.id, -3.25, saved.data.id], [saved.data.id, 8.25, null],
    ]);
    const budgets = await Promise.all([date, refundDate].map(day => request(`/budgets/planner?period=monthly&date=${day}&currency=USD`)));
    assert.deepEqual(budgets.map(({ data }) => Number(data.find(line => line.category === expense.category).actual)), [8.25, -3.25]);
    const financeReport = await request(`/budgets/report?start_date=${date}&end_date=${refundDate}&currency=USD`);
    assert.deepEqual(financeReport.data.filter(line => line.category === expense.category)
      .map(line => [line.month, Number(line.amount)]), [['2023-01', 8.25], ['2023-02', -3.25]]);

    const interview = { company: 'Fixture Employer', role: 'Engineer', interview_date: '2027-03-14',
      interview_time: '02:30', interview_time_zone: 'America/New_York' };
    assert.equal((await request('/interview-prep', 'POST', interview)).status, 400, 'Reject a nonexistent DST wall time');
    const scheduled = await request('/interview-prep', 'POST', { ...interview, interview_time: '03:30',
      follow_up_local: '2027-03-15T09:00', follow_up_time_zone: 'Europe/London', outcome: 'passed' });
    assert.equal(scheduled.status, 201);
    assert.equal(scheduled.data.interview_at, '2027-03-14T07:30:00.000Z');
    assert.equal(scheduled.data.follow_up_at, '2027-03-15T09:00:00.000Z');
    const edited = await request(`/interview-prep/${scheduled.data.id}`, 'PUT', { preparation_notes: 'Updated' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.follow_up_time_zone, 'Europe/London');
    assert.equal(edited.data.follow_up_at, scheduled.data.follow_up_at);
    const upcomingDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const upcoming = await request('/interview-prep', 'POST', { company: 'Upcoming employer', role: 'Engineer', interview_date: upcomingDate });
    const overdue = await request('/interview-prep', 'POST', { company: 'Follow-up employer', role: 'Analyst', outcome: 'passed',
      follow_up_local: '2020-01-01T09:00', follow_up_time_zone: 'UTC' });
    const secondFollowUp = await request('/interview-prep', 'POST', { company: 'Another employer', role: 'Analyst', outcome: 'passed',
      follow_up_local: '2020-01-02T09:00', follow_up_time_zone: 'UTC' });
    assert.deepEqual([upcoming.status, overdue.status, secondFollowUp.status], [201, 201, 201]);
    const schedulePath = '/interview-prep/next-schedule?zone=UTC';
    const queuePath = `${schedulePath}&mode=queue`;
    const summarizeSchedule = ({ data }) => data.map(item => [item.kind, item.interview.id, item.date, item.zone]);
    const first = ['follow-up', overdue.data.id, '2020-01-01T09:00:00.000Z', 'UTC'];
    const next = ['interview', upcoming.data.id, upcomingDate, null];
    assert.deepEqual(summarizeSchedule(await request(schedulePath)), [first], 'Default endpoint still returns the earliest single event');
    assert.deepEqual(summarizeSchedule(await request(queuePath)), [first, next], 'The second overdue follow-up cannot hide the next interview');
    assert.deepEqual((await peer(queuePath)).data, []);
    assert.equal((await request(`/interview-prep/${overdue.data.id}/follow-up`, 'PATCH', {
      action: 'complete', scheduled_at: overdue.data.follow_up_at, scheduled_zone: overdue.data.follow_up_time_zone,
    })).status, 200);
    assert.deepEqual(summarizeSchedule(await request(queuePath)), [
      ['follow-up', secondFollowUp.data.id, '2020-01-02T09:00:00.000Z', 'UTC'], next,
    ]);
    console.log('Verified partial health updates, receipt link retries and single expense totals, and time-zone-aware employment scheduling.');
  } finally { await trackerDb.end(); }
  browserServer = await preview({
    root: fileURLToPath(new URL('../', import.meta.url)),
    preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: origin } } },
  });
  const frontend = `http://127.0.0.1:${browserServer.httpServer.address().port}`;
  releaseStep = 'Shopping & Supplies';
  await verifyPlannerShopping(frontend, origin, fixture, request, peer);
  releaseStep = 'Budget workspace and combined annual sheet';
  await verifyBudgetWorkspace(frontend, origin, budgetFixture, await signIn(budgetFixture.email), peer);
  releaseStep = 'signed-in browser smoke';
  const smoke = spawn(process.execPath, [fileURLToPath(new URL('./smoke-signed-in.mjs', import.meta.url))], {
    stdio: 'inherit',
    env: { ...process.env, LIFEOS_STAGING_URL: frontend,
      LIFEOS_SMOKE_EMAIL: fixture.email, LIFEOS_SMOKE_PASSWORD: fixture.password, LIFEOS_SMOKE_ACCOUNT: `${fixture.account} (USD)`,
      LIFEOS_SMOKE_RESTORED_DOCUMENT: documentName, LIFEOS_SMOKE_RESTORED_CONTENT: documentContent,
      LIFEOS_SMOKE_LINKED_CHECKLIST: renewal.itemId, LIFEOS_SMOKE_LINKED_FILE: renewal.fileId,
      LIFEOS_SMOKE_LINKED_EXPIRY: renewal.expiry },
  });
  assert.deepEqual(await once(smoke, 'exit'), [0, null], 'Signed-in release candidate smoke failed');
  releaseStep = 'Planner check-in persistence and attachment renewal';
  const plannerDb = new Client({ connectionString: env.DATABASE_URL });
  await plannerDb.connect();
  try {
    const { rows } = await plannerDb.query(`SELECT h.converted_at IS NOT NULL AS archived, l.completed_on::text AS day, l.status
      FROM habits h LEFT JOIN habit_logs l ON l.habit_id = h.id
      WHERE h.name = 'Review duplicate morning routine' ORDER BY h.id, l.completed_on`);
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    assert.deepEqual(rows, [
      { archived: false, day: today, status: 'partial' },
      { archived: true, day: yesterday, status: 'completed' },
    ], 'Archive and rapid Undo preserve only the exact original check-ins');
  } finally { await plannerDb.end(); }
  const { data: reopened } = await request('/document-checklist');
  const newExpiry = reopened.find(item => item.id === renewal.itemId).expiry_date.slice(0, 10);
  assert.notEqual(newExpiry, renewal.expiry);
  assert.equal((await request(`${renewal.checklist}/attachment`, 'DELETE')).status, 200);
  const { status: originalStatus, data: originalFile } = await request(`/documents/${renewal.fileId}`);
  assert.equal(originalStatus, 200);
  assert.equal(originalFile.immigration_checklist_id, null);
  assert.equal(originalFile.immigration_expiry, null);
  releaseStep = 'Planner goal status';
  const goalDate = new Date().toISOString().slice(0, 10);
  const goals = () => request(`/planner-tasks?period=resolution&date=${goalDate}`);
  assert.equal((await request('/planner-tasks', 'POST',
    { period: 'resolution', date: goalDate, title: 'Release goal status', notes: '' })).status, 201);
  const goal = (await goals()).data.find(task => task.title === 'Release goal status');
  assert.equal(goal.goal_status, null);
  const setGoal = (status, as = request, id = goal.id) => as(`/planner-tasks/${id}/goal-status`, 'PATCH', { status });
  const goalState = async () => {
    const saved = (await goals()).data.find(task => task.id === goal.id);
    return { status: saved.goal_status, completed: Boolean(saved.completed_at) };
  };
  assert.equal((await setGoal('partial')).status, 204);
  assert.deepEqual(await goalState(), { status: 'partial', completed: false });
  assert.equal((await setGoal('not_completed', peer)).status, 404, 'Another user cannot change a goal status');
  assert.deepEqual(await goalState(), { status: 'partial', completed: false });
  assert.equal((await setGoal('completed')).status, 204);
  assert.deepEqual(await goalState(), { status: null, completed: true });
  assert.equal((await setGoal('not_completed')).status, 204);
  assert.deepEqual(await goalState(), { status: 'not_completed', completed: false });
  assert.equal((await setGoal('in_progress')).status, 204);
  assert.deepEqual(await goalState(), { status: null, completed: false });
  assert.equal((await setGoal('abandoned')).status, 400);
  assert.equal((await request('/planner-tasks', 'POST',
    { period: 'yearly', date: goalDate, title: 'Release yearly task', notes: '' })).status, 201);
  const { data: yearlyTasks } = await request(`/planner-tasks?period=yearly&date=${goalDate}`);
  const yearly = yearlyTasks.find(task => task.title === 'Release yearly task');
  assert.equal((await setGoal('partial', request, yearly.id)).status, 404, 'Only My goals entries accept a goal status');
  assert.equal((await setGoal('partial')).status, 204);
  assert.equal((await request(`/planner-tasks/${goal.id}`, 'PUT',
    { period: 'yearly', date: goalDate, title: 'Release goal status', notes: '' })).status, 204,
  'Moving a goal out of My goals clears its status');
  assert.ok(!(await goals()).data.some(task => task.id === goal.id));
  for (const id of [goal.id, yearly.id]) assert.equal((await request(`/planner-tasks/${id}`, 'DELETE')).status, 204);
  releaseStep = 'Planner life-area goals and quarterly milestones';
  const goalYear = Number(goalDate.slice(0, 4));
  const areaGoalInput = { period: 'resolution', date: goalDate, title: 'Release life area goal', notes: '',
    life_area: 'relationships', goal_year: goalYear, annual_target: '  Host four family gatherings  ' };
  const createGoal = body => request('/planner-tasks', 'POST', body);
  assert.equal((await createGoal({ ...areaGoalInput, life_area: 'family' })).status, 400, 'Unknown life areas are rejected');
  assert.equal((await createGoal({ ...areaGoalInput, goal_year: 1899 })).status, 400);
  assert.equal((await createGoal({ ...areaGoalInput, annual_target: 'x'.repeat(201) })).status, 400);
  assert.equal((await createGoal({ ...areaGoalInput, period: 'yearly' })).status, 400, 'Only My goals entries take a life area');
  assert.ok(!(await goals()).data.some(task => task.title === areaGoalInput.title), 'Rejected goals are not saved');
  assert.equal((await createGoal(areaGoalInput)).status, 201);
  assert.equal((await createGoal({ ...areaGoalInput, title: 'Release moved life area goal', life_area: 'service' })).status, 201);
  const findGoal = async title => (await goals()).data.find(task => task.title === title);
  const goalPlanOf = ({ life_area, goal_year, annual_target, milestones }) => ({ life_area, goal_year, annual_target, milestones });
  const areaGoal = await findGoal(areaGoalInput.title);
  const movedGoal = await findGoal('Release moved life area goal');
  assert.deepEqual(goalPlanOf(areaGoal),
    { life_area: 'relationships', goal_year: goalYear, annual_target: 'Host four family gatherings', milestones: [] });
  assert.equal((await createGoal({ ...areaGoalInput, title: 'Release goal moved to weekly' })).status, 201);
  const weeklyMove = await findGoal('Release goal moved to weekly');
  assert.equal((await request(`/planner-tasks/${weeklyMove.id}`, 'PUT', { ...areaGoalInput, title: weeklyMove.title, period: 'weekly' })).status, 204,
    'Moving a goal to another plan ignores its goal fields');
  const { data: weeklyTasks } = await request(`/planner-tasks?period=weekly&date=${goalDate}`);
  const movedTask = weeklyTasks.find(task => task.id === weeklyMove.id);
  assert.ok(movedTask, 'The goal moved to the weekly plan');
  assert.equal(movedTask.life_area ?? null, null);
  assert.equal((await request(`/planner-tasks/${weeklyMove.id}`, 'DELETE')).status, 204);
  const habitId = '10000000-0000-4000-8000-000000000001';
  assert.equal((await request(`/habits/${habitId}`, 'PUT', { name: '   ' })).status, 400, 'A habit name cannot be cleared');
  const { data: habitList } = await request('/habits');
  const loggedHabit = habitList.find(habit => habit.id === habitId);
  assert.equal(loggedHabit.name, 'Review duplicate morning routine');
  assert.deepEqual(loggedHabit.calendarDataWithStatus.map(({ status }) => status), ['partial'],
    'Each habit gets only its own check-ins when they are loaded together');
  const milestone = (quarter, method = 'PUT', body, as = request, id = areaGoal.id) =>
    as(`/planner-tasks/${id}/milestones/${quarter}`, method, body);
  const milestoneStatus = (quarter, status, as = request, id = areaGoal.id) =>
    as(`/planner-tasks/${id}/milestones/${quarter}/status`, 'PATCH', { status });
  for (const quarter of [0, 5, 'Q1']) assert.equal((await milestone(quarter, 'PUT', { title: 'Bad quarter' })).status, 400);
  assert.equal((await milestone(2, 'PUT', { title: '   ' })).status, 400);
  assert.equal((await milestone(2, 'PUT', { title: 'x'.repeat(201) })).status, 400);
  assert.equal((await milestone(2, 'PUT', { title: 'Peer milestone' }, peer)).status, 404, 'Another user cannot add a milestone');
  const savedMilestone = await milestone(2, 'PUT', { title: '  Book the hall  ' });
  assert.equal(savedMilestone.status, 200);
  assert.deepEqual(savedMilestone.data, { quarter: 2, title: 'Book the hall', status: 'in_progress' });
  assert.equal((await milestoneStatus(2, 'abandoned')).status, 400);
  assert.equal((await milestoneStatus(2, 'completed', peer)).status, 404, 'Another user cannot change a milestone status');
  assert.equal((await milestoneStatus(3, 'completed')).status, 404, 'An empty quarter has no status');
  assert.equal((await milestoneStatus(2, 'completed')).status, 204);
  assert.deepEqual((await milestone(2, 'PUT', { title: 'Book the hall early' })).data,
    { quarter: 2, title: 'Book the hall early', status: 'completed' }, 'Renaming a milestone keeps its status');
  assert.equal((await milestone(3, 'PUT', { title: 'Send invitations', status: 'partial' })).status, 200);
  assert.equal((await milestone(3, 'DELETE', undefined, peer)).status, 404, 'Another user cannot clear a milestone');
  assert.equal((await milestone(3, 'DELETE')).status, 204);
  assert.equal((await milestone(3, 'DELETE')).status, 404);
  assert.deepEqual((await findGoal(areaGoalInput.title)).milestones, [{ quarter: 2, title: 'Book the hall early', status: 'completed' }]);
  assert.ok(!(await peer(`/planner-tasks?period=resolution&date=${goalDate}`)).data.some(task => task.id === areaGoal.id),
    'Peers never see goals or milestones');
  const setPlan = (body, as = request, id = areaGoal.id) => as(`/planner-tasks/${id}/goal-plan`, 'PATCH', body);
  const nextPlan = { life_area: 'life_systems', goal_year: goalYear + 1, annual_target: null };
  assert.equal((await setPlan({ ...nextPlan, life_area: 'family' })).status, 400);
  assert.equal((await setPlan({ life_area: 'life_systems' })).status, 400, 'A plan update names every field');
  assert.equal((await setPlan(nextPlan, peer)).status, 404, 'Another user cannot change a goal plan');
  assert.equal((await setPlan(nextPlan)).status, 204);
  assert.deepEqual(goalPlanOf(await findGoal(areaGoalInput.title)),
    { ...nextPlan, milestones: [{ quarter: 2, title: 'Book the hall early', status: 'completed' }] });
  assert.equal((await request(`/planner-tasks/${areaGoal.id}`, 'PUT',
    { period: 'resolution', date: goalDate, title: areaGoalInput.title, notes: 'Edited elsewhere' })).status, 204);
  assert.equal((await findGoal(areaGoalInput.title)).life_area, 'life_systems', 'Editing without plan fields keeps the plan');
  assert.equal((await milestone(1, 'PUT', { title: 'Move out soon' }, request, movedGoal.id)).status, 200);
  assert.equal((await request(`/planner-tasks/${movedGoal.id}`, 'PUT',
    { period: 'yearly', date: goalDate, title: 'Release moved life area goal', notes: '' })).status, 204);
  assert.equal((await milestone(1, 'PUT', { title: 'Not a goal' }, request, movedGoal.id)).status, 404, 'Only goals take milestones');
  const lifeAreaDb = new Client({ connectionString: env.DATABASE_URL });
  await lifeAreaDb.connect();
  try {
    const milestoneCount = async id => Number((await lifeAreaDb.query(
      'SELECT count(*) FROM planner_goal_milestones WHERE task_id = $1', [id])).rows[0].count);
    assert.deepEqual((await lifeAreaDb.query('SELECT life_area, goal_year, annual_target FROM planner_tasks WHERE id = $1',
      [movedGoal.id])).rows, [{ life_area: null, goal_year: null, annual_target: null }], 'Moving a goal out clears its plan');
    assert.equal(await milestoneCount(movedGoal.id), 0, 'Moving a goal out clears its milestones');
    assert.equal(await milestoneCount(areaGoal.id), 1);
    for (const id of [areaGoal.id, movedGoal.id]) assert.equal((await request(`/planner-tasks/${id}`, 'DELETE')).status, 204);
    assert.equal(await milestoneCount(areaGoal.id), 0, 'Deleting a goal deletes its milestones');
    const grace = await request('/stewardship/evidence-of-grace', 'POST',
      { pillar: 'life_systems', title: 'Release grace pillar', description: 'New Evidence of Grace pillar' });
    assert.equal(grace.status, 201);
    assert.equal(grace.data.pillar, 'life_systems');
    assert.equal((await request('/stewardship/evidence-of-grace', 'POST',
      { pillar: 'career', title: 'Release grace pillar', description: 'Not a Grace pillar' })).status, 400);
    await lifeAreaDb.query('DELETE FROM evidence_of_grace WHERE id = $1', [grace.data.id]);
  } finally { await lifeAreaDb.end(); }
  console.log('Verified owner-scoped life-area goals, quarterly milestones, cascades, and new Evidence of Grace pillars.');
  releaseStep = 'Quarterly milestones for workspace goals';
  const healthGoal = await request('/health-goals', 'POST', { title: 'Release milestone health goal', target_value: 10, unit: 'walks' });
  assert.equal(healthGoal.status, 201);
  const sourceMilestone = (quarter, method = 'PUT', body, as = request, type = 'health_goal', year = goalYear) =>
    as(`/goal-milestones/${type}/${healthGoal.data.id}/${year}/${quarter}`, method, body);
  const yearMilestones = async (as = request, year = goalYear) => (await as(`/goal-milestones?year=${year}`)).data
    .filter(row => row.goal_id === healthGoal.data.id).map(({ goal_type, quarter, title, status }) => ({ goal_type, quarter, title, status }));
  for (const quarter of [0, 5]) assert.equal((await sourceMilestone(quarter, 'PUT', { title: 'Bad quarter' })).status, 400);
  assert.equal((await sourceMilestone(1, 'PUT', { title: 'Bad type' }, request, 'planner_task')).status, 400);
  assert.equal((await sourceMilestone(1, 'PUT', { title: 'Bad year' }, request, 'health_goal', 1899)).status, 400);
  assert.equal((await sourceMilestone(1, 'PUT', { title: '  ' })).status, 400);
  assert.equal((await request('/goal-milestones?year=abc')).status, 400);
  assert.equal((await sourceMilestone(1, 'PUT', { title: 'Peer milestone' }, peer)).status, 404, 'Another user cannot add a milestone to my goal');
  assert.equal((await sourceMilestone(1, 'PUT', { title: 'Wrong type' }, request, 'career_goal')).status, 404, 'The goal type must match the goal');
  assert.deepEqual((await sourceMilestone(1, 'PUT', { title: '  Walk twice a week  ' })).data,
    { quarter: 1, title: 'Walk twice a week', status: 'in_progress', target: null, status_manual: false });
  assert.equal((await request(`/goal-milestones/health_goal/${healthGoal.data.id}/${goalYear}/1/status`, 'PATCH', { status: 'done' })).status, 400);
  assert.equal((await peer(`/goal-milestones/health_goal/${healthGoal.data.id}/${goalYear}/1/status`, 'PATCH', { status: 'completed' })).status, 404,
    'Another user cannot change my milestone status');
  assert.equal((await request(`/goal-milestones/health_goal/${healthGoal.data.id}/${goalYear}/1/status`, 'PATCH', { status: 'completed' })).status, 204);
  assert.deepEqual((await sourceMilestone(1, 'PUT', { title: 'Walk three times a week' })).data,
    { quarter: 1, title: 'Walk three times a week', status: 'completed', target: null, status_manual: true }, 'Renaming keeps the status');
  assert.equal((await sourceMilestone(2, 'PUT', { title: 'Next year plan' }, request, 'health_goal', goalYear + 1)).status, 200);
  assert.deepEqual(await yearMilestones(), [{ goal_type: 'health_goal', quarter: 1, title: 'Walk three times a week', status: 'completed' }],
    'Milestones belong to one year');
  assert.deepEqual(await yearMilestones(peer), [], 'Peers never see my milestones');
  assert.equal((await sourceMilestone(1, 'DELETE', undefined, peer)).status, 404);
  assert.equal((await sourceMilestone(1, 'DELETE')).status, 204);
  assert.equal((await sourceMilestone(1, 'DELETE')).status, 404);
  assert.equal((await request(`/health-goals/${healthGoal.data.id}`, 'DELETE')).status, 200);
  assert.deepEqual(await yearMilestones(request, goalYear + 1), [], 'Deleting a goal deletes its milestones');
  console.log('Verified owner-scoped quarterly milestones for Finance, Employment, and Health goals.');
  releaseStep = 'Automatic goal progress';
  const progressDb = new Client({ connectionString: env.DATABASE_URL });
  await progressDb.connect();
  try {
    const progressFor = async (id, as = request) => (await as('/goal-milestones/progress?year=2026&today=2026-12-21')).data
      .filter(row => row.goal_id === id).map(({ quarter, status, value, target }) => ({ quarter, status, value, target }));
    assert.equal((await request('/goal-milestones/progress?year=2026&today=2026-02-30')).status, 400);
    const account = (as, currency) => as('/financial-accounts', 'POST', { name: `Release auto savings ${currency}`,
      account_type: 'savings', currency, balance: '0.00', balance_as_of: '2026-01-01',
      recurring_contribution: { amount: '300.00', frequency: 'monthly', due_date: '2026-08-10' } });
    const [linked, euro, peerAccount] = await Promise.all([account(request, 'USD'), account(request, 'EUR'), account(peer, 'USD')]);
    assert.equal(linked.status, 201, JSON.stringify(linked.data));
    const autoGoal = { name: 'Release auto goal', target_amount: 4000, currency: 'USD',
      progress_from: '2026-01-01', progress_budget_category: 'Emergency fund', progress_start_amount: 100 };
    for (const [change, reason] of [[{ linked_account_id: peerAccount.data.id }, 'cannot link a peer account'],
      [{ linked_account_id: euro.data.id }, 'needs the same currency']]) {
      assert.equal((await request('/savings-goals', 'POST', { ...autoGoal, ...change })).status, 400, `An automatic goal ${reason}`);
    }
    const implicit = await request('/savings-goals', 'POST', { name: 'Release implicit auto', target_amount: 50, current_amount: 20,
      currency: 'USD', auto_progress: false, progress_budget_category: 'Emergency fund' });
    assert.equal(implicit.status, 201, JSON.stringify(implicit.data));
    assert.deepEqual([implicit.data.auto_progress, Number(implicit.data.progress_start_amount), !!implicit.data.progress_from], [true, 20, true],
      'A goal with a progress source always updates automatically and starts from its saved amount');
    const manualGoal = await request('/savings-goals', 'POST', { name: 'Release manual savings', target_amount: 50, current_amount: 5,
      currency: 'USD', auto_progress: true });
    assert.deepEqual([manualGoal.data.auto_progress, Number(manualGoal.data.current_amount)], [false, 5], 'A goal without a source stays manual');
    for (const id of [implicit.data.id, manualGoal.data.id]) assert.equal((await request(`/savings-goals/${id}`, 'DELETE')).status, 200);
    const goal = await request('/savings-goals', 'POST', { ...autoGoal, linked_account_id: linked.data.id });
    assert.equal(goal.status, 201);
    assert.deepEqual([Number(goal.data.current_amount), goal.data.progress_from], [100, '2026-01-01']);
    const entry = (date, amount, kind = 'contribution', category = 'Emergency fund', currency = 'USD') =>
      request('/budgets/workspace/entries/savings', 'POST', { date, currency, category, account: '', amount, kind, period: null, balance: null, paid: true });
    for (const args of [['2026-02-03', '1000.00'], ['2026-05-05', '500.00', 'contribution', 'emergency FUND'], ['2026-06-01', '100.00', 'withdrawal'],
      ['2026-08-12', '300.00'], ['2026-09-11', '250.00'], ['2026-07-01', '999.00', 'contribution', 'Other'],
      ['2026-07-02', '999.00', 'contribution', 'Emergency fund', 'EUR']]) assert.equal((await entry(...args)).status, 201);
    for (const due of ['2026-08-10', '2026-09-10', '2026-10-10']) {
      assert.equal((await request(`/financial-accounts/${linked.data.id}/payment-reminders/mark-contributed`, 'POST',
        { payment_due_date: due })).status, 204);
    }
    const feed = await request(`/savings-goals/${goal.data.id}/contributions`);
    assert.deepEqual(feed.data, [
      { entry_on: '2026-10-10', amount: 300, source: 'upcoming', expected: null },
      { entry_on: '2026-09-11', amount: 250, source: 'check', expected: 300 },
      { entry_on: '2026-08-12', amount: 300, source: 'both', expected: 300 },
      { entry_on: '2026-06-01', amount: -100, source: 'budget', expected: null },
      { entry_on: '2026-05-05', amount: 500, source: 'budget', expected: null },
      { entry_on: '2026-02-03', amount: 1000, source: 'budget', expected: null },
    ], 'Budget and Upcoming contributions count once when they match within 3 days');
    assert.equal((await peer(`/savings-goals/${goal.data.id}/contributions`)).status, 404);
    const savedGoal = async () => (await request('/savings-goals')).data.find(item => item.id === goal.data.id);
    assert.equal(Number((await savedGoal()).current_amount), 2350, 'The goal amount follows its contributions');
    assert.deepEqual(await progressFor(goal.data.id), [
      { quarter: 1, status: 'completed', value: 1000, target: 1000 }, { quarter: 2, status: 'partial', value: 400, target: 1000 },
      { quarter: 3, status: 'partial', value: 550, target: 1000 }, { quarter: 4, status: 'in_progress', value: 300, target: 1000 },
    ], 'Each quarter compares its contributions with a quarter of the annual target');
    assert.deepEqual(await progressFor(goal.data.id, peer), [], 'Peers never see my goal progress');
    const quarterPath = quarter => `/goal-milestones/savings_goal/${goal.data.id}/2026/${quarter}`;
    assert.equal((await request(quarterPath(2), 'PUT', { title: null, target: 0 })).status, 400);
    assert.equal((await request(quarterPath(2), 'PUT', { title: null, target: 400 })).status, 200);
    assert.deepEqual((await progressFor(goal.data.id))[1], { quarter: 2, status: 'completed', value: 400, target: 400 },
      'A quarter target replaces the annual share');
    assert.equal((await request(`${quarterPath(3)}/status`, 'PATCH', { status: 'not_completed' })).status, 204, 'A status can override a quarter');
    const manual = async () => (await request('/goal-milestones?year=2026')).data.find(row => row.goal_id === goal.data.id && row.quarter === 3);
    assert.deepEqual([(await manual()).status, (await manual()).status_manual], ['not_completed', true]);
    assert.equal((await request(`${quarterPath(3)}/status`, 'PATCH', { status: 'auto' })).status, 204);
    assert.equal((await manual()).status_manual, false, 'Automatic returns the quarter to calculated progress');
    assert.equal((await peer(`${quarterPath(3)}/status`, 'PATCH', { status: 'auto' })).status, 404);
    assert.equal((await request(`/savings-goals/${goal.data.id}`, 'PUT', { linked_account_id: peerAccount.data.id })).status, 400);
    assert.equal((await request(`/savings-goals/${goal.data.id}`, 'PUT', { linked_account_id: null, progress_budget_category: null, current_amount: 3000 })).status, 200);
    assert.equal((await savedGoal()).auto_progress, false, 'Removing every source makes the goal manual');
    assert.equal(Number((await savedGoal()).current_amount), 3000, 'A manual goal keeps the amount I enter');

    const plan = await request('/financial-plans', 'POST', { plan_type: 'major_purchase', title: 'Release manual plan', target_amount: 8000, current_amount: 0 });
    assert.equal(plan.status, 201, JSON.stringify(plan.data));
    await progressDb.query(`UPDATE financial_plans SET created_at = '2026-01-01' WHERE id = $1`, [plan.data.id]);
    await progressDb.query(`UPDATE goal_amount_history SET recorded_at = '2025-12-31' WHERE goal_id = $1`, [plan.data.id]);
    await progressDb.query(`INSERT INTO goal_amount_history (user_id, goal_type, goal_id, amount, recorded_at)
      SELECT user_id, 'financial_plan', id, amount, at FROM financial_plans,
        (VALUES (1500, '2026-03-20'::timestamptz), (2300, '2026-09-30')) AS v(amount, at) WHERE id = $1`, [plan.data.id]);
    assert.deepEqual(await progressFor(plan.data.id), [
      { quarter: 1, status: 'partial', value: 1500, target: 2000 }, { quarter: 2, status: 'not_completed', value: 0, target: 2000 },
      { quarter: 3, status: 'partial', value: 800, target: 2000 }, { quarter: 4, status: 'in_progress', value: 0, target: 2000 },
    ], 'Manual goals compare the amount before and after each quarter');

    const health = await request('/health-goals', 'POST', { title: 'Release monthly walks', target_value: 4, unit: 'walks', period: 'monthly' });
    assert.equal(health.status, 201, JSON.stringify(health.data));
    await progressDb.query(`UPDATE health_goals SET created_at = '2026-01-01' WHERE id = $1`, [health.data.id]);
    await progressDb.query(`INSERT INTO health_goal_period_progress (goal_id, period, period_start, current_value)
      VALUES ($1, 'monthly', '2026-01-01', 4), ($1, 'monthly', '2026-02-01', 4), ($1, 'monthly', '2026-03-01', 4),
        ($1, 'monthly', '2026-04-01', 2)`, [health.data.id]);
    assert.deepEqual((await progressFor(health.data.id)).slice(0, 3), [
      { quarter: 1, status: 'completed', value: 12, target: 12 }, { quarter: 2, status: 'partial', value: 2, target: 12 },
      { quarter: 3, status: 'not_completed', value: 0, target: 12 },
    ], 'Health goals add up what I logged in each quarter');
    const yearly = await request('/health-goals/tracked', 'POST', { title: 'Release yearly steps', target_value: 4000, metric: 'steps', period: 'yearly' });
    assert.equal(yearly.status, 201, JSON.stringify(yearly.data));
    await progressDb.query(`UPDATE health_goals SET created_at = '2026-01-01' WHERE id = $1`, [yearly.data.id]);
    await progressDb.query(`INSERT INTO health_logs (user_id, logged_on, steps) SELECT user_id, d::date, s FROM health_goals,
      (VALUES ('2026-03-31', 500), ('2026-08-10', 700)) AS v(d, s) WHERE id = $1`, [yearly.data.id]);
    assert.deepEqual(await progressFor(yearly.data.id), [
      { quarter: 1, status: 'partial', value: 500, target: 1000 }, { quarter: 2, status: 'not_completed', value: 0, target: 1000 },
      { quarter: 3, status: 'partial', value: 700, target: 1000 }, { quarter: 4, status: 'in_progress', value: 0, target: 1000 },
    ], 'Yearly activity counts in the quarter it was logged');
    await progressDb.query(`DELETE FROM health_logs WHERE user_id = (SELECT user_id FROM health_goals WHERE id = $1)
      AND logged_on IN ('2026-03-31', '2026-08-10')`, [yearly.data.id]);
    assert.equal((await request(`/health-goals/${yearly.data.id}`, 'DELETE')).status, 200);

    const weight = await request('/health-goals', 'POST', { title: 'Release weight goal', target_value: 80, current_value: 90, unit: 'kg' });
    assert.equal(weight.status, 201, JSON.stringify(weight.data));
    assert.deepEqual([weight.data.lower_is_better, Number(weight.data.start_value)], [true, 90], 'A goal above its target aims lower');
    assert.equal((await request('/health-goals/tracked', 'POST', { title: 'Release lower steps', target_value: 10, metric: 'steps',
      period: 'daily', lower_is_better: true })).status, 400, 'Tracked metrics cannot aim lower');
    assert.equal((await request(`/health-goals/${weight.data.id}`, 'PUT', { period: 'weekly', lower_is_better: true })).status, 400);
    await progressDb.query(`UPDATE health_goals SET created_at = '2026-01-01' WHERE id = $1`, [weight.data.id]);
    await progressDb.query(`UPDATE goal_amount_history SET recorded_at = '2026-01-01' WHERE goal_id = $1`, [weight.data.id]);
    await progressDb.query(`INSERT INTO goal_amount_history (user_id, goal_type, goal_id, amount, recorded_at)
      SELECT user_id, 'health_goal', id, v, d::date FROM health_goals, (VALUES (87.5, '2026-03-01'), (86, '2026-05-01')) AS x(v, d)
      WHERE id = $1`, [weight.data.id]);
    assert.deepEqual((await progressFor(weight.data.id)).slice(0, 2), [
      { quarter: 1, status: 'completed', value: 2.5, target: 2.5 }, { quarter: 2, status: 'partial', value: 1.5, target: 2.5 },
    ], 'Lower-is-better quarters count the decrease toward a quarter of the drop');
    const moved = await request(`/health-goals/${weight.data.id}`, 'PUT', { lower_is_better: false });
    assert.deepEqual([moved.data.lower_is_better, moved.data.start_value], [false, null]);
    assert.equal((await request(`/health-goals/${weight.data.id}`, 'DELETE')).status, 200);

    const career = await request('/career-goals', 'POST', { title: 'Release proof goal', priority: 'high' });
    const peerCareer = await peer('/career-goals', 'POST', { title: 'Peer proof goal', priority: 'low' });
    assert.equal(career.status, 201);
    await progressDb.query(`UPDATE career_goals SET created_at = '2026-01-01' WHERE id = $1`, [career.data.id]);
    const impact = { title: 'Release linked result', description: 'Shipped the thing', date_achieved: '2026-02-10' };
    assert.equal((await request('/impact-notes', 'POST', { ...impact, career_goal_id: peerCareer.data.id })).status, 400,
      'Records cannot count toward another user goal');
    const linkedImpact = await request('/impact-notes', 'POST', { ...impact, career_goal_id: career.data.id });
    assert.equal(linkedImpact.data.career_goal_id, career.data.id);
    const learning = { entry_type: 'course', title: 'Release linked course', status: 'done', application: 'Used it at work',
      applied_on: '2026-08-04', career_goal_id: career.data.id };
    assert.equal((await request('/learning-log', 'POST', { ...learning, career_goal_id: peerCareer.data.id })).status, 400);
    const linkedLearning = await request('/learning-log', 'POST', learning);
    assert.equal(linkedLearning.status, 201);
    const linkedFeedback = await request('/feedback-notes', 'POST', { source: 'Manager', content: 'Great quarter', received_date: '2026-02-20',
      career_goal_id: career.data.id });
    assert.equal(linkedFeedback.status, 201);
    const careerProgress = (await request('/goal-milestones/progress?year=2026&today=2026-12-21')).data
      .filter(row => row.goal_id === career.data.id);
    assert.deepEqual(careerProgress.map(({ quarter, status, value }) => ({ quarter, status, value })), [
      { quarter: 1, status: 'completed', value: 2 }, { quarter: 2, status: 'not_completed', value: 0 },
      { quarter: 3, status: 'completed', value: 1 }, { quarter: 4, status: 'in_progress', value: 0 },
    ], 'Employment quarters count linked proof');
    assert.deepEqual(careerProgress[0].items.map(({ kind, title }) => [kind, title]),
      [['impact', 'Release linked result'], ['feedback', 'Manager: Great quarter']]);
    assert.equal((await request(`/impact-notes/${linkedImpact.data.id}`, 'PUT', { career_goal_id: null })).status, 200);
    assert.equal((await progressFor(career.data.id))[0].value, 1, 'Unlinking a record removes it from the quarter');
    for (const path of [`/savings-goals/${goal.data.id}`, `/financial-plans/${plan.data.id}`, `/health-goals/${health.data.id}`,
      `/career-goals/${career.data.id}`, `/impact-notes/${linkedImpact.data.id}`, `/feedback-notes/${linkedFeedback.data.id}`,
    ]) assert.equal((await request(path, 'DELETE')).status, 200, path);
    assert.equal((await request(`/learning-log/${linkedLearning.data.id}`, 'DELETE')).status, 204);
    assert.equal(Number((await progressDb.query('SELECT count(*) FROM goal_amount_history WHERE goal_id = ANY($1)',
      [[goal.data.id, plan.data.id, health.data.id]])).rows[0].count), 0, 'Deleting a goal deletes its history');
  } finally { await progressDb.end(); }
  console.log('Verified automatic savings contributions, quarter progress, overrides, and linked Employment proof.');
  releaseStep = 'Christian life sermon notes';
  const sermon = { title: '  Faith that endures  ', preached_on: '2026-03-08', preacher: 'Pastor Ama',
    scripture: 'Hebrews 11', series: 'Faith', content: '<h2>Point one</h2><p>Faith <strong>endures</strong>.</p>' };
  assert.equal((await request('/sermon-notes', 'POST', { ...sermon, title: ' ' })).status, 400);
  assert.equal((await request('/sermon-notes', 'POST', { ...sermon, preached_on: '2026-02-30' })).status, 400);
  assert.equal((await request('/sermon-notes', 'POST', { ...sermon, scripture: 'x'.repeat(201) })).status, 400);
  const savedSermon = await request('/sermon-notes', 'POST', sermon);
  assert.equal(savedSermon.status, 201);
  assert.deepEqual([savedSermon.data.title, savedSermon.data.preached_on, savedSermon.data.content],
    ['Faith that endures', '2026-03-08', sermon.content]);
  const sermonList = (await request('/sermon-notes')).data;
  assert.deepEqual(sermonList.map(({ title, excerpt, content }) => ({ title, excerpt, content })),
    [{ title: 'Faith that endures', excerpt: 'Point one Faith endures .', content: undefined }], 'The list shows plain-text excerpts');
  assert.deepEqual((await peer('/sermon-notes')).data, []);
  for (const method of ['GET', 'PUT', 'DELETE']) {
    assert.equal((await peer(`/sermon-notes/${savedSermon.data.id}`, method, method === 'PUT' ? sermon : undefined)).status, 404,
      `Another user cannot ${method} my sermon notes`);
  }
  const sermonUpload = crypto.randomUUID();
  const longSermon = `<p>${'Grace upon grace. '.repeat(4000)}</p>`;
  const sermonSlices = JSON.stringify(longSermon).match(/[\s\S]{1,24000}/g);
  for (const [index, data] of sermonSlices.entries()) {
    assert.equal((await request(`/writing-uploads/${sermonUpload}/${index}`, 'PUT', { data })).status, 204);
  }
  const { content: _content, ...sermonFields } = sermon;
  const longSaved = await request(`/sermon-notes/${savedSermon.data.id}`, 'PUT',
    { ...sermonFields, title: 'Faith that endures (full)', writing_upload: { id: sermonUpload, parts: sermonSlices.length } });
  assert.equal(longSaved.status, 200);
  assert.equal((await request(`/sermon-notes/${savedSermon.data.id}`)).data.content, longSermon, 'Long sermon notes upload in parts');
  assert.equal((await request(`/sermon-notes/${savedSermon.data.id}`, 'DELETE')).status, 204);
  assert.equal((await request(`/sermon-notes/${savedSermon.data.id}`)).status, 404);
  console.log('Verified owner-scoped sermon notes with rich text, excerpts, and long uploads.');
  releaseStep = 'Employment promotion tracker';
  const promotion = await request('/promotion');
  assert.equal(promotion.status, 200);
  assert.deepEqual(promotion.data.competencies.map(item => [item.name, item.rating]),
    ['Technical skills', 'Scope and impact', 'Collaboration', 'Leadership'].map(name => [name, 'not_started']));
  assert.equal((await request('/promotion')).data.competencies.length, 4, 'Starter competencies are seeded once');
  const plan = { current_level: 'Level 59', target_level: 'Level 60', target_date: '2027-06-30',
    evidence_since: '2026-01-01', notes: 'Release promotion plan' };
  assert.equal((await request('/promotion/plan', 'PUT', plan)).status, 200);
  assert.deepEqual((({ current_level, target_level, target_date, evidence_since, notes }) =>
    ({ current_level, target_level, target_date, evidence_since, notes }))((await request('/promotion')).data.plan), plan);
  assert.equal((await request('/promotion/plan', 'PUT', { ...plan, target_date: '2027-02-30' })).status, 400);
  const competency = { name: 'Release architecture', rating: 'developing', evidence: 'Design review', next_step: 'Lead a design' };
  const created = await request('/promotion/competencies', 'POST', competency);
  assert.equal(created.status, 201);
  assert.equal((await request('/promotion/competencies', 'POST', { ...competency, name: 'release ARCHITECTURE' })).status, 409);
  assert.equal((await request(`/promotion/competencies/${created.data.id}`, 'PUT', { ...competency, rating: 'meeting' })).data.rating, 'meeting');
  const peerPromotion = await peer('/promotion');
  assert.equal(peerPromotion.status, 200);
  assert.ok(!peerPromotion.data.competencies.some(item => item.id === created.data.id));
  assert.notEqual(peerPromotion.data.plan.notes, plan.notes);
  assert.equal((await peer(`/promotion/competencies/${created.data.id}`, 'PUT', competency)).status, 404);
  assert.equal((await peer(`/promotion/competencies/${created.data.id}`, 'DELETE')).status, 404);
  assert.equal((await request(`/promotion/competencies/${created.data.id}`, 'DELETE')).status, 204);
  assert.ok(!(await request('/promotion')).data.competencies.some(item => item.id === created.data.id));
  const review = { cycle: '2026 annual', effective_date: '2026-04-01', currency: 'usd', level: 'Level 59',
    base_salary: '150000.00', merit_increase_percent: '4.50', cash_reward: '12000', stock_reward: 40000,
    reward_rating: 'Exceeds', notes: '' };
  const record = await request('/promotion/compensation', 'POST', review);
  assert.equal(record.status, 201);
  assert.deepEqual([record.data.currency, record.data.base_salary, record.data.stock_reward, record.data.merit_increase_percent],
    ['USD', '150000.00', '40000.00', '4.50']);
  assert.equal((await request('/promotion/compensation', 'POST', { ...review, base_salary: '-1' })).status, 400);
  assert.equal((await request('/promotion/compensation', 'POST', { ...review, merit_increase_percent: '1000.01' })).status, 400);
  const updated = await request(`/promotion/compensation/${record.data.id}`, 'PUT', { ...review, cash_reward: null, reward_rating: 'Meets' });
  assert.equal(updated.status, 200);
  assert.deepEqual([updated.data.cash_reward, updated.data.reward_rating], [null, 'Meets']);
  assert.deepEqual((await peer('/promotion/compensation')).data, []);
  assert.equal((await peer(`/promotion/compensation/${record.data.id}`, 'PUT', review)).status, 404);
  assert.equal((await peer(`/promotion/compensation/${record.data.id}`, 'DELETE')).status, 404);
  assert.equal((await request(`/promotion/compensation/${record.data.id}`, 'DELETE')).status, 204);
  assert.deepEqual((await request('/promotion/compensation')).data, []);
  const bonus = { bonus_type: 'spot', received_on: '2026-05-01', currency: 'usd', amount: '5000', notes: ' Launch ' };
  const createdBonus = await request('/promotion/bonuses', 'POST', bonus);
  assert.equal(createdBonus.status, 201);
  assert.deepEqual([createdBonus.data.currency, createdBonus.data.amount, createdBonus.data.notes], ['USD', '5000.00', 'Launch']);
  assert.equal((await request('/promotion/bonuses', 'POST', { ...bonus, amount: '-1' })).status, 400);
  assert.equal((await request('/promotion/bonuses', 'POST', { ...bonus, bonus_type: 'lottery' })).status, 400);
  assert.equal((await request('/promotion/bonuses', 'POST', { ...bonus, received_on: '2026-02-30' })).status, 400);
  const updatedBonus = await request(`/promotion/bonuses/${createdBonus.data.id}`, 'PUT', { ...bonus, bonus_type: 'retention', amount: 7500.5 });
  assert.deepEqual([updatedBonus.status, updatedBonus.data.bonus_type, updatedBonus.data.amount], [200, 'retention', '7500.50']);
  assert.deepEqual((await peer('/promotion/bonuses')).data, []);
  assert.equal((await peer(`/promotion/bonuses/${createdBonus.data.id}`, 'PUT', bonus)).status, 404);
  assert.equal((await peer(`/promotion/bonuses/${createdBonus.data.id}`, 'DELETE')).status, 404);
  assert.equal((await request(`/promotion/bonuses/${createdBonus.data.id}`, 'DELETE')).status, 204);
  assert.deepEqual((await request('/promotion/bonuses')).data, []);
  const vestingRecord = await request('/promotion/compensation', 'POST', { ...review, stock_vest_every_months: 12, stock_vest_count: 4 });
  assert.deepEqual([vestingRecord.data.stock_first_vest_months, vestingRecord.data.stock_vest_every_months, vestingRecord.data.stock_vest_count], [6, 12, 4]);
  assert.equal((await request(`/promotion/compensation/${vestingRecord.data.id}`, 'PUT', { ...review, stock_vest_count: 0 })).status, 400);
  assert.equal(vestingRecord.data.stock_vests, null);
  const customVests = [{ date: '2027-04-15', amount: 5000 }, { date: '2026-10-15', amount: '6125.5' }];
  const withVests = await request(`/promotion/compensation/${vestingRecord.data.id}`, 'PUT', { ...review, stock_vests: customVests });
  assert.deepEqual([withVests.status, withVests.data.stock_vests], [200, [{ date: '2026-10-15', amount: '6125.50' }, { date: '2027-04-15', amount: '5000.00' }]],
    'Custom vests are sorted by date and stored as 2-decimal amounts');
  const keptVests = await request(`/promotion/compensation/${vestingRecord.data.id}`, 'PUT', { ...review, reward_rating: 'Exceeds' });
  assert.equal(keptVests.data.stock_vests.length, 2, 'Omitting stock_vests keeps the saved vests');
  for (const stock_vests of [[], [{ date: '2026-10-15', amount: 1 }, { date: '2026-10-15', amount: 2 }], [{ date: '2026-02-30', amount: 1 }],
    [{ date: '2026-10-15', amount: '-1' }], [{ date: '2026-10-15', amount: '1.001' }], [null], 'x',
    Array.from({ length: 61 }, (_, index) => ({ date: new Date(Date.UTC(2030, 0, 1 + index)).toISOString().slice(0, 10), amount: 1 }))]) {
    assert.equal((await request(`/promotion/compensation/${vestingRecord.data.id}`, 'PUT', { ...review, stock_vests })).status, 400, JSON.stringify(stock_vests).slice(0, 80));
  }
  assert.equal((await peer(`/promotion/compensation/${vestingRecord.data.id}`, 'PUT', { ...review, stock_vests: customVests })).status, 404);
  const clearedVests = await request(`/promotion/compensation/${vestingRecord.data.id}`, 'PUT', { ...review, stock_vests: null });
  assert.equal(clearedVests.data.stock_vests, null, 'null clears the custom vests');
  const postedVests = await request('/promotion/compensation', 'POST', { ...review, cycle: 'Vest cycle', stock_vests: customVests });
  assert.deepEqual([postedVests.status, postedVests.data.stock_vests.map(vest => vest.date)], [201, ['2026-10-15', '2027-04-15']]);
  assert.equal((await request(`/promotion/compensation/${postedVests.data.id}`, 'DELETE')).status, 204);
  assert.equal((await request(`/promotion/compensation/${vestingRecord.data.id}`, 'DELETE')).status, 204);
  const grant = { grant_type: 'sign_on', granted_on: '2026-03-01', currency: 'usd', amount: '40000', first_vest_months: 6, vest_every_months: 12,
    vest_count: 4, notes: '' };
  const createdGrant = await request('/promotion/stock-grants', 'POST', grant);
  assert.equal(createdGrant.status, 201);
  assert.deepEqual([createdGrant.data.currency, createdGrant.data.amount, createdGrant.data.vest_count], ['USD', '40000.00', 4]);
  assert.equal((await request('/promotion/stock-grants', 'POST', { ...grant, vest_every_months: 0 })).status, 400);
  assert.equal((await request('/promotion/stock-grants', 'POST', { ...grant, grant_type: 'options' })).status, 400);
  const updatedGrant = await request(`/promotion/stock-grants/${createdGrant.data.id}`, 'PUT', { ...grant, vest_count: 8 });
  assert.deepEqual([updatedGrant.status, updatedGrant.data.vest_count], [200, 8]);
  assert.equal(updatedGrant.data.vests, null);
  const grantVests = await request(`/promotion/stock-grants/${createdGrant.data.id}`, 'PUT', { ...grant, vests: [{ date: '2027-03-15', amount: '12000' }, { date: '2026-09-15', amount: 8000 }] });
  assert.deepEqual(grantVests.data.vests, [{ date: '2026-09-15', amount: '8000.00' }, { date: '2027-03-15', amount: '12000.00' }]);
  assert.equal((await request(`/promotion/stock-grants/${createdGrant.data.id}`, 'PUT', { ...grant, notes: 'kept' })).data.vests.length, 2);
  assert.equal((await request(`/promotion/stock-grants/${createdGrant.data.id}`, 'PUT', { ...grant, vests: [{ date: 'soon', amount: 1 }] })).status, 400);
  assert.equal((await request('/promotion/stock-grants', 'POST', { ...grant, vests: [] })).status, 400);
  assert.equal((await request(`/promotion/stock-grants/${createdGrant.data.id}`, 'PUT', { ...grant, vests: null })).data.vests, null);
  assert.deepEqual((await peer('/promotion/stock-grants')).data, []);
  assert.equal((await peer(`/promotion/stock-grants/${createdGrant.data.id}`, 'PUT', grant)).status, 404);
  assert.equal((await peer(`/promotion/stock-grants/${createdGrant.data.id}`, 'DELETE')).status, 404);
  assert.equal((await request(`/promotion/stock-grants/${createdGrant.data.id}`, 'DELETE')).status, 204);
  console.log('Verified Planner goal statuses and owner-scoped promotion plans, competencies, compensation, cash bonuses, stock vesting, and stock grants.');
  releaseStep = 'Prayer requests and learning log';
  await verifyGrowthLogs(request, peer);
  releaseStep = 'Immigration paths';
  await verifyImmigrationPaths(request, peer);
  releaseStep = 'Journal and Planner write-ups';
  await verifyJournalCandidate(frontend, origin, fixture, journalPeer);
  releaseStep = 'account export and deletion';
  const deletionDb = new Client({ connectionString: env.DATABASE_URL });
  await deletionDb.connect();
  try {
    const email = 'deletion-rehearsal@example.test';
    const { rows: [{ id }] } = await deletionDb.query(
      'INSERT INTO users (email, password_hash, is_verified) VALUES ($1, $2, true) RETURNING id',
      [email, await hashPassword(fixture.password)]);
    await deletionDb.query(`INSERT INTO documents (user_id, file_name, blob_url, document_type)
      VALUES ($1, 'Synthetic private file.pdf', 'http://127.0.0.1:1/teststorage/deletion-test', 'file')`, [id]);
    await deletionDb.query(`INSERT INTO finance_receipt_drafts (user_id, merchant, fingerprint, currency, amount, receipt_date)
      VALUES ($1, 'Synthetic receipt', repeat('e', 64), 'USD', 1, CURRENT_DATE)`, [id]);
    const deletionAccount = await signIn(email);
    const { status, data } = await deletionAccount('/finance-export');
    assert.equal(status, 200);
    assert.doesNotMatch(JSON.stringify(data), /Synthetic private file|teststorage|password_hash/);
    await deletionDb.query('DELETE FROM users WHERE id = $1', [id]);
    for (const table of ['documents', 'finance_receipt_drafts']) {
      assert.equal((await deletionDb.query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [id])).rowCount, 0);
    }
    const loginAfterRemoval = await fetch(`${origin}/api/auth/login`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: fixture.password }) });
    assert.equal(loginAfterRemoval.status, 401);
    assert.equal((await peer('/finance-export')).status, 200);
    console.log('Verified synthetic account export boundaries and database cascade; Blob and hosted backup deletion are not covered.');
  } finally { await deletionDb.end(); }
  if (process.env.LIFEOS_LOAD_REHEARSAL === '1') {
    releaseStep = 'concurrent load rehearsal';
    const { verifyLoadCandidate } = await import('./load-candidate.mjs');
    const loadDb = new Client({ host: socket, database: restoredDatabase, port: 55434 });
    await loadDb.connect();
    try {
      await verifyLoadCandidate({ db: loadDb, origin, apiPid: api.pid, passwordHash: await hashPassword(fixture.password),
        password: fixture.password, today: new Date().toISOString().slice(0, 10) });
    } finally { await loadDb.end(); }
  }
  console.log(`Disposable database recovery verified: point=${recoveryPoint.toISOString()}, restore plus signed-in checks=${Math.round(performance.now() - recoveryStarted)}ms.`);
} catch (error) {
  console.error(`Release candidate failed during ${releaseStep}:`, error);
  throw error;
} finally {
  try {
    if (browserServer) await new Promise((resolve, reject) =>
      browserServer.httpServer.close(error => error ? reject(error) : resolve()));
  } finally {
    api.kill('SIGTERM');
    blobFixture.close();
    assert.deepEqual(await exit, [0, null], 'Candidate must exit cleanly on SIGTERM');
  }
}
