const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const socket = process.env.LIFEOS_TEST_PG_SOCKET;
test('account-linked transactions and reports count only spending within each budget period', { skip: !socket }, async (t) => {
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
    CREATE FUNCTION update_updated_at_column() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN NEW.updated_at = CURRENT_TIMESTAMP; RETURN NEW; END; $$;
  `);
  await migrate('015_add_financial_module.sql');
  await migrate('018_add_financial_enhancements.sql');
  await migrate('032_add_financial_accounts.sql');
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

  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => server.close());
  const call = (path, method = 'GET', body, owner = user) => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${generateToken({ userId: owner })}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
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
  const preview = await fetch(`http://127.0.0.1:${server.address().port}/api/transactions-import/preview`, {
    method: 'POST', headers: { Authorization: `Bearer ${generateToken({ userId: user })}` }, body: form,
  });
  assert.equal(preview.status, 400);
  assert.match((await preview.json()).error, /only supports unlinked USD/);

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
});
