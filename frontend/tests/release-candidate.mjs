import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { verifyJournalCandidate } from './journal-candidate.mjs';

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
  await db.query("INSERT INTO financial_accounts (user_id, name, account_type, currency) VALUES ($1, $2, 'checking', 'USD')",
    [user.id, fixture.account]);
  await db.query(`INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on)
    VALUES ($1, 'Legacy one-time habit', 'daily', false, $2),
      ($1, 'Convert this legacy habit', 'daily', false, $2)`, [user.id, new Date().toISOString().slice(0, 10)]);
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
  recoveryPoint = new Date();
  runPostgres('pg_dump', ['--format=custom', '--file', dumpFile, '--dbname', sourceDatabase]);
  await db.query('UPDATE documents SET content = $1 WHERE id = $2', ['Change written after the recovery point.', document.id]);
} finally {
  await db.end();
}

const recoveryStarted = performance.now();
runPostgres('createdb', [restoredDatabase]);
runPostgres('pg_restore', ['--single-transaction', '--no-owner', '--no-acl', '--dbname', restoredDatabase, dumpFile]);
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production',
  HOST: '127.0.0.1', PORT: '0',
  DATABASE_URL: `postgresql://${encodeURIComponent(userInfo().username)}@localhost/${restoredDatabase}?host=${encodeURIComponent(socket)}&port=55434&sslmode=disable`,
  JWT_SECRET: 'disposable-release-candidate-secret',
  AZURE_STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=http;AccountName=teststorage;AccountKey=dGVzdA==;BlobEndpoint=http://127.0.0.1:1/teststorage' };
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
  browserServer = await preview({
    root: fileURLToPath(new URL('../', import.meta.url)),
    preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: origin } } },
  });
  const frontend = `http://127.0.0.1:${browserServer.httpServer.address().port}`;
  const smoke = spawn(process.execPath, [fileURLToPath(new URL('./smoke-signed-in.mjs', import.meta.url))], {
    stdio: 'inherit',
    env: { ...process.env, LIFEOS_STAGING_URL: frontend,
      LIFEOS_SMOKE_EMAIL: fixture.email, LIFEOS_SMOKE_PASSWORD: fixture.password, LIFEOS_SMOKE_ACCOUNT: `${fixture.account} (USD)`,
      LIFEOS_SMOKE_RESTORED_DOCUMENT: documentName, LIFEOS_SMOKE_RESTORED_CONTENT: documentContent },
  });
  assert.deepEqual(await once(smoke, 'exit'), [0, null], 'Signed-in release candidate smoke failed');
  await verifyJournalCandidate(frontend, origin, fixture, journalPeer);
  console.log(`Disposable database recovery verified: point=${recoveryPoint.toISOString()}, restore plus signed-in checks=${Math.round(performance.now() - recoveryStarted)}ms.`);
} finally {
  try {
    if (browserServer) await new Promise((resolve, reject) =>
      browserServer.httpServer.close(error => error ? reject(error) : resolve()));
  } finally {
    api.kill('SIGTERM');
    assert.deepEqual(await exit, [0, null], 'Candidate must exit cleanly on SIGTERM');
  }
}
