import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const socket = process.argv[2];
assert.ok(socket && resolve(socket) === socket && /\/lifeos-pg\.[a-zA-Z0-9]+$/.test(socket),
  'Run only against the disposable socket created by test-release-candidate.sh.');
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
const { Client } = requireBackend('pg');
const { hashPassword } = requireBackend('./dist/utils/password');
const fixture = { email: 'release-fixture@example.test', password: 'Local-fixture-password-42', account: 'Release fixture checking' };
const database = 'lifeos_candidate';
const db = new Client({ host: socket, database, port: 55434 });
await db.connect();
try {
  const { rows: [user] } = await db.query(
    'INSERT INTO users (email, password_hash, is_verified) VALUES ($1, $2, true) RETURNING id',
    [fixture.email, await hashPassword(fixture.password)],
  );
  await db.query("INSERT INTO financial_accounts (user_id, name, account_type, currency) VALUES ($1, $2, 'checking', 'USD')",
    [user.id, fixture.account]);
} finally {
  await db.end();
}

const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production',
  HOST: '127.0.0.1', PORT: '0',
  DATABASE_URL: `postgresql://${encodeURIComponent(userInfo().username)}@localhost/${database}?host=${encodeURIComponent(socket)}&port=55434&sslmode=disable`,
  JWT_SECRET: 'disposable-release-candidate-secret',
  AZURE_STORAGE_CONNECTION_STRING: 'DefaultEndpointsProtocol=http;AccountName=teststorage;AccountKey=dGVzdA==;BlobEndpoint=http://127.0.0.1:1/teststorage' };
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
  browserServer = await preview({
    root: fileURLToPath(new URL('../', import.meta.url)),
    preview: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: origin } } },
  });
  const smoke = spawn(process.execPath, [fileURLToPath(new URL('./smoke-signed-in.mjs', import.meta.url))], {
    stdio: 'inherit',
    env: { ...process.env, LIFEOS_STAGING_URL: `http://127.0.0.1:${browserServer.httpServer.address().port}`,
      LIFEOS_SMOKE_EMAIL: fixture.email, LIFEOS_SMOKE_PASSWORD: fixture.password, LIFEOS_SMOKE_ACCOUNT: `${fixture.account} (USD)` },
  });
  assert.deepEqual(await once(smoke, 'exit'), [0, null], 'Signed-in release candidate smoke failed');
} finally {
  try {
    if (browserServer) await new Promise((resolve, reject) =>
      browserServer.httpServer.close(error => error ? reject(error) : resolve()));
  } finally {
    api.kill('SIGTERM');
    assert.deepEqual(await exit, [0, null], 'Candidate must exit cleanly on SIGTERM');
  }
}
