const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { Pool } = require('pg');

function textPdf(pages, width = 612) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((lines, index) => {
    const stream = lines.flatMap((line, row) => line.map(([x, text]) =>
      `BT /F1 10 Tf 1 0 0 1 ${x} ${720 - row * 18} Tm (${text.replace(/[\\()]/g, '\\$&')}) Tj ET`)).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  let document = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(document);
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  return Buffer.from(`${document}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${Buffer.byteLength(document)}\n%%EOF\n`);
}

test('paystub preview reads grouped fields and PDF placeholders but rejects mismatched deposits', async () => {
  const { readPdfPaystub } = require('../dist/utils/pdfStatement');
  const payroll = deposit => textPdf([[
    [[350, 'Advice Date: 04/04/2026']],
    [[350, 'Net Pay'], [435, 'Period'], [500, 'Year to date']],
    [[40, 'Total Earnings Empty Cell Empty Cell'], [190, '100.00'], [250, '800.00'], [350, 'Net Pay: 75.00 600.00']],
    [[40, 'Total Taxes:'], [190, '25.00- 200.00-']],
    [[350, `XXXX3456 ${deposit} Checking`]],
  ]]);
  assert.deepEqual(await readPdfPaystub(payroll('75.00')), {
    pay_date: '2026-04-04', gross: '100.00', taxes: '25.00', net: '75.00', deductions: [],
    deposits: [{ suffix: '3456', amount: '75.00' }],
    ytd: { gross: '800.00', taxes: '200.00', net: '600.00', deductions: [] },
  });
  await assert.rejects(readPdfPaystub(payroll('74.99')), /masked deposits do not add up to current-period net pay/);
});

test('paystub preview reads a pre-tax 401(k) deduction without a Retirement heading', async () => {
  const { readPdfPaystub } = require('../dist/utils/pdfStatement');
  for (const [deduction, subtotal, ytd] of [
    [[[40, '*401K Pre Tax'], [190, '1,016.25-'], [250, '2,325.00-']], [[40, 'Total Retirement'], [190, '1,016.25-'], [250, '2,325.00-']], '-2325.00'],
    [[[40, '*401K Pre Tax'], [190, '1,016.25 - 2,325.00']], [[40, 'Total Retirement'], [190, '1,016.25-'], [250, '2,325.00']], '2325.00'],
    [[[40, '*401K Pre Tax'], [190, '1,016.25-2,325.00']], [[40, 'Total Retirement'], [190, '1,016.25-2,325.00']], '2325.00'],
  ]) {
    const payroll = textPdf([[
      [[350, 'Advice Date: 04/04/2026']],
      [[40, 'Total Earnings'], [190, '1,100.00'], [250, '2,800.00']],
      deduction,
      subtotal,
      [[40, 'Taxes']],
      [[40, 'Total Taxes'], [190, '25.00-'], [250, '200.00-']],
      [[350, 'Net Pay'], [435, '58.75'], [500, '275.00']],
      [[350, 'XXXX3456'], [435, '58.75'], [500, 'Checking']],
      [[350, 'Net Pay'], [455, 'This Period'], [535, 'Year-to-Date']],
      [[350, 'Other Benefits and Information']],
      [[350, '401KEmployerMatch'], [455, '5.00'], [535, '100.00']],
    ]]);
    const result = await readPdfPaystub(payroll);
    assert.deepEqual(result.items, [
      { kind: 'employee_contribution', label: '401K Pre Tax', amount: '-1016.25' },
      { kind: 'employer_contribution', label: '401KEmployerMatch', amount: '5.00' },
    ]);
    assert.deepEqual(result.ytd.items, [
      { kind: 'employee_contribution', label: '401K Pre Tax', amount: ytd },
      { kind: 'employer_contribution', label: '401KEmployerMatch', amount: '100.00' },
    ]);
    assert.deepEqual(result.deductions, [{ label: 'Retirement', amount: '1016.25' }]);
    assert.deepEqual(result.ytd.deductions, [{ label: 'Retirement', amount: '2325.00' }]);
  }
});

test('paystub preview reads right-column retirement independently of neighboring earnings', async () => {
  const { readPdfPaystub } = require('../dist/utils/pdfStatement');
  const result = await readPdfPaystub(textPdf([[
    [[350, 'Advice Date: 04/04/2026']],
    [[40, 'Earnings'], [190, 'This Period'], [250, 'Year-to-Date'], [350, 'Retirement']],
    [[40, 'Base Salary'], [190, '100.00'], [250, '800.00'], [350, '*401K'], [380, 'Pre'], [400, 'Tax'], [442, '10.00-'], [505, '80.00-']],
    [[40, 'Total Earnings'], [190, '100.00'], [250, '800.00'], [350, 'Total Retirement'], [442, '10.00-'], [505, '80.00-']],
    [[40, 'Total Taxes'], [190, '25.00-'], [250, '200.00-'], [350, 'Net Pay'], [435, '65.00'], [500, '520.00']],
    [[350, 'XXXX3456'], [435, '65.00'], [500, 'Checking']],
    [[350, 'Net Pay'], [455, 'This Period'], [535, 'Year-to-Date']],
    [[350, 'Other Benefits and Information']],
    [[350, '401KEmployerMatch'], [455, '5.00'], [535, '40.00']],
  ]]));
  for (const [period, salary, deduction, match] of [
    [result, '100.00', '10.00', '5.00'],
    [result.ytd, '800.00', '80.00', '40.00'],
  ]) {
    assert.deepEqual(period.deductions, [{ label: 'Retirement', amount: deduction }]);
    assert.deepEqual(period.items, [
      { kind: 'employee_contribution', label: '401K Pre Tax', amount: `-${deduction}` },
      { kind: 'earnings', label: 'Base Salary', amount: salary },
      { kind: 'employer_contribution', label: '401KEmployerMatch', amount: match },
    ]);
  }
});

const socket = process.env.LIFEOS_TEST_PG_SOCKET;

async function crashWorker(job) {
  const worker = spawn(process.execPath, ['-e', `
    const pool = require('./dist/config/db').default;
    const pg = new (require('pg').Pool)({ host: process.argv[1], port: 55434, database: 'postgres', ssl: false });
    pool.connect = () => pg.connect();
    pool.query = (...args) => pg.query(...args);
    globalThis.fetch = async input => {
      const url = new URL(input);
      if (url.pathname === '/v1/marketstatus/upcoming') return Response.json([]);
      process.send(url.hostname);
      return new Promise(() => {});
    };
    const run = process.argv[2] === 'market'
      ? require('./dist/jobs/usMarketPrices').syncUsMarketPrices(new Date('2026-11-28T01:10:00Z'))
      : require('./dist/routes/gmail-receipts').runScheduledGmailReceiptSync();
    run.then(() => process.exit(1), () => process.exit(2));
  `, socket, job], { cwd: join(__dirname, '..'), env: { ...process.env, DATABASE_URL: '' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(worker, 'exit');
  try {
    const [hostname] = await Promise.race([
      once(worker, 'message', { signal: AbortSignal.timeout(8000) }),
      exited.then(([code]) => assert.fail(`${job} worker stopped before its provider request: ${code}`)),
    ]);
    assert.equal(hostname, job === 'market' ? 'api.massive.com' : 'oauth2.googleapis.com');
  } finally {
    worker.kill('SIGKILL');
    const [, signal] = await exited;
    assert.equal(signal, 'SIGKILL');
  }
}

test('finance preserves transaction, budget, allocation, credit card, and investment rules', { skip: !socket }, async (t) => {
  assert.ok(socket.startsWith('/'), 'Use a disposable local PostgreSQL socket');
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-05T12:00:00Z') });
  process.env.JWT_SECRET = 'test-only-secret';
  process.env.AZURE_STORAGE_CONNECTION_STRING =
    'DefaultEndpointsProtocol=https;AccountName=teststorage;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net';
  const { generateToken } = require('../dist/utils/jwt');
  const db = require('../dist/config/db').default;
  const app = require('../dist/app').default;
  const pg = new Pool({ host: socket, port: 55434, database: 'postgres', ssl: false });
  t.after(() => pg.end());
  t.mock.method(db, 'query', (...args) => pg.query(...args));
  t.mock.method(db, 'connect', () => pg.connect());
  const migrate = async filename => pg.query(await readFile(join(__dirname, '../../database/migrations', filename), 'utf8'));

  await pg.query(`
    CREATE TABLE users (id UUID PRIMARY KEY);
    CREATE TABLE habits (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name varchar(255) NOT NULL, category varchar(50), identity_link text, frequency varchar(20), created_at timestamp DEFAULT now()
    );
    CREATE TABLE habit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), habit_id uuid NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
      completed_on date NOT NULL, created_at timestamp DEFAULT now(), UNIQUE (habit_id, completed_on)
    );
    CREATE TABLE health_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      logged_on date NOT NULL
    );
    CREATE TABLE profiles (user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, timezone varchar(50));
    CREATE FUNCTION update_updated_at_column() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN NEW.updated_at = CURRENT_TIMESTAMP; RETURN NEW; END; $$;
  `);
  await migrate('010_add_habit_status.sql');
  await migrate('015_add_financial_module.sql');
  await migrate('017_add_investments_networth.sql');
  await migrate('018_add_financial_enhancements.sql');
  await migrate('019_add_career_module.sql');
  await migrate('020_add_career_enhancements.sql');
  await migrate('030_add_quarterly_stewardship_schema.sql');
  await migrate('070_add_planner_tasks.sql');
  await migrate('075_add_planner_todos.sql');
  await migrate('082_add_recurring_planner_tasks.sql');
  await migrate('076_add_habit_schedule.sql');
  await migrate('083_archive_converted_planner_activities.sql');
  await migrate('087_review_planner_overlaps.sql');
  await migrate('088_add_quarterly_planner_repeats.sql');
  await migrate('097_add_weekday_planner_repeats.sql');
  await migrate('089_add_planner_overlap_decisions.sql');
  await migrate('095_track_automatic_planner_overlaps.sql');
  await migrate('119_add_goal_status_and_promotion_tracker.sql');
  await migrate('122_add_life_area_goal_milestones.sql');
  await migrate('124_add_habit_weekly_target.sql');
  await migrate('126_add_released_goal_status.sql');
  await migrate('081_add_journal.sql');
  await migrate('084_add_habit_check_in_links.sql');
  await migrate('086_add_quarterly_commitment_actions.sql');
  await migrate('078_add_core_identity_records.sql');
  await migrate('024_add_immigration_module.sql');
  await migrate('123_add_immigration_path_steps.sql');
  await migrate('032_add_financial_accounts.sql');
  await migrate('033_add_insurance_policies.sql');
  const [user, other, checking, savings, card, cedi, otherAccount, legacy] = Array.from({ length: 8 }, () => randomUUID());
  await pg.query('INSERT INTO users VALUES ($1), ($2)', [user, other]);
  await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency) VALUES
    ($1, $6, 'Checking', 'checking', 'USD'), ($2, $6, 'Savings', 'savings', 'USD'),
    ($3, $6, 'Card', 'credit_card', 'USD'), ($4, $6, 'Cedi', 'cash', 'GHS'),
    ($5, $7, 'Other account', 'checking', 'USD')`, [checking, savings, card, cedi, otherAccount, user, other]);
  await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
    VALUES ($1, 1000, '2026-11-01'), ($2, 0, '2026-11-01')`, [checking, card]);
  await pg.query(`INSERT INTO transactions (id, user_id, type, amount, category, account, transaction_date)
    VALUES ($1, $2, 'income', 500, 'Salary', 'checking', '2026-11-01')`, [legacy, user]);
  await pg.query(`INSERT INTO budgets (user_id, category, budget_amount, period, start_date)
    VALUES ($1, 'Food', 100, 'monthly', '2020-01-01')`, [user]);
  await migrate('034_link_transactions_to_accounts.sql');
  await migrate('035_add_savings_goal_allocations.sql');
  for (const name of ['005_add_health_goals', '107_add_health_goal_periods', '025_add_financial_planning', '121_add_learning_log',
    '129_add_goal_milestones', '132_add_automatic_goal_progress']) await migrate(`${name}.sql`);
  await migrate('043_add_statement_import_batches.sql');
  await migrate('044_add_statement_import_undo.sql');
  await migrate('045_add_statement_csv_templates.sql');
  await migrate('046_add_retirement_account_group.sql');
  await migrate('047_add_expense_refunds.sql');
  await migrate('113_add_finance_category_catalog.sql');
  await migrate('115_add_interest_and_savings_hsa_alias.sql');
  await migrate('067_add_paystub_imports.sql');
  await migrate('069_link_paystub_deposits.sql');
  await migrate('064_add_budget_plans.sql');
  await migrate('065_add_budget_category_groups.sql');
  await migrate('071_add_debt_budget_category_group.sql');
  await migrate('072_add_manual_financial_reviews.sql');
  await migrate('116_add_manual_financial_review_tabs.sql');
  await migrate('073_add_budget_manual_actuals.sql');
  await migrate('074_add_statement_bank_ids.sql');
  await migrate('077_add_quarterly_yearly_budget_plans.sql');
  await migrate('098_add_budget_workspace_tabs.sql');
  await migrate('099_add_reusable_budget_rows.sql');
  await migrate('100_add_budget_row_management.sql');
  await migrate('101_add_custom_budget_spending_groups.sql');
  await migrate('135_add_tab_account_balances.sql');
  await migrate('136_add_manual_account_balances.sql');

  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const call = (path, method = 'GET', body, owner = user) => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${generateToken({ userId: owner })}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  await t.test('growth reflections persist the latest known section without guessing for older records', async () => {
    await migrate('031_add_growth_content.sql');
    await pg.query(`INSERT INTO growth_content (user_id, pillar, content)
      VALUES ($1, 'personal_growth', '{"learning_themes":"Existing themes","book_archive":"Existing books"}')`, [user]);
    await migrate('080_track_latest_growth_reflection.sql');
    await migrate('092_track_growth_reflection_edit_times.sql');
    const path = '/stewardship/growth/personal_growth';
    const existing = (await (await call(path)).json());
    assert.equal(existing.latest_section, null);
    assert.deepEqual(existing.field_edit_times, {});
    const save = async content => {
      const response = await call(path, 'PUT', { content });
      assert.equal(response.status, 200);
      return (await response.json()).latest_section;
    };
    const content = { ...existing.content, character_notes: 'New reflection' };
    assert.equal(await save(content), 'character_notes');
    const firstEdit = (await (await call(path)).json()).field_edit_times;
    assert.ok(Date.parse(firstEdit.character_notes));
    assert.deepEqual(Object.keys(firstEdit), ['character_notes']);
    assert.equal(await save(content), 'character_notes');
    assert.deepEqual((await (await call(path)).json()).field_edit_times, firstEdit);
    assert.equal((await (await call(path)).json()).latest_section, 'character_notes');
    assert.equal(await save({ learning_themes: content.learning_themes, character_notes: content.character_notes }), 'character_notes');
    assert.equal(await save({ learning_themes: content.learning_themes }), null);
    assert.deepEqual((await (await call(path)).json()).field_edit_times, {});
    const reflections = { relational_reflections: 'A reflection', character_notes: 'Another reflection' };
    await save({ relational_reflections: reflections.relational_reflections });
    await save(reflections);
    await save({ ...reflections, learning_themes: 'Learn something new' });
    const recent = await (await call(path)).json();
    assert.equal(recent.latest_section, 'learning_themes');
    assert.ok(recent.field_edit_times.character_notes > recent.field_edit_times.relational_reflections);
    assert.ok(recent.field_edit_times.learning_themes > recent.field_edit_times.character_notes);
    assert.equal((await (await call(path, 'GET', null, other)).json()).latest_section, null);
    const patch = (key, value, baseline = recent, owner = user) => call(`${path}/${key}`, 'PATCH', {
      value, previous: baseline.content[key] ?? null, previousEdit: baseline.field_edit_times[key] ?? null,
    }, owner);
    const independent = await Promise.all([patch('learning_themes', 'My new theme'), patch('character_notes', 'My new note')]);
    assert.deepEqual(independent.map(response => response.status), [200, 200]);
    assert.equal((await patch('learning_themes', 'Stale edit')).status, 409);
    assert.equal((await patch('character_notes', null)).status, 409);
    const current = await (await call(path)).json();
    assert.equal(current.content.learning_themes, 'My new theme');
    assert.equal(current.content.character_notes, 'My new note');
    assert.equal((await patch('character_notes', null, current)).status, 200);
    assert.equal((await patch('learning_themes', 'Foreign edit', current, other)).status, 409);
    assert.equal((await patch('upward', 'Wrong pillar')).status, 400);
    assert.deepEqual((await (await call(path, 'GET', null, other)).json()).content, {});
  });
  await migrate('105_add_growth_reflections_and_custom_audit_pillars.sql');
  await t.test('reflection history preserves separate dated entries, including undated legacy notes', async () => {
    const root = '/stewardship/growth/christian_life';
    const archive = `${root}/reflections`;
    await pg.query(`INSERT INTO growth_content (user_id, pillar, content)
      VALUES ($1, 'christian_life', '{"upward":"Undated note","inward":"Keep this note"}')`, [user]);
    const list = async () => {
      const response = await call(archive);
      assert.equal(response.status, 200);
      return response.json();
    };
    const legacy = (await list()).find(entry => entry.field === 'upward');
    assert.equal(legacy.created_at, null);
    const create = async body => {
      const response = await call(archive, 'POST', { field: 'upward', body });
      assert.equal(response.status, 201);
      return response.json();
    };
    const first = await create('First entry');
    const second = await create('Second entry');
    assert.notEqual(first.id, second.id);
    assert.ok(Date.parse(first.created_at));
    assert.equal(first.created_at, first.updated_at);
    assert.deepEqual((await list()).filter(entry => entry.field === 'upward').map(entry => entry.id), [second.id, first.id, legacy.id]);
    const edit = (entry, body, owner) => call(`${archive}/${entry.id}`, 'PATCH', { body, version: entry.version }, owner);
    assert.equal((await edit(second, 'Not your entry', other)).status, 409);
    assert.equal((await call(archive, 'POST', { field: 'book_archive', body: 'Wrong workspace' })).status, 400);
    const changed = await edit(first, 'Revised first entry');
    assert.equal(changed.status, 200);
    assert.equal((await changed.json()).created_at, first.created_at);
    assert.equal((await edit(first, 'Stale write')).status, 409);
    const promoted = await edit(legacy, 'Revised undated note');
    assert.equal(promoted.status, 200);
    assert.equal((await promoted.json()).created_at, null);
    assert.equal((await call(`${archive}/${second.id}`, 'DELETE', { version: second.version })).status, 204);
    assert.deepEqual((await list()).map(entry => entry.body).sort(), ['Keep this note', 'Revised first entry', 'Revised undated note']);
    assert.deepEqual(await (await call(`${root}?summary=1`)).json(), { reflection_count: 3 });
    assert.deepEqual(await (await call(archive, 'GET', null, other)).json(), []);
  });
  await t.test('custom audit pillars carry their roster forward without copying reviews or changing history', async t => {
    t.after(() => pg.query("DELETE FROM planner_tasks WHERE user_id = $1 AND title = 'Volunteer'", [user]));
    const roster = '/stewardship/audit-pillars';
    const create = (name, carryForward, period = 'Q4/2026') => call(`${roster}/${period}`, 'POST', { name, carryForward });
    assert.equal((await create('Finance', false)).status, 409);
    assert.equal((await create('Not current', false, 'Q3/2026')).status, 409);
    const responses = await Promise.all([create('Community', true), create(' community ', true)]);
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    const carried = await responses.find(response => response.status === 201).json();
    const oneTime = await create('Travel', false);
    assert.equal(oneTime.status, 201);
    const travel = await oneTime.json();
    const audit = `/stewardship/quarterly-audit/${carried.value}`;
    assert.equal((await call(`${audit}/Q4/2026`, 'GET', null, other)).status, 404);
    const saved = await call(`${audit}/Q4/2026`, 'POST', { vision: 'Help locally', nextCommitments: ['Volunteer'] });
    assert.equal(saved.status, 200);
    assert.equal((await call(`${audit}/Q4/2026/complete`, 'POST', {})).status, 200);
    assert.ok((await (await call(`${audit}/Q4/2026`)).json()).completed_at);
    const action = await call(`/stewardship/commitment-actions/Q4/2026/${carried.value}`, 'POST',
      { commitment: 'Volunteer', destination: 'task', title: 'Volunteer' });
    assert.equal(action.status, 201);
    const linkedResponse = await call('/stewardship/commitment-actions/Q4/2026');
    assert.equal(linkedResponse.status, 200);
    const linked = await linkedResponse.json();
    assert.equal(linked.find(entry => entry.pillar === carried.value)?.pillar_name, carried.label);
    assert.deepEqual((await (await call(`${roster}/Q4/2026`)).json()).map(pillar => pillar.value), [carried.value, travel.value]);
    assert.deepEqual(await (await call(`${roster}/Q3/2026`)).json(), []);
    assert.deepEqual((await (await call(`${roster}/Q1/2027`)).json()).map(pillar => pillar.value), [carried.value]);
    assert.equal(await (await call(`${audit}/Q1/2027`)).json(), null);
    assert.equal((await call(`${audit}/Q1/2027`, 'POST', {})).status, 409);
    assert.deepEqual(await (await call(`${roster}/Q4/2026`, 'GET', null, other)).json(), []);
    await pg.query(`INSERT INTO quarterly_lock_status (user_id, current_quarter, current_year, is_locked) VALUES ($1, 'Q4', 2026, true)`, [user]);
    assert.equal((await create('Locked', false)).status, 409);
    assert.equal((await call(`${audit}/Q4/2026`, 'POST', {})).status, 404);
    await pg.query('DELETE FROM quarterly_lock_status WHERE user_id = $1', [user]);
  });
  await t.test('Core Identity records preserve period snapshots and stay private to their owner', async () => {
    const url = '/profiles/identity-records';
    const snapshot = {
      identity_statement: 'Listen carefully', core_values: [{ value: 'Patience', description: 'Listen first' }],
      life_pillars: ['Family'], personal_rules: ['Follow through'], strengths: ['Planning'], growth_areas: ['Rest'],
    };
    const date = '2027-01-03';
    assert.equal((await call(url, 'POST', { period: ['weekly'], date, ...snapshot })).status, 400);
    assert.equal((await call(url, 'POST', { period: 'weekly', date: '2027-02-29', ...snapshot })).status, 400);
    const saved = new Map();
    for (const [period, start] of [
      ['weekly', '2026-12-28'], ['monthly', '2027-01-01'],
      ['quarterly', '2027-01-01'], ['yearly', '2027-01-01'],
    ]) {
      const response = await call(url, 'POST', { period, date, ...snapshot });
      assert.equal(response.status, 201);
      const record = await response.json();
      assert.equal(record.starts_on, start);
      assert.deepEqual(record.snapshot, snapshot);
      saved.set(period, record.id);
    }
    const newer = await call(url, 'POST', { period: 'weekly', date, ...snapshot, identity_statement: 'Make room for rest' });
    assert.equal(newer.status, 201);
    const history = await (await call(url)).json();
    assert.equal(history.length, 5);
    assert.equal(history[0].snapshot.identity_statement, 'Make room for rest');
    assert.deepEqual(history.find(record => record.id === saved.get('weekly')).snapshot, snapshot);
    assert.deepEqual(await (await call(url, 'GET', null, other)).json(), []);
    for (const id of saved.values()) {
      const path = `${url}/${id}`;
      assert.equal((await call(path, 'PATCH', { identity_statement: 'Updated statement' }, other)).status, 404);
      assert.equal((await call(path, 'PATCH', { identity_statement: '', core_values: [] })).status, 400);
      const updated = await call(path, 'PATCH', { identity_statement: 'Updated statement' });
      assert.equal(updated.status, 200);
      const before = history.find(record => record.id === id);
      assert.deepEqual(await updated.json(), { ...before, snapshot: { ...snapshot, identity_statement: 'Updated statement' } });
      const cleared = await call(path, 'PATCH', { core_values: [] });
      assert.equal(cleared.status, 200);
      assert.deepEqual(await cleared.json(), { ...before, snapshot: { ...snapshot, identity_statement: 'Updated statement', core_values: [] } });
    }
    assert.deepEqual((await (await call(url)).json()).find(record => record.id === history[0].id), history[0]);
    const statements = date => `${url}/statements?date=${date}`;
    assert.equal((await call(statements('2027-02-29'))).status, 400);
    const withNotes = await call(url, 'POST', { period: 'quarterly', date, ...snapshot,
      identity_statement: 'Focus this quarter', identity_statement_notes: 'Keep the reasons off Home' });
    assert.equal(withNotes.status, 201);
    const noteRecord = await withNotes.json();
    assert.equal(noteRecord.snapshot.identity_statement_notes, 'Keep the reasons off Home');
    const notesPath = `${url}/${noteRecord.id}`;
    const updatedNotes = await call(notesPath, 'PATCH', {
      identity_statement: 'Focus this quarter', identity_statement_notes: 'Changed reason',
    });
    assert.equal((await updatedNotes.json()).snapshot.identity_statement_notes, 'Changed reason');
    assert.equal((await call(notesPath, 'PATCH', { identity_statement: 'Focus this quarter',
      identity_statement_notes: 'x'.repeat(5001) })).status, 400);
    assert.equal((await call(url, 'POST', { period: 'yearly', date, ...snapshot, identity_statement: '' })).status, 201);
    assert.deepEqual(await (await call(statements(date))).json(), { yearly: 'Updated statement', quarterly: 'Focus this quarter' });
    assert.deepEqual(await (await call(statements('2027-04-01'))).json(), { yearly: 'Updated statement', quarterly: null });
    assert.deepEqual(await (await call(statements('2028-01-01'))).json(), { yearly: null, quarterly: null });
    assert.deepEqual(await (await call(statements(date), 'GET', null, other)).json(), { yearly: null, quarterly: null });
    assert.equal((await (await call(notesPath, 'PATCH', { identity_statement: '' })).json()).snapshot.identity_statement_notes, '');
  });
  await t.test('planner tasks stay in their selected period and can be reopened', async () => {
    const planner = '/planner-tasks';
    const getTasks = async (period, date, owner = user) => {
      const response = await call(`${planner}?period=${period}&date=${date}`, 'GET', null, owner);
      assert.equal(response.status, 200);
      return response.json();
    };
    for (const [period, date, samePeriod, nextPeriod] of [
      ['daily', '2026-12-31', '2026-12-31', '2027-01-01'],
      ['weekly', '2026-12-31', '2027-01-03', '2027-01-04'],
      ['monthly', '2026-12-16', '2026-12-31', '2027-01-01'],
      ['quarterly', '2026-11-16', '2026-12-31', '2027-01-01'],
      ['yearly', '2026-01-01', '2026-12-31', '2027-01-01'],
    ]) {
      const created = await call(planner, 'POST', { period, date, title: `${period} task`, notes: '' });
      assert.equal(created.status, 201);
      assert.deepEqual((await getTasks(period, samePeriod)).map(task => task.title), [`${period} task`]);
      assert.deepEqual(await getTasks(period, nextPeriod), []);
    }
    assert.equal((await call(planner, 'POST', { period: 'daily', date: '2026-02-30', title: 'Invalid', notes: '' })).status, 400);
    const todo = { period: 'todo', date: '2026-12-21', title: 'Book appointment', notes: '', due_on: '2026-12-23' };
    assert.equal((await call(planner, 'POST', { ...todo, due_on: '2026-02-30' })).status, 400);
    assert.equal((await call(planner, 'POST', { ...todo, period: 'daily' })).status, 400);
    assert.equal((await call(planner, 'POST', todo)).status, 201);
    assert.equal((await call(planner, 'POST', { ...todo, title: 'Read book', due_on: null })).status, 201);
    const todos = await getTasks('todo', '2027-01-01');
    const appointment = todos.find(task => task.title === todo.title);
    assert.equal(appointment.due_on, todo.due_on);
    assert.equal(todos.find(task => task.title === 'Read book').due_on, null);
    assert.deepEqual(await getTasks('todo', '2027-01-01', other), []);
    assert.equal((await call(`${planner}/${appointment.id}`, 'PUT', { ...todo, due_on: null })).status, 204);
    assert.equal((await getTasks('todo', todo.date)).find(task => task.id === appointment.id).due_on, null);
    assert.equal((await call(planner, 'POST', { period: 'resolution', date: '2026-12-31', title: 'Read more', notes: 'Long-term' })).status, 201);
    const [resolution] = await getTasks('resolution', '2027-06-01');
    assert.deepEqual([resolution.title, resolution.notes, resolution.completed_at], ['Read more', 'Long-term', null]);
    const completion = `${planner}/${resolution.id}/completion`;
    assert.deepEqual(await getTasks('resolution', '2027-06-01', other), []);
    assert.equal((await call(completion, 'PATCH', { completed: true }, other)).status, 404);
    assert.equal((await call(completion, 'PATCH', { completed: true })).status, 204);
    assert.ok((await getTasks('resolution', '2027-06-01'))[0].completed_at);
    assert.equal((await call(completion, 'PATCH', { completed: false })).status, 204);
    assert.equal((await getTasks('resolution', '2027-06-01'))[0].completed_at, null);
    const goalStatus = `${planner}/${resolution.id}/goal-status`;
    assert.equal((await call(goalStatus, 'PATCH', { status: 'released' })).status, 204);
    assert.equal((await getTasks('resolution', '2027-06-01'))[0].goal_status, 'released');
    assert.equal((await call(`${planner}/${resolution.id}/milestones/1`, 'PUT', { title: 'Q1 step' })).status, 200);
    assert.equal((await call(`${planner}/${resolution.id}/milestones/1/status`, 'PATCH', { status: 'released' })).status, 400,
      'Only a goal, not a quarterly milestone, can be released');
    assert.equal((await call(`${planner}/${resolution.id}/milestones/1`, 'DELETE')).status, 204);
    assert.equal((await call(goalStatus, 'PATCH', { status: 'in_progress' })).status, 204);
    assert.equal((await getTasks('resolution', '2027-06-01'))[0].goal_status, null);
    const taskUrl = `${planner}/${resolution.id}`;
    const moved = { period: 'weekly', date: '2027-06-03', title: 'Read weekly', notes: 'Moved from resolutions' };
    assert.equal((await call(taskUrl, 'PUT', moved, other)).status, 404);
    assert.equal((await call(taskUrl, 'PUT', { ...moved, date: '2027-02-29' })).status, 400);
    assert.equal((await call(completion, 'PATCH', { completed: true })).status, 204);
    const completedAt = (await getTasks('resolution', moved.date))[0].completed_at;
    assert.equal((await call(taskUrl, 'PUT', moved)).status, 204);
    assert.deepEqual(await getTasks('resolution', moved.date), []);
    assert.deepEqual(await getTasks('weekly', '2027-05-31'), [{
      id: resolution.id, title: moved.title, notes: moved.notes, completed_at: completedAt,
    }]);
    const overview = `${planner}/overview`;
    const overviewResponse = await call(overview);
    assert.equal(overviewResponse.status, 200);
    const allTasks = await overviewResponse.json();
    assert.equal(allTasks.length, 8);
    assert.deepEqual(allTasks.find(task => task.id === resolution.id), {
      id: resolution.id, title: moved.title, notes: moved.notes, period: 'weekly',
      starts_on: '2027-05-31', due_on: null, completed_at: completedAt,
    });
    assert.deepEqual(await (await call(overview, 'GET', null, other)).json(), []);
    const searchPath = '/search?q=Read%20weekly&modules=tasks';
    const search = await call(searchPath);
    assert.equal(search.status, 200);
    const { results } = await search.json();
    assert.deepEqual(results.tasks.map(({ id, period, starts_on }) => [id, period, starts_on]), [
      [resolution.id, 'weekly', '2027-05-31'],
    ]);
    assert.equal((await (await call(searchPath, 'GET', null, other)).json()).total_results, 0);
    const calendar = (from, to) => `${planner}/calendar?from=${from}&to=${to}`;
    assert.equal((await call(calendar('2026-12-01', '2027-01-01'))).status, 400);
    assert.equal((await call(calendar('2026-12-31', '2026-12-01'))).status, 400);
    assert.equal((await call(calendar('2026-02-30', '2026-03-01'))).status, 400);
    assert.equal((await call(`${planner}/${appointment.id}`, 'PUT', todo)).status, 204);
    await pg.query(`UPDATE planner_tasks SET completed_at = '2026-12-01T10:00:00Z' WHERE user_id = $1 AND title = 'daily task'`, [user]);
    await pg.query(`INSERT INTO planner_tasks (user_id, period, starts_on, title, notes, completed_at)
      SELECT $1, 'daily', '2027-01-01', 'Newer completion ' || n, '', '2027-01-01T10:00:00Z'
      FROM generate_series(1, 26) n`, [user]);
    assert.ok(!(await (await call(overview)).json()).some(task => task.title === 'daily task'));
    const december = await call(calendar('2026-12-01', '2026-12-31'));
    assert.equal(december.status, 200);
    const dated = await december.json();
    assert.deepEqual(dated.map(task => [task.title, task.starts_on ?? task.due_on]), [
      ['monthly task', '2026-12-01'], ['Book appointment', '2026-12-23'],
      ['weekly task', '2026-12-28'], ['daily task', '2026-12-31'],
    ]);
    assert.ok(dated.at(-1).completed_at, 'The calendar includes older completions omitted from the overview');
    assert.deepEqual(await (await call(calendar('2026-12-01', '2026-12-31'), 'GET', null, other)).json(), []);
    assert.equal((await call(taskUrl, 'DELETE', null, other)).status, 404);
    assert.equal((await call(taskUrl, 'DELETE')).status, 204);
    assert.deepEqual(await getTasks('weekly', moved.date), []);
  });
  await t.test('quarterly repeats clamp short months without drifting and retrying capture saves once', async () => {
    const capture_id = randomUUID();
    const title = 'Quarterly capture';
    const draft = { date: '2029-01-31', title, notes: '', repeat_rule: 'quarterly', capture_id };
    const planner = '/planner-tasks';
    for (const response of await Promise.all([call(`${planner}/recurring`, 'POST', draft), call(`${planner}/recurring`, 'POST', draft)])) {
      assert.equal(response.status, 201);
    }
    const dates = ['2029-01-31', '2029-04-30', '2029-07-31', '2029-10-31', '2030-01-31'];
    const read = async () => (await Promise.all(dates.map(async date => {
      const response = await call(`${planner}/calendar?from=${date}&to=${date}`);
      assert.equal(response.status, 200);
      return (await response.json()).filter(row => row.title === title);
    }))).flat();
    assert.deepEqual((await read()).map(row => row.due_on), dates);
    assert.equal((await call(`${planner}/${capture_id}.2029-04-30/completion`, 'PATCH', { completed: true })).status, 204);
    assert.deepEqual((await read()).filter(row => row.completed_at).map(row => row.due_on), ['2029-04-30']);
    assert.equal((await call(`${planner}/${capture_id}.2029-04-30/completion`, 'PATCH', { completed: false })).status, 204);
    assert.equal((await read()).filter(row => row.completed_at).length, 0);
  });
  await t.test('weekday repeats skip weekends and can be completed and edited individually', async () => {
    const capture_id = randomUUID();
    const friday = '2027-01-08';
    const saturday = '2027-01-09';
    const monday = '2027-01-11';
    const title = 'Weekday capture';
    const planner = '/planner-tasks';
    const create = date => call(`${planner}/recurring`, 'POST', { date, title, notes: '', repeat_rule: 'weekdays', capture_id });
    assert.equal((await create(friday)).status, 201);
    const read = async (from, to) => {
      const response = await call(`${planner}/calendar?from=${from}&to=${to}`);
      assert.equal(response.status, 200);
      return (await response.json()).filter(row => row.id.startsWith(`${capture_id}.`));
    };
    assert.deepEqual((await read('2027-01-07', monday)).map(row => [row.due_on, row.repeat_rule]), [
      [friday, 'weekdays'], [monday, 'weekdays'],
    ]);
    assert.equal((await call(`${planner}/${capture_id}.${saturday}/completion`, 'PATCH', { completed: true })).status, 404);
    assert.equal((await call(`${planner}/${capture_id}.${friday}/completion`, 'PATCH', { completed: true })).status, 204);
    assert.equal((await call(`${planner}/${capture_id}.${monday}`, 'PUT', {
      title: 'Monday only', notes: '', period: 'todo', date: monday, due_on: monday, scope: 'this',
    })).status, 204);
    assert.deepEqual((await read(friday, '2027-01-12')).map(row => [row.title, Boolean(row.completed_at)]), [
      [title, true], ['Monday only', false], [title, false],
    ]);
    await pg.query('DELETE FROM planner_task_series WHERE id = $1', [capture_id]);
    assert.equal((await create(saturday)).status, 201);
    assert.deepEqual((await read(friday, monday)).map(row => row.due_on), [monday]);
    await pg.query('DELETE FROM planner_task_series WHERE id = $1', [capture_id]);
  });
  await t.test('expense capture retries return the first record without a second ledger entry', async () => {
    const capture_id = randomUUID();
    const draft = { capture_id, type: 'expense', amount: '12.50', category: 'Quick capture', transaction_date: '2026-11-05' };
    const responses = await Promise.all([call('/transactions', 'POST', draft), call('/transactions', 'POST', draft)]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
    assert.deepEqual(await Promise.all(responses.map(async response => (await response.json()).id)), [capture_id, capture_id]);
    assert.equal((await call('/transactions', 'POST', draft, other)).status, 409);
    const { rows: [{ count }] } = await pg.query('SELECT COUNT(*)::int AS count FROM transactions WHERE category = $1', [draft.category]);
    assert.equal(count, 1);
    await pg.query('DELETE FROM transactions WHERE id = $1', [capture_id]);
  });
  await t.test('habit reversal restores a partial log but rejects overwriting a newer version', async () => {
    const { rows: [habit] } = await pg.query("INSERT INTO habits (user_id, name, frequency) VALUES ($1, 'Undo fixture', 'daily') RETURNING id", [user]);
    const path = `/habits/${habit.id}/logs`;
    const completed_on = '2026-11-05';
    const write = (status, expected_version) => call(path, 'POST', { status, completed_on, expected_version });
    const partial = await (await write('partial')).json();
    const completed = await (await write('completed')).json();
    assert.equal(completed.id, partial.id);
    assert.notEqual(completed.version, partial.version);
    const restored = await write('partial', completed.version);
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).id, partial.id);
    assert.equal((await write('completed', completed.version)).status, 409);
    assert.equal((await call(`${path}/${partial.id}?expected_version=${completed.version}`, 'DELETE')).status, 409);
    assert.equal((await pg.query('SELECT status FROM habit_logs WHERE id = $1', [partial.id])).rows[0].status, 'partial');
    await pg.query('DELETE FROM habits WHERE id = $1', [habit.id]);
  });
  await t.test('recurring tasks anchor to their first date and preserve independent occurrences and history', async () => {
    const planner = '/planner-tasks';
    const first = '2028-01-31';
    const second = '2028-02-29';
    const third = '2028-03-31';
    const draft = { date: first, title: 'Review every month', notes: '', repeat_rule: 'monthly' };
    const repeat = `${planner}/recurring`;
    const events = async (date, owner = user) => {
      const response = await call(`${planner}/calendar?from=${date}&to=${date}`, 'GET', null, owner);
      assert.equal(response.status, 200);
      return response.json();
    };
    assert.equal((await call(repeat, 'POST', { ...draft, date: null })).status, 400);
    assert.equal((await call(repeat, 'POST', { ...draft, repeat_rule: 'whenever' })).status, 400);
    assert.equal((await call(planner, 'POST', { ...draft, period: 'todo', due_on: first })).status, 400);
    assert.equal((await call(repeat, 'POST', draft)).status, 201);
    const [jan] = await events(first);
    const [feb] = await events(second);
    const [mar] = await events(third);
    assert.deepEqual([jan.due_on, feb.due_on, mar.due_on], [first, second, third]);
    assert.equal(new Set([jan.id, feb.id, mar.id]).size, 3);
    assert.deepEqual(await events('2028-03-29'), []);
    assert.deepEqual(await events(second, other), []);
    const completion = id => `${planner}/${id}/completion`;
    assert.equal((await call(completion(jan.id), 'PATCH', { completed: true }, other)).status, 404);
    assert.equal((await call(completion(jan.id.replace(first, '2028-01-30')), 'PATCH', { completed: true })).status, 404);
    assert.equal((await call(completion(jan.id), 'PATCH', { completed: true })).status, 204);
    const completedAt = (await events(first))[0].completed_at;
    assert.ok(completedAt);
    assert.equal((await call(completion(jan.id), 'PATCH', { completed: true })).status, 204);
    assert.equal((await events(first))[0].completed_at, completedAt);
    assert.equal((await events(second))[0].completed_at, null);
    const singleEdit = { title: 'Early review', notes: 'Only this month', period: 'todo', date: second, due_on: '2028-02-26', scope: 'this' };
    assert.equal((await call(`${planner}/${feb.id}`, 'PUT', singleEdit, other)).status, 404);
    assert.equal((await call(`${planner}/${feb.id}`, 'PUT', singleEdit)).status, 204);
    assert.deepEqual(await events(second), []);
    assert.deepEqual((await events(singleEdit.due_on)).map(row => [row.id, row.title]), [[feb.id, singleEdit.title]]);
    assert.equal((await events(third))[0].title, draft.title);
    const futureEdit = { ...singleEdit, date: third, title: 'Updated monthly review', notes: 'New checklist', scope: 'future' };
    assert.equal((await call(`${planner}/${mar.id}`, 'PUT', futureEdit)).status, 204);
    assert.equal((await events('2028-04-30'))[0].title, futureEdit.title);
    assert.equal((await events(third))[0].due_on, third);
    assert.equal((await events(first))[0].title, draft.title);
    assert.equal((await events(singleEdit.due_on))[0].title, singleEdit.title);
    assert.equal((await call(completion(jan.id), 'PATCH', { completed: false })).status, 204);
    assert.equal((await events(first))[0].completed_at, null);
    assert.equal((await call(completion(mar.id), 'PATCH', { completed: true })).status, 204);
    const later = (await events('2028-04-30'))[0];
    assert.equal((await call(`${planner}/${later.id}`, 'DELETE')).status, 204);
    assert.deepEqual(await events('2028-04-30'), []);
    assert.equal((await events('2028-05-31'))[0].title, futureEdit.title);
    const overview = await (await call(`${planner}/overview?date=2028-04-01`)).json();
    assert.ok(overview.some(row => row.due_on === '2028-05-31' && row.completed_at === null));
    const selected = await (await call(`${planner}?period=todo&date=2028-04-01&occurrence=${feb.id}`)).json();
    assert.ok(selected.some(row => row.id === feb.id));
    assert.equal((await call(`${planner}/${mar.id}?scope=future`, 'DELETE')).status, 204);
    assert.deepEqual(await events('2028-05-31'), []);
    assert.equal((await events(third))[0].repeat_ended, true);
    assert.equal((await events(third))[0].title, futureEdit.title);
  });
  await t.test('a Planner check-in can link one owned source without changing or deleting either record', async () => {
    const api = '/planner-activities';
    const day = '2027-01-03';
    const { rows: [{ id: habit }] } = await pg.query(
      "INSERT INTO habits (user_id, name, frequency) VALUES ($1, 'Evidence habit', 'daily') RETURNING id", [user]);
    const path = `${api}/check-ins/${habit}/${day}/link`;
    const { rows: [health, peerHealth] } = await pg.query(
      'INSERT INTO health_logs (user_id, logged_on) VALUES ($1,$3), ($2,$3) RETURNING id', [user, other, day]);
    const { rows: [journal] } = await pg.query(`INSERT INTO journal_workspace_entries
      (id,user_id,kind,title,subtitle,content,body_text) VALUES (gen_random_uuid(),$1,'note','Evidence note','','{}','') RETURNING id`, [user]);
    assert.equal((await call(path, 'PUT', { kind: 'health', id: health.id })).status, 404, 'Linking does not create a check-in');
    const logged = await call(`/habits/${habit}/logs`, 'POST', { completed_on: day, status: 'completed' });
    assert.equal(logged.status, 201);
    const { id: logId } = await logged.json();
    assert.deepEqual((await (await call(`${api}/check-in-sources?kind=health`)).json()).rows,
      [{ id: health.id, title: 'Health log', day }]);
    assert.equal((await call(path, 'PUT', { kind: 'health', id: peerHealth.id })).status, 404);
    assert.equal((await call(path, 'PUT', { kind: 'health', id: peerHealth.id }, other)).status, 404);
    assert.equal((await call(path, 'PUT', { kind: 'health', id: health.id })).status, 204);
    assert.equal((await call(path, 'PUT', { kind: 'finance', id: legacy })).status, 204, 'Replacement does not add a second link');
    assert.equal((await (await call(path)).json()).source.id, legacy);
    assert.equal((await call(path, 'GET', null, other)).status, 404);
    assert.equal((await call(path, 'DELETE', null, other)).status, 404);
    assert.equal((await call(path, 'DELETE')).status, 204);
    assert.equal((await (await call(path)).json()).source, null);
    assert.equal((await pg.query('SELECT id FROM transactions WHERE id = $1', [legacy])).rowCount, 1);
    assert.deepEqual((await (await call(`/habits/${habit}`)).json()).logs.map(log => [log.id, log.status]), [[logId, 'completed']]);
    assert.equal((await call(path, 'PUT', { kind: 'journal', id: journal.id })).status, 204);
    await pg.query('UPDATE journal_workspace_entries SET trashed_at = now() WHERE id = $1', [journal.id]);
    assert.equal((await (await call(path)).json()).source.id, null);
    assert.equal((await (await call(`${api}/check-in-sources?kind=journal`)).json()).rows.length, 0);
    assert.equal((await call(`/habits/${habit}/logs/${logId}`, 'DELETE')).status, 200);
    assert.equal((await pg.query('SELECT log_id FROM habit_check_in_links WHERE log_id = $1', [logId])).rowCount, 0);
    assert.equal((await pg.query('SELECT id FROM journal_workspace_entries WHERE id = $1', [journal.id])).rowCount, 1);
  });
  await t.test('Planner conversion archives the original atomically and only suggests same-account duplicates', async () => {
    const planner = '/planner-tasks';
    const activities = '/planner-activities';
    const name = 'Tax review';
    const day = '2027-01-03';
    const habits = '/habits';
    const calendar = `${planner}/calendar?from=${day}&to=${day}`;
    const { rows: [legacy, routine, partial] } = await pg.query(`INSERT INTO habits (user_id, name, category, frequency, recurring, scheduled_on)
      VALUES ($1, $2, 'Personal', 'daily', false, $3), ($1, 'Recurring routine', null, 'daily', true, null),
        ($1, 'Partial check-in', null, 'daily', false, $3) RETURNING id`,
    [user, 'Tax   review', day]);
    const firstCheckIn = await call(`${habits}/${legacy.id}/logs`, 'POST', { completed_on: day });
    assert.equal(firstCheckIn.status, 201);
    const { id: checkIn } = await firstCheckIn.json();
    const habitPath = `${activities}/conversion/habit/${legacy.id}`;
    assert.equal((await call(habitPath, 'GET', null, other)).status, 404);
    assert.equal((await (await call(`${activities}/conversion/habit/${routine.id}`)).json()).recurring, true);
    const preview = await (await call(habitPath)).json();
    assert.equal(preview.day, day);
    assert.deepEqual(preview.logs, [{ day, status: 'completed' }]);
    const data = { title: name, revision: preview.revision };
    assert.equal((await call(habitPath, 'POST', data, other)).status, 409);
    assert.equal((await call(`${habits}/${legacy.id}/logs`, 'POST', { completed_on: day, status: 'partial' })).status, 201);
    assert.equal((await call(habitPath, 'POST', data)).status, 409, 'A stale preview cannot convert changed check-ins');
    assert.equal((await call(`${habits}/${legacy.id}/logs`, 'POST', { completed_on: day })).status, 201);
    data.revision = (await (await call(habitPath)).json()).revision;
    const attempts = await Promise.all([call(habitPath, 'POST', data), call(habitPath, 'POST', data)]);
    assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409]);
    const { id } = await attempts.find(response => response.status === 201).json();
    const dated = await (await call(calendar)).json();
    const task = dated.find(row => row.id === id);
    assert.equal(task.due_on, day);
    assert.ok(task.completed_at);
    assert.ok(!(await (await call(habits)).json()).some(row => row.id === legacy.id));
    assert.equal((await call(`${habits}/${legacy.id}/logs`, 'POST', { completed_on: day })).status, 404);
    assert.equal((await call(`${habits}/${legacy.id}/logs/${checkIn}`, 'DELETE')).status, 404);
    assert.equal((await call(`${habits}/${legacy.id}`, 'DELETE')).status, 404);
    const habitArchive = `${activities}/conversions?source=${legacy.id}`;
    const { rows: [originalHabit] } = await (await call(habitArchive)).json();
    assert.equal(originalHabit.destination, id);
    assert.deepEqual(originalHabit.logs, [{ day, status: 'completed' }]);
    assert.deepEqual((await (await call(habitArchive, 'GET', null, other)).json()).rows, []);

    const partialPath = `${activities}/conversion/habit/${partial.id}`;
    const partialLog = await call(`${habits}/${partial.id}/logs`, 'POST', { completed_on: day, status: 'partial' });
    assert.equal(partialLog.status, 201);
    const partialPreview = await (await call(partialPath)).json();
    const partialConversion = await call(partialPath, 'POST', { title: 'Finish the check-in', revision: partialPreview.revision });
    assert.equal(partialConversion.status, 201);
    const { id: partialTask } = await partialConversion.json();
    assert.equal((await (await call(calendar)).json()).find(row => row.id === partialTask).completed_at, null);

    const taskPath = `${activities}/conversion/task/${id}`;
    const taskPreview = await (await call(taskPath)).json();
    const taskData = { title: 'Tax review', revision: taskPreview.revision, start: '2027-02-01', frequency: 'weekly' };
    assert.equal((await call(taskPath, 'POST', { ...taskData, start: '2027-02-30' })).status, 400);
    const converted = await call(taskPath, 'POST', taskData);
    assert.equal(converted.status, 201);
    const { id: habitId } = await converted.json();
    const newHabit = await (await call(`${habits}/${habitId}`)).json();
    assert.deepEqual([newHabit.frequency, newHabit.scheduled_on, newHabit.logs], ['weekly', '2027-02-01', []]);
    assert.ok(!(await (await call(calendar)).json()).some(row => row.id === id));
    assert.equal((await call(`${planner}/${id}/completion`, 'PATCH', { completed: false })).status, 404);
    assert.equal((await call(`${planner}/${id}`, 'DELETE')).status, 404);
    const { rows: [originalTask] } = await (await call(`${activities}/conversions?source=${id}`)).json();
    assert.equal(originalTask.completed_at, task.completed_at);
    assert.equal(originalTask.day, day);
    assert.equal(originalTask.destination, habitId);
    assert.equal((await (await call(habitArchive)).json()).rows[0].destination_archived, true);

    await call(planner, 'POST', { title: name, notes: '', date: day, period: 'todo' });
    await call(planner, 'POST', { title: name, notes: '', date: day, period: 'todo' }, other);
    const query = `${activities}/matches?title=${encodeURIComponent('  TAX   review  ')}`;
    const matches = await (await call(query)).json();
    assert.deepEqual(new Set(matches.map(row => row.kind)), new Set(['task', 'habit']));
    assert.equal(matches.length, 2, 'Archived, unrelated, and peer records do not become matches');
    assert.deepEqual((await (await call(`${query}&exclude=${habitId}`)).json()).map(row => row.kind), ['task']);
  });
  await t.test('Planner reviews saved overlaps, keeps the chosen record, and preserves repeating history', async () => {
    const api = '/planner-activities';
    const day = '2027-01-04';
    const { rows: [habit, otherHabit, keepHabit] } = await pg.query(`
      INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on) VALUES
      ($1, 'Weekly   cleanup', 'weekly', true, $3), ($2, 'Weekly cleanup', 'weekly', true, $3),
      ($1, 'Review bills', 'monthly', true, $3) RETURNING id`,
    [user, other, day]);
    const { rows: [task, foreignTask, series] } = await pg.query(`
      WITH tasks AS (
        INSERT INTO planner_tasks (user_id, title, notes, period, due_on) VALUES
        ($1, 'WEEKLY cleanup', 'Keep these notes', 'todo', $3), ($2, 'Review bills', '', 'todo', $3) RETURNING id
      ), series AS (
        INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes)
        VALUES ($1, $3, 'monthly', 'Review bills', 'From the series') RETURNING id
      )
      SELECT id FROM tasks UNION ALL SELECT id FROM series`, [user, other, day]);
    const overlapRows = async (owner = user) => (await (await call(`${api}/overlaps`, 'GET', null, owner)).json()).rows;
    const preview = async (kind, id) => (await (await call(`${api}/conversion/${kind}/${id}`)).json());
    const combine = (kind, id, revision, keep) => call(`${api}/combine/${kind}/${id}`, 'POST', { revision, keep });
    const history = async id => (await (await call(`${api}/conversions?source=${id}`)).json()).rows[0];
    const mine = await overlapRows();
    assert.ok(mine.some(pair => pair.task.id === task.id && pair.habit.id === habit.id));
    assert.ok(mine.some(pair => pair.task.id === series.id && pair.habit.id === keepHabit.id));
    assert.ok(mine.every(pair => pair.task.id !== foreignTask.id && pair.habit.id !== otherHabit.id));
    assert.deepEqual(await overlapRows(other), []);

    const decision = { first: { kind: 'task', id: task.id }, second: { kind: 'habit', id: habit.id }, dismissed: true };
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', decision, other)).status, 409);
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', decision)).status, 204);
    const keptRows = async () => (await (await call(`${api}/overlaps?dismissed=true`)).json()).rows;
    assert.ok(!(await overlapRows()).some(pair => pair.task.id === task.id));
    assert.equal((await keptRows())[0].habit.id, habit.id);
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', { ...decision, dismissed: false })).status, 204);
    assert.ok((await overlapRows()).some(pair => pair.task.id === task.id));
    await call(`${api}/overlap-decision`, 'PUT', decision);
    await pg.query('UPDATE habits SET scheduled_on = scheduled_on + 1 WHERE id = $1', [habit.id]);
    assert.ok(!(await overlapRows()).some(pair => pair.task.id === task.id), 'Different scheduled days are not overlap suggestions');
    assert.equal((await keptRows()).length, 0);
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', decision)).status, 409);
    await pg.query('UPDATE habits SET scheduled_on = scheduled_on - 1 WHERE id = $1', [habit.id]);
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', { ...decision, dismissed: false })).status, 204);

    await call(`/habits/${habit.id}/logs`, 'POST', { completed_on: day, status: 'partial' });
    const savedHabit = await preview('habit', habit.id);
    const savedTask = await preview('task', task.id);
    const keep = { kind: 'task', id: task.id, revision: savedTask.revision };
    assert.equal((await combine('habit', habit.id, savedHabit.revision, { ...keep, id: foreignTask.id })).status, 409);
    await pg.query("UPDATE planner_tasks SET notes = 'Keep the edited notes' WHERE id = $1", [task.id]);
    assert.equal((await combine('habit', habit.id, savedHabit.revision, keep)).status, 409);
    keep.revision = (await preview('task', task.id)).revision;
    const attempts = await Promise.all([
      combine('habit', habit.id, savedHabit.revision, keep),
      combine('task', task.id, keep.revision, { kind: 'habit', id: habit.id, revision: savedHabit.revision }),
    ]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
    if (attempts[0].status === 200) {
      assert.deepEqual((await history(habit.id)).logs, [{ day, status: 'partial' }]);
      assert.equal((await preview('task', task.id)).notes, 'Keep the edited notes');
    } else {
      assert.equal((await history(task.id)).notes, 'Keep the edited notes');
      assert.deepEqual((await preview('habit', habit.id)).logs, [{ day, status: 'partial' }]);
    }
    assert.ok(!(await overlapRows()).some(pair => pair.task.id === task.id && pair.habit.id === habit.id));

    const seriesBefore = await preview('series', series.id);
    const completion = `/planner-tasks/${series.id}.${day}/completion`;
    assert.equal((await call(completion, 'PATCH', { completed: true })).status, 204);
    const existingHabit = await preview('habit', keepHabit.id);
    const keepExisting = { kind: 'habit', id: keepHabit.id, revision: existingHabit.revision };
    assert.equal((await combine('series', series.id, seriesBefore.revision, keepExisting)).status, 409);
    const seriesAfter = await preview('series', series.id);
    assert.equal((await combine('series', series.id, seriesAfter.revision, keepExisting)).status, 200);
    const originalSeries = await history(series.id);
    assert.equal(originalSeries.destination, keepHabit.id);
    assert.equal(originalSeries.occurrences[0].day, day);
    assert.ok(originalSeries.occurrences[0].completed_at);
    assert.equal((await call(completion, 'PATCH', { completed: false })).status, 404);
    const calendar = `/planner-tasks/calendar?from=${day}&to=${day}`;
    assert.ok(!(await (await call(calendar)).json()).some(row => row.id.startsWith(`${series.id}.`)));

    const moveHabit = await call(`${api}/conversion/habit/${keepHabit.id}`, 'POST',
      { title: 'Review bills as tasks', revision: existingHabit.revision, repeat: 'monthly', start: day });
    assert.equal(moveHabit.status, 201);
    const { id: newSeries } = await moveHabit.json();
    const movedTask = (await (await call(calendar)).json()).find(row => row.id === `${newSeries}.${day}`);
    assert.equal(movedTask.repeat_rule, 'monthly');
    assert.equal(movedTask.completed_at, null);
    assert.equal((await history(keepHabit.id)).destination_kind, 'series');
    assert.equal((await history(series.id)).destination_archived, true);
    const newPreview = await preview('series', newSeries);
    const moveSeries = await call(`${api}/conversion/series/${newSeries}`, 'POST',
      { title: 'Review bills as a habit', revision: newPreview.revision, frequency: 'monthly', start: day });
    assert.equal(moveSeries.status, 201);
    assert.deepEqual((await preview('habit', (await moveSeries.json()).id)).logs, []);
  });
  await t.test('fuzzy overlap review flags candidates across Planner without changing their history', async () => {
    const day = '2041-04-05';
    const api = '/planner-activities';
    const { rows: [task, typo, unrelated, differentDay] } = await pg.query(`
      INSERT INTO planner_tasks (user_id, title, period, due_on, completed_at) VALUES
      ($1, 'Devotion', 'todo', $2::date, CURRENT_TIMESTAMP), ($1, 'Devotoin', 'todo', $2, NULL),
      ($1, 'Morning workout', 'todo', $2, NULL), ($1, 'Devotion', 'todo', $2::date + 1, CURRENT_TIMESTAMP) RETURNING id`,
    [user, day]);
    const { rows: [church, peer, differentCadence] } = await pg.query(`
      INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on) VALUES
      ($1, 'Morning Devotion', 'daily', true, $3), ($2, 'Devotion', 'daily', false, $3),
      ($1, 'DEVOTION', 'quarterly', true, $3) RETURNING id`,
    [user, other, day]);
    const { rows: [series] } = await pg.query(`
      INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes)
      VALUES ($1, $2, 'daily', 'Daily Devotion', '') RETURNING id`, [user, day]);
    const { rows: [exact] } = await pg.query(`
      INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on)
      VALUES ($1, 'DEVOTION', 'daily', false, $2) RETURNING id`, [user, day]);
    assert.ok((await call(`/habits/${exact.id}/logs`, 'POST', { completed_on: day, status: 'partial' })).ok);
    const suggestions = async (group = 'all', dismissed = false) =>
      (await (await call(`${api}/overlaps?group=${group}&dismissed=${dismissed}`)).json()).rows;
    const forPair = (rows, left, right) => rows.filter(({ task: a, habit: b }) =>
      [a.id, b.id].includes(left.id) && [a.id, b.id].includes(right.id));
    const rows = await suggestions();
    assert.deepEqual(forPair(rows, task, typo).map(row => row.match), ['similar']);
    assert.deepEqual(forPair(rows, task, exact).map(row => [row.match, row.overlap, row.day]), [['exact', 'date', day]]);
    for (const candidate of [church, series, unrelated, differentDay]) assert.deepEqual(forPair(rows, task, candidate), []);
    assert.deepEqual(forPair(rows, exact, differentCadence), []);
    assert.deepEqual(forPair(rows, differentDay, exact), []);
    assert.ok(rows.every(({ task: a, habit: b }) => a.id !== peer.id && b.id !== peer.id));
    assert.deepEqual(forPair(await suggestions('same'), task, exact), []);
    assert.equal(forPair(await suggestions('same'), task, typo).length, 1);
    assert.deepEqual(forPair(await suggestions('cross'), task, typo), []);
    assert.equal(forPair(await suggestions('cross'), task, exact).length, 1);
    const preview = async (kind, id) => (await (await call(`${api}/conversion/${kind}/${id}`)).json());
    assert.deepEqual((await preview('habit', exact.id)).logs, [{ day, status: 'partial' }]);
    const decision = { first: { kind: 'task', id: task.id }, second: { kind: 'habit', id: exact.id }, dismissed: true };
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', decision)).status, 204);
    assert.deepEqual(forPair(await suggestions(), task, exact), []);
    assert.equal(forPair(await suggestions('all', true), task, exact).length, 1);
    assert.equal((await call(`${api}/overlap-decision`, 'PUT', { ...decision, dismissed: false })).status, 204);
    assert.equal(forPair(await suggestions(), task, exact).length, 1);
    const invalidArchive = await call(`${api}/combine/task/${differentDay.id}`, 'POST', {
      revision: (await preview('task', differentDay.id)).revision,
      keep: { kind: 'habit', id: exact.id, revision: (await preview('habit', exact.id)).revision },
    });
    assert.equal(invalidArchive.status, 409);
    const archived = await call(`${api}/combine/habit/${exact.id}`, 'POST', {
      revision: (await preview('habit', exact.id)).revision,
      keep: { kind: 'task', id: task.id, revision: (await preview('task', task.id)).revision },
    });
    assert.equal(archived.status, 200);
    const history = (await (await call(`${api}/conversions?source=${exact.id}`)).json()).rows[0];
    assert.deepEqual(history.logs, [{ day, status: 'partial' }]);
    assert.ok((await preview('task', task.id)).revision);
    assert.deepEqual(forPair(await suggestions(), task, exact), []);
    assert.ok((await preview('habit', church.id)).revision);
    await pg.query('DELETE FROM habits WHERE id = ANY($1::uuid[])', [[church.id, exact.id, peer.id, differentCadence.id]]);
    await pg.query('DELETE FROM planner_task_series WHERE id = $1', [series.id]);
    await pg.query('DELETE FROM planner_tasks WHERE id = ANY($1::uuid[])', [[task.id, typo.id, unrelated.id, differentDay.id]]);
  });
  await t.test('high-confidence task–habit duplicates are combined once, flagged, and reversible', async () => {
    const day = '2042-05-06';
    const api = '/planner-activities';
    const { rows: [task, ambiguousTask, linkedTask, olderTask, duplicateTask, otherDate, secondAmbiguous, finished, conflictTask] } =
      await pg.query(`INSERT INTO planner_tasks (user_id, title, period, due_on, starts_on, completed_at) VALUES
      ($1,'Pay invoice','todo',$2::date,NULL,NULL), ($1,'Morning devotion','todo',$2,NULL,NULL), ($1,'Send renewal','todo',$2,NULL,NULL),
      ($1,'Pay invoice','todo',$2::date - 1,NULL,CURRENT_TIMESTAMP), ($1,'Morning exercise','daily',NULL,$2::date + 7,NULL),
      ($1,'Morning exercise','daily',NULL,$2::date + 1,NULL), ($1,'Morning devotion','todo',$2,NULL,NULL),
      ($1,'Write reflection','daily',NULL,$2,CURRENT_TIMESTAMP), ($1,'Review calendar','todo',$2::date + 7,NULL,NULL)
      RETURNING id`, [user, day]);
    const { rows: [habit, recurring, ambiguousHabit, linkedHabit, exercise, reflection, conflictHabit] } = await pg.query(`
      INSERT INTO habits (user_id, name, frequency, recurring, scheduled_on) VALUES
      ($1,'Pay invoice!','daily',false,$2), ($1,'Run outdoors','weekly',true,$2),
      ($1,'Morning devotion','daily',true,$2), ($1,'Send renewal','daily',false,$2),
      ($1,'Morning exercise','weekly',true,$2), ($1,'Write reflection','daily',true,$2),
      ($1,'Review calendar','weekly',true,$2) RETURNING id`, [user, day]);
    const { rows: [audit] } = await pg.query("INSERT INTO quarterly_audits (user_id, pillar, quarter, year) VALUES ($1, 'identity', 'Q4', 2026) RETURNING id", [user]);
    await pg.query(`INSERT INTO quarterly_commitment_actions (audit_id, commitment, destination, record_id)
      VALUES ($1,'Submit the renewal','habit',$2)`, [audit.id, linkedHabit.id]);
    const { rows: [series, conflictSeries] } = await pg.query(`
      INSERT INTO planner_task_series (user_id, first_on, repeat_rule, title, notes)
      VALUES ($1,$2,'weekly','Run outdoors',''), ($1,$2,'weekly','Review calendar','') RETURNING id`, [user, day]);
    await pg.query("INSERT INTO habit_logs (habit_id, completed_on, status) VALUES ($1,$2,'partial')", [recurring.id, day]);
    const sweep = async () => (await call(`${api}/auto-overlaps`, 'POST')).json();
    const decisions = async (owner = user) => (await (await call(`${api}/auto-overlaps`, 'GET', null, owner)).json()).rows;
    const decide = (id, decision, owner = user) => call(`${api}/auto-overlaps/${id}`, 'PUT', { decision }, owner);
    assert.deepEqual((await Promise.all([sweep(), sweep()])).map(result => result.merged).sort(), [0, 3]);
    const flags = await decisions();
    const keepTask = flags.find(row => row.task_title === 'Pay invoice');
    const keepHabit = flags.find(row => row.habit_title === 'Run outdoors');
    const keepExercise = flags.find(row => row.habit_title === 'Morning exercise');
    assert.equal(keepTask.kept_kind, 'task');
    assert.equal(keepHabit.kept_kind, 'habit');
    assert.equal(keepExercise.kept_kind, 'habit');
    assert.equal(keepExercise.task_kind, 'task');
    assert.equal(flags.length, 3);
    assert.deepEqual(await decisions(other), []);
    assert.equal((await decide(keepTask.id, 'undo', other)).status, 404);
    const conversion = (kind, id) => call(`${api}/conversion/${kind}/${id}`);
    assert.equal((await conversion('habit', habit.id)).status, 404);
    assert.equal((await conversion('task', task.id)).status, 200);
    assert.equal((await conversion('series', series.id)).status, 404);
    assert.equal((await conversion('task', duplicateTask.id)).status, 404);
    assert.equal((await conversion('habit', exercise.id)).status, 200);
    assert.deepEqual((await (await conversion('habit', recurring.id)).json()).logs, [{ day, status: 'partial' }]);
    for (const [kind, entry] of [['task', ambiguousTask], ['task', secondAmbiguous], ['habit', ambiguousHabit],
      ['task', linkedTask], ['habit', linkedHabit], ['task', olderTask], ['task', otherDate], ['task', finished],
      ['task', conflictTask], ['series', conflictSeries], ['habit', conflictHabit]]) {
      assert.equal((await conversion(kind, entry.id)).status, 200, 'Ambiguous, linked, completed and differently scheduled records stay active');
    }
    const overlaps = async () => (await (await call(`${api}/overlaps?group=all`)).json()).rows;
    const hasPair = (rows, task, habit) => rows.some(row => row.task.id === task.id && row.habit.id === habit.id);
    assert.ok(hasPair(await overlaps(), finished, reflection), 'A finished same-day task is review-only');
    assert.ok(!hasPair(await overlaps(), otherDate, exercise), 'A task on the wrong weekday is not an overlap');
    assert.equal((await decide(keepTask.id, 'undo')).status, 204);
    assert.equal((await decide(keepTask.id, 'undo')).status, 204);
    assert.equal((await conversion('habit', habit.id)).status, 200);
    assert.equal((await decide(keepHabit.id, 'confirm')).status, 204);
    assert.equal((await decide(keepExercise.id, 'undo')).status, 204);
    assert.equal((await conversion('task', duplicateTask.id)).status, 200);
    assert.deepEqual(await decisions(), []);
    assert.deepEqual(await sweep(), { merged: 0 }, 'Undo is not re-applied by another sweep');
    assert.ok(!hasPair(await overlaps(), duplicateTask, exercise), 'A restored pair does not re-enter the review queue');
    await pg.query('DELETE FROM quarterly_audits WHERE id = $1', [audit.id]);
    await pg.query('DELETE FROM habits WHERE id = ANY($1::uuid[])', [[habit.id, recurring.id, ambiguousHabit.id, linkedHabit.id,
      exercise.id, reflection.id, conflictHabit.id]]);
    await pg.query('DELETE FROM planner_task_series WHERE id = ANY($1::uuid[])', [[series.id, conflictSeries.id]]);
    await pg.query('DELETE FROM planner_tasks WHERE id = ANY($1::uuid[])', [[task.id, ambiguousTask.id, linkedTask.id, olderTask.id,
      duplicateTask.id, otherDate.id, secondAmbiguous.id, finished.id, conflictTask.id]]);
  });
  await t.test('same-type duplicate review archives only the explicitly selected record', async () => {
    const title = 'Same type fixture';
    const day = '2041-04-05';
    const { rows: [task, duplicate] } = await pg.query(`INSERT INTO planner_tasks (user_id, title, notes, period, due_on)
      VALUES ($1, $2, 'Keep live', 'todo', $3), ($1, $2, 'Keep in history', 'todo', $3) RETURNING id`, [user, title, day]);
    const activities = '/planner-activities';
    const same = await (await call(`${activities}/overlaps?group=same`)).json();
    assert.equal(same.rows.filter(pair => pair.task.title === title).length, 1);
    const preview = async id => (await (await call(`${activities}/conversion/task/${id}`)).json()).revision;
    assert.equal((await call(`${activities}/combine/task/${duplicate.id}`, 'POST', {
      revision: await preview(duplicate.id), keep: { kind: 'task', id: task.id, revision: await preview(task.id) },
    })).status, 200);
    const { rows: [archived] } = await (await call(`${activities}/conversions?source=${duplicate.id}`)).json();
    assert.equal(archived.notes, 'Keep in history');
    assert.equal(archived.destination, task.id);
    assert.equal(archived.destination_kind, 'task');
    const { rows: [manualSource] } = await pg.query(`INSERT INTO planner_tasks (user_id, title, notes, period, due_on)
      VALUES ($1, 'Manual comparison fixture', 'Retain distinct history', 'todo', $2) RETURNING id`, [user, day]);
    const candidates = await (await call(`${activities}/compare-candidates?q=Manual%20comparison`)).json();
    assert.deepEqual(candidates.rows.map(row => row.id), [manualSource.id]);
    assert.deepEqual((await (await call(`${activities}/compare-candidates?q=Manual%20comparison`, 'GET', null, other)).json()).rows, []);
    const manualPath = `${activities}/combine/task/${manualSource.id}`;
    const revision = await preview(manualSource.id);
    const keep = { kind: 'task', id: task.id, revision: await preview(task.id) };
    assert.equal((await call(manualPath, 'POST', { revision, keep })).status, 409);
    assert.equal((await call(manualPath, 'POST', { revision, keep: { ...keep, id: manualSource.id }, manual: true })).status, 400);
    assert.equal((await call(manualPath, 'POST', { revision, keep, manual: true }, other)).status, 409);
    await pg.query(`UPDATE planner_tasks SET notes = 'Retain updated history' WHERE id = $1`, [manualSource.id]);
    assert.equal((await call(manualPath, 'POST', { revision, keep, manual: true })).status, 409);
    assert.equal((await call(manualPath, 'POST', { revision: await preview(manualSource.id), keep, manual: true })).status, 200);
    const { rows: [manualArchived] } = await (await call(`${activities}/conversions?source=${manualSource.id}`)).json();
    assert.equal(manualArchived.notes, 'Retain updated history');
    assert.equal(manualArchived.destination, task.id);
    const active = async path => (await (await call(path)).json()).filter(row => row.title === title);
    for (const path of ['/planner-tasks/overview', `/planner-tasks/calendar?from=${day}&to=${day}`,
      `/planner-tasks?period=todo&date=${day}`]) {
      assert.deepEqual((await active(path)).map(row => row.id), [task.id]);
    }
    const { results } = await (await call(`/search?q=${encodeURIComponent(title)}&modules=tasks`)).json();
    assert.deepEqual(results.tasks.map(row => row.id), [task.id]);
  });
  await t.test('day review reschedules one occurrence without changing its title, series, or next occurrence', async () => {
    const from = '2040-01-31';
    const to = '2040-02-02';
    const capture_id = randomUUID();
    const title = 'Quarterly review reschedule';
    const plan = '/planner-tasks';
    assert.equal((await call(`${plan}/recurring`, 'POST', { date: from, repeat_rule: 'quarterly', title, notes: 'Keep notes', capture_id })).status, 201);
    const path = `${plan}/${capture_id}.${from}/reschedule`;
    for (let i = 0; i < 2; i++) assert.equal((await call(path, 'PATCH', { from, to })).status, 204);
    assert.equal((await call(path, 'PATCH', { from, to: '2040-02-03' })).status, 409);
    const events = async day => (await (await call(`${plan}/calendar?from=${day}&to=${day}`)).json()).filter(row => row.title === title);
    assert.deepEqual(await events(from), []);
    const [moved] = await events(to);
    assert.equal(moved.id, `${capture_id}.${from}`);
    assert.equal(moved.notes, 'Keep notes');
    assert.equal((await events('2040-04-30'))[0].id, `${capture_id}.2040-04-30`);
  });
  await pg.query(`INSERT INTO applications (user_id, company, role, application_date) VALUES
    ($1, 'Outside range', 'Tester', '2027-01-01'), ($1, 'Last day', 'Tester', '2026-12-31'),
    ($1, 'First day', 'Tester', '2026-01-01'), ($2, 'Other user', 'Tester', '2026-12-31')`, [user, other]);
  const applicationRange = '/applications?start_date=2026-01-01&end_date=2026-12-31&limit=1';
  assert.deepEqual((await (await call(applicationRange)).json()).map(row => row.company), ['Last day']);
  assert.deepEqual((await (await call(`${applicationRange}&offset=1`)).json()).map(row => row.company), ['First day']);
  assert.deepEqual(await (await call(`${applicationRange}&offset=2`)).json(), []);
  const { rows: historyTransactions } = await pg.query(
    `INSERT INTO transactions (user_id, type, amount, category, account, transaction_date) VALUES
      ($1, 'expense', 1, 'Test', 'checking', '2031-12-31'),
      ($1, 'expense', 2, 'Test', 'checking', '2032-01-01'),
      ($1, 'expense', 3, 'Test', 'checking', '2032-12-31'),
      ($1, 'expense', 4, 'Test', 'checking', '2033-01-01') RETURNING id`, [user]
  );
  const transactionRange = 'start_date=2032-01-01&end_date=2032-12-31&limit=1';
  const historyPage = await (await call(`/transactions?${transactionRange}&view=page`)).json();
  assert.equal(historyPage.total, 2);
  assert.deepEqual(historyPage.rows.map(row => row.transaction_date), ['2032-12-31']);
  const historyExport = await (await call(`/transactions?${transactionRange}&view=export`)).json();
  assert.deepEqual(historyExport.map(row => row.transaction_date), ['2032-12-31', '2032-01-01']);
  await pg.query('DELETE FROM transactions WHERE id = ANY($1::uuid[])', [historyTransactions.map(row => row.id)]);
  const previewPath = `http://127.0.0.1:${server.address().port}/api/transactions-import/account-preview`;
  const preview = (accountId, csv, mapping, owner = user, fuzzy = false) => {
    const form = new FormData();
    form.set('account_id', accountId);
    if (mapping) form.set('mapping', JSON.stringify(mapping));
    if (fuzzy) form.set('fuzzy', 'true');
    form.set('file', new Blob([csv], { type: 'text/csv' }), 'statement.csv');
    return fetch(previewPath, {
      method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: owner })}` }, body: form,
    });
  };
  const sampleCsv = await readFile(join(__dirname, '../../frontend/public/lifeos-sample-statement.csv'), 'utf8');
  const sampleHeaders = await preview(cedi, sampleCsv);
  assert.equal(sampleHeaders.status, 200);
  assert.deepEqual((await sampleHeaders.json()).columns, ['Date', 'Description', 'Sample Debit', 'Sample Credit']);
  const sampleResponse = await preview(cedi, sampleCsv,
    { date: 0, description: 1, debit: 2, credit: 3, mode: 'split', dateFormat: 'YYYY-MM-DD' });
  assert.equal(sampleResponse.status, 200);
  const sample = await sampleResponse.json();
  assert.deepEqual([sample.total, sample.valid, sample.rejected], [2, 2, 0]);
  assert.deepEqual(sample.rows.map(row => [row.transaction.type, row.transaction.amount]),
    [['expense', '12.50'], ['income', '125.00']]);

  const statement = '\uFEFFDate,Memo,Debit,Credit,Group\r\n' +
    '05/11/2026,"Shop, ""North""\r\nsecond line","GH₵ 1,200.25",,Food\r\n' +
    '06/11/2026,Salary,,50.10,\r\n' +
    '11/25/2026,Wrong date layout,,2,\r\n' +
    '07/11/2026,Both,2,3,\r\n' +
    '08/11/2026,Wrong currency,$2,,\r\n' +
    '09/11/2026,Short,2\r\n\r\n' +
    '10/11/2026,Invalid"quote,2,,\r\n';
  const columns = await (await preview(cedi, statement)).json();
  const { header_signature: signature, templates, ...columnDetails } = columns;
  assert.match(signature, /^[a-f0-9]{64}$/);
  assert.deepEqual(templates, []);
  assert.deepEqual(columnDetails, {
    account: { id: cedi, name: 'Cedi', currency: 'GHS' }, columns: ['Date', 'Memo', 'Debit', 'Credit', 'Group'],
  });
  const split = { date: 0, description: 1, debit: 2, credit: 3, category: 4, mode: 'split', dateFormat: 'DD/MM/YYYY' };
  const reportResponse = await preview(cedi, statement, split);
  const report = await reportResponse.json();
  assert.equal(reportResponse.status, 200, JSON.stringify(report));
  assert.deepEqual([report.total, report.valid, report.rejected], [8, 2, 6]);
  assert.deepEqual(report.rows.slice(0, 2), [
    { line: 2, issues: [], similar: false, transaction: { date: '2026-11-05', description: 'Shop, "North"\nsecond line', category: 'Food', type: 'expense', amount: '1200.25' } },
    { line: 4, issues: [], similar: false, transaction: { date: '2026-11-06', description: 'Salary', category: null, type: 'income', amount: '50.10' } },
  ]);
  assert.deepEqual(report.rows.slice(2).map(row => row.line), [5, 6, 7, 8, 9, 10]);
  assert.match(report.rows[2].issues.join(' '), /Date/);
  assert.match(report.rows[7].issues.join(' '), /Malformed CSV quoting/);
  const signedResult = await preview(checking,
    'Date,Memo,Amount\n11/05/2026,Deposit,($1.20)\n11/06/2026,Purchase,+2.25\n11/07/2026,"Bad quote',
    { mode: 'signed', date: 0, description: 1, amount: 2, dateFormat: 'MM/DD/YYYY', negative: 'income' });
  const signed = await signedResult.json();
  assert.equal(signedResult.status, 200, JSON.stringify(signed));
  assert.deepEqual(signed.rows.map(row => row.transaction?.type ?? row.issues[0]), ['income', 'expense', 'Unclosed quoted field.']);
  assert.equal((await preview(cedi, statement, { ...split, credit: 2 })).status, 400);
  assert.equal((await preview(cedi, statement, split, other)).status, 404);
  assert.equal((await preview(otherAccount, statement)).status, 404);
  assert.equal((await preview(cedi, 'X'.repeat(1024 * 1024 + 1))).status, 413);
  assert.equal((await preview(cedi, 'Date,Memo,Amount\n' + '2026-11-05,Item,2\n'.repeat(2001))).status, 400);
  assert.equal((await pg.query('SELECT count(*)::int AS count FROM transactions')).rows[0].count, 1);
  assert.equal((await pg.query('SELECT count(*)::int AS count FROM financial_account_balances')).rows[0].count, 2);
  const create = async (data, status = 201) => {
    const response = await call('/transactions', 'POST', { transaction_date: '2026-11-05', ...data });
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  };
  const old = await (await call(`/transactions/${legacy}`)).json();
  assert.equal(old.account, 'checking');
  assert.equal(old.category, 'Salary');
  assert.equal(old.currency, 'USD');
  assert.equal(old.financial_account_id, null);
  const transfer = { type: 'transfer', amount: '200.25', financial_account_id: checking, destination_account_id: savings };
  const saved = await create(transfer);
  assert.equal(saved.category, 'Transfer');
  assert.equal(saved.amount, '200.25');
  await create({ ...transfer, destination_account_id: checking.toUpperCase() }, 400);
  await create({ ...transfer, destination_account_id: cedi }, 400);
  await create({ ...transfer, destination_account_id: otherAccount }, 400);
  await create({ ...transfer, destination_account_id: null }, 400);
  await create({ ...transfer, destination_account_id: [savings] }, 400);
  await create({ ...transfer, amount: '200.259' }, 400);
  await create({ type: 'expense', amount: '50', category: 'Food', financial_account_id: card });
  await create({ type: 'expense', amount: '99', category: 'Food', financial_account_id: cedi });
  await create({ ...transfer, amount: '50', destination_account_id: card });
  await create({ type: 'transfer', amount: '10', financial_account_id: savings, destination_account_id: checking, transaction_date: '2026-10-01' });
  await assert.rejects(pg.query(`INSERT INTO transactions (user_id, type, amount, category, financial_account_id, destination_account_id)
    VALUES ($1, 'transfer', 10, 'Transfer', $2, $3)`, [user, checking, otherAccount]), { code: '23503' });

  assert.equal((await call(`/transactions/${saved.id}`, 'PUT', { amount: '1' }, other)).status, 404);
  await pg.query('UPDATE financial_accounts SET is_archived = true WHERE id = $1', [savings]);
  await create(transfer, 400);
  const edit = await call(`/transactions/${saved.id}`, 'PUT', { description: 'Moved to savings' });
  assert.equal(edit.status, 200);
  assert.equal((await edit.json()).destination_account_id, savings);
  assert.equal((await (await call('/transactions?type=transfer')).json()).length, 3);

  const savingsTransfers = `account_id=${savings}&type=transfer&category=Transfer`;
  const readTransactionView = async params => {
    const response = await call(`/transactions?${params}`);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const firstPage = await readTransactionView(`view=page&${savingsTransfers}&limit=1`);
  const secondPage = await readTransactionView(`view=page&${savingsTransfers}&limit=1&offset=1`);
  const beyondLast = await readTransactionView(`view=page&${savingsTransfers}&limit=1&offset=2`);
  assert.deepEqual([firstPage.total, secondPage.total, beyondLast.total], [2, 2, 2]);
  assert.deepEqual(beyondLast.rows, []);
  assert.equal(firstPage.rows[0].destination_account_id, savings);
  assert.equal(secondPage.rows[0].financial_account_id, savings);
  assert.deepEqual(firstPage.categories, ['Food', 'Salary', 'Transfer']);
  const exported = await readTransactionView(`view=export&${savingsTransfers}&limit=1`);
  assert.deepEqual(exported, [...firstPage.rows, ...secondPage.rows].map(({ has_refunds, ...row }) => row));
  const onDate = '&start_date=2026-11-05&end_date=2026-11-05';
  const searched = await readTransactionView(`view=page&${savingsTransfers}${onDate}&search=MoVeD`);
  assert.deepEqual(searched.rows.map(row => [row.id, row.amount, row.transaction_date]), [[saved.id, '200.25', '2026-11-05']]);
  const exportedSearch = await readTransactionView(`view=export&${savingsTransfers}${onDate}&search=MoVeD`);
  assert.deepEqual(exportedSearch, searched.rows.map(({ has_refunds, ...row }) => row));
  assert.equal((await readTransactionView('view=page&search=%25')).total, 0);
  assert.equal((await call('/transactions?view=page&start_date=2026-11-31')).status, 400);
  assert.equal((await call('/transactions?view=export&start_date=2026-11-06&end_date=2026-11-05')).status, 400);
  const otherPage = await call(`/transactions?view=page&${savingsTransfers}`, 'GET', null, other);
  assert.deepEqual(await otherPage.json(), { rows: [], total: 0, categories: [], category_entries: [] });

  const summary = await (await call('/transactions/summary')).json();
  assert.deepEqual(summary, { income: 500, expense: 50, net: 450, income_count: 1, expense_count: 1 });
  const dashboard = await (await call('/financial-dashboard?month=11&year=2026')).json();
  assert.equal(dashboard.overview.expenses, 50);
  assert.equal(dashboard.budgets[0].spent, 50);
  const budgetSummary = await (await call('/budgets/summary')).json();
  assert.equal(budgetSummary[0].spent, 50);
  const cashFlow = await (await call('/financial-dashboard/cash-flow')).json();
  assert.deepEqual(cashFlow, [{ month: '2026-11', income: 500, expenses: 50, net: 450 }]);

  const form = new FormData();
  form.append('file', new Blob(['date,description,amount,category,type,currency\n2026-11-05,Food,20,Food,expense,GHS']), 'transactions.csv');
  const legacyPreview = await fetch(`http://127.0.0.1:${server.address().port}/api/transactions-import/preview`, {
    method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: user })}` }, body: form,
  });
  assert.equal(legacyPreview.status, 400);
  assert.match((await legacyPreview.json()).error, /only supports unlinked USD/);

  const { rows } = await pg.query('SELECT balance FROM financial_account_balances ORDER BY id');
  assert.deepEqual(rows.map(row => row.balance), ['1000.00', '0.00']);

  const { rows: [{ id: monthlyId }] } = await pg.query(`INSERT INTO budgets
    (user_id, category, budget_amount, period, start_date, end_date) VALUES
    ($1, 'Utilities', 100, 'monthly', '2026-11-04', '2026-11-06') RETURNING id`, [user]);
  await pg.query(`INSERT INTO budgets (user_id, category, budget_amount, period, start_date) VALUES
    ($1, 'Groceries', 100, 'weekly', '2026-10-25'),
    ($1, 'Annual', 100, 'yearly', '2025-01-01'),
    ($1, 'Future', 100, 'weekly', '2026-11-06')`, [user]);
  await pg.query(`INSERT INTO transactions (user_id, type, category, amount, transaction_date) VALUES
    ($1, 'expense', 'Groceries', 25, '2026-10-31'),
    ($1, 'expense', 'Groceries', 40, '2026-11-02'),
    ($1, 'expense', 'Groceries', 30, '2026-11-09'),
    ($1, 'expense', 'Utilities', 10, '2026-11-03'),
    ($1, 'expense', 'Utilities', 50, '2026-11-06'),
    ($1, 'expense', 'Utilities', 70, '2026-11-07'),
    ($1, 'expense', 'Annual', 70, '2025-12-31'),
    ($1, 'expense', 'Annual', 60, '2026-01-01')`, [user]);
  await create({ type: 'expense', amount: '99', category: 'Groceries', financial_account_id: cedi });
  const budgetsNow = await (await call('/budgets/summary')).json();
  const currentDashboard = await (await call('/financial-dashboard')).json();
  assert.deepEqual(currentDashboard.budgets, budgetsNow);
  const windowFor = (budgets, category) => {
    const { spending_start_date, spending_end_date, spent, remaining } = budgets.find(budget => budget.category === category);
    return [spending_start_date, spending_end_date, spent, remaining];
  };
  assert.deepEqual(windowFor(budgetsNow, 'Groceries'), ['2026-11-02', '2026-11-08', 40, 60]);
  assert.deepEqual(windowFor(budgetsNow, 'Utilities'), ['2026-11-04', '2026-11-06', 50, 50]);
  assert.deepEqual(windowFor(budgetsNow, 'Annual'), ['2026-01-01', '2026-12-31', 60, 40]);
  assert.ok(!budgetsNow.some(budget => budget.category === 'Future'));
  const historical = await (await call('/financial-dashboard?month=10&year=2026')).json();
  assert.deepEqual(windowFor(historical.budgets, 'Groceries'), ['2026-10-26', '2026-11-01', 25, 75]);
  assert.equal((await call(`/budgets/${monthlyId}`, 'PUT', { end_date: '2026-11-03' })).status, 400);
  assert.equal((await call(`/budgets/${monthlyId}`, 'PUT', { end_date: null })).status, 200);
  const monthly = await (await call('/budgets/summary?period=monthly')).json();
  assert.deepEqual(monthly.map(budget => budget.category).sort(), ['Food', 'Utilities']);
  assert.deepEqual(windowFor(monthly, 'Utilities'), ['2026-11-04', '2026-11-30', 120, -20]);

  const { rows: [{ id: legacyGoal }] } = await pg.query(
    "INSERT INTO savings_goals (user_id, name, target_amount, current_amount) VALUES ($1, 'Emergency fund', 2000, 100) RETURNING id", [user]
  );
  const migratedGoal = await (await call(`/savings-goals/${legacyGoal}`)).json();
  assert.equal(migratedGoal.currency, 'USD');
  assert.equal(migratedGoal.current_amount, '100.00');
  const createGoal = async (name, currency = 'USD') => {
    const response = await call('/savings-goals', 'POST', { name, currency, target_amount: '2000.00', target_date: null });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  };
  const otherGoal = await createGoal('Travel');
  const cediGoal = await createGoal('Ghana travel', 'GHS');
  const allocation = (goal, account, amount, owner) => call(`/savings-goals/${goal}/allocations/${account}`, 'PUT', { amount }, owner);
  const allocationAccounts = async (goal) => {
    const response = await call(`/savings-goals/${goal}/allocations`);
    const accounts = await response.json();
    assert.equal(response.status, 200, JSON.stringify(accounts));
    return accounts;
  };

  assert.equal((await allocation(legacyGoal, checking, '600')).status, 204);
  const availableToOther = (await allocationAccounts(otherGoal)).find(account => account.id === checking);
  assert.equal(availableToOther.available, '400.00');
  assert.equal((await allocation(otherGoal, checking, '400.01')).status, 409);
  assert.equal((await allocation(otherGoal, card, '1')).status, 409);
  assert.equal((await allocation(otherGoal, otherAccount, '1')).status, 400);
  assert.equal((await allocation(otherGoal, checking, '1', other)).status, 404);
  assert.equal((await allocation(cediGoal, checking, '1')).status, 400);
  assert.deepEqual((await allocationAccounts(cediGoal)).map(account => account.id), [cedi]);
  assert.equal((await allocation(otherGoal, checking, '400')).status, 204);
  const postBalance = (id, balance, balance_as_of) => call(`/financial-accounts/${id}/balances`, 'POST', { balance, balance_as_of });
  assert.equal((await postBalance(checking, '700', '2026-11-05')).status, 201);
  assert.equal((await postBalance(checking, '2000', '2026-11-06')).status, 201);
  const short = (await allocationAccounts(legacyGoal)).find(account => account.id === checking);
  assert.equal(short.allocated, '600.00');
  assert.equal(short.shortfall, '300.00');
  assert.equal(short.available, '0');
  assert.equal((await allocation(otherGoal, checking, '0')).status, 204);
  const concurrent = await Promise.all([
    allocation(otherGoal, checking, '100'),
    allocation(legacyGoal, checking, '700'),
  ]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [204, 409]);
  assert.equal((await (await call(`/savings-goals/${legacyGoal}`)).json()).current_amount, '100.00');
  assert.equal((await call(`/savings-goals/${legacyGoal}`, 'PUT', { currency: 'GHS' })).status, 400);

  await migrate('036_add_quarterly_budgets.sql');
  const quarterlyResponse = await call('/budgets', 'POST', {
    category: 'Quarterly travel', budget_amount: '100.00', period: 'quarterly', start_date: '2026-01-01',
  });
  assert.equal(quarterlyResponse.status, 201);
  const quarterly = await quarterlyResponse.json();
  await pg.query(`INSERT INTO transactions (user_id, type, category, amount, transaction_date) VALUES
    ($1, 'expense', 'Quarterly travel', 20, '2026-09-30'),
    ($1, 'expense', 'Quarterly travel', 25, '2026-10-01'),
    ($1, 'expense', 'Quarterly travel', 15, '2026-11-05'),
    ($1, 'expense', 'Quarterly travel', 30, '2027-01-01')`, [user]);
  const quarterlyList = await call('/budgets?period=quarterly&active=true');
  assert.equal(quarterlyList.status, 200);
  assert.deepEqual((await quarterlyList.json()).map(budget => budget.id), [quarterly.id]);
  const qSummary = await (await call('/budgets/summary?period=quarterly')).json();
  assert.equal(qSummary.length, 1);
  assert.deepEqual(windowFor(qSummary, 'Quarterly travel'), ['2026-10-01', '2026-12-31', 40, 60]);
  const qDashboard = await (await call('/financial-dashboard')).json();
  assert.deepEqual(qDashboard.budgets.find(budget => budget.id === quarterly.id), qSummary[0]);
  assert.equal((await call(`/budgets/${quarterly.id}`, 'PUT', { period: 'monthly' })).status, 200);
  assert.equal((await call(`/budgets/${quarterly.id}`, 'PUT', { period: 'quarterly' })).status, 200);

  await migrate('037_add_historical_usd_rates.sql');
  await create({ type: 'expense', amount: '120', category: 'Quarterly travel', financial_account_id: cedi, transaction_date: '2026-10-04' });
  await create({ type: 'expense', amount: '240', category: 'Quarterly travel', financial_account_id: cedi });
  const usdReport = async scope => {
    const response = await call(`/exchange-rates/reports?scope=${scope}`);
    const json = await response.json();
    assert.equal(response.status, 200, JSON.stringify(json));
    return json;
  };
  await pg.query(`INSERT INTO historical_usd_rates (rate_date, effective_at, units_per_usd, fetched_at)
    VALUES ('2026-10-04', '2026-10-04T23:59:00Z', '{"USD":1,"GHS":12}', '2026-10-05T00:01:00Z')`);
  const previousProvider = process.env.OPEN_EXCHANGE_RATES_APP_ID;
  delete process.env.OPEN_EXCHANGE_RATES_APP_ID;
  t.after(() => {
    if (previousProvider === undefined) delete process.env.OPEN_EXCHANGE_RATES_APP_ID;
    else process.env.OPEN_EXCHANGE_RATES_APP_ID = previousProvider;
  });
  const incomplete = (await usdReport('budgets')).budgets.find(budget => budget.id === quarterly.id);
  assert.equal(incomplete.spent, '50.00');
  assert.equal(incomplete.remaining, null);
  assert.equal(incomplete.missing, 1);
  assert.equal((await usdReport('month')).periods[0].net, null);

  const realFetch = globalThis.fetch;
  const requestedDates = [];
  t.mock.method(globalThis, 'fetch', (input, options) => {
    if (!(input instanceof URL) || input.hostname !== 'openexchangerates.org') return realFetch(input, options);
    requestedDates.push(input.pathname);
    assert.deepEqual([...input.searchParams.keys()], ['app_id']);
    return Promise.resolve(new Response(JSON.stringify({
      base: 'USD', timestamp: Date.parse('2026-11-05T10:00:00Z') / 1000, rates: { USD: 1, GHS: 24 },
    })));
  });
  process.env.OPEN_EXCHANGE_RATES_APP_ID = 'mock-provider';
  const lookup = await call('/exchange-rates/lookup', 'POST', { dates: ['2026-10-04', '2026-11-05', '2026-11-06'] });
  assert.equal(lookup.status, 200);
  const quote = await lookup.json();
  assert.deepEqual(quote.rates.map(rate => [rate.date, rate.units_per_usd.GHS]), [['2026-11-05', '24'], ['2026-10-04', '12']]);
  assert.deepEqual(requestedDates, ['/api/historical/2026-11-05.json']);
  const converted = (await usdReport('budgets')).budgets.find(budget => budget.id === quarterly.id);
  assert.deepEqual([converted.start_date, converted.end_date, converted.spent, converted.remaining, converted.missing],
    ['2026-10-01', '2026-12-31', '60.00', '40.00', 0]);
  assert.deepEqual([converted.first_rate_date, converted.last_rate_date], ['2026-10-04', '2026-11-05']);
  assert.equal((await usdReport('month')).periods[0].expense, '283.25');
  assert.equal(requestedDates.length, 1, 'Cached dates do not call the provider again');
  assert.equal((await usdReport('cashflow')).periods[0].month, '2027-01');
  assert.equal((await call('/exchange-rates/lookup', 'POST', { dates: ['2026-02-31'] })).status, 400);

  await migrate('038_add_credit_card_details.sql');
  const legacyHolding = randomUUID();
  await pg.query(`INSERT INTO investments (id, user_id, name, type, quantity, purchase_price, current_price, purchase_date)
    VALUES ($1, $2, 'Legacy holding', 'stock', 10, 40, 45, '2026-01-01')`, [legacyHolding, user]);
  await migrate('039_link_investment_holdings.sql');
  await migrate('040_add_us_market_prices.sql');
  await migrate('068_add_us_market_price_checks.sql');
  await pg.query('UPDATE investments SET symbol = $1 WHERE id = $2', [' voo ', legacyHolding]);
  await migrate('041_live_net_worth.sql');
  await migrate('042_add_insurance_cash_value.sql');
  await migrate('048_add_credit_card_reminders.sql');
  await migrate('049_add_credit_card_reminder_paid_date.sql');
  await migrate('050_add_loan_payment_reminders.sql');
  await migrate('051_add_recurring_contributions.sql');
  await migrate('052_add_monthly_payment_reminders.sql');
  const migrationOwner = randomUUID();
  await pg.query('INSERT INTO users VALUES ($1)', [migrationOwner]);
  await pg.query(`INSERT INTO financial_accounts (
    user_id, name, account_type, currency, payment_due_date, payment_reminder_paid_for,
    payment_reminder_dismissed_on, payment_repeat_day
  ) VALUES
    ($1, 'Unpaid', 'loan', 'USD', '2026-01-31', NULL, NULL, NULL),
    ($1, 'Paid', 'credit_card', 'USD', '2026-01-31', '2026-01-31', NULL, NULL),
    ($1, 'Dismissed', 'loan', 'USD', '2026-01-31', NULL, '2026-01-31', NULL),
    ($1, 'Already repeating', 'loan', 'USD', '2026-02-28', NULL, NULL, 31)`, [migrationOwner]);
  await migrate('053_default_monthly_payment_reminders.sql');
  await migrate('054_add_finance_receipt_drafts.sql');
  await migrate('114_add_finance_receipt_routing.sql');
  await migrate('063_store_draft_payment_reminder_details.sql');
  const migratedAccounts = await pg.query(`SELECT name, payment_due_date::text AS due_date, payment_repeat_day,
    payment_reminder_paid_for, payment_reminder_dismissed_on
    FROM financial_accounts WHERE user_id = $1 ORDER BY name`, [migrationOwner]);
  assert.deepEqual(migratedAccounts.rows.map(row => Object.values(row)), [
    ['Already repeating', '2026-02-28', 31, null, null],
    ['Dismissed', '2026-02-28', 31, null, null],
    ['Paid', '2026-02-28', 31, null, null],
    ['Unpaid', '2026-01-31', 31, null, null],
  ]);
  await pg.query('DELETE FROM users WHERE id = $1', [migrationOwner]);
  const legacyCard = (await (await call(`/financial-accounts/${card}`)).json()).account;
  assert.equal(legacyCard.credit_utilization, null);
  assert.equal(legacyCard.credit_utilization_over_target, false);
  assert.equal(legacyCard.card_details_updated_at, null);
  const beforeRepayment = await (await call('/transactions/summary')).json();
  await create({ ...transfer, amount: '25', destination_account_id: card });
  assert.deepEqual(await (await call('/transactions/summary')).json(), beforeRepayment);
  assert.equal((await (await call(`/financial-accounts/${card}`)).json()).account.balance, legacyCard.balance);
  const cediCard = { name: 'Cedi card', account_type: 'credit_card', currency: 'GHS', balance: '1200', balance_as_of: '2026-11-05' };
  const details = {
    credit_limit: '4000', apr: '24.45', statement_balance: '1100.12',
    minimum_payment: '50', payment_due_date: '2026-11-25', autopay_enabled: false,
  };
  for (const invalid of [
    { credit_limit: '0' }, { apr: '999.991' }, { minimum_payment: '-1' },
    { payment_due_date: '2026-02-30' }, { autopay_enabled: 'false' }, { cvv: '123' },
  ]) {
    assert.equal((await call('/financial-accounts', 'POST', { ...cediCard, credit_card_details: invalid })).status, 400);
  }
  assert.equal((await call('/financial-accounts', 'POST', { ...cediCard, account_type: 'cash', credit_card_details: details })).status, 400);
  assert.equal((await call('/financial-accounts', 'POST', { ...cediCard, is_retirement: true })).status, 400);
  const newCard = await call('/financial-accounts', 'POST', { ...cediCard, credit_card_details: details });
  const savedCard = await newCard.json();
  assert.equal(newCard.status, 201, JSON.stringify(savedCard));
  assert.deepEqual([savedCard.currency, savedCard.balance, savedCard.credit_limit, savedCard.credit_utilization,
    savedCard.apr, savedCard.statement_balance, savedCard.minimum_payment, savedCard.payment_due_date, savedCard.autopay_enabled],
    ['GHS', '1200.00', '4000.00', '30.00', '24.45', '1100.12', '50.00', '2026-11-25', false]);
  assert.ok(Number.isFinite(Date.parse(savedCard.card_details_updated_at)));
  assert.equal(savedCard.credit_utilization_over_target, true);
  const path = `/financial-accounts/${savedCard.id}`;
  const metadata = { name: 'Renamed cedi card', account_type: 'credit_card' };
  assert.equal((await call(path, 'PUT', { ...metadata, credit_card_details: {} }, other)).status, 404);
  assert.equal((await call(path, 'PUT', metadata)).status, 200);
  const cardDetail = async () => (await (await call(path)).json()).account;
  assert.equal((await cardDetail()).credit_limit, '4000.00');
  assert.equal((await cardDetail()).card_details_updated_at, savedCard.card_details_updated_at);
  assert.equal((await call(path, 'PUT', { ...metadata, credit_card_details: { ...details, credit_limit: '4800' } })).status, 200);
  let thresholdCard = await cardDetail();
  assert.deepEqual([thresholdCard.credit_utilization, thresholdCard.credit_utilization_over_target], ['25.00', false]);
  assert.equal((await call(path, 'PUT', { ...metadata, credit_card_details: { ...details, credit_limit: '4799.99' } })).status, 200);
  thresholdCard = await cardDetail();
  assert.deepEqual([thresholdCard.credit_utilization, thresholdCard.credit_utilization_over_target], ['25.00', true]);
  assert.equal((await call(path, 'PUT', { ...metadata, credit_card_details: { ...details, credit_limit: '3000', autopay_enabled: true } })).status, 200);
  assert.equal((await cardDetail()).credit_utilization, '40.00');
  assert.equal((await call(`${path}/balances`, 'POST', { balance: '-10', balance_as_of: '2026-11-06' })).status, 201);
  assert.equal((await cardDetail()).credit_utilization, '0.00');
  assert.equal((await cardDetail()).credit_utilization_over_target, false);
  assert.equal((await call(path, 'PUT', { ...metadata, account_type: 'other' })).status, 200);
  const changed = await (await call(path)).json();
  assert.deepEqual([changed.account.credit_limit, changed.account.credit_utilization, changed.account.autopay_enabled,
    changed.account.card_details_updated_at, changed.balance_history.length], [null, null, null, null, 2]);

  const [broker, otherBroker] = [randomUUID(), randomUUID()];
  await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency) VALUES
    ($1, $2, 'Manual brokerage', 'investment', 'GHS'), ($3, $4, 'Private brokerage', 'investment', 'GHS')`,
  [broker, user, otherBroker, other]);
  await pg.query(`INSERT INTO net_worth_snapshots (user_id, snapshot_date, total_assets, net_worth)
    VALUES ($1, '2026-11-01', 723, 723)`, [user]);
  const listedLegacy = (await (await call('/investments')).json())[0];
  assert.deepEqual([listedLegacy.currency, listedLegacy.financial_account_id, listedLegacy.current_price,
    listedLegacy.valuation_date, listedLegacy.market_value], ['USD', null, '45.00', null, null]);
  assert.deepEqual([listedLegacy.symbol, listedLegacy.automatic_pricing], ['VOO', true]);
  assert.equal((await call(`/investments/${legacyHolding}`, 'PUT', { symbol: null })).status, 200);
  assert.equal((await call(`/investments/${legacyHolding}`, 'PUT', { notes: 'Keep undated historical price' })).status, 200);
  assert.equal((await call(`/investments/${legacyHolding}`, 'PUT', { financial_account_id: broker })).status, 400);

  const holdingInput = {
    name: 'Cedi ETF', type: 'etf', quantity: '10', purchase_date: '2026-01-01', purchase_price: null,
    current_price: '50', valuation_date: '2026-08-03', financial_account_id: broker,
  };
  for (const invalid of [
    { valuation_date: null }, { valuation_date: '2026-11-06' }, { current_price: null },
    { financial_account_id: otherBroker }, { financial_account_id: cedi }, { quantity: '1.00001' },
  ]) {
    assert.equal((await call('/investments', 'POST', { ...holdingInput, ...invalid })).status, 400);
  }
  const createHolding = await call('/investments', 'POST', holdingInput);
  const savedHolding = await createHolding.json();
  assert.equal(createHolding.status, 201, JSON.stringify(savedHolding));
  const holdingPath = `/investments/${savedHolding.id}`;
  const readHolding = async () => (await (await call(holdingPath)).json());
  const holding = await readHolding();
  assert.deepEqual([holding.account_name, holding.currency, holding.market_value, holding.cost_basis, holding.gain_loss,
    holding.valuation_date, holding.valuation_stale], ['Manual brokerage', 'GHS', '500.00', null, null, '2026-08-03', true]);
  assert.equal((await call(holdingPath, 'PUT', { current_price: 55 })).status, 400);
  assert.equal((await call(holdingPath, 'GET', null, other)).status, 404);
  assert.equal((await call(holdingPath, 'PUT', { financial_account_id: null }, other)).status, 404);
  assert.equal((await call(`/financial-accounts/${broker}`, 'PUT', { name: 'Manual brokerage', account_type: 'cash' })).status, 409);
  const brokerPath = `/financial-accounts/${broker}`;
  const investmentMetadata = { name: 'Manual brokerage', account_type: 'investment' };
  const retirementUpdate = await call(brokerPath, 'PUT', { ...investmentMetadata, is_retirement: true });
  assert.equal(retirementUpdate.status, 200);
  assert.equal((await retirementUpdate.json()).is_retirement, true);
  assert.equal((await (await call(brokerPath, 'PUT', investmentMetadata)).json()).is_retirement, true);
  assert.equal((await (await call(brokerPath)).json()).account.account_type, 'investment');
  assert.deepEqual(await readHolding(), holding);
  assert.equal((await (await call(brokerPath, 'PUT', { ...investmentMetadata, is_retirement: false })).json()).is_retirement, false);

  const totals = await (await call('/investments/summary')).json();
  assert.deepEqual(totals.map(row => [row.currency, row.market_value, row.cost_basis, row.gain_loss, row.missing_valuations,
    row.missing_cost_basis, row.stale_valuations]), [
    ['GHS', '500.00', null, null, 0, 1, 1],
    ['USD', null, '400.00', null, 1, 0, 0],
  ]);
  assert.equal((await call(`/financial-accounts/${broker}`, 'PATCH', { is_archived: true })).status, 200);
  assert.equal((await call('/investments', 'POST', holdingInput)).status, 400);
  assert.equal((await call(holdingPath, 'PUT', { financial_account_id: broker, purchase_price: '40', current_price: 0,
    valuation_date: '2026-11-05' })).status, 200);
  assert.equal((await readHolding()).market_value, '0.00');
  assert.equal((await readHolding()).account_archived, true);
  assert.equal((await call(holdingPath, 'PUT', { financial_account_id: null, current_price: null })).status, 200);
  const unlinked = await readHolding();
  assert.deepEqual([unlinked.financial_account_id, unlinked.currency, unlinked.valuation_date, unlinked.market_value], [null, 'GHS', null, null]);
  assert.equal((await (await call('/net-worth/latest')).json()).net_worth, '723.00');

  const { marketRefreshWindow, syncUsMarketPrices } = require('../dist/jobs/usMarketPrices');
  assert.equal(marketRefreshWindow(new Date('2026-07-14T00:01:00Z')).candidates[0], '2026-07-13');
  assert.equal(marketRefreshWindow(new Date('2026-11-28T00:50:00Z')).candidates[0], '2026-11-26');
  assert.equal(marketRefreshWindow(new Date('2026-11-28T17:00:00Z')).candidates[0], '2026-11-27');

  const previousMarketKey = process.env.MASSIVE_API_KEY;
  const previousAppSetting = process.env.APPSETTING_MASSIVE_API_KEY;
  delete process.env.MASSIVE_API_KEY;
  delete process.env.APPSETTING_MASSIVE_API_KEY;
  t.after(() => {
    if (previousMarketKey === undefined) delete process.env.MASSIVE_API_KEY;
    else process.env.MASSIVE_API_KEY = previousMarketKey;
    if (previousAppSetting === undefined) delete process.env.APPSETTING_MASSIVE_API_KEY;
    else process.env.APPSETTING_MASSIVE_API_KEY = previousAppSetting;
  });
  const automatic = { name: 'U.S. ETF', type: 'etf', symbol: ' voo ', quantity: '10', purchase_date: '2026-01-01',
    current_price: '43', valuation_date: '2026-11-05' };
  assert.equal((await call('/investments', 'POST', { ...automatic, automatic_pricing: 'true' })).status, 400);
  const enable = async input => {
    const response = await call('/investments', 'POST', input);
    const result = await response.json();
    assert.equal(response.status, 201, JSON.stringify(result));
    return result;
  };
  const tracked = await enable(automatic);
  assert.deepEqual([tracked.symbol, tracked.automatic_pricing], ['VOO', true]);
  const ineligible = await enable({ ...automatic, type: 'crypto', automatic_pricing: true });
  assert.equal(ineligible.automatic_pricing, false);
  assert.equal((await call(`/investments/${ineligible.id}`, 'DELETE')).status, 200);
  process.env.MASSIVE_API_KEY = 'test-market-key';
  await enable({ ...automatic, quantity: '2', current_price: null, valuation_date: null });
  await enable({ ...automatic, symbol: 'MISS', quantity: '1', current_price: '80' });
  const trackedPath = `/investments/${tracked.id}`;
  const trackedHolding = async () => (await (await call(trackedPath)).json());
  const beforeQuotes = await trackedHolding();
  assert.deepEqual([beforeQuotes.automatic_price, beforeQuotes.market_value], [null, '430.00']);
  const livePath = '/net-worth/live';
  const readLive = async (owner = user) => {
    const response = await call(livePath, 'GET', null, owner);
    const report = await response.json();
    assert.equal(response.status, 200, JSON.stringify(report));
    return report;
  };
  const usd = report => report.currencies.find(total => total.currency === 'USD');
  assert.equal((await readLive()).lines.find(line => line.id === tracked.id).value, '430.00');

  await t.test('live net worth identifies savings balances as account assets', async t => {
    const [owner, account] = [randomUUID(), randomUUID()];
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    t.after(() => pg.query('DELETE FROM users WHERE id = $1', [owner]));
    await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency)
      VALUES ($1, $2, 'Rainy day savings', 'savings', 'USD')`, [account, owner]);
    await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
      VALUES ($1, 750.25, '2026-11-01')`, [account]);
    const report = await readLive(owner);
    assert.equal(usd(report).assets, '750.25');
    assert.equal(usd(report).net, '750.25');
    const line = report.lines.find(line => line.id === account);
    assert.deepEqual([line.kind, line.account_type, line.status], ['account', 'savings', 'included']);
  });

  const fxFetch = globalThis.fetch;
  const marketRequests = [];
  let fridayUnavailable = true;
  let releaseFriday;
  let signalFriday;
  const fridayStarted = new Promise(resolve => { signalFriday = resolve; });
  let historyAdjusted = true;
  let adjustedPriceRequests = 0;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    if (typeof input !== 'string' || !input.startsWith('https://api.massive.com/')) return fxFetch(input, options);
    const url = new URL(input);
    assert.equal(options.headers.Authorization, 'Bearer test-market-key');
    assert.equal(url.searchParams.has('apiKey'), false);
    if (url.pathname.startsWith('/v2/aggs/ticker/')) {
      adjustedPriceRequests++;
      assert.equal(url.pathname, '/v2/aggs/ticker/VOO/range/1/day/2025-12-22/2026-12-22');
      assert.equal(url.searchParams.get('adjusted'), 'true');
      return Promise.resolve(Response.json({ status: 'OK', ticker: 'VOO', adjusted: historyAdjusted, results: [
        { t: Date.parse('2026-11-23T00:00:00-05:00'), c: 100 },
        { t: Date.parse('2026-12-21T21:00:00-05:00'), c: 110 },
      ] }));
    }
    if (url.pathname === '/v1/marketstatus/upcoming') return Promise.resolve(Response.json([
      { exchange: 'NYSE', date: '2026-11-26', status: 'closed' },
      { exchange: 'NASDAQ', date: '2026-11-26', status: 'closed' },
      { exchange: 'NYSE', date: '2026-11-27', status: 'early-close' },
    ]));
    assert.equal(url.searchParams.get('adjusted'), 'false');
    const date = url.pathname.split('/').at(-1);
    marketRequests.push(date);
    if (date === '2026-11-27' && fridayUnavailable) return new Promise(resolve => {
      releaseFriday = () => resolve(new Response(null, { status: 503 }));
      signalFriday();
    });
    return Promise.resolve(Response.json({
      status: date === '2026-11-27' ? 'DELAYED' : 'OK',
      results: [{ T: 'VOO', c: date === '2026-11-27' ? 500 : 490 }],
    }));
  });
  const wednesdayRun = new Date('2026-11-26T01:10:00Z');
  await Promise.all([syncUsMarketPrices(wednesdayRun), syncUsMarketPrices(wednesdayRun)]);
  t.mock.timers.setTime(wednesdayRun.getTime());
  assert.equal(marketRequests.filter(date => date === '2026-11-25').length, 1);
  assert.equal((await trackedHolding()).market_value, '4900.00');
  t.mock.timers.setTime(Date.parse('2026-11-28T01:10:00Z'));
  const readPriceCheck = async (owner = user) => {
    const response = await call('/investments/price-check', 'GET', null, owner);
    assert.equal(response.status, 200);
    return response.json();
  };
  await crashWorker('market');
  assert.equal((await readPriceCheck()).status, 'checking');
  assert.equal((await pg.query("SELECT 1 FROM us_market_closes WHERE session_date = '2026-11-27'")).rowCount, 0);
  const fridayAttempt = syncUsMarketPrices();
  try {
    await Promise.race([fridayStarted, fridayAttempt.then(() => assert.fail('Friday provider request did not start'))]);
    const running = await readPriceCheck();
    assert.equal(running.status, 'checking');
    assert.equal(running.price_date, '2026-11-27');
    assert.deepEqual(running.tickers.map(({ symbol, status }) => [symbol, status]), [['MISS', 'checking'], ['VOO', 'checking']]);
    assert.equal(await readPriceCheck(other), null);
  } finally {
    releaseFriday?.();
    await fridayAttempt;
  }
  const failed = await readPriceCheck();
  assert.equal(failed.status, 'provider_error');
  assert.deepEqual(failed.tickers.find(ticker => ticker.symbol === 'VOO'), {
    symbol: 'VOO', status: 'unavailable', close: null, older_close_date: '2026-11-25', has_manual_price: true,
  });
  const staleMarket = await trackedHolding();
  assert.deepEqual([staleMarket.automatic_price_date, staleMarket.automatic_price_stale], ['2026-11-25', true]);
  fridayUnavailable = false;
  await syncUsMarketPrices(new Date('2026-11-28T01:41:00Z'));
  t.mock.timers.setTime(Date.parse('2026-11-28T01:41:00Z'));
  const finished = await readPriceCheck();
  assert.equal(finished.status, 'finished');
  assert.deepEqual(finished.tickers.map(({ symbol, status, close }) => [symbol, status, close]),
    [['MISS', 'not_found', null], ['VOO', 'updated', '500']]);
  await pg.query(`DELETE FROM us_market_price_checks WHERE session_date = '2026-11-27'`);
  assert.deepEqual(await readPriceCheck(), finished, 'The same session is reconstructed from prices saved before deployment');
  await syncUsMarketPrices(new Date('2026-11-28T17:00:00Z'));
  t.mock.timers.setTime(Date.parse('2026-11-28T17:00:00Z'));
  const weekend = await trackedHolding();
  assert.deepEqual([weekend.automatic_price_date, weekend.automatic_price_stale, weekend.market_value, weekend.current_price],
    ['2026-11-27', false, '5000.00', '43.00']);
  assert.equal(marketRequests.includes('2026-11-26'), false);
  assert.equal(marketRequests.includes('2026-11-28'), false);
  const { getLiveNetWorth } = require('../dist/utils/liveNetWorth');
  const sunday = new Date('2026-11-29T17:00:00Z');
  await syncUsMarketPrices(sunday);
  assert.equal(marketRequests.includes('2026-11-29'), false);
  const sundayLine = (await getLiveNetWorth(user, sunday)).lines.find(line => line.id === tracked.id);
  assert.deepEqual([sundayLine.value_date, sundayLine.value, sundayLine.stale], ['2026-11-27', '5000.00', false]);
  const automatedTotals = (await (await call('/investments/summary')).json()).find(total => total.currency === 'USD');
  assert.deepEqual([automatedTotals.market_value, automatedTotals.manual_fallbacks], ['6080.00', 1]);
  assert.equal((await call(trackedPath, 'PUT', { automatic_pricing: false })).status, 200);
  const stillAutomatic = await trackedHolding();
  assert.deepEqual([stillAutomatic.automatic_price, stillAutomatic.market_value, stillAutomatic.valuation_date],
    [weekend.automatic_price, '5000.00', '2026-11-05']);
  let live = await readLive();
  assert.equal(live.as_of, '2026-11-28');
  assert.deepEqual(live.currencies.map(total => total.currency), ['GHS', 'USD']);
  assert.equal(live.lines.find(line => line.id === tracked.id).value, '5000.00');
  assert.equal(live.lines.find(line => line.id === legacyHolding).value, null);
  assert.equal((await call(`${livePath}/snapshots`, 'POST')).status, 422);

  await t.test('investment price history compares only adjusted closes near both ends and isolates owners', async historyTest => {
    const previousTime = Date.now();
    t.mock.timers.setTime(Date.parse('2026-12-23T16:00:00Z'));
    historyTest.after(() => t.mock.timers.setTime(previousTime));
    const path = `${trackedPath}/price-history`;
    assert.equal((await call(path, 'GET', null, other)).status, 404);
    assert.equal(adjustedPriceRequests, 0);
    const response = await call(path);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [
      { days: 30, comparison: { from_date: '2026-11-23', to_date: '2026-12-22', from_price: 100, to_price: 110, change: 0.1 } },
      { days: 90, comparison: null },
      { days: 365, comparison: null },
    ]);
    historyAdjusted = false;
    assert.equal((await call(path)).status, 503);
  });

  await t.test('investment cash activity reports only recorded owner and currency scoped movements and cash', async cashTest => {
    const previousTime = Date.now();
    t.mock.timers.setTime(Date.parse('2026-11-05T12:00:00Z'));
    cashTest.after(() => t.mock.timers.setTime(previousTime));
    const [owner, bank, cash, full, missing, archived, cedi] = Array.from({ length: 7 }, () => randomUUID());
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    cashTest.after(() => pg.query('DELETE FROM users WHERE id = $1', [owner]));
    await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency, net_worth_source, is_archived)
      VALUES ($2,$1,'Bank','checking','USD',NULL,false),
        ($3,$1,'Cash account','investment','USD','cash_and_holdings',false),
        ($4,$1,'Full account','investment','USD','balance',false),
        ($5,$1,'Missing balance','investment','USD','cash_and_holdings',false),
        ($6,$1,'Archived','investment','USD','cash_and_holdings',true),
        ($7,$1,'Cedi brokerage','investment','GHS','holdings',false)`, [owner, bank, cash, full, missing, archived, cedi]);
    await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
      VALUES ($1,70,'2026-10-31'), ($1,0,'2026-11-04'), ($1,99,'2026-11-06'),
        ($2,1000,'2026-11-04'), ($3,50,'2026-11-04')`, [cash, full, archived]);
    await pg.query(`INSERT INTO transactions (user_id, type, amount, category, transaction_date, financial_account_id, destination_account_id, currency)
      VALUES ($1,'transfer',120,'Transfer','2026-01-01',$2,$3,'USD'),
        ($1,'transfer',40,'Transfer','2026-11-05',$3,$2,'USD'),
        ($1,'transfer',50,'Transfer','2026-11-04',$3,$4,'USD'),
        ($1,'transfer',500,'Transfer','2025-12-31',$2,$3,'USD'),
        ($1,'transfer',500,'Transfer','2026-11-06',$2,$3,'USD'),
        ($1,'income',7,' Dividends ','2026-11-03',$3,NULL,'USD'),
        ($1,'income',90,'Sale proceeds','2026-11-03',$3,NULL,'USD'),
        ($1,'income',90,'Dividend','2026-11-03',$2,NULL,'USD'),
        ($1,'income',19,'Dividend','2026-11-03',$5,NULL,'GHS')`, [owner, bank, cash, full, cedi]);
    const response = await call('/investments/cash-activity', 'GET', null, owner);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      start_date: '2026-01-01', end_date: '2026-11-05',
      flows: [
        { currency: 'GHS', contributions: null, withdrawals: null, dividends: '19.00' },
        { currency: 'USD', contributions: '120.00', withdrawals: '40.00', dividends: '7.00' },
      ],
      brokerage_cash: [
        { id: cash, name: 'Cash account', currency: 'USD', balance: '0.00', balance_date: '2026-11-04' },
        { id: missing, name: 'Missing balance', currency: 'USD', balance: null, balance_date: null },
      ],
    });
    const isolated = await (await call('/investments/cash-activity', 'GET', null, other)).json();
    assert.deepEqual([isolated.flows, isolated.brokerage_cash], [[], []]);
    const scoped = await call('/investments/cash-activity?start_date=2026-11-03&end_date=2026-11-04&currency=USD', 'GET', null, owner);
    assert.equal(scoped.status, 200);
    const scopedReport = await scoped.json();
    assert.deepEqual(scopedReport.flows, [{ currency: 'USD', contributions: null, withdrawals: null, dividends: '7.00' }]);
    assert.equal(scopedReport.end_date, '2026-11-04');
    assert.equal((await call('/investments/cash-activity?start_date=2026-12-01&end_date=2026-11-04', 'GET', null, owner)).status, 400);
  });

  await t.test('investment pages sort and filter the full portfolio before pagination', async t => {
    const [owner, base, archived, ghana] = Array.from({ length: 4 }, () => randomUUID());
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    t.after(() => pg.query('DELETE FROM users WHERE id = $1', [owner]));
    await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency, is_archived) VALUES
      ($2, $1, 'A Brokerage', 'investment', 'USD', false),
      ($3, $1, 'Z Archived Brokerage', 'investment', 'USD', true),
      ($4, $1, 'B Ghana Brokerage', 'investment', 'GHS', false)`, [owner, base, archived, ghana]);
    await pg.query(`INSERT INTO investments (user_id, name, type, quantity, purchase_price, current_price,
      purchase_date, valuation_date, currency, financial_account_id)
      SELECT $1, 'Ordinary ' || n, 'stock', 1, 10, 10, '2026-10-10', '2026-11-05', 'USD', $2
      FROM generate_series(1, 97) n`, [owner, base]);
    await pg.query(`INSERT INTO investments (user_id, name, type, quantity, purchase_price, current_price,
      purchase_date, valuation_date, currency, financial_account_id) VALUES
      ($1, 'Highest USD', 'etf', 1, 10, 500, '2026-01-01', '2026-11-05', 'USD', $2),
      ($1, 'Cedi holding', 'stock', 1, 10, 5, '2026-10-11', '2026-11-05', 'GHS', $3),
      ($1, 'Unpriced', 'stock', 1, 10, NULL, '2026-10-12', NULL, 'USD', NULL),
      ($1, 'Loss', 'stock', 1, 10, 0, '2026-10-13', '2026-11-05', 'USD', NULL)`, [owner, archived, ghana]);
    await pg.query(`UPDATE investments SET valuation_date = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date -
      CASE WHEN name = 'Highest USD' THEN 40 ELSE 0 END WHERE user_id=$1 AND current_price IS NOT NULL`, [owner]);
    const page = async (qs = '', userId = owner) => {
      const response = await call(`/investments/page?${qs}`, 'GET', null, userId);
      assert.equal(response.status, 200);
      return response.json();
    };
    const getSummary = async () => (await call('/investments/summary', 'GET', null, owner)).json();
    const summary = await getSummary();
    const legacy = await (await call('/investments', 'GET', null, owner)).json();
    assert.equal(legacy.length, 100);
    assert.ok(!legacy.some(holding => holding.name === 'Highest USD'));
    const first = await page('sort=market_value');
    assert.equal(first.total, 101);
    assert.equal(first.holdings.length, 25);
    assert.deepEqual(first.holdings.slice(0, 2).map(row => [row.name, row.market_value, row.purchase_date]),
      [['Cedi holding', '5.00', '2026-10-11'], ['Highest USD', '500.00', '2026-01-01']]);
    assert.ok(first.accounts.some(option => option.id === archived && option.is_archived));
    const cediOnly = await page('currency=GHS&limit=1&offset=50');
    assert.equal(cediOnly.total, 1);
    assert.equal(cediOnly.offset, 0);
    assert.deepEqual(cediOnly.holdings.map(row => row.name), ['Cedi holding']);
    assert.equal((await page('currency=GHS', other)).total, 0);
    assert.deepEqual((await page(`type=etf&account=${archived}`)).holdings.map(row => row.name), ['Highest USD']);
    assert.equal((await page(`type=stock&account=${archived}`)).total, 0);
    assert.equal((await page(`account=${archived}`, other)).total, 0);
    assert.ok(!(await page('', other)).accounts.some(option => option.id === archived));
    assert.deepEqual((await page('account=unlinked&sort=largest_loss')).holdings.map(row => row.name), ['Loss', 'Unpriced']);
    assert.deepEqual((await page('sort=largest_loss')).holdings.slice(0, 2).map(row => row.name), ['Cedi holding', 'Loss']);
    assert.deepEqual((await page('sort=gain_loss')).holdings.slice(0, 2).map(row => row.name), ['Cedi holding', 'Highest USD']);
    const review = await page('price_status=needs_review&sort=market_value&limit=1');
    assert.deepEqual([review.total, review.all_total, review.review_total, review.holdings[0].name], [2, 101, 2, 'Unpriced']);
    assert.equal((await page('price_status=needs_review&limit=1&offset=1')).holdings[0].name, 'Highest USD');
    assert.deepEqual((await page('sort=price_review')).holdings.slice(0, 2).map(row => row.name), ['Unpriced', 'Highest USD']);
    assert.equal((await page('price_status=needs_review&currency=GHS')).total, 0);
    assert.equal((await page('price_status=needs_review', other)).review_total, 0);
    const usdSummary = summary.find(row => row.currency === 'USD');
    assert.deepEqual([usdSummary.missing_valuations, usdSummary.stale_valuations, usdSummary.gain_loss, usdSummary.known_gain_loss], [1, 1, null, '480.00']);
    assert.equal((await call('/investments/page?sort=unknown')).status, 400);
    const ids = first.holdings.map(row => row.id);
    for (const offset of [25, 50, 75, 100]) {
      const next = await page(`sort=market_value&offset=${offset}`);
      assert.equal(next.offset, offset);
      ids.push(...next.holdings.map(row => row.id));
    }
    assert.equal(ids.length, 101);
    assert.equal(new Set(ids).size, 101);
    const last = await page('sort=market_value&offset=100');
    assert.equal(last.holdings[0].name, 'Unpriced');
    assert.deepEqual(await getSummary(), summary);
    assert.equal((await call(`/investments/${last.holdings[0].id}`, 'DELETE', null, owner)).status, 200);
    const afterDelete = await page('sort=market_value&offset=100');
    assert.deepEqual([afterDelete.total, afterDelete.offset, afterDelete.holdings.length], [100, 75, 25]);
  });

  const usdBroker = randomUUID();
  await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency) VALUES
    ($1, $2, 'U.S. brokerage', 'investment', 'USD')`, [usdBroker, user]);
  await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
    VALUES ($1, 5200, '2026-11-28'), ($1, 99999, '2026-12-01'), ($2, 300, '2026-11-28')`, [usdBroker, card]);
  assert.equal((await call(trackedPath, 'PUT', { financial_account_id: usdBroker })).status, 200);
  live = await readLive();
  const brokerage = report => report.lines.find(line => line.id === usdBroker);
  const trackedLine = report => report.lines.find(line => line.id === tracked.id);
  assert.deepEqual([brokerage(live).value, trackedLine(live).status, usd(live).liabilities], ['5200.00', 'included', '300.00']);
  assert.equal(live.lines.find(line => line.id === legacyHolding).status, 'included');
  assert.ok(!(await readLive(other)).lines.some(line => line.id === tracked.id || line.id === usdBroker));
  const sourcePath = `${livePath}/accounts/${usdBroker}`;
  assert.equal((await call(sourcePath, 'PATCH', { source: 'balance' })).status, 200);
  live = await readLive();
  assert.deepEqual([brokerage(live).value, trackedLine(live).status], ['5200.00', 'covered']);
  assert.equal(live.lines.find(line => line.id === legacyHolding).status, 'review');
  assert.equal((await call(sourcePath, 'PATCH', { source: 'holdings' }, other)).status, 404);
  assert.equal((await call(sourcePath, 'PATCH', { source: 'holdings' })).status, 200);
  assert.equal((await call(`${livePath}/holdings/${legacyHolding}`, 'PATCH', { standalone: false })).status, 200);
  live = await readLive();
  assert.deepEqual([brokerage(live).status, trackedLine(live).status], ['covered', 'included']);
  const holdingsOnly = usd(live).net;
  assert.equal((await call(sourcePath, 'PATCH', { source: 'cash_and_holdings' })).status, 200);
  live = await readLive();
  assert.equal(brokerage(live).source, 'brokerage_cash');
  assert.equal(Number(usd(live).net) - Number(holdingsOnly), 5200);
  assert.equal((await call(`/financial-accounts/${usdBroker}`, 'PATCH', { is_archived: true })).status, 200);
  assert.equal(trackedLine(await readLive()).status, 'archived');
  assert.equal((await call(`/financial-accounts/${usdBroker}`, 'PATCH', { is_archived: false })).status, 200);

  await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
    VALUES ($1, 0, '2026-11-28') ON CONFLICT DO NOTHING`, [cedi]);
  assert.equal((await call(`${livePath}/holdings/${savedHolding.id}`, 'PATCH', { standalone: false })).status, 200);
  const cediNet = async () => (await readLive()).currencies.find(total => total.currency === 'GHS').net;
  const priorCediNet = await cediNet();
  const priorUsdNet = usd(await readLive()).net;
  const policyInput = { name: 'Cash value policy', insurer_name: 'Example insurer', policy_type: 'life',
    status: 'active', currency: 'GHS', coverage_amount: '100000', premium_amount: '25', premium_frequency: 'monthly' };
  const createPolicy = await call('/insurance-policies', 'POST', {
    ...policyInput, cash_value: '1250.25', cash_value_as_of: '2026-10-25',
  });
  const policy = await createPolicy.json();
  assert.equal(createPolicy.status, 201, JSON.stringify(policy));
  const policyPath = `/insurance-policies/${policy.id}`;
  assert.equal(Number(await cediNet()) - Number(priorCediNet), 1250.25);
  assert.equal(usd(await readLive()).net, priorUsdNet);
  const insuranceLine = async (owner = user) => (await readLive(owner)).lines.find(line => line.id === policy.id);
  const line = await insuranceLine();
  assert.deepEqual([line.kind, line.source, line.value, line.value_date, line.stale],
    ['insurance', 'insurance_cash_value', '1250.25', '2026-10-25', true]);
  assert.equal(await insuranceLine(other), undefined);
  assert.equal((await call(policyPath, 'PUT', { ...policyInput, name: 'Renamed policy' })).status, 200);
  assert.equal((await insuranceLine()).value, '1250.25');
  assert.equal((await call(policyPath, 'PATCH', { is_archived: true })).status, 200);
  assert.equal(await cediNet(), priorCediNet);
  assert.equal((await call(policyPath, 'PATCH', { is_archived: false })).status, 200);
  assert.equal((await call(policyPath, 'PUT', { ...policyInput, status: 'cancelled' })).status, 200);
  assert.equal(await insuranceLine(), undefined);
  assert.equal((await call(policyPath, 'PUT', { ...policyInput, cash_value: '500', cash_value_as_of: '2026-11-28' })).status, 200);
  assert.equal(Number(await cediNet()) - Number(priorCediNet), 500);
  const snapshot = await call(`${livePath}/snapshots`, 'POST');
  const savedReport = await snapshot.json();
  assert.equal(snapshot.status, 201, JSON.stringify(savedReport));
  assert.equal((await call(`${livePath}/snapshots`, 'POST')).status, 409);
  assert.equal((await call(sourcePath, 'PATCH', { source: 'holdings' })).status, 200);
  assert.equal((await call(policyPath, 'PUT', { ...policyInput, cash_value: null, cash_value_as_of: null })).status, 200);
  assert.equal(await cediNet(), priorCediNet);
  assert.equal(savedReport.report.lines.find(item => item.id === policy.id).value, '500.00');
  assert.notEqual(usd((await readLive())).net, usd(savedReport.report).net);
  assert.deepEqual(await (await call(`${livePath}/snapshots`)).json(), [savedReport]);
  assert.deepEqual(await (await call(`${livePath}/snapshots`, 'GET', null, other)).json(), []);
  assert.equal((await (await call('/net-worth/latest')).json()).net_worth, '723.00');

  const confirmImport = (csv, selectedLines, accountId = cedi, owner = user) => {
    const form = new FormData();
    form.set('account_id', accountId);
    form.set('mapping', JSON.stringify(split));
    form.set('selected_lines', JSON.stringify(selectedLines));
    form.set('file', new Blob([csv], { type: 'text/csv' }), 'statement.csv');
    return fetch(previewPath.replace('account-preview', 'account-import'), {
      method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: owner })}` }, body: form,
    });
  };
  const selectionCsv = 'Date,Memo,Debit,Credit,Group\n05/11/2026,Book,5,,\n05/11/2026,Book,5,,\n05/11/2026,Leave out,,7,\nbad,Reject,,8,';
  const candidatePreview = await (await preview(cedi, selectionCsv, split)).json();
  assert.deepEqual(candidatePreview.rows.map(row => row.similar), [true, true, false, false]);
  assert.equal((await confirmImport(selectionCsv, [2, 5])).status, 400);
  assert.equal((await confirmImport(selectionCsv, [2], cedi, other)).status, 404);
  assert.equal((await confirmImport(selectionCsv, [2], savings)).status, 404);
  const balanceBeforeImport = (await pg.query('SELECT count(*)::int AS count FROM financial_account_balances')).rows[0].count;
  const attempts = await Promise.all([confirmImport(selectionCsv, [2, 3]), confirmImport(selectionCsv, [2, 3])]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [201, 409]);
  const batch = await attempts.find(result => result.status === 201).json();
  assert.deepEqual([batch.imported, batch.skipped, batch.rejected, batch.total], [2, 1, 1, 4]);
  assert.deepEqual(batch.rows.map(row => [row.line, row.status]), [[2, 'imported'], [3, 'imported'], [4, 'skipped'], [5, 'rejected']]);
  const importedRows = await pg.query(`SELECT financial_account_id, currency, type, amount, category, statement_row_line
    FROM transactions WHERE statement_import_batch_id=$1 ORDER BY statement_row_line`, [batch.id]);
  assert.deepEqual(importedRows.rows.map(row => Object.values(row)), [
    [cedi, 'GHS', 'expense', '5.00', 'Uncategorized', 2],
    [cedi, 'GHS', 'expense', '5.00', 'Uncategorized', 3],
  ]);
  assert.equal((await pg.query('SELECT count(*)::int AS count FROM financial_account_balances')).rows[0].count, balanceBeforeImport);
  assert.deepEqual(await (await call(`/transactions-import/batches/${batch.id}`)).json(), batch);
  assert.equal((await call(`/transactions-import/batches/${batch.id}`, 'GET', null, other)).status, 404);
  assert.equal((await (await preview(cedi, selectionCsv, split)).json()).existingBatchId, batch.id);
  const similarFile = 'Date,Memo,Debit,Credit,Group\n05/11/2026,Book,5,,';
  assert.equal((await (await preview(cedi, similarFile, split)).json()).rows[0].similar, true);

  await pg.query(`ALTER TABLE transactions ADD CHECK (description IS DISTINCT FROM 'Reject test insert')`);
  const failedFile = 'Date,Memo,Debit,Credit,Group\n05/11/2026,Rollback proof,5,,\n05/11/2026,Reject test insert,6,,';
  assert.equal((await confirmImport(failedFile, [2, 3])).status, 500);
  assert.equal((await pg.query(`SELECT count(*)::int AS count FROM transactions WHERE description='Rollback proof'`)).rows[0].count, 0);
  assert.equal((await (await preview(cedi, failedFile, split)).json()).existingBatchId, null);

  const pdfRequest = (file, mapping, selectedLines, accountId = cedi, fuzzy = false, overrides) => {
    const form = new FormData();
    form.set('account_id', accountId);
    form.set('file', new Blob([file], { type: 'application/pdf' }), 'statement.pdf');
    if (mapping) form.set('mapping', JSON.stringify(mapping));
    if (selectedLines) form.set('selected_lines', JSON.stringify(selectedLines));
    if (overrides) form.set('category_overrides', JSON.stringify(overrides));
    if (fuzzy) form.set('fuzzy', 'true');
    return fetch(selectedLines ? previewPath.replace('account-preview', 'account-import') : previewPath, {
      method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: user })}` }, body: form,
    });
  };
  const header = [[48, 'Date'], [145, 'Description'], [335, 'Debit'], [410, 'Credit'], [510, 'Balance']];
  const pdf = textPdf([
    [[[48, 'Bank statement']], header, [[145, 'Opening balance'], [510, '100.00']],
      [[48, '05/11/2026'], [145, 'Book'], [335, '5.00'], [510, '95.00']], [[48, 'Page 1 of 2']]],
    [header, [[48, '06/11/2026'], [145, 'PDF payroll'], [403, '1,200.25'], [510, '1,295.25']],
      [[48, '07/11/2026'], [145, 'Unexpected column'], [465, '9.00']],
      [[48, '08/11/2026'], [145, 'Wrapped'], [335, '9.00']], [[145, 'continued details']],
      [[145, 'Closing balance'], [510, '1,295.25']]],
  ]);
  const dateOptions = { dateFormat: 'DD/MM/YYYY' };
  const pdfHeader = await pdfRequest(pdf);
  assert.equal(pdfHeader.status, 200);
  assert.equal((await pdfHeader.json()).format, 'pdf');
  const pdfPreview = await pdfRequest(pdf, dateOptions);
  const pdfRows = await pdfPreview.json();
  assert.equal(pdfPreview.status, 200, JSON.stringify(pdfRows));
  assert.deepEqual([pdfRows.total, pdfRows.valid, pdfRows.rejected], [5, 2, 3]);
  assert.deepEqual(pdfRows.rows.slice(0, 2).map(row => [row.page, row.transaction.type, row.transaction.amount, row.similar]),
    [[1, 'expense', '5.00', true], [2, 'income', '1200.25', false]]);
  assert.match(pdfRows.rows[2].issues.join(' '), /match all values/);
  assert.match(pdfRows.rows[3].issues.join(' '), /continue on another line/);
  assert.equal((await pg.query("SELECT count(*)::int AS count FROM transactions WHERE description='PDF payroll'")).rows[0].count, 0);
  assert.equal((await pdfRequest(pdf, dateOptions, [3, 4])).status, 400);
  const pdfImport = await pdfRequest(pdf, dateOptions, [3]);
  const pdfReport = await pdfImport.json();
  assert.equal(pdfImport.status, 201, JSON.stringify(pdfReport));
  assert.deepEqual(pdfReport.rows.slice(0, 3).map(row => [row.page, row.status]), [[1, 'skipped'], [2, 'imported'], [2, 'rejected']]);
  assert.deepEqual(await (await call(`/transactions-import/batches/${pdfReport.id}`)).json(), pdfReport);
  assert.equal((await pdfRequest(pdf, dateOptions, [3])).status, 409);
  assert.equal((await (await pdfRequest(pdf, dateOptions)).json()).existingBatchId, pdfReport.id);
  assert.equal((await (await preview(cedi, 'Date,Memo,Debit,Credit,Group\n06/11/2026,PDF payroll,,"1,200.25",', split)).json()).rows[0].similar, true);
  const nearCsv = 'Date,Memo,Debit,Credit,Group\n' +
    '06/11/2026,pdf payroll deposit,,"1,200.25",\n06/11/2026,pdf payroll 567,,"1,200.25",\n' +
    '06/11/2026,pdf payroll deposit,,"1,200.26",\n08/11/2026,pdf payroll deposit,,"1,200.25",\n' +
    '06/11/2026,pdf payroll deposit,"1,200.25",,\n' +
    '10/11/2026,Street Corner Market,3,,\n10/11/2026,Street Corner Markat,3,,';
  const exactOnly = await (await preview(cedi, nearCsv, split)).json();
  assert.ok(exactOnly.rows.every(row => !row.similar));
  const fuzzyResponse = await preview(cedi, nearCsv, split, user, true);
  const fuzzyRows = await fuzzyResponse.json();
  assert.equal(fuzzyResponse.status, 200, JSON.stringify(fuzzyRows));
  assert.deepEqual(fuzzyRows.rows.map(row => row.similar), [true, false, false, false, false, true, true]);
  assert.equal(fuzzyRows.rows[0].similarDescription, true);
  const savedCandidate = fuzzyRows.rows[0].savedMatch;
  assert.ok(savedCandidate.id);
  assert.equal(savedCandidate.date, '2026-11-06');
  assert.equal(savedCandidate.amount, '1200.25');
  assert.equal(savedCandidate.description, 'PDF payroll');
  assert.equal(fuzzyRows.rows[5].savedMatch, undefined, 'In-file similarity is not a saved transaction');
  assert.equal((await (await preview(checking, nearCsv, split, user, true)).json()).rows[0].similar, false);
  assert.equal((await pg.query('SELECT count(*)::int AS count FROM financial_account_balances')).rows[0].count, balanceBeforeImport);
  for (const [file, message] of [
    [textPdf([[]]), /selectable text/],
    [textPdf([[[[48, 'Unsupported layout']]]]), /supported .* table/],
    [Buffer.from('not a PDF'), /not a PDF/],
  ]) {
    const response = await pdfRequest(file);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, message);
  }

  const sectionEntry = (effective, posted, description, amount) =>
    [[48, effective], [126, posted], [214, description], [490, amount]];
  const sectioned = textPdf([
    [[[48, 'Statement Period: Dec 30, 2025 - Jan 31, 2026']],
      [[48, 'Beginning Balance ...... $700.00']], [[48, 'ACCOUNT ACTIVITY']], [[48, 'Deposits and Credits']],
      [[48, 'Eff. Date'], [126, 'Syst. Date'], [214, 'Description'], [490, 'Amount']],
      sectionEntry('Dec 31', 'Jan 01', 'Early Pay EDIPAYMENT ACH from Example Employer', '$ 100.25'), [[48, 'TOTAL DEPOSITS AND CREDITS'], [490, '$ 100.25']],
      [[48, 'Electronic Withdrawals']], sectionEntry('Jan 01', 'Jan 02', 'Transfer To Savings', '15.00'),
      [[48, 'Continued on Page 2']]],
    [[[48, 'ACCOUNT ACTIVITY (continued)']], sectionEntry('Jan 02', 'Jan 02', 'Utility bill', '80.01'),
      sectionEntry('Jan 03', 'Feb 11', 'Outside the statement', '2.00'), [[48, 'TOTAL ELECTRONIC WITHDRAWALS'], [490, '$97.01']]],
  ]);
  const sectionedHeader = await pdfRequest(sectioned, undefined, undefined, checking);
  assert.equal(sectionedHeader.status, 200);
  assert.equal((await sectionedHeader.json()).pdfLayout, 'sectioned-bank-activity');
  assert.equal((await pdfRequest(sectioned)).status, 400);
  const sectionedPreview = await pdfRequest(sectioned, {}, undefined, checking);
  const sectionedRows = await sectionedPreview.json();
  assert.equal(sectionedPreview.status, 200, JSON.stringify(sectionedRows));
  assert.deepEqual(sectionedRows.rows.map(row => [row.page, row.transaction?.date, row.transaction?.type, row.transaction?.amount]), [
    [1, '2026-01-01', 'income', '100.25'], [1, '2026-01-02', 'expense', '15.00'],
    [2, '2026-01-02', 'expense', '80.01'], [2, undefined, undefined, undefined],
  ]);
  assert.match(sectionedRows.rows[1].warning, /Possible transfer/);
  assert.deepEqual(sectionedRows.rows.slice(0, 3).map(row => row.transaction.category), ['Salary', null, 'Utilities']);
  assert.match(sectionedRows.rows[3].issues[0], /posted date/);
  const missingPeriod = textPdf([[[[48, 'Deposits and Credits']],
    [[48, 'Eff. Date'], [126, 'Syst. Date'], [214, 'Description'], [490, 'Amount']], sectionEntry('Jan 01', 'Jan 01', 'Missing year', '2.00')]]);
  const missingPeriodResponse = await pdfRequest(missingPeriod, undefined, undefined, checking);
  assert.equal(missingPeriodResponse.status, 400);
  assert.match((await missingPeriodResponse.json()).error, /statement period/);

  const cardFixture = cardHeading => textPdf([[[[48, 'Jan 01, 2026 - Jan 31, 2026']], [[48, 'Payments, Credits and Adjustments']],
    cardHeading, sectionEntry('Jan 01', 'Jan 02', 'Online payment', '-$ 50.00'),
    [[48, 'Transactions']], cardHeading, sectionEntry('Jan 05', 'Jan 06', 'Groceries', '$ 20.25'),
    [[48, 'Total Transactions'], [490, '$ 20.25']]]]);
  const cardStatement = cardFixture([[48, 'Trans Date'], [126, 'Post Date'], [214, 'Description'], [490, 'Amount']]);
  const cardLayout = await pdfRequest(cardStatement, {}, undefined, card);
  const cardRows = await cardLayout.json();
  assert.equal(cardLayout.status, 200, JSON.stringify(cardRows));
  assert.deepEqual(cardRows.rows.map(row => row.transaction?.type), [undefined, 'expense']);
  assert.equal(cardRows.rows[1].transaction.category, 'Groceries');
  assert.match(cardRows.rows[0].issues[0], /not income/);
  const merchantStatement = textPdf([[[[48, 'Jan 01, 2026 - Jan 31, 2026']], [[48, 'Transactions']],
    [[48, 'Trans Date'], [126, 'Post Date'], [214, 'Description'], [490, 'Amount']],
    ...["POS PURCHASE TRADER JOE'S #123", 'DD: Unknown processor', 'TST* CHIPOTLE', 'AMZN MKTP US',
      'NETFLIX.COM', 'KROGER FUEL #42', 'COSTCO WHOLESALE', 'TRANSFER TO SAVINGS', 'ACH Withdrawal AFFIRM.COM PAYME']
      .map(merchant => sectionEntry('Jan 05', 'Jan 06', merchant, '$ 20.25'))]]);
  const merchantPreview = await pdfRequest(merchantStatement, {}, undefined, card);
  const merchantRows = await merchantPreview.json();
  assert.equal(merchantPreview.status, 200, JSON.stringify(merchantRows));
  assert.deepEqual(merchantRows.rows.map(row => row.transaction?.category),
    ['Groceries', null, 'Dining Out', 'Shopping', 'Entertainment', 'Gas & Fuel', null, null, null]);
  assert.ok(merchantRows.rows.slice(-2).every(row => /Possible transfer or repayment/.test(row.warning)));
  const alternateCard = cardFixture([[48, 'Trans Date'], [126, 'Posted Date'], [214, 'Transaction Details'], [490, 'Amount']]);
  const alternateResponse = await pdfRequest(alternateCard, {}, undefined, card, true);
  assert.equal(alternateResponse.status, 200);
  assert.deepEqual((await alternateResponse.json()).rows.map(row => row.transaction?.date), [undefined, '2026-01-06']);

  const balanceStatement = textPdf([[[[54, 'Activity'], [374, 'Date'], [457, 'Amount'], [531, 'Balance']],
    [[54, 'Opening Balance'], [361, '01/01/2026'], [521, '$1,000.00']],
    [[54, 'Monthly Interest Paid'], [361, '01/31/2026'], [460, '$2.00'], [521, '$1,002.00']],
    [[54, 'ATM withdrawal'], [361, '02/04/2026'], [450, '-$25.00'], [521, '$977.00']],
    [[54, 'Closing Balance'], [361, '02/28/2026'], [521, '$977.00']]]]);
  const balancePreview = await pdfRequest(balanceStatement, {}, undefined, checking);
  const balanceRows = await balancePreview.json();
  assert.equal(balancePreview.status, 200, JSON.stringify(balanceRows));
  assert.deepEqual(balanceRows.rows.map(row => [row.transaction?.type, row.transaction?.amount]), [['income', '2.00'], ['expense', '25.00']]);
  assert.equal(balanceRows.rows[0].transaction.category, 'Interest');

  const savingsLedger = [
    [[48, 'Account Activity']],
    [[48, 'Date'], [145, 'Description'], [435, 'Amount'], [520, 'Balance']],
    [[48, '11/01/2026'], [145, 'Opening Balance'], [520, '$250.00']],
    [[48, '11/06/2026'], [145, 'ACH Online transfer to bank'], [435, '- $25.00'], [520, '$225.00']],
    [[48, '11/29/2026'], [145, 'Daily Cash Deposit'], [435, '$0.50'], [520, '$225.50']],
    [[48, '11/30/2026'], [145, 'Unreconciled row'], [435, '- $2.00'], [520, '$224.50']],
    [[48, '11/30/2026'], [145, 'Interest Paid'], [435, '$1.00'], [520, '$225.50']],
    [[48, 'Closing Balance'], [520, '$225.50']],
    [[48, 'Interest Paid this Period'], [520, '$1.00']],
  ];
  const savingsPreview = await pdfRequest(textPdf([savingsLedger, [[[48, 'Page 2 of 2']]]]), {}, undefined, checking);
  const savingsRows = await savingsPreview.json();
  assert.equal(savingsPreview.status, 200, JSON.stringify(savingsRows));
  assert.deepEqual(savingsRows.rows.map(row => [row.transaction?.type, row.transaction?.amount, row.transaction?.date]), [
    ['expense', '25.00', '2026-11-06'], ['income', '0.50', '2026-11-29'],
    [undefined, undefined, undefined], ['income', '1.00', '2026-11-30'],
  ]);
  assert.match(savingsRows.rows[0].warning, /Possible transfer/);
  assert.match(savingsRows.rows[2].issues[0], /running balance/);
  assert.equal((await pdfRequest(textPdf([savingsLedger, savingsLedger]), {}, undefined, checking)).status, 400);
  const continuation = await pdfRequest(textPdf([savingsLedger.slice(0, 5), savingsLedger.slice(5)]), {}, undefined, checking);
  assert.equal(continuation.status, 200);
  assert.equal((await continuation.json()).rows.at(-1).transaction.amount, '1.00');
  const incompleteSavings = await pdfRequest(textPdf([savingsLedger.filter((_, i) => i !== 6)]), {}, undefined, checking);
  assert.equal(incompleteSavings.status, 400);
  assert.match((await incompleteSavings.json()).error, /closing balance does not reconcile/i);

  const fuzzyHeaderPdf = textPdf([[[[48, 'Date'], [145, 'Descripton'], [335, 'Debit'], [410, 'Credit']],
    [[48, '2026-01-08'], [145, 'Fuzzy header test'], [335, '8.00']]]]);
  assert.equal((await pdfRequest(fuzzyHeaderPdf)).status, 400);
  const fuzzyHeaderResponse = await pdfRequest(fuzzyHeaderPdf, { dateFormat: 'YYYY-MM-DD' }, undefined, cedi, true);
  assert.equal(fuzzyHeaderResponse.status, 200);
  assert.equal((await fuzzyHeaderResponse.json()).rows[0].transaction.type, 'expense');
  const unsafeHeaderPdf = textPdf([[[[48, 'Date'], [145, 'Descripton'], [335, 'Credit'], [410, 'Debit']],
    [[48, '2026-01-08'], [145, 'Unverified column ordering'], [335, '8.00']]]]);
  assert.equal((await pdfRequest(unsafeHeaderPdf, undefined, undefined, cedi, true)).status, 400);
  const portfolioPdf = textPdf([[[[48, 'INVESTMENT REPORT']], [[48, 'Portfolio Summary']], header,
    [[48, '05/11/2026'], [145, 'Not a verified cash transaction'], [335, '5.00']]]]);
  const portfolioResponse = await pdfRequest(portfolioPdf, undefined, undefined, cedi, true);
  assert.equal(portfolioResponse.status, 400);
  assert.match((await portfolioResponse.json()).error, /combined investment report/);

  const fidelityLane = [[32, 'Date'], [68, 'Reference'], [140, 'Transaction Description'], [303, 'Transaction Total']];
  const fidelityHeader = [...fidelityLane, ...fidelityLane.map(([x, label]) => [x + 360, label])];
  const fidelityPage = [
    [[600, 'INVESTMENT REPORT']], [[600, 'July 1 - July 31, 2026']],
    [[32, 'Activity (continued)'], [600, 'Account AAA-123456']],
    [[32, 'Other Activity']], fidelityHeader,
    [[32, '7/1'], [140, 'Trade settlement'], [350, '30.00']],
    [[32, 'Deposits']], fidelityHeader,
    [[32, '7/2'], [140, 'Deposit received'], [350, '$15.00'], [392, '7/18'], [500, 'Wire transfer from bank'], [705, '300.00']],
    [[32, '7/16'], [140, 'Deposit received'], [338, '1,500.00'], [392, 'Total Deposits & EFT In'], [700, '$1,815.00']],
    [[32, 'Withdrawals']], fidelityHeader,
    [[32, '7/3'], [140, 'Cash withdrawal'], [345, '-$25.00'], [392, '7/29'], [500, 'Debit American Express'], [700, '-210.00']],
    [[32, '8/1'], [140, 'Out of period'], [345, '-$25.00'], [392, '7/30'], [500, 'Wrong sign'], [705, '50.00']],
    [[32, '7/xx'], [140, 'Malformed date'], [345, '-$25.00']],
    [[32, 'Total Withdrawals & EFT Out'], [345, '-$235.00']],
    [[32, 'Securities Bought & Sold']], fidelityHeader,
    [[32, '7/30'], [140, 'Trade settlement'], [350, '30.00']],
  ];
  const fidelityPdf = textPdf([fidelityPage], 792);
  const fidelitySetup = await pdfRequest(fidelityPdf, undefined, undefined, checking);
  const fidelityMetadata = await fidelitySetup.json();
  assert.equal(fidelitySetup.status, 200, JSON.stringify(fidelityMetadata));
  assert.equal(fidelityMetadata.pdfLayout, 'fidelity-cash-activity');
  assert.equal((await pdfRequest(fidelityPdf)).status, 400);
  const fidelityPreview = await pdfRequest(fidelityPdf, {}, undefined, checking, true);
  const fidelityRows = await fidelityPreview.json();
  assert.equal(fidelityPreview.status, 200, JSON.stringify(fidelityRows));
  assert.deepEqual([fidelityRows.total, fidelityRows.valid, fidelityRows.rejected], [8, 5, 3], JSON.stringify(fidelityRows.rows));
  assert.deepEqual(fidelityRows.rows.slice(0, 5).map(({ transaction }) =>
    [transaction.date, transaction.type, transaction.amount]), [
    ['2026-07-02', 'income', '15.00'], ['2026-07-18', 'income', '300.00'],
    ['2026-07-16', 'income', '1500.00'], ['2026-07-03', 'expense', '25.00'],
    ['2026-07-29', 'expense', '210.00'],
  ]);
  for (const i of [1, 4]) assert.match(fidelityRows.rows[i].warning, /transfer or repayment/);
  assert.equal((await pdfRequest(fidelityPdf, {}, [fidelityRows.rows[5].line], checking, true)).status, 400);
  const anotherAccount = [...fidelityPage];
  anotherAccount[2] = [[32, 'Activity (continued)'], [600, 'Account BBB-987654']];
  const ambiguousFidelity = await pdfRequest(textPdf([fidelityPage, anotherAccount], 792), {}, undefined, checking);
  assert.equal(ambiguousFidelity.status, 400);
  assert.match((await ambiguousFidelity.json()).error, /multiple accounts/);

  await t.test('Combined routing preserves source rows and payroll stays out of the transaction ledger', async () => {
    const [first, second, shared, foreign] = Array.from({ length: 4 }, () => randomUUID());
    await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency, account_suffix)
      VALUES ($1,$5,'Combined first','checking','USD','3456'), ($2,$5,'Combined second','savings','USD','7654'),
      ($3,$5,'Shared suffix','checking','USD','9999'), ($4,$6,'Different owner','checking','USD','3456'),
      (gen_random_uuid(),$5,'Other shared suffix','checking','USD','9999')`, [first, second, shared, foreign, user, other]);
    const csv = Buffer.from('Account Number,Date,Description,Amount\nXXXX3456,2026-03-16,March sample,15.00\n7654,2026-04-04,April sample,-5.00\n9999,2026-04-07,Not routable,2.00\n');
    const map = { date: 1, description: 2, amount: 3, mode: 'signed', negative: 'expense', dateFormat: 'YYYY-MM-DD' };
    const upload = (path, file, name, fields = {}, owner = user) => {
      const body = new FormData();
      body.append('file', new Blob([file]), name);
      for (const [key, value] of Object.entries(fields)) body.append(key, value);
      return fetch(`http://127.0.0.1:${server.address().port}/api/transactions-import/${path}`, {
        method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: owner })}` }, body,
      });
    };
    const discover = await upload('account-preview', csv, 'combined.csv', { combined: 'true' });
    assert.equal(discover.status, 200);
    const matched = await discover.json();
    assert.deepEqual(new Set(matched.matches.map(match => match.id)), new Set([first, second]));
    assert.deepEqual(matched.unmatched.map(row => [row.line, row.reason]), [[4, 'More than one active account has this ending.']]);
    const fields = { account_id: second, combined: 'true', mapping: JSON.stringify(map) };
    const accountPreview = await upload('account-preview', csv, 'combined.csv', fields);
    assert.equal(accountPreview.status, 200);
    assert.deepEqual((await accountPreview.json()).rows.map(row => [row.line, row.transaction.date]), [[3, '2026-04-04']]);
    assert.equal((await upload('account-import', csv, 'combined.csv', { ...fields, selected_lines: '[2]' })).status, 400);
    const imported = await upload('account-import', csv, 'combined.csv', { ...fields, selected_lines: '[3]' });
    assert.equal(imported.status, 201);
    const batch = await imported.json();
    assert.equal(batch.account.id, second);
    assert.equal((await call(`/transactions-import/batches/${batch.id}/undo`, 'POST')).status, 200);
    await pg.query('DELETE FROM statement_import_batches WHERE id=$1', [batch.id]);

    const longPdf = textPdf([...Array.from({ length: 24 }, () => [[[48, 'Portfolio Summary']]]), fidelityPage, anotherAccount], 792);
    const singlePdf = await upload('account-preview', longPdf, 'combined.pdf', { account_id: second });
    assert.equal(singlePdf.status, 400);
    assert.match((await singlePdf.json()).error, /25 PDF pages.*Combined statement/);
    const combinedPdf = await upload('account-preview', longPdf, 'combined.pdf', { combined: 'true' });
    assert.equal(combinedPdf.status, 200);
    assert.deepEqual(new Set((await combinedPdf.json()).matches.map(match => match.id)), new Set([first, second]));
    const pdfPreview = await upload('account-preview', longPdf, 'combined.pdf', { ...fields, mapping: '{}' });
    assert.equal(pdfPreview.status, 200);
    const pdfRows = (await pdfPreview.json()).rows;
    assert.ok(pdfRows.every(row => row.page === 26));
    const pdfImport = await upload('account-import', longPdf, 'combined.pdf', {
      ...fields, mapping: '{}', selected_lines: JSON.stringify([pdfRows.find(row => row.transaction).line]),
    });
    assert.equal(pdfImport.status, 201);
    const pdfBatch = await pdfImport.json();
    assert.equal(pdfBatch.account.id, second);
    assert.equal((await call(`/transactions-import/batches/${pdfBatch.id}/undo`, 'POST')).status, 200);
    await pg.query('DELETE FROM statement_import_batches WHERE id=$1', [pdfBatch.id]);

    const mixedLayout = await upload('account-preview', textPdf([fidelityPage, savingsLedger], 792), 'mixed.pdf', { account_id: second });
    assert.equal(mixedLayout.status, 400);
    assert.match((await mixedLayout.json()).error, /different transaction table layouts/);

    const investing = textPdf([[
      [[24, 'Clearing by DriveWealth']],
      [[24, 'ACTIVITY']],
      [[24, 'Trade Date Settle Date'], [130, 'Currency Activity Type Symbol / Description'], [480, 'Quantity'], [545, 'Price'], [590, 'Amount']],
      [[24, '04/04/2026'], [95, '04/04/2026'], [160, 'USD'], [200, 'CDEP'], [245, 'Cash Disbursement - Wallet (USD) [ONEF]'], [590, '25.00']],
      [[24, '04/04/2026'], [95, '04/06/2026'], [160, 'USD'], [200, 'BUY'], [245, 'ABC - Example shares'], [480, '1'], [545, '25.00'], [587, '(25.00)']],
      [[24, 'SWEEP ACTIVITY']],
    ]], 680);
    const investingFields = { account_id: second, mapping: '{}' };
    const investingResponse = await upload('account-preview', investing, 'investing.pdf', investingFields);
    assert.equal(investingResponse.status, 200);
    const investmentRows = await investingResponse.json();
    assert.equal(investmentRows.valid, 0);
    assert.deepEqual(investmentRows.rows.map(row => [row.previewActivity.code, row.previewActivity.amount]), [['CDEP', '25.00'], ['BUY', '-25.00']]);
    assert.equal((await upload('account-import', investing, 'investing.pdf', {
      ...investingFields, selected_lines: '[2]',
    })).status, 400);

    const bankActivity = textPdf([[
      [[40, 'Apr 01, 2026 - Apr 30, 2026']],
      [[40, 'Primary Checking'], [501, 'x3456']],
      [[40, 'Date'], [110, 'Description'], [320, 'Transaction Type'], [500, 'Amount']],
      [[505, '+$50.00']],
      [[40, 'Apr 4'], [110, 'Employer payroll'], [320, 'ACH']],
      [[505, '-$10.00']],
      [[40, 'Apr 5'], [110, 'Pay Autosave'], [320, 'Pay Autosave']],
      [[40, 'One Finance, Inc.']],
    ]]);
    const bankResponse = await upload('account-preview', bankActivity, 'bank.pdf', { ...fields, account_id: first, mapping: '{}' });
    assert.equal(bankResponse.status, 200);
    const bankRows = await bankResponse.json();
    assert.equal(bankRows.rows[0].transaction.amount, '50.00');
    assert.equal(bankRows.rows[1].previewActivity.amount, '-10.00');
    const bankBatchResponse = await upload('account-import', bankActivity, 'bank.pdf', {
      ...fields, account_id: first, mapping: '{}', selected_lines: JSON.stringify([bankRows.rows[0].line]),
    });
    assert.equal(bankBatchResponse.status, 201);
    const bankBatch = await bankBatchResponse.json();
    assert.deepEqual([bankBatch.imported, bankBatch.skipped, bankBatch.rejected], [1, 1, 0]);
    assert.equal((await call(`/transactions-import/batches/${bankBatch.id}/undo`, 'POST')).status, 200);
    await pg.query('DELETE FROM statement_import_batches WHERE id=$1', [bankBatch.id]);

    const payroll = textPdf([[
      [[350, 'Advice Date:'], [460, '04/04/2026']],
      [[40, 'Earnings'], [190, 'This Period'], [250, 'Year-to-Date']],
      [[40, 'Base Salary'], [190, '100.00'], [250, '800.00']],
      [[40, 'Bonus'], [250, '100.00']],
      [[40, 'Total Earnings'], [190, '100.00'], [250, '800.00'], [350, 'Net Pay'], [435, '75.00'], [500, '600.00']],
      [[40, 'Taxes']],
      [[40, 'Federal Income Tax'], [190, '25.00-'], [250, '200.00-']],
      [[40, 'Total Taxes'], [190, '25.00-'], [250, '200.00-'], [350, 'Net Pay Distribution']],
      [[40, 'Benefits']],
      [[40, '*HSA EE Contribution'], [190, '5.00-'], [250, '15.00-']],
      [[40, '401(k)'], [190, '10.00-'], [250, '20.00-']],
      [[40, 'Total Benefits'], [190, '15.00-'], [250, '35.00-']],
      [[350, 'XXXX3456'], [435, '50.00'], [500, 'Checking']],
      [[350, 'XXXX7654'], [435, '25.00'], [500, 'Savings']],
      [[350, 'Net Pay'], [455, 'This Period'], [535, 'Year-to-Date']],
      [[350, 'Other Benefits and Information']],
      [[350, 'HSA ER Lump Sum'], [455, '3.00'], [535, '9.00']],
      [[350, '401KEmployerMatch'], [535, '20.00']],
      [[350, 'Imputed Life Ins'], [455, '4.00'], [535, '12.00']],
    ]]);
    const payPreview = await upload('paystubs/preview', payroll, 'sample.pdf');
    assert.equal(payPreview.status, 200);
    assert.deepEqual(await payPreview.json(), {
      pay_date: '2026-04-04', gross: '100.00', taxes: '25.00', net: '75.00', deductions: [{ label: 'Benefits', amount: '15.00' }],
      deposits: [{ suffix: '3456', amount: '50.00' }, { suffix: '7654', amount: '25.00' }],
      deposit_accounts: [
        { account_match_count: 1, matched_account: 'Combined first' },
        { account_match_count: 1, matched_account: 'Combined second' },
      ],
      items: [
        { kind: 'earnings', label: 'Base Salary', amount: '100.00' },
        { kind: 'tax', label: 'Federal Income Tax', amount: '-25.00' },
        { kind: 'employee_contribution', label: 'HSA EE Contribution', amount: '-5.00' },
        { kind: 'employee_contribution', label: '401(k)', amount: '-10.00' },
        { kind: 'employer_contribution', label: 'HSA ER Lump Sum', amount: '3.00' },
      ],
      ytd: {
        gross: '800.00', taxes: '200.00', net: '600.00', deductions: [{ label: 'Benefits', amount: '35.00' }],
        items: [
          { kind: 'earnings', label: 'Base Salary', amount: '800.00' },
          { kind: 'earnings', label: 'Bonus', amount: '100.00' },
          { kind: 'tax', label: 'Federal Income Tax', amount: '-200.00' },
          { kind: 'employee_contribution', label: 'HSA EE Contribution', amount: '-15.00' },
          { kind: 'employee_contribution', label: '401(k)', amount: '-20.00' },
          { kind: 'employer_contribution', label: 'HSA ER Lump Sum', amount: '9.00' },
          { kind: 'employer_contribution', label: '401KEmployerMatch', amount: '20.00' },
        ],
      },
    });
    const [salaryId, wrongOwner, secondSalary, ambiguousSalary] = Array.from({ length: 4 }, () => randomUUID());
    await pg.query(`INSERT INTO transactions (id, user_id, type, amount, category, transaction_date, currency, financial_account_id)
      VALUES ($1, $5, 'income', 50, 'Salary', '2026-04-04', 'USD', $7),
        ($2, $6, 'income', 50, 'Salary', '2026-04-04', 'USD', $8),
        ($3, $5, 'income', 25, 'Salary', '2026-04-07', 'USD', $9),
        ($4, $5, 'income', 25, 'Salary', '2026-04-03', 'USD', $9)`,
    [salaryId, wrongOwner, secondSalary, ambiguousSalary, user, other, first, foreign, second]);
    const ledgerSize = async () => (await pg.query('SELECT count(*) FROM transactions WHERE user_id=$1', [user])).rows[0].count;
    const before = await ledgerSize();
    const savedPaystub = await upload('paystubs/import', payroll, 'sample.pdf');
    assert.equal(savedPaystub.status, 201);
    const savedPayroll = await savedPaystub.json();
    const { id: paystubId } = savedPayroll;
    assert.equal(savedPayroll.auto_linked_deposits, 1);
    const unchanged = await upload('paystubs/import', payroll, 'renamed.pdf');
    assert.equal(unchanged.status, 200);
    assert.deepEqual(await unchanged.json(), { ...savedPayroll, auto_linked_deposits: 0 });
    assert.equal(await ledgerSize(), before);
    const historyPath = '/transactions-import/paystubs';
    assert.equal((await (await call(historyPath)).json()).length, 1);
    assert.equal((await (await call(`${historyPath}?year=2026`)).json()).length, 1);
    assert.deepEqual(await (await call(`${historyPath}?year=2025`)).json(), []);
    assert.deepEqual(await (await call(`${historyPath}/years`)).json(), [2026]);
    assert.deepEqual(await (await call(`${historyPath}/years`, 'GET', null, other)).json(), []);
    assert.equal((await call(`${historyPath}?year=invalid`)).status, 400);
    assert.deepEqual(await (await call(historyPath, 'GET', null, other)).json(), []);
    const matchPath = `${historyPath}/${paystubId}/deposits`;
    const matches = await (await call(matchPath)).json();
    assert.deepEqual(matches[0].candidates.map(row => row.id), [salaryId]);
    assert.equal(matches[0].linked_id, salaryId);
    assert.equal(matches[0].matched_account, 'Combined first');
    assert.equal(matches[1].linked_id, null);
    assert.equal(matches[1].candidates.length, 2);
    assert.equal((await call(matchPath, 'GET', null, other)).status, 404);
    assert.equal((await call(matchPath, 'POST', null, other)).status, 404);
    assert.deepEqual(await (await call(matchPath, 'POST')).json(), { auto_linked_deposits: 0 });
    assert.equal((await call(`${matchPath}/0`, 'PUT', { transaction_id: wrongOwner })).status, 400);
    assert.equal((await call(`${matchPath}/0`, 'PUT', { transaction_id: salaryId })).status, 204);
    const [confirmedPayroll] = await (await call(`${historyPath}?year=2026`)).json();
    assert.deepEqual([confirmedPayroll.matched_accounts, confirmedPayroll.linked_deposits], [2, 1]);
    await pg.query(`UPDATE paystub_imports SET summary = summary - 'ytd' WHERE id = $1`, [paystubId]);
    const backfilled = await upload('paystubs/import', payroll, 'sample.pdf');
    assert.equal(backfilled.status, 201);
    assert.deepEqual(await backfilled.json(), { ...savedPayroll, auto_linked_deposits: 0 });
    assert.equal((await (await call(matchPath)).json())[0].linked_id, salaryId);
    await pg.query(`UPDATE paystub_imports SET summary = summary - 'items' WHERE id = $1`, [paystubId]);
    const refreshed = await upload('paystubs/import', payroll, 'sample.pdf');
    assert.equal(refreshed.status, 201);
    assert.equal((await refreshed.json()).id, paystubId);
    assert.equal((await (await call(matchPath)).json())[0].linked_id, salaryId);
    const legacy = period => period.items.filter(item => item.label !== '401(k)')
      .map(item => item.label === 'Base Salary' ? { ...item, amount: '99.00' } : item);
    await pg.query(`UPDATE paystub_imports
      SET summary = jsonb_set(jsonb_set(jsonb_set(summary, '{items}', $2), '{ytd,items}', $3), '{deductions}', '[]')
      WHERE id = $1`, [paystubId, JSON.stringify(legacy(savedPayroll)), JSON.stringify(legacy(savedPayroll.ytd))]);
    const repaired = await upload('paystubs/import', payroll, 'sample.pdf');
    assert.equal(repaired.status, 201);
    const repairedPayroll = await repaired.json();
    assert.deepEqual(repairedPayroll, {
      ...savedPayroll,
      items: [...legacy(savedPayroll), savedPayroll.items.find(item => item.label === '401(k)')],
      ytd: { ...savedPayroll.ytd, items: [...legacy(savedPayroll.ytd), savedPayroll.ytd.items.find(item => item.label === '401(k)')] },
      auto_linked_deposits: 0,
    });
    const repeated = await upload('paystubs/import', payroll, 'sample.pdf');
    assert.equal(repeated.status, 200);
    assert.deepEqual(await repeated.json(), repairedPayroll);
    assert.equal((await (await call(matchPath)).json())[0].linked_id, salaryId);
    assert.equal((await call(`${matchPath}/0`, 'PUT', { transaction_id: null })).status, 204);
    assert.equal((await (await call(matchPath)).json())[0].linked_id, null);
    assert.equal((await (await call(`${historyPath}?year=2026`)).json())[0].linked_deposits, 0);
    assert.equal(await ledgerSize(), before);
    await pg.query('DELETE FROM transactions WHERE id = $1', [ambiguousSalary]);
    await pg.query(`UPDATE financial_accounts SET account_suffix='3456' WHERE id=$1`, [shared]);
    assert.deepEqual(await (await call(matchPath, 'POST')).json(), { auto_linked_deposits: 1 });
    const rechecked = await (await call(matchPath)).json();
    assert.equal(rechecked[0].account_match_count, 2);
    assert.equal(rechecked[0].linked_id, null);
    assert.equal(rechecked[1].linked_id, secondSalary);
    const [payrollAfterCollision] = await (await call(`${historyPath}?year=2026`)).json();
    assert.deepEqual([payrollAfterCollision.matched_accounts, payrollAfterCollision.linked_deposits], [1, 1]);
    await pg.query('DELETE FROM transactions WHERE id = ANY($1::uuid[])', [[salaryId, wrongOwner, secondSalary]]);
    await pg.query(`DELETE FROM financial_accounts WHERE id=ANY($1::uuid[]) OR (user_id=$2 AND name='Other shared suffix')`,
      [[first, second, shared, foreign], user]);
  });

  const historyPath = '/transactions-import/batches';
  const undo = (id, owner = user) => call(`${historyPath}/${id}/undo`, 'POST', null, owner);
  const readHistory = async (owner = user) => (await (await call(historyPath, 'GET', null, owner)).json()).batches;
  const batchRows = async id => (await pg.query(
    'SELECT id, description FROM transactions WHERE statement_import_batch_id=$1 ORDER BY statement_row_line', [id],
  )).rows;
  const history = await readHistory();
  assert.deepEqual(history.map(entry => [entry.id, entry.format, entry.undone_at]), [
    [pdfReport.id, 'PDF', null], [batch.id, 'CSV', null],
  ]);
  assert.deepEqual(await readHistory(other), []);
  assert.equal((await call(`${historyPath}?page=1&page=2`)).status, 400);
  assert.equal((await undo(pdfReport.id, other)).status, 404);
  assert.equal((await batchRows(pdfReport.id)).length, 1);
  const period = { start_date: '2026-11-05', end_date: '2026-11-06' };
  const reconcile = (data = {}, owner = user, id = pdfReport.id) =>
    call(`${historyPath}/${id}/reconciliation`, 'POST', { ...period, ...data }, owner);
  assert.equal((await reconcile({}, other)).status, 404);
  for (const invalid of [{ start_date: '2026-11-07' }, { end_date: '2026-11-31' }, { opening_balance: '1.001' }]) {
    assert.equal((await reconcile(invalid)).status, 400);
  }
  const missing = await (await reconcile()).json();
  assert.deepEqual([missing.opening_balance, missing.closing_balance, missing.difference], [null, null, null]);
  const cediTransfer = randomUUID();
  await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency)
    VALUES ($1, $2, 'Transfer counterpart', 'savings', 'GHS')`, [cediTransfer, user]);
  await pg.query(`INSERT INTO transactions (user_id, type, amount, category, transaction_date, financial_account_id, destination_account_id, currency)
    VALUES ($1, 'transfer', 0.10, 'Transfer', '2026-11-05', $3, $2, 'GHS'),
           ($1, 'transfer', 0.20, 'Transfer', '2026-11-06', $2, $3, 'GHS')`, [user, cedi, cediTransfer]);
  await pg.query(`INSERT INTO transactions (user_id, type, amount, category, transaction_date, financial_account_id, currency)
    VALUES ($1, 'expense', 99, 'Food', '2026-11-07', $2, 'GHS'),
           ($1, 'expense', 99, 'Food', '2026-11-05', $3, 'GHS'),
           ($1, 'expense', 99, 'Food', '2026-11-05', NULL, 'USD')`, [user, cedi, cediTransfer]);
  await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
    VALUES ($1, 999, '2026-11-04'), ($1, 0, '2026-11-04'), ($1, 752.16, '2026-11-06'), ($1, 777, '2026-11-07')`, [cedi]);
  const recordedResponse = await reconcile();
  const recorded = await recordedResponse.json();
  assert.equal(recordedResponse.status, 200, JSON.stringify(recorded));
  assert.deepEqual(recorded, {
    currency: 'GHS', ...period, opening_as_of: '2026-11-04',
    opening_balance: '0.00', closing_balance: '752.16', opening_source: 'recorded', closing_source: 'recorded',
    money_in: '1200.35', money_out: '448.20', transaction_count: 8, expected_closing: '752.15', difference: '0.01',
  });
  const overrides = await (await reconcile({ opening_balance: '-0.15', closing_balance: '752.00' })).json();
  assert.deepEqual([overrides.opening_source, overrides.closing_source, overrides.expected_closing, overrides.difference],
    ['entered', 'entered', '752.00', '0.00']);
  const cardImport = await pdfRequest(cardStatement, {}, [cardRows.rows[1].line], card);
  const cardReport = await cardImport.json();
  assert.equal(cardImport.status, 201, JSON.stringify(cardReport));
  assert.equal(cardReport.reconciliation_supported, false);
  assert.equal((await reconcile({}, user, cardReport.id)).status, 422);
  const otherBatchRows = await batchRows(batch.id);
  const beforeUndo = await pg.query('SELECT id FROM transactions ORDER BY id');
  const originalPdfRows = await batchRows(pdfReport.id);
  const undoAttempts = await Promise.all([undo(pdfReport.id), undo(pdfReport.id)]);
  assert.deepEqual(undoAttempts.map(response => response.status).sort(), [200, 409]);
  const result = await undoAttempts.find(response => response.status === 200).json();
  assert.equal(result.removed, 1);
  assert.ok(result.undone_at);
  assert.deepEqual((await pg.query('SELECT id FROM transactions ORDER BY id')).rows,
    beforeUndo.rows.filter(row => row.id !== originalPdfRows[0].id));
  assert.deepEqual(await batchRows(batch.id), otherBatchRows);
  const afterUndoCheck = await (await reconcile()).json();
  assert.deepEqual([afterUndoCheck.money_in, afterUndoCheck.money_out, afterUndoCheck.expected_closing, afterUndoCheck.difference],
    ['0.10', '448.20', '-448.10', '1200.26']);
  assert.equal((await pg.query('SELECT count(*)::int AS count FROM financial_account_balances')).rows[0].count, balanceBeforeImport + 4);
  assert.deepEqual(await (await call(`${historyPath}/${pdfReport.id}`)).json(), { ...pdfReport, undone_at: result.undone_at });
  assert.equal((await readHistory()).find(entry => entry.id === pdfReport.id).undone_at, result.undone_at);
  assert.equal((await (await pdfRequest(pdf, dateOptions)).json()).existingBatchId, null);
  const retryResponse = await pdfRequest(pdf, dateOptions, [3]);
  assert.equal(retryResponse.status, 201);
  const retryBatch = await retryResponse.json();
  assert.notEqual(retryBatch.id, pdfReport.id);
  assert.equal((await undo(pdfReport.id)).status, 409);
  assert.equal((await batchRows(retryBatch.id)).length, 1);

  const blockedResponse = await confirmImport(
    'Date,Memo,Debit,Credit,Group\n05/11/2026,Leave intact,5,,\n05/11/2026,Will edit,6,,', [2, 3],
  );
  assert.equal(blockedResponse.status, 201);
  const blockedBatch = await blockedResponse.json();
  const [unmodified, edited] = await batchRows(blockedBatch.id);
  assert.equal((await call(`/transactions/${edited.id}`, 'PUT', { description: 'Edited purchase' })).status, 200);
  const { rows: [linkedDraft] } = await pg.query(`INSERT INTO finance_receipt_drafts (user_id, fingerprint, transaction_id)
    VALUES ($1, repeat('f', 64), $2) RETURNING id`, [user, unmodified.id]);
  const blockedUndo = await undo(blockedBatch.id);
  assert.equal(blockedUndo.status, 409);
  const blocked = await blockedUndo.json();
  assert.match(blocked.error, /edited or linked/);
  assert.deepEqual(blocked.blockers.map(({ id, line, reasons }) => [id, line, reasons]), [
    [unmodified.id, 2, ['receipt']], [edited.id, 3, ['edited']],
  ]);
  assert.deepEqual(await batchRows(blockedBatch.id), [unmodified, { ...edited, description: 'Edited purchase' }]);
  await pg.query('DELETE FROM finance_receipt_drafts WHERE id=$1', [linkedDraft.id]);
  assert.equal((await call(`/transactions/${edited.id}`, 'DELETE')).status, 200);
  const missingUndo = await undo(blockedBatch.id);
  assert.equal(missingUndo.status, 409);
  const missingResult = await missingUndo.json();
  assert.match(missingResult.error, /missing/);
  assert.equal(missingResult.missing, 1);
  assert.deepEqual(missingResult.blockers, [{ line: 3, reasons: ['missing'] }]);
  assert.deepEqual(await batchRows(blockedBatch.id), [unmodified]);

  await pg.query(`ALTER TABLE statement_import_batches ADD CONSTRAINT test_block_undo CHECK (undone_at IS NULL) NOT VALID`);
  assert.equal((await undo(retryBatch.id)).status, 500);
  assert.equal((await batchRows(retryBatch.id)).length, 1);
  assert.equal((await (await pdfRequest(pdf, dateOptions)).json()).existingBatchId, retryBatch.id);
  await pg.query(`ALTER TABLE statement_import_batches DROP CONSTRAINT test_block_undo`);
  assert.equal((await pdfRequest(sectioned, {}, [4], checking, false, [[2, 'Not selected']])).status, 400);
  const sectionedImport = await pdfRequest(sectioned, {}, [4], checking, true, [[4, 'Household Bills']]);
  assert.equal(sectionedImport.status, 201);
  const categorized = await sectionedImport.json();
  assert.equal(categorized.imported, 1);
  assert.equal((await pg.query('SELECT category FROM transactions WHERE statement_import_batch_id=$1', [categorized.id])).rows[0].category, 'Household Bills');
  assert.equal((await pg.query('SELECT category FROM transactions WHERE statement_import_batch_id=$1', [retryBatch.id])).rows[0].category, 'Salary');
  const fuzzyImport = await pdfRequest(fuzzyHeaderPdf, { dateFormat: 'YYYY-MM-DD' }, [2], cedi, true);
  assert.equal(fuzzyImport.status, 201);

  const [otherSavings, otherCash] = [randomUUID(), randomUUID()];
  await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency) VALUES
    ($2, $1, 'Other savings', 'savings', 'USD'), ($3, $1, 'Other cash', 'cash', 'GHS')`, [other, otherSavings, otherCash]);
  await pg.query(`INSERT INTO financial_account_balances (account_id, balance, balance_as_of)
    VALUES ($1, 100, '2026-10-01'), ($2, 200, '2026-10-01'), ($3, 999, '2026-12-01')`, [otherAccount, otherSavings, otherAccount]);
  await pg.query(`INSERT INTO transactions (user_id, type, amount, category, transaction_date, financial_account_id, destination_account_id, currency)
    VALUES ($1, 'expense', 20, 'Food', '2026-10-01', $2, NULL, 'USD'),
           ($1, 'expense', 35, 'Food', '2026-10-02', $2, NULL, 'USD'),
           ($1, 'transfer', 10, 'Transfer', '2026-11-15', $2, $3, 'USD'),
           ($1, 'expense', 50, 'Food', '2026-12-01', $2, NULL, 'USD'),
           ($1, 'income', 75, 'Salary', '2026-10-02', $4, NULL, 'GHS')`, [other, otherAccount, otherSavings, otherCash]);
  const fallbackDashboard = await (await call('/financial-dashboard?latest_if_empty=true', 'GET', null, other)).json();
  assert.equal(fallbackDashboard.period.start_date, '2026-10-01');
  assert.deepEqual(fallbackDashboard.by_currency.map(row => [row.currency, row.net_cash_flow]), [['GHS', 75], ['USD', -55]]);
  const explicitDashboard = await (await call('/financial-dashboard?month=11&year=2026', 'GET', null, other)).json();
  assert.equal(explicitDashboard.period.start_date, '2026-11-01');
  assert.deepEqual(explicitDashboard.by_currency, []);
  const scopedDashboard = await (await call('/financial-dashboard?latest_if_empty=true&year=2025', 'GET', null, other)).json();
  assert.match(scopedDashboard.period.start_date, /^2025-/);
  assert.deepEqual(scopedDashboard.recent_transactions, []);
  await pg.query(`INSERT INTO transactions (user_id, type, amount, category, transaction_date, financial_account_id, currency)
    VALUES ($1, 'income', 5, 'Interest', '2026-11-28', $2, 'USD')`, [other, otherSavings]);
  const activeDashboard = await (await call('/financial-dashboard?latest_if_empty=true', 'GET', null, other)).json();
  assert.equal(activeDashboard.period.start_date, '2026-11-01');
  const estimated = await readLive(other);
  assert.deepEqual([otherAccount, otherSavings, otherCash].map(id => {
    const line = estimated.lines.find(item => item.id === id);
    return [line.value, line.source];
  }), [['55.00', 'estimated_balance'], ['215.00', 'estimated_balance'], [null, 'balance']]);
  assert.deepEqual([usd(estimated).net, usd(estimated).estimated], ['270.00', 2]);
  assert.equal((await pg.query(`SELECT balance FROM financial_account_balances
    WHERE account_id=$1 AND balance_as_of='2026-10-01'`, [otherAccount])).rows[0].balance, '100.00');

  const outgoingStatement = 'Date,Memo,Debit,Credit,Group\n18/11/2026,Transfer To Savings,10,,\n' +
    '19/11/2026,Transfer To Savings,10,,\n18/11/2026,Transfer From Savings,,10,\n' +
    '18/11/2026,ACH Withdrawal AFFIRM.COM PAYME,10,,\n20/11/2026,Groceries,2,,';
  const outgoingPreview = await preview(otherAccount, outgoingStatement, split, other);
  const outgoing = await outgoingPreview.json();
  assert.equal(outgoingPreview.status, 200, JSON.stringify(outgoing));
  assert.match(outgoing.rows[0].warning, /Possible transfer/);
  assert.deepEqual(outgoing.rows.map(row => row.transferMatch ?? null), [
    { account_name: 'Other savings', date: '2026-11-15', amount: '10.00', kind: 'recorded_transfer' },
    null, null, null, null,
  ]);
  const incomingStatement = 'Date,Memo,Debit,Credit,Group\n12/11/2026,Transfer From Checking,,10,';
  const incoming = await (await preview(otherSavings, incomingStatement, split, other)).json();
  assert.deepEqual(incoming.rows[0].transferMatch,
    { account_name: 'Other account', date: '2026-11-15', amount: '10.00', kind: 'recorded_transfer' });
  const repeated = outgoingStatement.replace('19/11/2026', '17/11/2026');
  const repeatedPreview = await (await preview(otherAccount, repeated, split, other)).json();
  assert.ok(repeatedPreview.rows.every(row => !row.transferMatch));
  const unrelated = await (await preview(checking, outgoingStatement, split)).json();
  assert.ok(unrelated.rows.every(row => !row.transferMatch));

  const skipTransfer = await confirmImport(outgoingStatement, [6], otherAccount, other);
  const skipped = await skipTransfer.json();
  assert.equal(skipTransfer.status, 201, JSON.stringify(skipped));
  assert.equal(skipped.rows[0].status, 'skipped');
  const withOtherRow = await readLive(other);
  assert.equal(withOtherRow.lines.find(line => line.id === otherAccount).value, '53.00');
  assert.equal((await undo(skipped.id, other)).status, 200);
  assert.deepEqual(await readLive(other), estimated);
  assert.equal((await (await preview(otherAccount, outgoingStatement, split, other)).json()).rows[0].transferMatch.kind, 'recorded_transfer');

  await pg.query(`INSERT INTO transactions (user_id, type, amount, category, description, transaction_date, financial_account_id, currency)
    VALUES ($1, 'income', 15, 'Uncategorized', 'Transfer From Checking', '2026-11-15', $2, 'USD'),
           ($1, 'income', 15, 'Uncategorized', 'Transfer From Checking', '2026-11-15', $3, 'GHS'),
           ($1, 'income', 15, 'Salary', 'Salary', '2026-11-15', $2, 'USD')`, [other, otherSavings, otherCash]);
  const oppositeStatement = 'Date,Memo,Debit,Credit,Group\n15/11/2026,Transfer To Savings,15,,';
  const opposite = await (await preview(otherAccount, oppositeStatement, split, other)).json();
  assert.deepEqual(opposite.rows[0].transferMatch,
    { account_name: 'Other savings', date: '2026-11-15', amount: '15.00', kind: 'opposite_entry' });
  await pg.query(`INSERT INTO transactions (user_id, type, amount, category, description, transaction_date, financial_account_id, currency)
    VALUES ($1, 'income', 15, 'Uncategorized', 'Transfer From Checking', '2026-11-16', $2, 'USD')`, [other, otherSavings]);
  const ambiguous = await (await preview(otherAccount, oppositeStatement, split, other)).json();
  assert.equal(ambiguous.rows[0].transferMatch, undefined);
  assert.match(ambiguous.rows[0].warning, /Possible transfer/);

  const templatePath = `/transactions-import/accounts/${cedi}/csv-templates`;
  const saveTemplate = (csv, name, mapping, id, owner = user, account = cedi) => {
    const form = new FormData();
    form.set('name', name);
    form.set('mapping', JSON.stringify(mapping));
    form.set('file', new Blob([csv], { type: 'text/csv' }), 'statement.csv');
    const path = `/api/transactions-import/accounts/${account}/csv-templates${id ? `/${id}` : ''}`;
    return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: id ? 'PUT' : 'POST',
      headers: { Authorization: `Bearer ${generateToken({ userId: owner })}` },
      body: form,
    });
  };
  const portfolioBeforeTemplates = await readLive();
  const savedStatementBatches = await readHistory();
  const createdTemplate = await saveTemplate(statement, 'Monthly export', split);
  const template = await createdTemplate.json();
  assert.equal(createdTemplate.status, 201, JSON.stringify(template));
  assert.deepEqual(template, { id: template.id, name: 'Monthly export', header_signature: signature, mapping: split });
  assert.deepEqual((await (await preview(cedi, statement)).json()).templates, [template]);
  assert.deepEqual((await (await preview(checking, statement)).json()).templates, []);
  assert.equal((await preview(cedi, statement, undefined, other)).status, 404);
  assert.equal((await saveTemplate(statement, 'monthly export', split)).status, 409);
  assert.equal((await saveTemplate(statement, 'Invalid mapping', { ...split, date: split.description })).status, 400);
  assert.equal((await saveTemplate(statement.replace('Date,Memo', 'Date,Date'), 'Ambiguous headers', split)).status, 400);
  assert.equal((await saveTemplate('Date,Memo,Debit,Credit,Group\ninvalid,Description,3,,', 'No valid rows', split)).status, 400);
  assert.equal((await saveTemplate(statement, 'Other owner', split, template.id, other, otherCash)).status, 404);
  const renamed = statement.replace('Date,Memo', 'Date,Details');
  const changedHeaders = await (await preview(cedi, renamed)).json();
  assert.notEqual(changedHeaders.header_signature, template.header_signature);
  assert.deepEqual(changedHeaders.templates, [template]);
  const updated = await saveTemplate(renamed, 'Current export', split, template.id);
  assert.equal(updated.status, 200);
  assert.deepEqual((await updated.json()), { ...template, header_signature: changedHeaders.header_signature, name: 'Current export' });
  assert.equal((await call(`${templatePath}/${template.id}`, 'DELETE', null, other)).status, 404);
  assert.equal((await call(`${templatePath}/${template.id}`, 'DELETE')).status, 204);
  assert.deepEqual((await (await preview(cedi, renamed)).json()).templates, []);
  assert.deepEqual(await readHistory(), savedStatementBatches);
  assert.deepEqual(await readLive(), portfolioBeforeTemplates);

  t.mock.timers.setTime(Date.parse('2026-11-05T12:00:00Z'));
  const purchaseImport = await confirmImport('Date,Memo,Debit,Credit,Group\n21/10/2026,Refundable purchase,100,,Food', [2], checking);
  const purchaseBatch = await purchaseImport.json();
  assert.equal(purchaseImport.status, 201, JSON.stringify(purchaseBatch));
  const [purchase] = await batchRows(purchaseBatch.id);
  const purchasePath = `/transactions/${purchase.id}`;
  const refundPath = `${purchasePath}/refunds`;
  const postRefund = (amount, transaction_date = '2026-11-02', owner = user) =>
    call(refundPath, 'POST', { amount, transaction_date }, owner);
  const dashboardForMonth = async month => (await (await call(`/financial-dashboard?month=${month}&year=2026`)).json());
  const beforePurchaseMonth = (await dashboardForMonth(10)).overview;
  const beforeRefundMonth = await dashboardForMonth(11);
  const reconciliationPeriod = { start_date: '2026-11-02', end_date: '2026-11-02', opening_balance: '100' };
  const reconciledRefundDate = async () => {
    const response = await reconcile(reconciliationPeriod, user, purchaseBatch.id);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  const beforeRefundReconciliation = await reconciledRefundDate();
  assert.equal((await postRefund('30', '2026-10-20')).status, 400);
  assert.equal((await postRefund('30', '2026-11-06')).status, 400);
  assert.equal((await postRefund('0.009')).status, 400);
  assert.equal((await postRefund('30', '2026-11-02', other)).status, 404);
  assert.equal((await call(refundPath, 'GET', null, other)).status, 404);
  const refundResponse = await postRefund('30');
  const refund = await refundResponse.json();
  assert.equal(refundResponse.status, 201, JSON.stringify(refund));
  const afterRefundMonth = await dashboardForMonth(11);
  assert.deepEqual((await dashboardForMonth(10)).overview, beforePurchaseMonth);
  assert.equal(afterRefundMonth.overview.income, beforeRefundMonth.overview.income);
  assert.equal(afterRefundMonth.overview.expenses, beforeRefundMonth.overview.expenses - 30);
  assert.equal(afterRefundMonth.budgets.find(budget => budget.category === 'Food').spent,
    beforeRefundMonth.budgets.find(budget => budget.category === 'Food').spent - 30);
  const afterRefundReconciliation = await reconciledRefundDate();
  assert.equal(Number(afterRefundReconciliation.money_in), Number(beforeRefundReconciliation.money_in) + 30);
  assert.equal(afterRefundReconciliation.money_out, beforeRefundReconciliation.money_out);
  const linked = await (await call(refundPath)).json();
  assert.deepEqual([linked.purchase.id, linked.remaining_refundable], [purchase.id, '70.00']);
  assert.deepEqual(linked.refunds.map(row => [row.refund_of_id, row.amount, row.transaction_date, row.category, row.financial_account_id]),
    [[purchase.id, '-30.00', '2026-11-02', 'Food', checking]]);
  assert.equal((await call(purchasePath, 'PUT', { amount: '20' })).status, 409);
  assert.equal((await call(purchasePath, 'DELETE')).status, 409);
  assert.equal((await undo(purchaseBatch.id)).status, 409);
  const competingRefunds = await Promise.all([postRefund('50'), postRefund('50')]);
  assert.deepEqual(competingRefunds.map(response => response.status).sort(), [201, 409]);
  const additionalRefund = await competingRefunds.find(response => response.status === 201).json();
  assert.equal((await call(`/transactions/${refund.id}`, 'PUT', { amount: '1' })).status, 409);
  assert.equal((await call(`/transactions/${refund.id}`, 'DELETE')).status, 200);
  assert.equal((await call(`/transactions/${additionalRefund.id}`, 'DELETE')).status, 200);
  assert.equal((await undo(purchaseBatch.id)).status, 200);

  const remindersPath = '/financial-accounts/payment-reminders';
  const readReminders = async (owner = user) => {
    const response = await call(remindersPath, 'GET', null, owner);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await readReminders(), []);
  await pg.query(`INSERT INTO deadlines_reminders (user_id, deadline_type, deadline_date, title, completed) VALUES
    ($1, 'Renewal', '2026-11-04', 'My incomplete deadline', false),
    ($1, 'Renewal', '2026-11-05', 'My completed deadline', true),
    ($2, 'Renewal', '2026-11-06', 'Another user deadline', false)`, [user, other]);
  const deadlineResponse = await call('/deadlines-reminders?completed=false');
  assert.equal(deadlineResponse.status, 200);
  assert.deepEqual((await deadlineResponse.json()).map(deadline => [deadline.title, deadline.deadline_calendar_date]),
    [['My incomplete deadline', '2026-11-04']]);

  await t.test('Immigration preserves calendar dates and isolates appointments by owner', async () => {
    await migrate('066_add_immigration_appointments.sql');
    await pg.query('CREATE TABLE documents (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id))');
    await migrate('085_link_immigration_documents.sql');
    await migrate('093_link_immigration_case_steps.sql');
    const statusPath = '/status-timeline';
    const status = { case_type: 'Work permit', current_status: 'Active', start_date: '2026-10-01', end_date: '2026-12-01' };
    const created = await call(statusPath, 'POST', status);
    assert.equal(created.status, 201);
    const record = await created.json();
    assert.equal(record.start_date, status.start_date);
    assert.equal(record.end_date, status.end_date);
    const statusEntry = `${statusPath}/${record.id}`;
    assert.equal((await call(statusEntry, 'PUT', { end_date: '2026-11-31' })).status, 400);
    const notesOnly = await call(statusEntry, 'PUT', { notes: 'Updated' });
    assert.equal((await notesOnly.json()).end_date, status.end_date);
    const cleared = await call(statusEntry, 'PUT', { end_date: '' });
    assert.equal(cleared.status, 200);
    assert.equal((await cleared.json()).end_date, null);
    assert.equal((await (await call(statusEntry)).json()).end_date, null);

    const path = '/immigration-appointments';
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api${path}`)).status, 401);
    const appointment = { title: 'Interview', appointment_date: '2026-12-14', appointment_time: '10:30', time_zone: 'Eastern Time', status: 'scheduled' };
    for (const invalid of [{ appointment_time: '24:00' }, { appointment_time: null }, { appointment_date: '2026-11-31' }, { status: 'pending' }]) {
      assert.equal((await call(path, 'POST', { ...appointment, ...invalid })).status, 400);
    }
    const response = await call(path, 'POST', appointment);
    assert.equal(response.status, 201);
    const saved = await response.json();
    for (const [key, value] of Object.entries(appointment)) assert.equal(saved[key], value);
    assert.equal((await call(path, 'POST', { ...appointment, title: 'Biometrics', appointment_time: '08:30' })).status, 201);
    assert.equal((await call(path, 'POST', { ...appointment, title: 'Other user' }, other)).status, 201);
    assert.deepEqual((await (await call(path)).json()).map(row => row.title), ['Biometrics', 'Interview']);
    const entry = `${path}/${saved.id}`;
    const caseSteps = `${statusPath}/case-steps`;
    const link = `${statusEntry}/case-steps/appointment/${saved.id}`;
    const foreign = (await (await call(path, 'GET', null, other)).json())[0];
    assert.equal((await call(link, 'PUT', { linked: true }, other)).status, 404);
    assert.equal((await call(`${statusEntry}/case-steps/appointment/${foreign.id}`, 'PUT', { linked: true })).status, 404);
    assert.equal((await call(link, 'PUT', { linked: true })).status, 204);
    assert.equal((await call(link, 'PUT', { linked: true })).status, 204);
    assert.deepEqual(await (await call(caseSteps)).json(), [{ case_id: record.id, kind: 'appointment', record_id: saved.id }]);
    assert.deepEqual(await (await call(caseSteps, 'GET', null, other)).json(), []);
    assert.equal((await call(link, 'PUT', { linked: false })).status, 204);
    assert.deepEqual(await (await call(caseSteps)).json(), []);
    assert.equal((await call(link, 'PUT', { linked: true })).status, 204);
    assert.equal((await call(entry, 'PUT', appointment, other)).status, 404);
    assert.equal((await call(entry, 'DELETE', undefined, other)).status, 404);
    const completed = await call(entry, 'PUT', { ...appointment, status: 'completed', appointment_time: null, time_zone: null });
    assert.equal(completed.status, 200);
    assert.equal((await completed.json()).appointment_time, null);
    assert.equal((await (await call(path)).json().then(rows => rows.find(row => row.id === saved.id))).status, 'completed');
    assert.equal((await call(entry, 'DELETE')).status, 204);
    assert.deepEqual(await (await call(caseSteps)).json(), []);
    assert.deepEqual((await (await call(path)).json()).map(row => row.title), ['Biometrics']);
    const second = await (await call(statusPath, 'POST', { ...status, case_type: 'Renewal' })).json();
    for (const [kind, target, table, column, payload] of [
      ['appointment', path, 'immigration_appointments', 'title', { ...appointment, title: 'Linked appointment' }],
      ['deadline', '/deadlines-reminders', 'deadlines_reminders', 'title',
        { title: 'Linked deadline', deadline_type: 'Renewal', deadline_date: '2026-12-12' }],
      ['document', '/document-checklist', 'document_checklist', 'document_name', { document_name: 'Linked checklist item' }],
    ]) {
      assert.equal((await call(target, 'POST', { ...payload, case_id: record.id }, other)).status, 404);
      assert.equal((await pg.query(`SELECT id FROM ${table} WHERE user_id = $1 AND ${column} = $2`, [other, payload[column]])).rowCount, 0);
      const made = await call(target, 'POST', { ...payload, case_id: record.id });
      assert.equal(made.status, 201);
      const item = await made.json();
      const secondLink = `${statusPath}/${second.id}/case-steps/${kind}/${item.id}`;
      assert.equal((await call(secondLink, 'PUT', { linked: true })).status, 204);
      const shared = (await (await call(caseSteps)).json()).filter(step => step.record_id === item.id);
      assert.deepEqual(new Set(shared.map(step => step.case_id)), new Set([record.id, second.id]));
      assert.equal((await call(`${statusEntry}/case-steps/${kind}/${item.id}`, 'PUT', { linked: false })).status, 204);
      assert.deepEqual((await (await call(caseSteps)).json()).filter(step => step.record_id === item.id),
        [{ case_id: second.id, kind, record_id: item.id }]);
      assert.equal((await pg.query(`SELECT id FROM ${table} WHERE id = $1`, [item.id])).rowCount, 1);
    }
  });
  await t.test('Employment follow-up changes preserve the schedule and interview outcome', async () => {
    await migrate('091_schedule_employment_follow_up.sql');
    await migrate('094_track_employment_follow_up_history.sql');
    const path = '/interview-prep';
    const response = await call(path, 'POST', {
      company: 'Fixture employer', role: 'Fixture role', outcome: 'passed', interview_date: '2098-12-20',
      follow_up_local: '2099-01-10T10:30', follow_up_time_zone: 'America/New_York',
    });
    assert.equal(response.status, 201);
    const initial = await response.json();
    const schedule = `${path}/next-schedule?zone=America%2FNew_York&start_date=2099-01-01&end_date=2099-12-31`;
    assert.equal((await (await call(`${path}?start_date=2099-01-01`)).json()).length, 0);
    const [nextEvent] = await (await call(schedule)).json();
    assert.equal(nextEvent.interview.id, initial.id);
    assert.equal(nextEvent.kind, 'follow-up');
    assert.equal(nextEvent.date, initial.follow_up_at);
    assert.deepEqual(await (await call(schedule, 'GET', null, other)).json(), []);
    const endpoint = `${path}/${initial.id}/follow-up`;
    const patch = (record, payload, owner = user) => call(endpoint, 'PATCH', {
      scheduled_at: record.follow_up_at, scheduled_zone: record.follow_up_time_zone, ...payload,
    }, owner);
    assert.equal((await patch(initial, { action: 'complete' }, other)).status, 409);
    const rescheduled = await patch(initial, {
      action: 'reschedule', follow_up_local: '2099-02-10T15:00', follow_up_time_zone: 'Europe/London',
    });
    assert.equal(rescheduled.status, 200);
    const next = await rescheduled.json();
    assert.equal(Date.parse(next.follow_up_history[0].scheduled_at), Date.parse(initial.follow_up_at));
    assert.equal(next.follow_up_history[0].time_zone, initial.follow_up_time_zone);
    assert.equal((await patch(initial, { action: 'complete' })).status, 409);
    const completed = await patch(next, { action: 'complete' });
    assert.equal(completed.status, 200);
    const final = await completed.json();
    assert.ok(Date.parse(final.follow_up_completed_at));
    assert.equal(final.follow_up_at, next.follow_up_at);
    assert.equal(final.outcome, 'passed');
    assert.equal((await patch(next, { action: 'complete' })).status, 409);
    assert.deepEqual(await (await call(schedule)).json(), []);
    assert.equal((await call(path, 'POST', { company: 'Withdrawn', role: 'Fixture', outcome: 'withdrawn',
      follow_up_local: '2098-01-10T10:30', follow_up_time_zone: 'America/New_York' })).status, 201);
    assert.deepEqual(await (await call(schedule)).json(), []);
  });
  const addCardWithDueDate = async (name, dueDate) => {
    const response = await call('/financial-accounts', 'POST', {
      ...cediCard, name, payment_repeats_monthly: false,
      credit_card_details: { ...details, payment_due_date: dueDate },
    });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    return body.id;
  };
  const laterCard = await addCardWithDueDate('Later due date', '2026-11-20');
  const earlierCard = await addCardWithDueDate('Earlier due date', '2026-11-04');
  await addCardWithDueDate('No due date', null);
  const earlierPath = `/financial-accounts/${earlierCard}`;
  const dismiss = (date, owner = user) =>
    call(`${earlierPath}/payment-reminders/dismiss`, 'POST', { payment_due_date: date }, owner);
  assert.deepEqual((await readReminders()).map(reminder => [reminder.id, reminder.minimum_payment]),
    [[earlierCard, '50.00'], [laterCard, '50.00']]);
  assert.deepEqual(await readReminders(other), []);
  assert.equal((await dismiss('2026-11-04', other)).status, 409);
  assert.equal((await dismiss('2026-11-04')).status, 204);
  const reminderMetadata = { name: 'Earlier due date', account_type: 'credit_card' };
  const updateDue = date => call(earlierPath, 'PUT', {
    ...reminderMetadata, credit_card_details: { ...details, payment_due_date: date },
  });
  assert.equal((await updateDue('2026-11-04')).status, 200);
  assert.deepEqual((await readReminders()).map(reminder => reminder.id), [laterCard]);
  assert.equal((await updateDue('2026-11-06')).status, 200);
  assert.equal((await dismiss('2026-11-04')).status, 409);
  assert.deepEqual((await readReminders()).map(reminder => reminder.id), [earlierCard, laterCard]);
  assert.equal((await call(earlierPath, 'PATCH', { is_archived: true })).status, 200);
  assert.deepEqual((await readReminders()).map(reminder => reminder.id), [laterCard]);
  assert.equal((await call(`/financial-accounts/${laterCard}`, 'PUT', {
    ...reminderMetadata, payment_reminders_enabled: false,
  })).status, 200);
  assert.deepEqual((await readReminders()).map(reminder => reminder.id), [laterCard]);
  assert.equal((await call(`/financial-accounts/${laterCard}`, 'PUT', {
    ...reminderMetadata, credit_card_details: { ...details, payment_due_date: null },
  })).status, 200);
  assert.deepEqual(await readReminders(), []);
  const pastCardId = await addCardWithDueDate('Past card', '2000-01-02');
  const futureCardId = await addCardWithDueDate('Future card', '2099-01-02');
  const markPaid = (id, dueDate, owner = user) =>
    call(`/financial-accounts/${id}/payment-reminders/mark-paid`, 'POST', { payment_due_date: dueDate }, owner);
  assert.equal((await markPaid(pastCardId, '2000-01-02', other)).status, 409);
  assert.equal((await markPaid(pastCardId, '2000-01-01')).status, 409);
  assert.equal((await markPaid(futureCardId, '2099-01-02')).status, 409);
  const transactionCount = (await pg.query('SELECT COUNT(*) FROM transactions')).rows[0].count;
  assert.equal((await markPaid(pastCardId, '2000-01-02')).status, 204);
  assert.equal((await pg.query('SELECT COUNT(*) FROM transactions')).rows[0].count, transactionCount);
  const paidCardPath = `/financial-accounts/${pastCardId}`;
  const paidCard = (await (await call(paidCardPath)).json()).account;
  assert.equal(paidCard.payment_reminder_paid_for, '2000-01-02');
  assert.equal(paidCard.payment_reminder_dismissed_on, null);
  assert.equal(paidCard.balance, '1200.00');
  assert.deepEqual((await readReminders()).map(reminder => reminder.id), [futureCardId]);
  assert.equal((await call(paidCardPath, 'PUT', {
    ...reminderMetadata, credit_card_details: { ...details, payment_due_date: '2098-01-02' },
  })).status, 200);
  assert.equal((await (await call(paidCardPath)).json()).account.payment_reminder_paid_for, null);
  assert.deepEqual((await readReminders()).map(reminder => reminder.id), [pastCardId, futureCardId]);

  const loan = { name: 'Car loan', account_type: 'loan', currency: 'GHS', balance: '3000', balance_as_of: '2026-11-05' };
  assert.equal((await call('/financial-accounts', 'POST', { ...loan, payment_due_date: '2026-02-30' })).status, 400);
  assert.equal((await call('/financial-accounts', 'POST', { ...loan, account_type: 'checking', payment_due_date: '2000-01-02' })).status, 400);
  const loanResponse = await call('/financial-accounts', 'POST', { ...loan, payment_due_date: '2000-01-02', payment_repeats_monthly: false });
  const savedLoan = await loanResponse.json();
  assert.equal(loanResponse.status, 201, JSON.stringify(savedLoan));
  const loanPath = `/financial-accounts/${savedLoan.id}`;
  const loanMetadata = { name: loan.name, account_type: 'loan' };
  const readLoan = async () => (await (await call(loanPath)).json()).account;
  assert.equal(savedLoan.card_details_updated_at, null);
  assert.deepEqual((await readReminders()).find(reminder => reminder.id === savedLoan.id), {
    id: savedLoan.id, name: loan.name, currency: 'GHS', account_type: 'loan',
    minimum_payment: null, payment_reminder_amount: null, payment_due_date: '2000-01-02', contribution_amount: null, contribution_frequency: null,
    payment_repeats_monthly: false,
  });
  assert.equal((await markPaid(savedLoan.id, '2000-01-02')).status, 204);
  assert.equal((await call(loanPath, 'PUT', loanMetadata)).status, 200);
  assert.equal((await readLoan()).payment_reminder_paid_for, '2000-01-02');
  assert.equal((await readLoan()).balance, '3000.00');
  assert.equal((await readReminders()).some(reminder => reminder.id === savedLoan.id), false);
  assert.equal((await call(loanPath, 'PUT', { ...loanMetadata, payment_due_date: '2099-01-03' })).status, 200);
  assert.equal((await readLoan()).payment_reminder_paid_for, null);
  assert.equal((await readReminders()).find(reminder => reminder.id === savedLoan.id)?.payment_due_date, '2099-01-03');
  assert.equal((await call(`${loanPath}/payment-reminders/dismiss`, 'POST', { payment_due_date: '2099-01-03' })).status, 204);
  assert.equal((await call(loanPath, 'PUT', { ...loanMetadata, account_type: 'checking' })).status, 200);
  assert.equal((await readLoan()).payment_due_date, null);
  assert.equal((await call('/financial-accounts', 'POST', { ...loan, payment_repeats_monthly: true })).status, 400);
  for (const [type, input, dueDateInput] of [
    ['loan', loan, date => ({ payment_due_date: date })],
    ['credit_card', cediCard, date => ({ credit_card_details: { ...details, payment_due_date: date } })],
  ]) {
    const response = await call('/financial-accounts', 'POST', {
      ...input, ...dueDateInput('2000-01-31'),
    });
    const account = await response.json();
    assert.equal(response.status, 201, JSON.stringify(account));
    const accountPath = `/financial-accounts/${account.id}`;
    const findReminder = async () => (await readReminders()).find(reminder => reminder.id === account.id);
    assert.equal((await findReminder()).payment_repeats_monthly, true);
    await pg.query('UPDATE financial_accounts SET payment_reminder_amount = $1 WHERE id = $2', ['40.86', account.id]);
    assert.equal((await markPaid(account.id, '2000-01-31', other)).status, 409);
    assert.equal((await markPaid(account.id, '2000-01-31')).status, 204);
    assert.equal((await markPaid(account.id, '2000-01-31')).status, 409);
    assert.equal((await findReminder()).payment_due_date, '2000-02-29');
    assert.equal((await findReminder()).payment_reminder_amount, null);
    const body = { name: input.name, account_type: type };
    assert.equal((await call(accountPath, 'PUT', {
      ...body, ...dueDateInput('2000-02-29'), payment_repeats_monthly: true,
    })).status, 200);
    assert.equal((await markPaid(account.id, '2000-02-29')).status, 204);
    assert.equal((await findReminder()).payment_due_date, '2000-03-31');
    assert.equal((await call(accountPath, 'PUT', { ...body, payment_repeats_monthly: false })).status, 200);
    assert.equal((await call(accountPath, 'PUT', { ...body, ...dueDateInput('2000-03-31') })).status, 200);
    assert.equal((await findReminder()).payment_repeats_monthly, false);
    assert.equal((await markPaid(account.id, '2000-03-31')).status, 204);
    assert.equal(await findReminder(), undefined);
  }
  const undatedLoan = await (await call('/financial-accounts', 'POST', loan)).json();
  assert.equal(undatedLoan.payment_repeat_day, null);
  const datedLoan = await call(`/financial-accounts/${undatedLoan.id}`, 'PUT', { ...loanMetadata, payment_due_date: '2099-01-12' });
  assert.equal(datedLoan.status, 200);
  assert.equal((await datedLoan.json()).payment_repeat_day, 12);

  const contribution = { amount: '25.50', frequency: 'monthly', due_date: '2000-01-31' };
  assert.equal((await call('/financial-accounts', 'POST', { ...loan, account_type: 'savings',
    recurring_contribution: { ...contribution, frequency: 'daily' } })).status, 400);
  assert.equal((await call('/financial-accounts', 'POST', { ...loan, recurring_contribution: contribution })).status, 400);
  const countBeforeContributions = (await pg.query('SELECT COUNT(*) FROM transactions')).rows[0].count;
  for (const [type, frequency, next] of [
    ['savings', 'weekly', '2000-02-07'], ['investment', 'biweekly', '2000-02-14'], ['investment', 'monthly', '2000-02-29'],
  ]) {
    const response = await call('/financial-accounts', 'POST', { ...loan, account_type: type,
      recurring_contribution: { ...contribution, frequency } });
    const account = await response.json();
    assert.equal(response.status, 201, JSON.stringify(account));
    const accountPath = `/financial-accounts/${account.id}`;
    const confirmContribution = (date, owner = user) =>
      call(`${accountPath}/payment-reminders/mark-contributed`, 'POST', { payment_due_date: date }, owner);
    const findReminder = async () => (await readReminders()).find(reminder => reminder.id === account.id);
    assert.deepEqual([(await findReminder()).contribution_amount, (await findReminder()).contribution_frequency], ['25.50', frequency]);
    assert.equal((await confirmContribution(contribution.due_date, other)).status, 409);
    assert.equal((await confirmContribution(contribution.due_date)).status, 204);
    assert.equal((await confirmContribution(contribution.due_date)).status, 409);
    assert.equal((await findReminder()).payment_due_date, next);
    if (frequency === 'monthly') {
      assert.equal((await confirmContribution(next)).status, 204);
      assert.equal((await findReminder()).payment_due_date, '2000-03-31');
    }
    assert.equal((await (await call(accountPath)).json()).account.balance, '3000.00');
    assert.equal((await call(accountPath, 'PUT', { name: loan.name, account_type: type, recurring_contribution: null })).status, 200);
    assert.equal(await findReminder(), undefined);
  }
  assert.equal((await pg.query('SELECT COUNT(*) FROM transactions')).rows[0].count, countBeforeContributions);

  const planner = (date, period = 'monthly', currency = 'USD') => `/budgets/planner?date=${date}&period=${period}&currency=${currency}`;
  const planPath = planner('2026-11-05');
  const salaryPlan = { category: 'Salary', entry_type: 'income', planned: '600.10' };
  assert.equal((await call(planner('2026-13-01'))).status, 400);
  assert.equal((await call(planPath, 'PUT', { ...salaryPlan, planned: '1.001' })).status, 400);
  assert.equal((await call(planPath, 'PUT', salaryPlan)).status, 204);
  assert.equal((await call(planPath, 'PUT', { ...salaryPlan, category: ' salary ', planned: '600.20' })).status, 204);
  assert.equal((await call(planPath, 'PUT', { ...salaryPlan, planned: '950.00' }, other)).status, 204);
  assert.equal((await call(planPath, 'PUT', { entry_type: 'expense', category: 'Offering', planned: '0' })).status, 204);
  const planResponse = await call(planPath);
  assert.equal(planResponse.status, 200);
  const novemberPlan = await planResponse.json();
  const salaryActual = {
    actual: '500.00', manual_actual: null, spending_group: null,
    records: [{ id: legacy, date: '2026-11-01', currency: 'USD', amount: '500.00', description: null, source: 'Recorded transaction' }],
  };
  assert.deepEqual(novemberPlan.filter(row => row.category_key === 'salary' && row.entry_type === 'income'), [
    { period_start: '2026-11-01', entry_type: 'income', category_key: 'salary', category: 'Salary', planned: '600.20', ...salaryActual },
  ]);
  assert.equal(novemberPlan.find(row => row.category_key === 'offering').planned, '0.00');
  const ghsPlan = await (await call(planner('2026-11-01', 'monthly', 'GHS'))).json();
  assert.ok(ghsPlan.every(row => row.planned === null));
  assert.ok(novemberPlan.every(row => ['income', 'expense'].includes(row.entry_type)));
  const decemberPlan = await (await call(planner('2026-12-01'))).json();
  assert.ok(decemberPlan.every(row => row.planned === null));
  assert.equal((await call(planPath, 'PUT', { entry_type: 'expense', category: 'Offering', planned: null })).status, 204);
  assert.ok((await (await call(planPath)).json()).every(row => row.category_key !== 'offering' || row.planned === null));
  const weeklyPath = planner('2026-11-01', 'weekly');
  assert.equal((await call(weeklyPath, 'PUT', { ...salaryPlan, planned: '777.00' })).status, 204);
  const week = await (await call(planner('2026-10-26', 'weekly'))).json();
  assert.deepEqual(week.find(row => row.category_key === 'salary' && row.entry_type === 'income'), {
    period_start: '2026-10-26', entry_type: 'income', category_key: 'salary', category: 'Salary',
    planned: '777.00', ...salaryActual,
  });
  const weekAfter = await (await call(planner('2026-11-02', 'weekly'))).json();
  assert.ok(weekAfter.every(row => row.planned === null));
  for (const period of ['quarterly', 'yearly']) {
    const path = planner('2026-11-30', period);
    assert.equal((await call(path, 'PUT', salaryPlan)).status, 204);
    const rollup = await (await call(path)).json();
    assert.deepEqual(rollup.filter(row => row.planned !== null),
      novemberPlan.filter(row => row.category_key === 'salary' && row.entry_type === 'income'));
  }

  const exportPath = '/finance-export';
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api${exportPath}`)).status, 401);
  const exportResponse = await call(`${exportPath}?user_id=${other}`);
  assert.equal(exportResponse.status, 200);
  assert.equal(exportResponse.headers.get('cache-control'), 'no-store');
  const { version, datasets } = await exportResponse.json();
  assert.equal(version, 1);
  assert.deepEqual(Object.keys(datasets).sort(), [
    'accounts', 'balance_history', 'budget_category_groups', 'budget_category_renames', 'budget_plans', 'budget_spending_groups',
    'budget_workspace_cells', 'budget_workspace_columns', 'budget_workspace_entries', 'budget_workspace_hidden_rows',
    'budget_workspace_rows', 'budget_workspace_views', 'budgets', 'finance_custom_categories', 'goal_allocations', 'holdings',
    'manual_financial_review_tabs', 'manual_financial_reviews', 'payment_schedules', 'receipt_routing_rules', 'savings_goals', 'transactions',
  ]);
  for (const [name, table] of Object.entries({
    accounts: 'financial_accounts', transactions: 'transactions', budgets: 'budgets',
    savings_goals: 'savings_goals', holdings: 'investments',
  })) {
    const expected = await pg.query(`SELECT id FROM ${table} WHERE user_id = $1 ORDER BY id`, [user]);
    assert.deepEqual(datasets[name].map(row => row.id).sort(), expected.rows.map(row => row.id));
  }
  const allowedBalances = await pg.query(`SELECT b.id::text FROM financial_account_balances b
    JOIN financial_accounts a ON a.id = b.account_id WHERE a.user_id = $1`, [user]);
  assert.deepEqual(datasets.balance_history.map(row => row.id).sort(), allowedBalances.rows.map(row => row.id).sort());
  const allocations = await pg.query('SELECT goal_id, account_id, currency, amount FROM savings_goal_allocations WHERE user_id = $1 ORDER BY goal_id, account_id', [user]);
  assert.deepEqual(datasets.goal_allocations, allocations.rows);
  assert.deepEqual(datasets.budget_plans, [
    { period: 'yearly', period_start: '2026-01-01', currency: 'USD', entry_type: 'income', category: 'Salary', planned: '600.10' },
    { period: 'quarterly', period_start: '2026-10-01', currency: 'USD', entry_type: 'income', category: 'Salary', planned: '600.10' },
    { period: 'weekly', period_start: '2026-10-26', currency: 'USD', entry_type: 'income', category: 'Salary', planned: '777.00' },
    { period: 'monthly', period_start: '2026-11-01', currency: 'USD', entry_type: 'income', category: 'Salary', planned: '600.20' },
  ]);
  assert.equal(datasets.accounts.find(row => row.id === savings).is_archived, true);
  const salary = datasets.transactions.find(row => row.id === legacy);
  assert.equal(salary.amount, '500.00');
  assert.equal(salary.transaction_date, '2026-11-01');
  const emptyOwner = randomUUID();
  await pg.query('INSERT INTO users VALUES ($1)', [emptyOwner]);
  const emptyExport = await (await call(exportPath, 'GET', null, emptyOwner)).json();
  assert.ok(Object.values(emptyExport.datasets).every(rows => rows.length === 0));

  await migrate('055_add_gmail_receipt_pilot.sql');
  await migrate('056_add_gmail_receipt_discovery.sql');
  await migrate('057_add_gmail_mailbox_connections.sql');
  await migrate('058_add_gmail_receipt_history.sql');
  await migrate('079_add_gmail_reconnect_status.sql');
  await migrate('059_expand_gmail_receipt_discovery.sql');
  await migrate('062_archive_overdue_receipt_drafts.sql');
  const receipts = '/finance-receipts';
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api${receipts}`)).status, 401);
  const [matchingExpense, otherExpense] = Array.from({ length: 2 }, randomUUID);
  await pg.query(`INSERT INTO transactions (id, user_id, type, amount, category, description, transaction_date)
    VALUES ($1, $2, 'expense', '12.50', 'Food', 'Test shop', '2026-03-01'),
    ($3, $4, 'expense', '12.50', 'Food', 'Other user shop', '2026-03-01')`,
  [matchingExpense, user, otherExpense, other]);
  const text = 'Merchant: Sample Shop\nAmount: 12.50\nAmount: 17.50\nDate: 03/01/2026\nSynthetic private footer';
  const duplicate = await Promise.all([call(receipts, 'POST', { text }), call(receipts, 'POST', { text: text.replaceAll('\n', '\r\n') })]);
  assert.deepEqual(duplicate.map(response => response.status).sort(), [201, 409]);
  const [draft] = await (await call(receipts)).json();
  assert.deepEqual(draft, {
    id: draft.id, merchant: 'Sample Shop', amount: null, currency: null, receipt_date: null, transaction_id: null,
    gmail_source: false, gmail_mailbox: null, gmail_kind: null, archived_at: null, reminder_added_at: null,
    review_kind: null, review_category_kind: null, review_category: null, review_frequency: 'once', schedule_id: null, can_remember: false,
  });
  assert.deepEqual(await (await call(receipts, 'GET', null, other)).json(), []);
  const draftPath = `${receipts}/${draft.id}`;
  const receiptDetails = { merchant: draft.merchant, amount: '12.5', currency: 'USD', receipt_date: '2026-03-01' };
  assert.equal((await call(draftPath, 'PUT', receiptDetails, other)).status, 404);
  assert.deepEqual(await (await call(`${draftPath}/matches`, 'GET', null, other)).json(), []);
  const savedReceipt = await call(draftPath, 'PUT', receiptDetails);
  assert.equal(savedReceipt.status, 200);
  assert.equal((await savedReceipt.json()).amount, '12.50');
  assert.deepEqual((await (await call(`${draftPath}/matches`)).json()).map(row => row.id), [matchingExpense]);
  assert.equal((await call(`${draftPath}/archive`, 'PATCH', { archived: true })).status, 200);
  assert.deepEqual(await (await call(`${draftPath}/matches`)).json(), []);
  assert.equal((await call(`${draftPath}/link`, 'POST', { transaction_id: matchingExpense })).status, 409);
  assert.equal((await call(draftPath, 'DELETE')).status, 404);
  assert.equal((await call(`${draftPath}/archive`, 'PATCH', { archived: false })).status, 200);
  assert.equal((await call(`${draftPath}/link`, 'POST', { transaction_id: otherExpense })).status, 409);
  assert.equal((await call(`${draftPath}/link`, 'POST', { transaction_id: matchingExpense })).status, 204);
  assert.equal((await call(receipts, 'POST', { text: 'Merchant: Batch archive sample' })).status, 201);
  assert.equal((await call(receipts, 'POST', { text: 'Merchant: Other owner receipt' }, other)).status, 201);
  const batchDraft = (await (await call(receipts)).json()).find(row => row.merchant === 'Batch archive sample');
  const otherDraft = (await (await call(receipts, 'GET', null, other)).json()).find(row => row.merchant === 'Other owner receipt');
  const bulkPath = `${receipts}/archive`;
  assert.equal((await call(bulkPath, 'PATCH', { ids: [draft.id, 'invalid'] })).status, 400);
  assert.equal((await (await call(receipts)).json()).find(row => row.id === draft.id).archived_at, null);
  const bulkResponse = await call(bulkPath, 'PATCH', { ids: [draft.id, batchDraft.id, draft.id, otherDraft.id] });
  assert.equal(bulkResponse.status, 200);
  const archivedBatch = await bulkResponse.json();
  assert.equal(archivedBatch.skipped, 1);
  assert.deepEqual(new Set(archivedBatch.archived.map(row => row.id)), new Set([draft.id, batchDraft.id]));
  assert.ok(archivedBatch.archived.every(row => row.archived_at));
  assert.equal((await (await call(receipts, 'GET', null, other)).json()).find(row => row.id === otherDraft.id).archived_at, null);
  assert.deepEqual(await (await call(bulkPath, 'PATCH', { ids: [batchDraft.id] })).json(),
    { archived: [], skipped: 1, archiveStamp: null });
  const archivedLinked = archivedBatch.archived.find(row => row.id === draft.id);
  assert.ok(archivedLinked.archived_at);
  assert.equal(archivedLinked.transaction_id, matchingExpense);
  assert.deepEqual(await (await call(`${draftPath}/archive`, 'PATCH', { archived: false })).json(),
    { ...archivedLinked, archived_at: null });
  assert.equal((await call(`${draftPath}/archive`, 'PATCH', { archived: true })).status, 200);
  const restorePath = `${receipts}/restore-archive`;
  const undoBatch = { ids: [draft.id, batchDraft.id, otherDraft.id], archiveStamp: archivedBatch.archiveStamp };
  assert.deepEqual(await (await call(restorePath, 'PATCH', undoBatch, other)).json(), { restored: [], skipped: 3 });
  const restoredBatch = await (await call(restorePath, 'PATCH', undoBatch)).json();
  assert.deepEqual(restoredBatch.restored.map(row => [row.id, row.archived_at]), [[batchDraft.id, null]]);
  assert.equal(restoredBatch.skipped, 2);
  assert.ok((await (await call(receipts)).json()).find(row => row.id === draft.id).archived_at);
  const expiredStamp = '2020-01-01T00:00:00.000000Z';
  await pg.query('UPDATE finance_receipt_drafts SET archived_at = $1 WHERE id = $2', [expiredStamp, draft.id]);
  assert.deepEqual(await (await call(restorePath, 'PATCH', { ids: [draft.id], archiveStamp: expiredStamp })).json(),
    { restored: [], skipped: 1 });
  assert.equal((await call(`${draftPath}/archive`, 'PATCH', { archived: false })).status, 200);
  assert.equal((await call(`${receipts}/${batchDraft.id}`, 'DELETE')).status, 204);
  assert.equal((await call(`${receipts}/${otherDraft.id}`, 'DELETE', null, other)).status, 204);
  assert.equal((await call(draftPath, 'DELETE', null, other)).status, 404);
  assert.equal((await call(draftPath, 'DELETE')).status, 204);
  assert.deepEqual(await (await call(receipts)).json(), []);
  assert.equal((await pg.query('SELECT COUNT(*) FROM transactions')).rows[0].count, String(Number(countBeforeContributions) + 2));

  const gmailPath = '/integrations/gmail';
  assert.deepEqual(await (await call(gmailPath)).json(), { available: false });
  const gmailScope = 'https://www.googleapis.com/auth/gmail.readonly';
  const originalEnv = {};
  const gmailEnv = {
    GMAIL_INTEGRATION_ENABLED: 'true', GMAIL_CLIENT_ID: 'test-client',
    GMAIL_CLIENT_SECRET: 'test-secret', GMAIL_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'),
    GMAIL_REDIRECT_URI: 'https://example.test/api/integrations/gmail/callback',
    GMAIL_RETURN_URL: 'https://example.test/dashboard/finance',
  };
  for (const [name, value] of Object.entries(gmailEnv)) {
    originalEnv[name] = process.env[name];
    process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  let googleExchanges = 0;
  let refreshFailure;
  let revocations = 0;
  let messageReads = 0;
  let googleMailbox = 'primary@example.test';
  let hasLabel = true;
  const historyRequests = [];
  let noHistoryMatches = false;
  let includeRefund = false;
  const notices = {
    'delivery-order': ['Thanks for your delivery order', '<table><tr><td>Order total</td><td>CAD&nbsp;91.25</td></tr></table><img src="https://example.test/track">'],
    'sent-transfer': ['Notification - Your $45.00 to Sample Payee was sent', ''],
    'scheduled-transfer': ['Your Funds Transfer Has Been Scheduled', ''],
    'scheduled-payment': ['Your AutoPay is set for Dec 2, 2026', '<p>Payment amount: USD 40.86</p>'],
    'store-credit': ['You have a credit from SAMPLEMART20001576389745', ''],
    'subject-refund': ["You're getting a $9.92 refund: Sample case", ''],
  };
  const extraNotices = {
    'statement': ['Your Sample Mobile monthly statement', '<p>Amount due: CAD 31.25</p><p>Due on Dec 2, 2026</p>'],
    'named-receipt': ['Your receipt from Sample Store.', ''],
    'payment-received': ['Your payment has been received', '<p>Amount received: USD 11.00</p>'],
    'generic-bill': ['Bill', '<p>Balance due: USD 19.25</p>'],
    'subscription-receipt': ['Your Sample Fiber subscription receipt', ''],
    'delivery-subject-only': ['Thanks for your delivery order, Sample Customer', ''],
    'transfer-successful': ['Your transfer was successful', ''],
    'transfer-started': ['Your transfer has started', ''],
  };
  const discoveryCutover = Date.now() - 3_000;
  const received = {
    inbox: { merchant: 'Inbox Coffee', labels: ['INBOX'], subject: 'Your receipt', amount: 'Total paid: USD 11.00' },
    archived: { merchant: 'Archived Deli', labels: ['Other'], subject: 'Payment confirmation', amount: 'Amount paid: 23.00 USD' },
    unrelated: { merchant: 'Unrelated', labels: ['INBOX'], subject: 'Team meeting', amount: 'Total paid: USD 50.00' },
    noAmount: { merchant: 'Missing Amount', labels: ['INBOX'], subject: 'Invoice notice 12345678 person@example.test', amount: 'Check the attachment' },
    spam: { merchant: 'Spam Coffee', labels: ['SPAM'], subject: 'Receipt', amount: 'Total paid: USD 54.00' },
    prior: { merchant: 'Older Coffee', labels: ['INBOX'], subject: 'Receipt', amount: 'Total paid: USD 54.00' },
  };
  const cutover = Date.parse('2026-03-01T10:00:00Z');
  t.mock.method(global, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname === '127.0.0.1') return realFetch(input, options);
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
      googleExchanges++;
      if (options.body.get('grant_type') === 'authorization_code') assert.ok(options.body.get('code_verifier'));
      else {
        assert.equal(options.body.get('refresh_token'), 'test-refresh');
        if (refreshFailure) return Response.json({ error: refreshFailure }, { status: refreshFailure === 'invalid_grant' ? 400 : 503 });
      }
      return Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', scope: gmailScope });
    }
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/revoke') {
      assert.equal(options.body.get('token'), 'test-refresh');
      revocations++;
      return new Response(null, { status: 200 });
    }
    assert.equal(url.hostname, 'gmail.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer test-access');
    if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: googleMailbox });
    if (url.pathname.endsWith('/labels')) return Response.json({ labels: hasLabel ? [{ id: 'Label_1', name: 'LifeOS Receipts', type: 'user' }] : [] });
    if (url.pathname.endsWith('/messages')) {
      const query = url.searchParams.get('q');
      if (query.startsWith('before:')) {
        const page = url.searchParams.get('pageToken');
        historyRequests.push({ query, page });
        if (noHistoryMatches) return Response.json({});
        if (query.includes(' after:')) return Response.json({ messages: [{ id: 'inbox' }] });
        if (page === 'bill-page') return Response.json({ messages: Object.keys(extraNotices).map(id => ({ id })) });
        if (page) return Response.json({ messages: ['prior', 'ancient', ...Object.keys(notices).filter(id =>
          id !== 'subject-refund' || includeRefund)].map(id => ({ id })), nextPageToken: 'bill-page' });
        return Response.json({ messages: [{ id: 'inbox' }], nextPageToken: 'older-page' });
      }
      if (!hasLabel) {
        assert.equal(url.searchParams.has('labelIds'), false);
        assert.ok(url.searchParams.get('q').startsWith(`after:${discoveryCutover / 1000} {subject:"receipt"`));
        return Response.json({ messages: Object.keys(received).map(id => ({ id })) });
      }
      assert.equal(url.searchParams.get('labelIds'), 'Label_1');
      assert.equal(url.searchParams.get('q'), `after:${cutover / 1000}`);
      return Response.json({ messages: ['valid', 'old', 'wrong-label', 'attachment'].map(id => ({ id })) });
    }
    const id = url.pathname.split('/').pop();
    if (Object.hasOwn(notices, id) || Object.hasOwn(extraNotices, id)) {
      const [subject, html] = notices[id] ?? extraNotices[id];
      return Response.json({
        internalDate: String(Date.parse('2013-01-03T11:00:00Z')), labelIds: ['Other'],
        payload: { mimeType: 'text/html', headers: [{ name: 'Subject', value: subject }, {
          name: 'From', value: id === 'subject-refund' ? '"Sample Retailer" <orders@example.test>'
            : id === 'transfer-successful' || id === 'transfer-started' ? 'Sample Remittance <transfers@example.test>'
            : id === 'delivery-subject-only' ? 'Orders <orders@example.test>' : 'Demo Credit <demo@example.test>',
        }],
          body: { data: Buffer.from(html).toString('base64url') } },
      });
    }
    if (id === 'ancient') {
      return Response.json({
        internalDate: String(Date.parse('2012-01-03T11:00:00Z')), labelIds: ['Other'],
        payload: { mimeType: 'text/plain', headers: [{ name: 'Subject', value: 'Receipt' }],
          body: { data: Buffer.from('Merchant: Old Archive\nTotal paid: USD 18.00\nDate: 2012-01-03').toString('base64url') } },
      });
    }
    if (Object.hasOwn(received, id)) {
      const { merchant, labels, subject, amount } = received[id];
      messageReads++;
      return Response.json({
        internalDate: String(discoveryCutover + (id === 'prior' ? -100 : 100)),
        labelIds: labels,
        payload: { mimeType: 'text/plain', headers: [{ name: 'Subject', value: subject }],
          body: { data: Buffer.from(`Merchant: ${merchant}\n${amount}\nDate: 2026-11-05`).toString('base64url') } },
      });
    }
    assert.ok(['valid', 'old', 'wrong-label', 'attachment'].includes(id));
    messageReads++;
    return Response.json({
      internalDate: String(cutover + (id === 'old' ? -100 : 100)),
      labelIds: [id === 'wrong-label' ? 'Other' : 'Label_1'],
      payload: { mimeType: 'text/plain', filename: id === 'attachment' ? 'file.txt' : '',
        body: { data: Buffer.from('Merchant: Test Gmail Shop\nAmount: 12.50\nCurrency: USD\nDate: 2026-03-01').toString('base64url') } },
    });
  });
  const listGmail = owner => call(gmailPath, 'GET', null, owner).then(response => response.json());
  assert.deepEqual(await listGmail(other), { available: true, connections: [] });
  const connectGmail = async (owner = user, reconnectId) => {
    const response = await call(`${gmailPath}/connect`, 'POST', reconnectId ? { reconnectId } : null, owner);
    assert.equal(response.status, 200);
    return new URL((await response.json()).url);
  };
  const authUrl = await connectGmail();
  assert.equal(authUrl.searchParams.get('scope'), gmailScope);
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authUrl.searchParams.get('prompt'), 'select_account consent');
  assert.equal(authUrl.searchParams.has('login_hint'), false);
  const callback = state => realFetch(`http://127.0.0.1:${server.address().port}/api${gmailPath}/callback?code=test-code&state=${state}`, { redirect: 'manual' });
  const finish = (state, owner = user, fullHistory = false) => call(`${gmailPath}/finish`, 'POST', { state, code: 'test-code', fullHistory }, owner);
  assert.match((await callback('invalid')).headers.get('location'), /gmail=error/);
  await pg.query('UPDATE gmail_receipt_oauth_attempts SET expires_at = clock_timestamp() WHERE user_id = $1', [user]);
  assert.equal((await finish(authUrl.searchParams.get('state'))).status, 409);
  assert.equal(googleExchanges, 0);
  const state = (await connectGmail()).searchParams.get('state');
  const redirect = new URL((await callback(state)).headers.get('location'));
  assert.equal(redirect.searchParams.get('gmail'), 'finish');
  assert.equal(redirect.searchParams.has('code'), false);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(redirect.hash.slice(1))), { state, code: 'test-code' });
  assert.equal((await finish(state, other)).status, 409);
  assert.equal(googleExchanges, 0);
  assert.equal((await finish(state)).status, 204);
  assert.equal((await finish(state)).status, 409);
  assert.equal(googleExchanges, 1);
  const [{ id: primaryId }] = (await listGmail()).connections;
  const action = (id, name, owner = user) => call(`${gmailPath}/${id}/${name}`, 'POST', null, owner);
  const storedGrant = (await pg.query('SELECT refresh_credential FROM gmail_receipt_connections WHERE user_id = $1', [user])).rows[0];
  assert.notEqual(storedGrant.refresh_credential, 'test-refresh');
  await pg.query('UPDATE gmail_receipt_connections SET connected_at = $1 WHERE user_id = $2', [new Date(cutover), user]);
  const syncReceipts = (id = primaryId, owner = user) => action(id, 'sync', owner).then(response => response.json());
  const { skipReasons, search: firstSearch, ...firstSync } = await syncReceipts();
  assert.deepEqual(firstSync, { created: 1, skipped: 3, more: false });
  assert.deepEqual(firstSearch, { olderHistory: false, candidates: 4, alreadyChecked: 0 });
  assert.deepEqual(skipReasons, { duplicate: 0, unreadable: 1, missingAmount: 0, outsideSearch: 2 });
  const checkSync = async (result, expected) => {
    const { skipReasons: reasons, skipExamples, search, ...summary } = await result;
    assert.deepEqual(summary, expected);
    if (expected.skipped) assert.equal(Object.values(reasons).reduce((total, count) => total + count, 0), expected.skipped);
  };
  await checkSync(syncReceipts(), { created: 0, skipped: 1, more: false });
  assert.equal(messageReads, 5);
  const [gmailDraft] = await (await call(receipts)).json();
  assert.deepEqual([gmailDraft.merchant, gmailDraft.amount, gmailDraft.currency, gmailDraft.receipt_date],
    ['Test Gmail Shop', '12.50', 'USD', '2026-03-01']);
  assert.equal(gmailDraft.gmail_mailbox, 'primary@example.test');
  assert.equal((await action(primaryId, 'pause', other)).status, 404);
  assert.equal((await action(primaryId, 'sync', other)).status, 404);
  assert.equal((await action(primaryId, 'disconnect', other)).status, 404);
  assert.equal((await action(primaryId, 'pause')).status, 204);
  assert.equal((await action(primaryId, 'sync')).status, 409);
  assert.equal((await action(primaryId, 'resume')).status, 204);
  assert.equal((await call(receipts, 'POST', { text: 'Merchant: Manual fallback' })).status, 201);
  assert.equal((await call(`${gmailPath}/delete-drafts`, 'POST')).status, 204);
  await checkSync(syncReceipts(), { created: 0, skipped: 1, more: false });
  assert.deepEqual((await (await call(receipts)).json()).map(draft => draft.merchant), ['Manual fallback']);
  hasLabel = false;
  googleMailbox = 'secondary@example.test';
  assert.equal((await finish((await connectGmail()).searchParams.get('state'))).status, 204);
  assert.equal((await finish((await connectGmail(other)).searchParams.get('state'), other)).status, 409);
  assert.deepEqual((await listGmail(other)).connections, []);
  const secondary = (await listGmail()).connections.find(item => item.mailbox === googleMailbox);
  assert.ok(secondary && secondary.id !== primaryId);
  assert.equal((await listGmail()).connections.length, 2);
  const { runScheduledGmailReceiptSync } = require('../dist/routes/gmail-receipts');
  const beforeDiscovery = googleExchanges;
  await runScheduledGmailReceiptSync();
  assert.equal(googleExchanges, beforeDiscovery);
  assert.equal((await action(secondary.id, 'enable-discovery', other)).status, 404);
  assert.equal((await action(secondary.id, 'enable-discovery')).status, 204);
  const prepareDiscovery = id => pg.query('UPDATE gmail_receipt_connections SET discovery_enabled_at = $1, connected_at = $2, next_sync_at = clock_timestamp() WHERE id = $3',
    [new Date(discoveryCutover), new Date(cutover), id]);
  await prepareDiscovery(secondary.id);
  const beforeReads = messageReads;
  await crashWorker('gmail');
  assert.equal((await pg.query('SELECT 1 FROM gmail_receipt_connections WHERE id = $1 AND next_sync_at > clock_timestamp()',
    [secondary.id])).rowCount, 1);
  await runScheduledGmailReceiptSync();
  assert.equal(messageReads, beforeReads);
  await pg.query('UPDATE gmail_receipt_connections SET next_sync_at = clock_timestamp() WHERE id = $1', [secondary.id]);
  await Promise.all([runScheduledGmailReceiptSync(), runScheduledGmailReceiptSync()]);
  assert.equal(messageReads - beforeReads, Object.keys(received).length);
  assert.deepEqual((await (await call(receipts)).json()).filter(draft => draft.amount).map(draft =>
    [draft.merchant, draft.amount, draft.currency]).sort(),
  [['Archived Deli', '23.00', 'USD'], ['Inbox Coffee', '11.00', 'USD']]);
  await runScheduledGmailReceiptSync();
  assert.equal(messageReads - beforeReads, Object.keys(received).length);
  googleMailbox = 'third@example.test';
  assert.equal((await finish((await connectGmail()).searchParams.get('state'))).status, 204);
  const third = (await listGmail()).connections.find(item => item.mailbox === googleMailbox);
  await prepareDiscovery(third.id);
  await checkSync(syncReceipts(third.id), { created: 0, skipped: 6, more: false });
  assert.equal((await action(primaryId, 'disconnect')).status, 204);
  assert.equal(revocations, 1);
  assert.equal((await action(primaryId, 'sync')).status, 404);
  assert.deepEqual((await listGmail()).connections.map(item => item.mailbox).sort(), ['secondary@example.test', 'third@example.test']);
  googleMailbox = 'other@example.test';
  assert.equal((await finish((await connectGmail(other)).searchParams.get('state'), other)).status, 204);
  const [{ id: otherMailboxId }] = (await listGmail(other)).connections;
  await prepareDiscovery(otherMailboxId);
  const withExamples = await syncReceipts(otherMailboxId, other);
  await checkSync(withExamples, { created: 2, skipped: 4, more: false });
  assert.deepEqual(withExamples.skipExamples.missingAmount, ['Invoice notice [number] [email]']);
  assert.ok((await (await call(receipts, 'GET', null, other)).json()).every(draft => draft.gmail_mailbox === 'other@example.test'));
  assert.equal((await action(third.id, 'disable-discovery')).status, 204);
  assert.equal((await action(otherMailboxId, 'disable-discovery', other)).status, 204);
  const afterDiscovery = googleExchanges;
  assert.equal((await action(secondary.id, 'pause')).status, 204);
  await runScheduledGmailReceiptSync();
  assert.equal((await action(secondary.id, 'resume')).status, 204);
  assert.equal((await action(secondary.id, 'disable-discovery')).status, 204);
  await runScheduledGmailReceiptSync();
  assert.equal(googleExchanges, afterDiscovery);
  googleMailbox = secondary.mailbox;
  assert.equal((await finish((await connectGmail(other)).searchParams.get('state'), other, true)).status, 409);
  assert.equal((await finish((await connectGmail()).searchParams.get('state'), user, true)).status, 204);
  const updatedConnections = (await listGmail()).connections;
  assert.equal(updatedConnections.length, 2);
  assert.ok(updatedConnections.some(item => item.id === secondary.id && item.autoDiscovery && item.fullHistory));
  await checkSync(syncReceipts(secondary.id), { created: 0, skipped: 1, more: true });
  assert.equal((await listGmail()).connections.find(item => item.id === secondary.id).backfilling, true);
  await pg.query('UPDATE gmail_receipt_connections SET next_sync_at = clock_timestamp() WHERE id = $1', [secondary.id]);
  await runScheduledGmailReceiptSync();
  await checkSync(syncReceipts(secondary.id), { created: 8, skipped: 0, more: false });
  assert.deepEqual(historyRequests.map(({ page }) => page), [null, 'older-page', 'bill-page']);
  assert.ok(historyRequests.every(({ query }) => query === historyRequests[0].query));
  assert.doesNotMatch(historyRequests[0].query, /\bafter:/);
  assert.equal((await listGmail()).connections.find(item => item.id === secondary.id).backfilling, false);
  const historyDrafts = await (await call(receipts)).json();
  assert.ok(historyDrafts.some(draft => draft.merchant === 'Old Archive' && draft.receipt_date === '2012-01-03'));
  assert.ok(historyDrafts.some(draft => draft.merchant === 'Older Coffee'));
  assert.equal(historyDrafts.filter(draft => draft.merchant === 'Inbox Coffee').length, 1);
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'bill' && draft.merchant === 'Sample Mobile' && draft.receipt_date === '2026-12-02'));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'bill' && draft.amount === '19.25'));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'purchase' && draft.merchant === 'Sample Store' && draft.amount === null));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'purchase' && draft.merchant === 'Sample Fiber'
    && draft.amount === null && draft.receipt_date === null));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'purchase' && draft.merchant === null
    && draft.amount === null && draft.receipt_date === null));
  assert.equal(historyDrafts.filter(draft => draft.gmail_kind === 'transfer' && draft.merchant === 'Sample Remittance'
    && draft.amount === null && draft.receipt_date === null).length, 2);
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'payment' && draft.amount === '11.00'));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'purchase' && draft.amount === '91.25' && draft.currency === 'CAD'));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'transfer' && draft.merchant === 'Sample Payee'
    && draft.amount === '45.00' && draft.currency === 'USD'));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'scheduled_transfer' && draft.amount === null));
  assert.ok(historyDrafts.some(draft => draft.gmail_kind === 'credit' && draft.merchant === 'SAMPLEMART' && draft.amount === null));
  const autoPay = historyDrafts.find(draft => draft.gmail_kind === 'scheduled_payment');
  assert.equal(autoPay.receipt_date, '2026-12-02');
  const reminderPath = `${receipts}/${autoPay.id}/reminder-match`;
  const createReminder = `${receipts}/${autoPay.id}/payment-reminder`;
  assert.equal((await call(reminderPath, 'GET', null, other)).status, 404);
  const { rows: [{ id: demoLoan }, { id: foreignLoan }] } = await pg.query(`INSERT INTO financial_accounts (user_id, name, account_type, currency, institution_name)
    VALUES ($1, 'Demo Loan', 'loan', 'USD', 'Test Bank'), ($2, 'Private Loan', 'loan', 'USD', 'Test Bank') RETURNING id`, [user, other]);
  const unmatched = await (await call(reminderPath)).json();
  assert.equal(unmatched.status, 'unconfirmed');
  assert.ok(unmatched.accounts.some(account => account.id === demoLoan && account.institution === 'Test Bank'));
  assert.ok(unmatched.accounts.every(account => account.id !== foreignLoan));
  const loanRequest = { account_id: demoLoan, payment_due_date: autoPay.receipt_date, repeat_monthly: false };
  assert.equal((await call(createReminder, 'POST', { ...loanRequest, account_id: foreignLoan })).status, 409);
  assert.equal((await call(createReminder, 'POST', loanRequest, other)).status, 409);
  assert.equal((await call(createReminder, 'POST', { ...loanRequest, payment_due_date: '2026-12-03' })).status, 409);
  assert.equal((await call(createReminder, 'POST', loanRequest)).status, 201);
  assert.ok((await (await call('/financial-accounts/payment-reminders')).json()).some(reminder =>
    reminder.id === demoLoan && reminder.payment_due_date === autoPay.receipt_date && !reminder.payment_repeats_monthly
    && reminder.payment_reminder_amount === '40.86'));
  const { rows: [{ id: demoCard }] } = await pg.query(`INSERT INTO financial_accounts (user_id, name, account_type, currency, institution_name)
    VALUES ($1, 'Demo Card', 'credit_card', 'USD', 'Demo Credit') RETURNING id`, [user]);
  const noReminder = await (await call(reminderPath)).json();
  assert.equal(noReminder.status, 'no_reminder');
  assert.equal(noReminder.accountId, demoCard);
  const cardRequest = { ...loanRequest, account_id: demoCard, repeat_monthly: true };
  assert.equal((await call(createReminder, 'POST', cardRequest)).status, 201);
  assert.ok((await (await call('/financial-accounts/payment-reminders')).json()).some(reminder =>
    reminder.id === demoCard && reminder.payment_due_date === autoPay.receipt_date && reminder.payment_repeats_monthly));
  const exact = await (await call(reminderPath)).json();
  assert.equal(exact.status, 'match');
  assert.equal(exact.alreadyAdded, true);
  await pg.query('UPDATE financial_accounts SET minimum_payment = 25.00 WHERE id = $1', [demoCard]);
  assert.deepEqual((await (await call(reminderPath)).json()).amountDifference,
    { scheduledAmount: '40.86', savedMinimum: '25.00', currency: 'USD' });
  await pg.query("UPDATE finance_receipt_drafts SET currency = 'CAD' WHERE id = $1", [autoPay.id]);
  const mixedCurrency = await (await call(reminderPath)).json();
  assert.equal(mixedCurrency.alreadyAdded, false);
  assert.equal(mixedCurrency.amountDifference, undefined);
  await pg.query("UPDATE finance_receipt_drafts SET currency = 'USD' WHERE id = $1", [autoPay.id]);
  assert.deepEqual(await (await call(`${receipts}/${autoPay.id}/matches`)).json(), []);
  const { rows: [{ id: resolutionDraft }] } = await pg.query(`INSERT INTO finance_receipt_drafts
    (user_id, fingerprint, merchant, amount, currency, receipt_date, gmail_source, gmail_kind)
    VALUES ($1, repeat('f', 64), 'Demo Credit', '42.15', 'USD', '2026-12-03', TRUE, 'scheduled_payment') RETURNING id`, [user]);
  const resolutionPath = `${receipts}/${resolutionDraft}/reminder-resolution`;
  const resolution = { action: 'override', account_id: demoCard, payment_due_date: '2026-12-03', amount: '42.15',
    currency: 'USD', saved_due_date: '2026-12-02', saved_amount: '40.86' };
  assert.equal((await call(resolutionPath, 'POST', { ...resolution, action: 'mark_added' })).status, 409);
  assert.equal((await call(resolutionPath, 'POST', resolution, other)).status, 409);
  assert.equal((await call(resolutionPath, 'POST', resolution)).status, 204);
  assert.equal((await call(resolutionPath, 'POST', resolution)).status, 409);
  assert.equal((await call(resolutionPath, 'POST', {
    ...resolution, action: 'mark_added', saved_due_date: '2026-12-03', saved_amount: '42.15',
  })).status, 204);
  assert.ok((await (await call(receipts)).json()).find(draft => draft.id === resolutionDraft).reminder_added_at);
  assert.equal((await (await call(reminderPath)).json()).status, 'different_date');
  assert.equal((await call(createReminder, 'POST', cardRequest)).status, 409);
  assert.deepEqual((await pg.query(`SELECT payment_due_date::text AS due, minimum_payment, payment_reminder_amount, payment_repeat_day
    FROM financial_accounts WHERE id = $1`, [demoCard])).rows[0],
    { due: '2026-12-03', minimum_payment: '25.00', payment_reminder_amount: '42.15', payment_repeat_day: 3 });
  const transferDraft = historyDrafts.find(draft => draft.gmail_kind === 'transfer' && draft.receipt_date === null);
  const archivePath = `${receipts}/${transferDraft.id}/archive`;
  assert.equal((await call(archivePath, 'PATCH', { archived: true }, other)).status, 409);
  const purchaseDraft = historyDrafts.find(draft => draft.merchant === 'Old Archive');
  const archiveResponse = await call(archivePath, 'PATCH', { archived: true });
  assert.equal(archiveResponse.status, 200);
  const archivedTransfer = await archiveResponse.json();
  assert.ok(archivedTransfer.archived_at);
  assert.equal((await call(archivePath, 'PATCH', { archived: true })).status, 409);
  assert.equal((await (await call(receipts)).json()).find(draft => draft.id === transferDraft.id).archived_at, archivedTransfer.archived_at);
  assert.equal((await call(`${receipts}/${transferDraft.id}`, 'PUT', {
    merchant: transferDraft.merchant, amount: transferDraft.amount, currency: transferDraft.currency, receipt_date: transferDraft.receipt_date,
  })).status, 404);
  const restoreResponse = await call(archivePath, 'PATCH', { archived: false });
  assert.equal(restoreResponse.status, 200);
  assert.deepEqual(await restoreResponse.json(), { ...archivedTransfer, archived_at: null });
  const addedPath = `${receipts}/${resolutionDraft}/archive`;
  const archivedAdded = await (await call(addedPath, 'PATCH', { archived: true })).json();
  assert.ok(archivedAdded.archived_at);
  assert.ok(archivedAdded.reminder_added_at);
  assert.deepEqual(await (await call(addedPath, 'PATCH', { archived: false })).json(),
    { ...archivedAdded, archived_at: null });
  await pg.query("UPDATE finance_receipt_drafts SET receipt_date = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date + 1 WHERE id = $1", [autoPay.id]);
  assert.equal((await call(`${receipts}/${autoPay.id}/archive`, 'PATCH', { archived: true })).status, 200);
  assert.equal((await call(reminderPath)).status, 404);
  assert.equal((await pg.query('SELECT payment_due_date::text AS due FROM financial_accounts WHERE id = $1', [demoCard])).rows[0].due, '2026-12-03');
  const receiptExpense = { type: 'expense', amount: purchaseDraft.amount, category: 'Food',
    transaction_date: purchaseDraft.receipt_date, description: purchaseDraft.merchant, receipt_draft_id: purchaseDraft.id };
  assert.equal(purchaseDraft.transaction_id, null);
  assert.equal((await call('/transactions', 'POST', receiptExpense, other)).status, 409);
  assert.equal((await call('/transactions', 'POST', { ...receiptExpense, receipt_draft_id: autoPay.id })).status, 409);
  assert.equal((await call('/transactions', 'POST', { ...receiptExpense, financial_account_id: savedLoan.id })).status, 400);
  const expenseResponses = await Promise.all([call('/transactions', 'POST', receiptExpense), call('/transactions', 'POST', receiptExpense)]);
  assert.deepEqual(expenseResponses.map(response => response.status).sort(), [201, 409]);
  const expense = await expenseResponses.find(response => response.status === 201).json();
  assert.equal((await (await call(receipts)).json()).find(draft => draft.id === purchaseDraft.id).transaction_id, expense.id);
  t.mock.timers.tick(60_000);
  assert.deepEqual(await syncReceipts(secondary.id), { created: 0, skipped: 0, more: false,
    search: { olderHistory: false, candidates: 1, alreadyChecked: 1 } });
  assert.match(historyRequests[3].query, /\bafter:/);
  const { hashReceiptSource } = require('../dist/utils/receiptDrafts');
  await pg.query(`INSERT INTO gmail_receipt_processed (user_id, source_hash, discovery_only, history_checked, expanded_checked)
    VALUES ($1, $2, TRUE, TRUE, TRUE)`, [user, hashReceiptSource(`${secondary.mailbox}:subject-refund`)]);
  await migrate('061_recheck_gmail_refund_notices.sql');
  includeRefund = true;
  assert.equal((await listGmail()).connections.find(item => item.id === secondary.id).backfilling, true);
  assert.deepEqual(await syncReceipts(secondary.id), { created: 0, skipped: 0, more: true,
    search: { olderHistory: true, candidates: 1, alreadyChecked: 1 } });
  assert.doesNotMatch(historyRequests[4].query, /\bafter:/);
  const refundSync = await syncReceipts(secondary.id);
  assert.equal(refundSync.created, 1);
  assert.equal(refundSync.search.olderHistory, true);
  assert.ok((await (await call(receipts)).json()).some(draft =>
    draft.gmail_kind === 'credit' && draft.amount === '9.92' && draft.currency === 'USD' && draft.merchant === 'Sample Retailer'));
  noHistoryMatches = true;
  assert.deepEqual(await syncReceipts(secondary.id), { created: 0, skipped: 0, more: false,
    search: { olderHistory: true, candidates: 0, alreadyChecked: 0 } });
  googleMailbox = 'new-history@example.test';
  assert.equal((await finish((await connectGmail()).searchParams.get('state'), user, true)).status, 204);
  const newConnection = (await listGmail()).connections.find(item => item.mailbox === googleMailbox);
  assert.ok(newConnection.autoDiscovery && newConnection.fullHistory && newConnection.backfilling);
  const savedBeforeReconnect = (await (await call(receipts)).json()).map(draft => draft.id).sort();
  refreshFailure = 'temporarily_unavailable';
  assert.equal((await action(newConnection.id, 'sync')).status, 502);
  assert.equal((await listGmail()).connections.find(item => item.id === newConnection.id).reconnectRequired, false);
  refreshFailure = 'invalid_grant';
  const invalidGrant = await action(newConnection.id, 'sync');
  assert.equal(invalidGrant.status, 409);
  assert.equal((await invalidGrant.json()).code, 'GMAIL_RECONNECT_REQUIRED');
  const afterInvalidGrant = googleExchanges;
  assert.equal((await action(newConnection.id, 'sync')).status, 409);
  assert.equal(googleExchanges, afterInvalidGrant);
  assert.equal((await listGmail()).connections.find(item => item.id === newConnection.id).reconnectRequired, true);
  refreshFailure = undefined;
  assert.equal((await action(secondary.id, 'sync')).status, 200);
  assert.equal((await call(`${gmailPath}/connect`, 'POST', { reconnectId: newConnection.id }, other)).status, 404);
  const reconnect = await connectGmail(user, newConnection.id);
  assert.equal(reconnect.searchParams.get('login_hint'), newConnection.mailbox);
  googleMailbox = secondary.mailbox;
  assert.equal((await finish(reconnect.searchParams.get('state'))).status, 409);
  assert.equal((await listGmail()).connections.find(item => item.id === newConnection.id).reconnectRequired, true);
  googleMailbox = newConnection.mailbox;
  assert.equal((await finish((await connectGmail(user, newConnection.id)).searchParams.get('state'))).status, 204);
  assert.equal((await listGmail()).connections.find(item => item.id === newConnection.id).reconnectRequired, false);
  assert.equal((await action(newConnection.id, 'sync')).status, 200);
  assert.deepEqual((await (await call(receipts)).json()).map(draft => draft.id).sort(), savedBeforeReconnect);
  const previousDraft = historyDrafts.find(draft => draft.gmail_kind === 'scheduled_transfer' && draft.amount === null);
  const canadianDraft = historyDrafts.find(draft => draft.currency === 'CAD');
  const manualDraft = historyDrafts.find(draft => draft.merchant === 'Manual fallback');
  await pg.query('UPDATE finance_receipt_drafts SET currency = NULL WHERE id = $1', [previousDraft.id]);
  await migrate('060_default_gmail_receipt_currency.sql');
  const migratedDrafts = await (await call(receipts)).json();
  assert.deepEqual([previousDraft, canadianDraft, manualDraft].map(original => {
    const updated = migratedDrafts.find(draft => draft.id === original.id);
    return [updated.currency, updated.amount];
  }), [['USD', null], ['CAD', canadianDraft.amount], [null, manualDraft.amount]]);
  assert.equal((await pg.query('SELECT COUNT(*) FROM transactions')).rows[0].count, String(Number(countBeforeContributions) + 3));

  await t.test('receipt routing only applies to matching patterns and keeps the ledger and existing schedules unchanged', async () => {
    const { insertReceiptDraft, receiptDraftValues } = require('../dist/utils/receiptDrafts');
    const owner = randomUUID();
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    const request = (path, method, body) => call(`${receipts}${path}`, method, body, owner);
    const readDrafts = async () => (await request('')).json();
    const notices = async (date, amount, sender = 'billing@maple.example.test', kind = 'bill', noticeOwner = owner) => {
      const text = `Merchant: Maple Internet\nAmount: ${amount}\nCurrency: USD\nDate: ${date}`;
      const notice = { kind, merchant: 'Maple Internet', date };
      await pg.query(insertReceiptDraft, receiptDraftValues(noticeOwner, text, 'routing@example.test',
        notice, `Maple statement ${date} amount $${amount}`, '', sender));
      const response = await call(receipts, 'GET', null, noticeOwner);
      return (await response.json()).find(row => row.receipt_date === date);
    };
    const first = await notices('2026-01-31', '65.00');
    assert.equal(first.review_kind, 'bill');
    const classification = { kind: 'bill', frequency: 'monthly', category_kind: 'expense', category: 'Housing & Utilities', remember: true };
    assert.equal((await request(`/${first.id}/classification`, 'PATCH', classification)).status, 200);
    assert.equal((await call(`${receipts}/${first.id}/classification`, 'PATCH', classification, other)).status, 409);
    const keep = (id, scheduleId) => request(`/${id}/keep-schedule`, 'POST', scheduleId ? { schedule_id: scheduleId } : {});
    const response = await keep(first.id);
    assert.equal(response.status, 200);
    const { schedule_id: scheduleId } = await response.json();
    assert.ok((await readDrafts()).find(row => row.id === first.id).reminder_added_at);
    assert.equal((await keep(first.id)).status, 409);

    const later = await notices('2026-02-28', '68.00');
    assert.deepEqual([later.review_kind, later.review_category, later.review_frequency, later.amount, later.reminder_added_at],
      ['bill', 'Housing & Utilities', 'monthly', '68.00', null]);
    const otherSender = await notices('2026-03-31', '70.00', 'statements@another.example.test');
    assert.equal(otherSender.review_category, null);
    assert.equal((await notices('2026-04-30', '75.00', undefined, 'purchase')).review_kind, 'expense');
    assert.equal((await notices('2026-05-31', '76.00', undefined, 'bill', other)).review_category, null);
    const candidates = await (await request(`/${later.id}/schedule-matches`)).json();
    assert.deepEqual(candidates.map(candidate => candidate.id), [scheduleId]);
    assert.equal((await keep(later.id)).status, 409);
    assert.equal((await keep(later.id, scheduleId)).status, 200);
    assert.deepEqual((await (await request('/schedules')).json()).map(item => [item.id, item.amount, item.due_on]),
      [[scheduleId, '65.00', '2026-01-31']]);
    const complete = (id, due_on, who = owner) => call(`${receipts}/schedules/${id}/complete`, 'POST', { due_on }, who);
    assert.equal((await complete(scheduleId, '2026-01-31', other)).status, 409);
    assert.equal((await (await complete(scheduleId, '2026-01-31')).json()).due_on, '2026-02-28');
    assert.equal((await complete(scheduleId, '2026-01-31')).status, 409);
    assert.equal((await (await complete(scheduleId, '2026-02-28')).json()).due_on, '2026-03-31');
    const oneTime = await request('/schedules', 'POST', { kind: 'scheduled_transfer', label: 'Transfer to savings',
      due_on: '2026-10-30', frequency: 'once', amount: '100.00', currency: 'USD', category_kind: 'savings', category: 'Emergency Fund' });
    assert.equal(oneTime.status, 201);
    const saved = await oneTime.json();
    assert.ok((await (await complete(saved.id, saved.due_on)).json()).completed_at);
    assert.equal((await complete(saved.id, saved.due_on)).status, 409);
    assert.equal((await pg.query('SELECT COUNT(*) FROM transactions WHERE user_id = $1', [owner])).rows[0].count, '0');
  });

  const [cashA, cashB, outside, balancePurchase] = Array.from({ length: 4 }, () => randomUUID());
  await pg.query(`INSERT INTO financial_accounts (id, user_id, account_type, currency, name) VALUES
    ($1, $4, 'checking', 'USD', 'Checking'), ($2, $4, 'savings', 'USD', 'Savings'),
    ($3, $4, 'credit_card', 'USD', 'Card')`, [cashA, cashB, outside, emptyOwner]);
  await pg.query(`INSERT INTO financial_account_balances (account_id, balance_as_of, balance) VALUES
    ($1, '2026-10-28', 100), ($2, '2026-10-31', 0), ($2, '2026-11-05', 30)`, [cashA, cashB]);
  await pg.query(`INSERT INTO transactions (user_id, type, financial_account_id, destination_account_id, transaction_date, category, amount) VALUES
    ($1, 'income', $2, NULL, '2026-10-30', 'Salary', 20),
    ($1, 'income', $2, NULL, '2026-11-01', 'Salary', 40),
    ($1, 'income', $2, NULL, '2026-11-06', 'Salary', 999),
    ($1, 'income', NULL, NULL, '2026-11-01', 'Salary', 999),
    ($1, 'transfer', $2, $3, '2026-11-02', 'Transfer', 30),
    ($1, 'transfer', $2, $4, '2026-11-03', 'Transfer', 10)`, [emptyOwner, cashA, cashB, outside]);
  await pg.query(`INSERT INTO transactions (id, user_id, type, financial_account_id, transaction_date, category, amount)
    VALUES ($1, $2, 'expense', $3, '2026-11-02', 'Groceries', 15)`, [balancePurchase, emptyOwner, cashA]);
  await pg.query(`INSERT INTO transactions (user_id, type, financial_account_id, transaction_date, category, amount, refund_of_id)
    VALUES ($1, 'expense', $2, '2026-11-03', 'Groceries', -5, $3)`, [emptyOwner, cashA, balancePurchase]);
  const balances = (ids, date = '2026-11-05', period = 'monthly') =>
    `/budgets/planner/balances?date=${date}&period=${period}&currency=USD&accounts=${ids.join(',')}`;
  const readBalances = async (...args) => {
    const response = await call(balances(...args), 'GET', null, emptyOwner);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await call(balances([cashA]))).status, 404); // Owner scope
  assert.equal((await call(balances([outside]), 'GET', null, emptyOwner)).status, 404);
  assert.equal((await call(balances(['not-a-uuid']), 'GET', null, emptyOwner)).status, 400);
  const single = await readBalances([cashA]);
  assert.deepEqual([single.beginning_balance, single.money_in, single.money_out, single.ending_balance, single.recorded_ending],
    ['120.00', '45.00', '55.00', '110.00', null]);
  assert.equal((await call(`/financial-accounts/${cashA}/balances`, 'POST', {
    balance: '111.00', balance_as_of: '2026-11-05',
  }, emptyOwner)).status, 201);
  const combined = await readBalances([cashA, cashB]);
  assert.deepEqual([combined.beginning_balance, combined.money_in, combined.money_out, combined.net_change,
    combined.ending_balance, combined.recorded_ending, combined.difference, combined.end_date, combined.period_end],
  ['120.00', '45.00', '25.00', '20.00', '140.00', '141.00', '1.00', '2026-11-05', '2026-11-30']);
  const weeklyBalances = await readBalances([cashA, cashB], '2026-11-03', 'weekly');
  assert.deepEqual([weeklyBalances.start_date, weeklyBalances.beginning_balance, weeklyBalances.ending_balance], ['2026-11-02', '160.00', '140.00']);
  for (const [period, start] of [['quarterly', '2026-10-01'], ['yearly', '2026-01-01']]) {
    const result = await readBalances([cashA, cashB], '2026-11-05', period);
    assert.equal(result.start_date, start);
    assert.equal(result.beginning_balance, null);
    assert.equal(result.ending_balance, null);
    assert.equal(result.missing_opening, 2);
  }
  assert.equal((await readBalances([cashA], '2026-12-01')).end_date, null);
  t.mock.timers.setTime(new Date('2026-12-05T12:00:00Z').getTime());
  assert.equal((await readBalances([cashA, cashB], '2026-12-01')).beginning_balance, '1140.00');

  const reportPath = '/budgets/report?start_date=2026-10-30&end_date=2026-11-05&currency=USD';
  const classifyPath = '/budgets/report/classification';
  assert.equal((await call(classifyPath, 'PUT', { category: 'Groceries', spending_group: 'invalid' }, emptyOwner)).status, 400);
  assert.equal((await call(classifyPath, 'PUT', { category: ' GRoceries ', spending_group: 'needs' }, emptyOwner)).status, 204);
  assert.equal((await call(classifyPath, 'PUT', { category: 'Groceries', spending_group: 'wants' }, other)).status, 204);
  const activity = await (await call(reportPath, 'GET', null, emptyOwner)).json();
  assert.deepEqual(activity, [
    { month: '2026-10', type: 'income', category_key: 'salary', category: 'Salary', amount: '20.00', spending_group: null,
      transaction_count: 1, purchases: '0', refunds: '0' },
    { month: '2026-11', type: 'expense', category_key: 'groceries', category: 'Groceries', amount: '10.00', spending_group: 'needs',
      transaction_count: 2, purchases: '15.00', refunds: '5.00' },
    { month: '2026-11', type: 'income', category_key: 'salary', category: 'Salary', amount: '1039.00', spending_group: null,
      transaction_count: 2, purchases: '0', refunds: '0' },
  ]);
  const expensePath = '/transactions?view=page&category_key=GROCERIES&type=expense&currency=USD&start_date=2026-10-30&end_date=2026-11-05';
  const detail = await (await call(expensePath, 'GET', null, emptyOwner)).json();
  assert.equal(detail.total, 2);
  assert.deepEqual(detail.rows.map(row => row.amount), ['-5.00', '15.00']);
  const classificationExport = await (await call(exportPath, 'GET', null, emptyOwner)).json();
  assert.deepEqual(classificationExport.datasets.budget_category_groups, [{ category_key: 'groceries', spending_group: 'needs' }]);
  await t.test('typed categories merge aliases and exclude only explicitly confirmed duplicates from reports', async () => {
    const owner = randomUUID();
    const account = randomUUID();
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    await pg.query(`INSERT INTO financial_accounts (id, user_id, account_type, currency, name)
      VALUES ($1, $2, 'checking', 'USD', 'Testing')`, [account, owner]);
    const request = (path, method, body) => call(path, method, body, owner);
    const catalog = await (await request('/finance-categories')).json();
    assert.deepEqual(Object.fromEntries(['expense', 'income', 'savings', 'investment']
      .map(kind => [kind, catalog.filter(row => row.kind === kind).length])),
    { expense: 18, income: 6, savings: 10, investment: 8 });
    const add = (kind, label) => request('/finance-categories', 'POST', { kind, label });
    assert.equal((await add('expense', ' Rent ')).status, 409);
    assert.equal((await add('savings', ' Solar  fund ')).status, 201);
    assert.equal((await add('savings', 'solar fund')).status, 409);
    assert.equal((await add('investment', 'Solar fund')).status, 201);
    assert.ok(!(await (await call('/finance-categories')).json()).some(row => row.label === 'Solar fund'));
    assert.equal((await (await request('/finance-categories')).json()).filter(row => row.custom).length, 2);

    const date = '2026-11-04';
    const [rent, utilities, repeated, otherDay] = Array.from({ length: 4 }, () => randomUUID());
    await pg.query(`INSERT INTO transactions
      (id, user_id, type, amount, category, description, transaction_date, financial_account_id)
      VALUES ($3, $1, 'expense', 55, 'Rent', 'Rent', $7, $2),
        ($4, $1, 'expense', 55, 'Utilities', 'Utility payment', $7, $2),
        ($5, $1, 'expense', 55, 'Housing  &  Utilities', 'Re-entered rent', $7, $2),
        ($6, $1, 'expense', 55, 'Utilities', 'Other day', '2026-11-03', $2)`,
      [owner, account, rent, utilities, repeated, otherDay, date]);
    await pg.query(`INSERT INTO budget_category_groups (user_id, category_key, spending_group)
      VALUES ($1, 'rent', 'needs'), ($1, 'utilities', 'wants')`, [owner]);
    const range = `start_date=${date}&end_date=${date}&currency=USD`;
    const totals = async () => (await (await request(`/budgets/report?${range}`)).json())[0];
    const scoped = async (report = false) => (await (await request(`/transactions?view=page&${range}&type=expense&category_key=rent${report ? '&scope=report' : ''}`)).json());
    const initial = await totals();
    assert.deepEqual([initial.category, initial.amount, initial.transaction_count, initial.spending_group, initial.spending_group_conflict],
      ['Housing & Utilities', '165.00', 3, null, true]);
    assert.equal((await scoped(true)).total, 3);
    assert.equal((await request(classifyPath, 'PUT', { category: 'Housing & Utilities', spending_group: 'needs' })).status, 204);
    assert.equal((await totals()).spending_group, 'needs');
    const candidatePath = `/transactions/${repeated}/report-duplicate`;
    const candidates = await (await request(`${candidatePath}s`)).json();
    assert.deepEqual(new Set(candidates.map(row => row.id)), new Set([rent, utilities]));
    assert.equal((await request(candidatePath, 'PUT', { keep_id: otherDay, source_checked: true })).status, 409);
    assert.equal((await request(candidatePath, 'PUT', { keep_id: rent, source_checked: false })).status, 400);
    assert.equal((await call(candidatePath, 'PUT', { keep_id: rent, source_checked: true })).status, 409);
    assert.equal((await request(candidatePath, 'PUT', { keep_id: rent, source_checked: true })).status, 204);
    assert.equal((await totals()).amount, '110.00');
    assert.equal((await scoped(true)).total, 2);
    assert.equal((await scoped()).total, 3);
    assert.equal((await request(`/transactions/${repeated}/refunds`, 'POST', { amount: '1', transaction_date: date })).status, 404);
    assert.equal((await request(candidatePath, 'DELETE')).status, 204);
    assert.equal((await totals()).amount, '165.00');

    for (const [kind, category] of [['savings', 'Rent Fund'], ['investment', 'VTI']]) {
      const response = await request('/transactions', 'POST', { type: 'expense', allocation_kind: kind,
        category, amount: '100.00', financial_account_id: account, transaction_date: date });
      assert.equal(response.status, 201);
      assert.equal((await response.json()).allocation_kind, kind);
      assert.equal((await (await request(`/transactions?view=page&${range}&type=${kind}`)).json()).total, 1);
    }
    assert.equal((await totals()).amount, '165.00');
    const exported = (await (await request('/finance-export')).json()).datasets;
    assert.equal(exported.finance_custom_categories.length, 2);
    assert.equal(exported.transactions.filter(row => row.allocation_kind).length, 2);
  });
  await t.test('Interest is an income category and HSA aliases apply only to recorded savings contributions', async () => {
    const owner = randomUUID();
    await pg.query('INSERT INTO users VALUES ($1)', [owner]);
    const request = (path, method, body) => call(path, method, body, owner);
    await pg.query(`INSERT INTO finance_custom_categories(user_id, kind, label)
      VALUES ($1, 'income', 'interest'), ($1, 'savings', 'HSA')`, [owner]);
    const catalog = await (await request('/finance-categories')).json();
    assert.deepEqual(catalog.filter(row => /interest|hsa/i.test(row.label)), [
      { kind: 'income', label: 'Interest', custom: false },
      { kind: 'savings', label: 'Health Savings Account (HSA)', custom: false },
    ]);
    assert.equal((await request('/finance-categories', 'POST', { kind: 'savings', label: 'Health Savings Account' })).status, 409);
    await pg.query(`INSERT INTO transactions(user_id, type, allocation_kind, amount, category, description) VALUES
      ($1, 'expense', 'savings', 25, 'HSA', 'Confirmed savings contribution'),
      ($1, 'expense', NULL, 25, 'HSA', 'Unverified HSA expense'),
      ($1, 'income', NULL, 25, 'HSA', 'HSA reimbursement'),
      ($1, 'income', NULL, 5, 'Interest', 'Interest earned'),
      ($1, 'expense', NULL, 5, 'Interest', 'Interest charge'),
      ($1, 'expense', NULL, 5, 'Investment', 'Legacy investment payment')`, [owner]);
    const page = async query => (await (await request(`/transactions?view=page${query}`)).json());
    const savings = await page('&type=savings&category=Health%20Savings%20Account%20(HSA)');
    assert.deepEqual(savings.rows.map(row => [row.category, row.allocation_kind, row.type, row.amount]), [
      ['Health Savings Account (HSA)', 'savings', 'expense', '25.00'],
    ]);
    assert.ok(savings.category_entries.some(row => row.kind === 'expense' && row.label === 'HSA'));
    assert.ok(savings.category_entries.some(row => row.kind === 'income' && row.label === 'HSA'));
    assert.ok(savings.category_entries.some(row => row.kind === 'expense' && row.label === 'Interest'));
    const investment = await page('&type=expense&category=Investment');
    assert.deepEqual(investment.rows.map(row => [row.description, row.allocation_kind]), [['Legacy investment payment', null]]);
    assert.equal((await page('&type=investment&category=Investment')).total, 0);
    assert.deepEqual((await pg.query("SELECT category, allocation_kind FROM transactions WHERE user_id=$1 AND allocation_kind='savings'", [owner])).rows,
      [{ category: 'HSA', allocation_kind: 'savings' }]);
  });
  await t.test('category review scans all dates and accounts and applies only selected uncategorized records', async () => {
    const [owner, savings, checking, foreign, foreignOwner] = Array.from({ length: 5 }, () => randomUUID());
    await pg.query('INSERT INTO users VALUES ($1), ($2)', [owner, foreignOwner]);
    await pg.query(`INSERT INTO financial_accounts (id, user_id, account_type, currency, name) VALUES
      ($1, $4, 'savings', 'USD', 'Review Savings'), ($2, $4, 'checking', 'USD', 'Review Checking'),
      ($3, $5, 'checking', 'USD', 'Other Owner Review')`, [savings, checking, foreign, owner, foreignOwner]);
    const insert = async (category, title, account = savings, type = 'expense', date = '2026-11-17', userId = owner) =>
      (await pg.query(`INSERT INTO transactions (user_id, description, category, type, amount, financial_account_id, transaction_date)
        VALUES ($1,$2,$3,$4,50,$5,$6) RETURNING id`, [userId, title, category, type, account, date])).rows[0].id;
    const saved = await insert('Transfers', 'Transfer To ONLINE SAVINGS 1886');
    const incoming = await insert('Uncategorized', 'Transfer From ONLINE SAVINGS 1886', savings, 'income', '2024-01-10');
    const different = await insert('Uncategorized', 'Transfer From ONLINE SAVINGS 0912', savings, 'income');
    await insert('Transfers', 'Zelle Payment To SAMPLE PAYEE OBF1MU7MD');
    const zelle = await insert('', 'Zelle Payment To SAMPLE PAYEE SBE1DUG8D');
    await insert('Groceries & Food Essentials', 'Market Street Grocery #042 POS', checking);
    const grocery = await insert('  uncategorized  ', 'Market Street Grocery #042', checking);
    await insert('Utilities', 'City Electric Autopay', checking);
    const utility = await insert('Uncategorized', 'City Electrc', checking);
    await insert('Family', 'Zelle Payment To OTHER PAYEE GR45T19B');
    await insert('Transfers', 'Zelle Payment To OTHER PAYEE FA45T19A');
    const conflicting = await insert('Uncategorized', 'Zelle Payment To OTHER PAYEE XW45G19T');
    const otherOwnerRow = await insert('Uncategorized', 'City Electric', foreign, 'expense', '2026-11-17', foreignOwner);
    await insert('Transportation', 'City Electric', foreign, 'expense', '2026-11-17', foreignOwner);
    await pg.query(`INSERT INTO transactions (user_id, type, amount, category, description, transaction_date, financial_account_id)
      SELECT $1, 'expense', 1, 'Uncategorized', 'Unknown merchant ' || i, '2026-11-18', $2
      FROM generate_series(1, 110) i`, [owner, checking]);
    const path = '/transactions/category-review';
    const review = await (await call(`${path}?limit=1&start_date=2026-11-01`, 'GET', null, owner)).json();
    assert.equal(review.length, 116);
    const byId = Object.fromEntries(review.map(row => [row.id, row]));
    assert.equal(byId[incoming].suggestion.reason, 'opposite_direction');
    assert.equal(byId[incoming].suggestion.category, 'Transfers');
    assert.equal(byId[zelle].suggestion.reason, 'reference_changed');
    assert.equal(byId[grocery].suggestion.category, 'Groceries & Food Essentials');
    assert.equal(byId[utility].suggestion.category, 'Housing & Utilities');
    assert.equal(byId[different].reason, 'no_match');
    assert.equal(byId[conflicting].reason, 'conflicting_history');
    assert.equal(byId[otherOwnerRow], undefined);
    const input = [incoming, grocery, saved, otherOwnerRow].map(id => ({ id, category: byId[id]?.suggestion?.category ?? 'Shopping' }));
    const response = await call(`${path}/apply`, 'POST', { rows: input }, owner);
    const applied = await response.json();
    assert.equal(response.status, 200, JSON.stringify(applied));
    assert.deepEqual(new Set(applied.map(row => row.id)), new Set([incoming, grocery]));
    const read = async id => (await pg.query('SELECT category, type, amount::text, financial_account_id FROM transactions WHERE id=$1', [id])).rows[0];
    assert.deepEqual(await read(incoming), { category: 'Transfers', type: 'income', amount: '50.00', financial_account_id: savings });
    assert.equal((await read(zelle)).category, '');
    assert.equal((await read(saved)).category, 'Transfers');
    assert.equal((await read(otherOwnerRow)).category, 'Uncategorized');
    assert.equal((await call(`${path}/apply`, 'POST', { rows: [input[0], input[0]] }, owner)).status, 400);
    await pg.query(`UPDATE transactions SET category = 'Shopping' WHERE id=$1`, [grocery]);
    const undo = await call(`${path}/undo`, 'POST', { rows: applied }, owner);
    assert.equal(undo.status, 200);
    assert.deepEqual(await undo.json(), [{ id: incoming }]);
    assert.equal((await read(incoming)).category, 'Uncategorized');
    assert.equal((await read(grocery)).category, 'Shopping');

    const form = new FormData();
    form.set('account_id', savings);
    form.set('mapping', JSON.stringify(split));
    form.set('file', new Blob(['Date,Description,Debit,Credit,Category\n20/11/2026,Transfer From ONLINE SAVINGS 1886,,25,\n21/11/2026,Zelle Payment To SAMPLE PAYEE AB32CD98,10,,Family\n22/11/2026,Unseen Merchant,10,,\n'], { type: 'text/csv' }), 'review.csv');
    const preview = await fetch(previewPath, { method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: owner })}` }, body: form });
    const statement = await preview.json();
    assert.equal(preview.status, 200, JSON.stringify(statement));
    assert.deepEqual(statement.rows.map(row => row.transaction.category), ['Transfers', 'Family', null]);
    assert.equal(statement.rows[0].categoryMatch.suggestion.reason, 'opposite_direction');
    assert.equal(statement.rows[1].categoryMatch, undefined);
    assert.equal(statement.rows[2].categoryMatch, undefined);
    form.set('selected_lines', '[2,3,4]');
    form.set('category_overrides', JSON.stringify([[2, statement.rows[0].transaction.category], [4, '']]));
    const imported = await fetch(previewPath.replace('account-preview', 'account-import'),
      { method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: owner })}` }, body: form });
    const batch = await imported.json();
    assert.equal(imported.status, 201, JSON.stringify(batch));
    assert.deepEqual((await pg.query(`SELECT category, type FROM transactions WHERE statement_import_batch_id=$1
      ORDER BY transaction_date`, [batch.id])).rows, [
      { category: 'Transfers', type: 'income' }, { category: 'Family', type: 'expense' }, { category: 'Uncategorized', type: 'expense' },
    ]);
  });
  const groupedPlan = await call(planner('2026-11-05'), 'GET', null, emptyOwner);
  assert.equal(groupedPlan.status, 200);
  const groupedLines = await groupedPlan.json();
  assert.equal(groupedLines.find(row => row.category_key === 'groceries').spending_group, 'needs');
  assert.equal(groupedLines.find(row => row.category_key === 'salary').spending_group, null);
  const quarter = planner('2026-11-05', 'quarterly');
  const target = { entry_type: 'expense', category: 'Groceries', planned: '30.00' };
  assert.equal((await call(quarter, 'PUT', target, emptyOwner)).status, 204);
  const targets = await call(quarter.replace('/planner?', '/planner/targets?'), 'GET', null, emptyOwner);
  assert.equal(targets.status, 200);
  assert.deepEqual(await targets.json(), [{
    ...target, category_key: 'groceries', period_start: '2026-10-01', spending_group: 'needs',
  }]);
  assert.equal((await call(quarter, 'PUT', { ...target, planned: null }, emptyOwner)).status, 204);
  await t.test('spending groups support Budget tabs and reusable account-private custom groups', async () => {
    const groupsPath = '/budgets/report/groups';
    const assign = (spending_group, user = emptyOwner) =>
      call(classifyPath, 'PUT', { category: 'Groceries', spending_group }, user);
    for (const key of ['savings', 'investments', 'family', 'tithe', 'car']) {
      assert.equal((await assign(key)).status, 204);
    }
    const create = (label, user = emptyOwner) => call(groupsPath, 'POST', { label, category: 'Groceries' }, user);
    assert.equal((await create(' car  maintenance ')).status, 409);
    assert.equal((await create('   ')).status, 400);
    const created = await create('  Home  Projects  ');
    assert.equal(created.status, 201);
    const custom = await created.json();
    assert.equal(custom.label, 'Home Projects');
    assert.equal((await create('HOME PROJECTS')).status, 409);
    assert.deepEqual(await (await call(groupsPath, 'GET', null, emptyOwner)).json(), [custom]);
    assert.deepEqual(await (await call(groupsPath, 'GET', null, other)).json(), []);
    assert.equal((await assign(custom.key, other)).status, 404);
    assert.equal((await (await call(reportPath, 'GET', null, emptyOwner)).json())[1].spending_group, custom.key);
    assert.equal((await (await call(planner('2026-11-05'), 'GET', null, emptyOwner)).json())
      .find(row => row.category_key === 'groceries').spending_group, custom.key);
    assert.equal((await call(classifyPath, 'PUT', { category: 'Repairs', spending_group: custom.key }, emptyOwner)).status, 204);
    const { datasets } = await (await call(exportPath, 'GET', null, emptyOwner)).json();
    assert.deepEqual(datasets.budget_spending_groups, [{ group_key: custom.key, label: custom.label }]);
    assert.deepEqual(datasets.budget_category_groups, ['groceries', 'repairs'].map(category_key => ({ category_key, spending_group: custom.key })));
    assert.equal((await call(classifyPath, 'PUT', { category: 'Repairs', spending_group: null }, emptyOwner)).status, 204);
  });
  assert.equal((await call(classifyPath, 'PUT', { category: 'groceries', spending_group: null }, emptyOwner)).status, 204);
  assert.equal((await (await call(reportPath, 'GET', null, emptyOwner)).json())[1].spending_group, null);

  await t.test('financial reviews keep saved reports separate from the live ledger and reject duplicate categories', async () => {
    const automatic = (period = 'weekly', date = '2026-11-05', currency = 'USD') =>
      `/budgets/review?period=${period}&date=${date}&currency=${currency}`;
    const manual = (period = 'weekly', date = '2026-11-05', currency = 'USD') =>
      `/budgets/review/manual?period=${period}&date=${date}&currency=${currency}`;
    assert.equal((await call(classifyPath, 'PUT', { category: 'Groceries', spending_group: 'debt' }, emptyOwner)).status, 204);
    const readAutomatic = async (...args) => {
      const response = await call(automatic(...args), 'GET', null, emptyOwner);
      assert.equal(response.status, 200);
      return response.json();
    };
    const actualByPeriod = new Map();
    for (const [period, start] of [['weekly', '2026-11-02'], ['monthly', '2026-11-01'],
      ['quarterly', '2026-11-01'], ['yearly', '2026-11-01']]) {
      const lines = await readAutomatic(period);
      const groceries = lines.filter(row => row.category_key === 'groceries');
      assert.deepEqual(groceries, [{
        category: 'Groceries', category_key: 'groceries', entry_type: 'expense', period_start: start,
        planned: null, actual: '10.00', spending_group: 'debt',
      }]);
      actualByPeriod.set(period, lines);
    }
    assert.deepEqual(await readAutomatic('monthly', '2026-11-05', 'GHS'), []);

    const report = { entries: [{ type: 'expense', category: 'Groceries', amount: '-5.25', group: 'debt' }], notes: 'Review note' };
    const duplicate = { ...report, entries: [...report.entries, { ...report.entries[0], category: ' GrOCeries ' }] };
    assert.equal((await call(manual(), 'PUT', duplicate, emptyOwner)).status, 400);
    assert.equal((await call(manual(), 'PUT', report, emptyOwner)).status, 200);
    const saved = await (await call(manual('weekly', '2026-11-08'), 'GET', null, emptyOwner)).json();
    assert.deepEqual({ entries: saved.entries, notes: saved.notes }, report);
    for (const path of [manual('monthly'), manual('weekly', '2026-11-09'), manual('weekly', '2026-11-05', 'GHS')]) {
      assert.equal(await (await call(path, 'GET', null, emptyOwner)).json(), null);
    }
    assert.equal(await (await call(manual(), 'GET', null, other)).json(), null);
    assert.deepEqual(await readAutomatic(), actualByPeriod.get('weekly'));
    const exportResult = await (await call(exportPath, 'GET', null, emptyOwner)).json();
    assert.equal(exportResult.datasets.manual_financial_reviews[0].notes, report.notes);
  });

  await t.test('manual review Family and reusable custom tabs preserve spending groups across reviews and rollups', async () => {
    const reviewer = randomUUID();
    await pg.query('INSERT INTO users VALUES ($1)', [reviewer]);
    const tabs = '/budgets/review/manual/tabs';
    const postTab = label => call(tabs, 'POST', { label }, reviewer);
    assert.equal((await postTab(' Family ')).status, 400);
    const created = await postTab(' Home   Projects ');
    assert.equal(created.status, 201);
    const tab = await created.json();
    assert.equal(tab.label, 'Home Projects');
    assert.equal((await postTab('home projects')).status, 409);
    assert.deepEqual(await (await call(tabs, 'GET', null, reviewer)).json(), [tab]);
    assert.deepEqual(await (await call(tabs, 'GET', null, other)).json(), []);
    const path = (period, date, currency, suffix = '') =>
      `/budgets/review/manual${suffix}?period=${period}&date=${date}&currency=${currency}`;
    const entries = [
      { type: 'expense', category: 'Family support', amount: '30.00', group: 'family' },
      { type: 'expense', category: 'Tools', amount: '10.00', group: `custom:${tab.id}` },
    ];
    for (const [date, currency] of [['2026-11-02', 'USD'], ['2026-11-09', 'USD'], ['2026-11-02', 'GHS']]) {
      const weekly = path('weekly', date, currency);
      const report = { entries, notes: '' };
      assert.equal((await call(weekly, 'PUT', report, reviewer)).status, 200);
      assert.deepEqual((await (await call(weekly, 'GET', null, reviewer)).json()).entries, entries);
      assert.equal((await call(weekly, 'PUT', report, other)).status, 400);
    }
    const monthly = await (await call(path('monthly', '2026-11-01', 'USD', '/rollup'), 'GET', null, reviewer)).json();
    assert.deepEqual(monthly.entries.map(({ group, amount, group_conflict }) => [group, amount, group_conflict]),
      [['family', '60.00', false], [`custom:${tab.id}`, '20.00', false]]);
    const exported = (await (await call(exportPath, 'GET', null, reviewer)).json()).datasets;
    assert.deepEqual(exported.manual_financial_review_tabs, [tab]);
    assert.deepEqual(exported.transactions, []);
  });

  await t.test('manual Savings links persist and roll up by bank account without recording transactions', async () => {
    const reviewer = randomUUID();
    const [savings, checking, wrongCurrency, brokerage, notOwned] = Array.from({ length: 5 }, () => randomUUID());
    await pg.query('INSERT INTO users VALUES ($1)', [reviewer]);
    await pg.query(`INSERT INTO financial_accounts (id, user_id, name, account_type, currency) VALUES
      ($1, $6, 'Savings', 'savings', 'USD'), ($2, $6, 'Checking', 'checking', 'USD'),
      ($3, $6, 'Canadian savings', 'savings', 'CAD'), ($4, $6, 'Brokerage', 'investment', 'USD'),
      ($5, $7, 'Other savings', 'savings', 'USD')`,
    [savings, checking, wrongCurrency, brokerage, notOwned, reviewer, other]);
    const path = (date, monthly = false) =>
      `/budgets/review/manual${monthly ? '/rollup?period=monthly' : '?period=weekly'}&date=${date}&currency=USD`;
    const entry = (id, amount = '10.00') => ({
      type: 'expense', group: 'savings', activity: 'contribution', category: 'Emergency Fund', amount,
      ...(id ? { savings_account_id: id } : {}),
    });
    const write = (entries, date = '2026-11-02') => call(path(date), 'PUT', { entries, notes: '' }, reviewer);
    for (const invalid of [wrongCurrency, brokerage, notOwned, randomUUID(), 'not-an-id']) {
      assert.equal((await write([entry(invalid)])).status, 400);
    }
    assert.equal((await write([{ ...entry(savings), group: 'investments' }])).status, 400);
    assert.equal((await write([{ ...entry(savings), activity: null }])).status, 400);
    assert.equal((await write([entry(savings), entry(savings.toUpperCase())])).status, 400);
    const initial = [entry(savings), entry(checking, '8.00'), entry(null, '2.00')];
    assert.equal((await write(initial)).status, 200);
    assert.equal((await write([entry(savings, '5.00')], '2026-11-09')).status, 200);
    await pg.query('UPDATE financial_accounts SET is_archived = true WHERE id = $1', [savings]);
    assert.deepEqual((await (await call(path('2026-11-02'), 'GET', null, reviewer)).json()).entries, initial);
    assert.equal((await write(initial)).status, 200, 'A saved report can still be edited after an account is archived.');
    const rolledUp = await (await call(path('2026-11-01', true), 'GET', null, reviewer)).json();
    assert.deepEqual(Object.fromEntries(rolledUp.entries.map(row => [row.savings_account_id ?? 'unlinked', row.amount])),
      { [savings]: '15.00', [checking]: '8.00', unlinked: '2.00' });
    const exported = (await (await call(exportPath, 'GET', null, reviewer)).json()).datasets;
    assert.deepEqual(exported.manual_financial_reviews[0].entries, initial);
    assert.deepEqual(exported.transactions, []);
    assert.deepEqual(exported.balance_history, []);
  });

 await t.test('manual review rollups use only saved child periods, with weeks assigned by Monday', async () => {
   const path = (period, date, currency = 'USD', suffix = '') =>
     `/budgets/review/manual${suffix}?period=${period}&date=${date}&currency=${currency}`;
   const save = async (period, date, amount, { owner = emptyOwner, currency = 'USD', category = 'Travel', group = 'needs' } = {}) => {
     const response = await call(path(period, date, currency), 'PUT', {
       entries: [{ type: 'expense', category, amount, group }], notes: 'Do not copy this note',
     }, owner);
     assert.equal(response.status, 200);
   };
   const rollup = async (period, date) => {
     const response = await call(path(period, date, 'USD', '/rollup'), 'GET', null, emptyOwner);
     assert.equal(response.status, 200);
     return response.json();
   };
   await save('weekly', '2027-05-04', '0.30');
   await save('weekly', '2027-06-02', '-0.10', { category: 'travel', group: 'wants' });
   await save('weekly', '2027-06-08', '99.00');
   await save('weekly', '2027-05-18', '99.00', { currency: 'CAD' });
   await save('weekly', '2027-05-25', '99.00', { owner: other });
   await save('monthly', '2027-05-20', '7.00');
   await save('monthly', '2027-06-20', '8.00');
   await save('quarterly', '2027-05-20', '17.00');
   const may = await rollup('monthly', '2027-05-20');
   assert.deepEqual(may.source_dates, ['2027-05-03', '2027-05-31']);
   assert.equal(may.entries.length, 1);
   assert.deepEqual({ ...may.entries[0], category: may.entries[0].category.toLowerCase() },
     { type: 'expense', category: 'travel', amount: '0.20', group: null, group_conflict: true, activity: null });
   assert.deepEqual((await rollup('monthly', '2027-06-20')).source_dates, ['2027-06-07']);
   assert.deepEqual((await rollup('quarterly', '2027-06-20')).entries.map(row => row.amount), ['15.00']);
   assert.deepEqual((await rollup('yearly', '2027-06-20')).entries.map(row => row.amount), ['17.00']);
   assert.deepEqual(await rollup('monthly', '2027-07-20'), { entries: [], source_dates: [] });
   await save('weekly', '2027-12-07', '12.30', { category: 'Weekly Savings', group: 'savings' });
   const allocation = (group, activity, amount, category = 'Ghana Investment') =>
     ({ type: 'expense', group, activity, amount, category });
   const weekly = path('weekly', '2027-12-14');
   const entry = allocation('investments', 'contribution', '3.25');
   const fee = allocation('investments', 'fee', '0.05');
   const saving = allocation('savings', 'contribution', '1.25');
   const legacy = { type: 'expense', group: 'savings', category: 'Ghana Investment', amount: '9.75' };
   const ambiguous = { ...legacy, category: 'Unknown allocation', amount: '-1.00' };
   const otherSpending = { type: 'expense', group: null, category: 'Unknown allocation', amount: '2.00' };
   const write = entries => call(weekly, 'PUT', { entries, notes: '' }, emptyOwner);
   assert.equal((await write([entry, legacy])).status, 400, 'A legacy contribution cannot duplicate a classified one.');
   for (const invalid of [{ ...entry, amount: '-1.00' }, { ...entry, activity: 'transfer' },
     { ...entry, activity: null }, { ...entry, type: 'income' }, { ...entry, group: 'needs' }]) {
     assert.equal((await write([invalid])).status, 400);
   }
   assert.equal((await write([entry, fee, saving, ambiguous, otherSpending])).status, 200);
   await save('weekly', '2027-12-21', legacy.amount, { category: legacy.category, group: legacy.group });
   const oldReview = await (await call(path('weekly', '2027-12-21'), 'GET', null, emptyOwner)).json();
   assert.deepEqual(oldReview.entries, [{ ...legacy, group: 'investments', activity: 'contribution' }]);
   const december = await rollup('monthly', '2027-12-07');
   assert.deepEqual(december.entries, [
     { ...entry, amount: '13.00' }, fee, saving, { ...ambiguous, activity: null }, { ...otherSpending, activity: null },
     allocation('savings', 'contribution', '12.30', 'Weekly Savings'),
   ].map(row => ({ ...row, group_conflict: false })));
   assert.equal((await call(path('weekly', '2027-06-02', 'USD', '/rollup'), 'GET', null, emptyOwner)).status, 400);
   const savedMay = await (await call(path('monthly', '2027-05-20'), 'GET', null, emptyOwner)).json();
   assert.equal(savedMay.entries[0].amount, '7.00');
 });
});
