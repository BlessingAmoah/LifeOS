const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-only-secret';
process.env.AZURE_STORAGE_CONNECTION_STRING =
  'DefaultEndpointsProtocol=https;AccountName=teststorage;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net';
const { generateToken } = require('../dist/utils/jwt');
const db = require('../dist/config/db').default;
const app = require('../dist/app').default;
const { containerName } = require('../dist/config/azure');

test('document access is owner-scoped, expires quickly, and downloads unsupported types', async (t) => {
  const userId = 'c512d442-1b14-4a2d-bab5-ff62a9cfce15';
  const docId = '7ecba582-49a6-4402-8629-729372106ec3';
  let fileName = 'Synthetic file.pdf';
  t.mock.method(db, 'query', async (sql, params) => {
    assert.match(sql, /user_id = \$2 AND document_type = 'file'/);
    if (params[0] !== docId || params[1] !== userId) return { rows: [] };
    return { rows: [{
      file_name: fileName,
      blob_url: `https://teststorage.blob.core.windows.net/${containerName}/${userId}/test-${encodeURIComponent(fileName)}`,
    }] };
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/documents/${docId}/access`;
  const get = id => fetch(url, { headers: { Authorization: `Bearer ${generateToken({ userId: id })}` } });
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await get(docId)).status, 404);
  const response = await get(userId);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.equal(data.previewable, true);
  const signedUrl = new URL(data.access_url);
  assert.match(signedUrl.pathname, /Synthetic%20file\.pdf$/);
  assert.equal(signedUrl.searchParams.get('sp'), 'r');
  assert.equal(signedUrl.searchParams.get('rsct'), 'application/pdf');
  const remaining = Date.parse(signedUrl.searchParams.get('se')) - Date.now();
  assert.ok(remaining > 14 * 60_000 && remaining <= 15 * 60_000);
  fileName = 'Synthetic.html';
  const download = await (await get(userId)).json();
  assert.equal(download.previewable, false);
  assert.match(new URL(download.access_url).searchParams.get('rscd'), /^attachment;/);
});

test('identity edits serialize only the supplied JSONB list and preserve item details', async (t) => {
  const userId = 'c512d442-1b14-4a2d-bab5-ff62a9cfce15';
  const items = [{ value: 'Honesty', title: 'Tell the truth', description: 'Even when it is hard' }, 'Kindness'];
  let updates = 0;
  t.mock.method(db, 'query', async (sql, params) => {
    if (sql.includes('UPDATE profiles')) {
      updates++;
      assert.deepEqual(JSON.parse(params[19]), items);
      assert.equal(params[6], null, 'Unchanged life pillars must not be written');
      assert.equal(params[20], userId);
      return { rows: [{ core_values: items }] };
    }
    return { rows: [{ email: 'test@example.test' }] };
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const put = core_values => fetch(`http://127.0.0.1:${server.address().port}/api/profiles`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${generateToken({ userId })}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ core_values }),
  });
  assert.equal((await put([{ description: 'Missing required value' }])).status, 400);
  assert.equal(updates, 0);
  const response = await put(items);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).coreValues, items);
});

test('a new health check-in cannot replace an existing log unless using the original upsert', async (t) => {
  const userId = 'c512d442-1b14-4a2d-bab5-ff62a9cfce15';
  const calls = [];
  t.mock.method(db, 'query', async (sql, params) => {
    calls.push({ sql, params });
    return { rows: sql.includes('DO NOTHING') ? [] : [{ id: 'log', sleep_hours: 8 }] };
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const post = (body) => fetch(`http://127.0.0.1:${server.address().port}/api/health`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${generateToken({ userId })}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ logged_on: '2026-01-03', sleep_hours: 8, ...body }),
  });
  assert.equal((await post({ create_only: 'false' })).status, 400);
  assert.equal(calls.length, 0);
  const conflict = await post({ create_only: true });
  assert.equal(conflict.status, 409);
  assert.match((await conflict.json()).error, /already exists/);
  assert.equal(calls[0].params[0], userId);
  const upsert = await post({});
  assert.equal(upsert.status, 201);
  assert.equal((await upsert.json()).sleep_hours, 8);
});

test('habit scheduling validates calendar dates and preserves the exact date of a one-time check-in', async (t) => {
  const userId = 'c512d442-1b14-4a2d-bab5-ff62a9cfce15';
  const habitId = '7ecba582-49a6-4402-8629-729372106ec3';
  const schedule = { id: habitId, recurring: false, scheduled_on: '2027-01-01' };
  const calls = [];
  t.mock.method(db, 'query', async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('INSERT INTO habit_logs')) return { rows: [{ completed_on: params[1] }] };
    return { rows: [schedule] };
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const send = (path, method, body) => fetch(`http://127.0.0.1:${server.address().port}/api/habits${path}`, {
    method,
    headers: { Authorization: `Bearer ${generateToken({ userId })}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const base = { name: 'One check-in', frequency: 'daily', recurring: false };
  assert.equal((await send('', 'POST', base)).status, 400);
  assert.equal((await send('', 'POST', { ...base, scheduled_on: '2027-02-29' })).status, 400);
  assert.equal(calls.length, 0);
  const rejected = await send('', 'POST', { ...base, scheduled_on: schedule.scheduled_on });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /as a task in Planner/);
  assert.equal(calls.length, 0);
  const updated = await send(`/${habitId}`, 'PUT', { recurring: true, scheduled_on: null });
  assert.equal(updated.status, 200);
  assert.deepEqual(calls.at(-1).params.slice(4), [true, true, null, habitId, userId, null]);
  assert.equal((await send(`/${habitId}/logs`, 'POST', { completed_on: '2027-01-02' })).status, 400);
  assert.ok(calls.every(call => !call.sql.includes('INSERT INTO habit_logs')));
  const logged = await send(`/${habitId}/logs`, 'POST', { completed_on: '2027-01-01' });
  assert.equal(logged.status, 201);
  assert.equal((await logged.json()).completed_on, '2027-01-01');

  const weekdays = { name: 'Weekday check-in', frequency: 'weekdays', recurring: true, scheduled_on: '2027-01-04' };
  assert.equal((await send('', 'POST', weekdays)).status, 201);
  assert.deepEqual(calls.at(-1).params.slice(3), ['weekdays', undefined, true, '2027-01-04', 1]);
  const gym = { name: 'Gym', frequency: 'weekly', weekly_target: 3 };
  assert.equal((await send('', 'POST', gym)).status, 201);
  assert.equal(calls.at(-1).params[7], 3);
  assert.equal((await send('', 'POST', { ...gym, frequency: 'daily' })).status, 201);
  assert.equal(calls.at(-1).params[7], 1, 'only weekly habits keep a times-per-week target');
  const queried = calls.length;
  for (const weekly_target of [0, 8, 2.5, 'three']) {
    assert.equal((await send('', 'POST', { ...gym, weekly_target })).status, 400);
    assert.equal((await send(`/${habitId}`, 'PUT', { weekly_target })).status, 400);
  }
  assert.equal(calls.length, queried);
  assert.equal((await send(`/${habitId}`, 'PUT', { weekly_target: '4' })).status, 200);
  assert.equal(calls.at(-1).params[9], 4);
  assert.equal((await send(`/${habitId}`, 'PUT', weekdays)).status, 200);
  assert.equal(calls.at(-1).params[2], 'weekdays');
  Object.assign(schedule, weekdays);
  const logCount = () => calls.filter(call => call.sql.includes('INSERT INTO habit_logs')).length;
  const before = logCount();
  for (const completed_on of ['2027-01-01', '2027-01-09', '2027-01-10']) {
    assert.equal((await send(`/${habitId}/logs`, 'POST', { completed_on })).status, 400);
  }
  assert.equal(logCount(), before);
  const weekdayLog = await send(`/${habitId}/logs`, 'POST', { completed_on: '2027-01-04' });
  assert.equal(weekdayLog.status, 201);
  assert.equal((await weekdayLog.json()).completed_on, '2027-01-04');
});

test('Career and Budget endpoints are registered and use the authenticated user', async (t) => {
  const userId = 'c512d442-1b14-4a2d-bab5-ff62a9cfce15';
  const calls = [];
  const originalQuery = db.query;
  db.query = async (sql, params) => {
    calls.push({ sql, params });
    return { rows: sql.includes('career_profile') ? [{ user_id: userId }] : [] };
  };
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });

  t.after(() => {
    db.query = originalQuery;
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const headers = { Authorization: `Bearer ${generateToken({ userId })}` };
  const paths = [
    '/financial-accounts', '/insurance-policies', '/budgets', '/budgets/summary', '/career-goals', '/skills', '/roles',
    '/feedback-notes', '/resume-versions', '/interview-prep',
    '/career-milestones', '/career-profile', '/impact-notes', '/applications',
  ];
  for (const path of paths) {
    const before = calls.length;
    assert.equal((await fetch(`${base}${path}`)).status, 401, path);
    assert.equal(calls.length, before, 'Unauthenticated requests must not query data');
    const response = await fetch(`${base}${path}`, { headers });
    assert.equal(response.status, 200, path);
    const body = await response.json();
    if (path === '/career-profile') {
      assert.equal(body.user_id, userId);
    } else {
      assert.ok(Array.isArray(body), `${path} should return a list`);
    }
    assert.ok(calls.length > before, `${path} should query the database`);
    for (const call of calls.slice(before)) {
      assert.ok(call.params.includes(userId), `${path} must scope data to the user`);
    }
  }

  for (const path of paths.filter((path) => path !== '/budgets/summary')) {
    const before = calls.length;
    const response = await fetch(`${base}${path}`, {
      method: path === '/career-profile' ? 'PUT' : 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(path === '/career-profile' ? { current_theme: 123 } : {}),
    });
    assert.equal(response.status, 400, `${path} must validate writes`);
    assert.equal(calls.length, before, 'Invalid writes must not query data');
  }
});

test('financial reporting preserves calendar periods across time zones and surplus semantics', async (t) => {
  const previousTZ = process.env.TZ;
  process.env.TZ = 'Pacific/Auckland';
  t.after(() => {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  });
  const userId = 'c512d442-1b14-4a2d-bab5-ff62a9cfce15';
  let totals = [
    { currency: 'USD', income: '1000', expenses: '300', net: '700', income_count: 1, expense_count: 1 },
  ];
  const calls = [];
  t.mock.method(db, 'query', async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('GROUP BY month, type')) {
      assert.match(sql, /TO_CHAR\(DATE_TRUNC/);
      return { rows: [{ month: '2024-02', type: 'income', total: '1000' }] };
    }
    return { rows: sql.includes('GROUP BY currency') ? totals : [] };
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/financial-dashboard`;
  const headers = { Authorization: `Bearer ${generateToken({ userId })}` };
  const response = await fetch(`${base}?month=2&year=2024`, { headers });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.period, {
    month: 2, year: 2024, start_date: '2024-02-01', end_date: '2024-02-29',
  });
  assert.deepEqual(calls.find(call => !call.sql.includes('FROM profiles')).params, [userId, '2024-02-01', '2024-02-29']);
  assert.equal(data.overview.savings, 700);
  assert.equal(data.overview.net_cash_flow, 700);

  totals = [
    { currency: 'USD', income: '100', expenses: '300', net: '-200', income_count: 1, expense_count: 1 },
  ];
  const deficit = await (await fetch(`${base}?month=2&year=2024`, { headers })).json();
  assert.equal(deficit.overview.savings, 0);
  assert.equal(deficit.overview.net_cash_flow, -200);

  const cashFlow = await fetch(`${base}/cash-flow`, { headers });
  assert.equal(cashFlow.status, 200);
  assert.deepEqual(await cashFlow.json(), [
    { month: '2024-02', income: 1000, expenses: 0, net: 1000 },
  ]);
});
