const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { test } = require('node:test');
const { promisify } = require('node:util');

test('verification mail is delivered through the configured SMTP transport', { timeout: 8000 }, async (t) => {
  const messages = [];
  const server = createServer(socket => {
    socket.setEncoding('utf8');
    socket.write('220 fixture ESMTP\r\n');
    let pending = '';
    let body;
    socket.on('data', chunk => {
      pending += chunk;
      for (let end; (end = pending.indexOf('\r\n')) !== -1;) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (body && line !== '.') body.push(line);
        else if (body) {
          messages.push(body.join('\n'));
          body = undefined;
          socket.write('250 Accepted\r\n');
        } else if (line.startsWith('EHLO')) socket.write('250-fixture\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH PLAIN ')) socket.write('235 Authenticated\r\n');
        else if (line === 'DATA') { body = []; socket.write('354 Send message\r\n'); }
        else if (line === 'QUIT') socket.end('221 Goodbye\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  await promisify(execFile)(process.execPath, ['-e',
    "require(process.argv[1]).sendVerificationEmail('recipient@example.test', '314159')",
    require.resolve('../dist/config/mailer.js')], {
    timeout: 6000,
    env: { ...process.env, SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port),
      SMTP_USER: 'fixture@example.test', SMTP_PASS: 'fixture' },
  });
  assert.equal(messages.length, 1);
  assert.match(messages[0], /To: recipient@example\.test/);
  assert.match(messages[0], /Subject: Verify your LifeOS account/);
  assert.match(messages[0], /314159/);
});
