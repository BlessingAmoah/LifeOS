import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StaticRouter } from 'react-router-dom';

test('The transaction ledger groups exact amounts and preserves currency and transaction direction', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Financial } = await server.ssrLoadModule('/src/pages/Financial.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  const rows = [
    { type: 'income', amount: '3200.00', currency: 'USD', financial_account_id: 'bank' },
    { type: 'expense', amount: '4250.51', currency: 'GHS', financial_account_id: 'bank' },
    { type: 'transfer', amount: '1100.07', currency: 'USD' },
    { type: 'expense', amount: '-1200.01', currency: 'USD', refund_of_id: 'purchase' },
  ].map((row, id) => ({ id: String(id), category: 'Sample', transaction_date: '2026-12-01', ...row }));
  client.setQueryData(['transactions', {}, 0], { rows, total: rows.length, categories: ['Sample'] });
  client.setQueryData(['financial-accounts', true], [{ id: 'bank', name: 'Checking', currency: 'USD' }]);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard/finance?view=transactions' }, React.createElement(Financial))))
    .replace(/<!--.*?-->/g, '');
  for (const amount of ['+$3,200.00', '-GHS 4,250.51', '$1,100.07', '+$1,200.01']) {
    assert.ok(html.includes(`>${amount}<`), `Missing amount: ${amount}`);
  }
  assert.match(html, /<time dateTime="2026-12-01">Dec 1, 2026<\/time>/);
  for (const [kind, amount, currency] of [
    ['income', '\\+\\$3,200\\.00', 'USD'], ['expense', '-GHS 4,250\\.51', 'GHS'],
    ['transfer', '\\$1,100\\.07', 'USD'], ['refund', '\\+\\$1,200\\.01', 'USD'],
  ]) {
    assert.match(html, new RegExp(`data-kind="${kind}">${kind}</span></td><td[^>]*><strong[^>]*>${amount}</strong><small[^>]*>${currency}</small>`));
  }
});

test('Monthly budget renders exact subtotals, refunds, and signed income and spending differences', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Planner } = await server.ssrLoadModule('/src/components/BudgetPlanner.tsx');
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  t.after(() => client.clear());
  client.setQueryData(['budget-planner', { period: 'monthly', date: '2026-11-01', currency: 'USD' }], [
    { entry_type: 'income', category_key: 'salary', category: 'Salary', planned: '100.00', actual: '80.01' },
    { entry_type: 'expense', category_key: 'tithe', category: 'Tithe', planned: '20.00', actual: '25.03', spending_group: 'needs' },
    { entry_type: 'expense', category_key: 'offering', category: 'Offering', planned: '0.00', actual: '-1.02', spending_group: 'wants' },
  ]);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard/finance?view=budgets' }, React.createElement(Planner, { initialDate: '2026-11-05' }))))
    .replace(/<!--.*?-->| role="(?:cell|rowheader)"/g, '');
  assert.match(html, /Actual income<\/dt><dd><strong>\$80\.01<\/strong><small>Planned \$100\.00/);
  assert.match(html, /Spent <strong>\$24\.01<\/strong>.*Planned <strong>\$20\.00<\/strong>.*<strong>\$4\.01<\/strong> over budget/);
  assert.match(html, /Net cash flow<\/dt><dd><strong>\$56\.00<\/strong><small>Planned \$80\.00/);
  assert.match(html, /Total income<\/th><td>\$100\.00<\/td><td>\$80\.01<\/td><td><span[^>]*>\$19\.99 below plan/);
  assert.match(html, /Total giving<\/th><td>\$20\.00<\/td><td>\$24\.01<\/td><td><span[^>]*>\$4\.01 over plan/);
  assert.match(html, /Total allocated<\/th><td>\$20\.00<\/td>/);
  assert.match(html, /Unallocated plan<\/th><td>\$80\.00<\/td>/);
  assert.match(html, /Net cash flow<\/th><td>\$80\.00<\/td><td>\$56\.00<\/td><td><span[^>]*>\$24\.00 below plan/);
  assert.match(html, /<th scope="row">Offering<\/th>.*?-\$1\.02.*?\$1\.02/);
  assert.match(html, /<th scope="row">Needs<\/th><td>\$20\.00<\/td><td>\$25\.03<\/td><td><strong[^>]*>\$5\.03 over plan/);
  assert.match(html, /<th scope="row">Wants<\/th><td>\$0\.00<\/td><td>-\$1\.02<\/td><td><strong>\$1\.02 remaining/);
  assert.doesNotMatch(html, /<th scope="row">Tax payments<\/th>/i);
  assert.match(html, /All categories/);
});

test('The legacy financial planning link prioritizes active targets within 30 days without combining balances', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T12:00:00Z') });
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Financial } = await server.ssrLoadModule('/src/pages/Financial.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(['savings-goals'], [{ id: 'savings', name: 'Emergency buffer', currency: 'GHS',
    current_amount: '300.00', target_amount: '900.00', status: 'active', target_date: '2027-01-01' }]);
  const plan = { id: 'plan', title: 'Car loan', plan_type: 'debt_payoff',
    current_amount: '120.00', target_amount: '480.00', status: 'active', target_date: '2026-12-31' };
  client.setQueryData(['financial-plans'], [plan, { ...plan, id: 'old', title: 'Past due plan', target_date: '2026-11-30' },
    { ...plan, id: 'paused', title: 'Paused plan', target_date: '2026-11-30', status: 'paused' }]);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard/finance?view=planning' }, React.createElement(Financial))))
    .replace(/<!--.*?-->/g, '');
  const section = kind => (html.match(new RegExp(`<section[^>]*aria-labelledby="finance-goals-${kind}".*?</section>`, 's'))?.[0] ?? '')
    .replace(/<[^>]+>/g, '');
  assert.match(section('active'), /Other active goals.*?Emergency buffer.*?Manual savings: GHS 300\.00 \/ GHS 900\.00/);
  assert.doesNotMatch(section('active'), /Car loan/);
  assert.match(section('attention'), /Needs attention.*?Past due plan.*?Past target date.*?Car loan.*?Due within 30 days.*?Paid down: \$120\.00 \/ \$480\.00.*?25\.0% complete/);
  assert.doesNotMatch(section('attention'), /Emergency buffer|Paused plan/);
  assert.match(html, /<summary>Paused \(1\)<\/summary>/);
  assert.equal((html.match(/>\+ Add goal<\/button>/g) ?? []).length, 1);
});

test('Spending groups distinguish zero, no target, and incomplete activity', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Planner } = await server.ssrLoadModule('/src/components/BudgetPlanner.tsx');
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  t.after(() => client.clear());
  const expenses = [
    { category: 'Groceries', planned: '20.00', actual: '3.50', spending_group: 'needs' },
    { category: 'Rent', planned: '5.00', actual: null, spending_group: 'needs' },
    { category: 'Dinner', planned: '0.00', actual: '0.00', spending_group: 'wants' },
    { category: 'Loan payment', planned: '15.00', actual: null, spending_group: 'debt' },
    { category: 'Unassigned spend', planned: null, actual: '7.00', spending_group: null },
  ].map(row => ({ ...row, entry_type: 'expense', category_key: row.category.toLowerCase(), period_start: '2026-11-01' }));
  client.setQueryData(['budget-planner', { period: 'monthly', date: '2026-11-01', currency: 'USD' }], expenses);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard/finance?view=budgets' }, React.createElement(Planner, { initialDate: '2026-11-05' }))))
    .replace(/<!--.*?-->/g, '');
  assert.match(html, /<th scope="row" role="rowheader">Needs<\/th><td role="cell">\$25\.00<\/td><td role="cell">\$3\.50<small>Recorded so far<\/small><\/td><td role="cell">—<\/td>/);
  assert.match(html, /<th scope="row" role="rowheader">Wants<\/th><td role="cell">\$0\.00<\/td><td role="cell">\$0\.00<\/td><td role="cell"><strong>\$0\.00 remaining/);
  assert.match(html, /<th scope="row" role="rowheader">Debt<\/th><td role="cell">\$15\.00<\/td><td role="cell">No activity<\/td><td role="cell">—<\/td>/);
  assert.match(html, /<th scope="row" role="rowheader">Unclassified<\/th><td role="cell">Not planned<\/td><td role="cell">\$7\.00<\/td><td role="cell">—<\/td>/);
});

test('Budget rollups skip blanks, count recorded zeros, and round signed averages to cents', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { RollupPlan } = await server.ssrLoadModule('/src/components/BudgetPlanner.tsx');
  const selection = { period: 'quarterly', date: '2026-10-01', currency: 'GHS' };
  const data = ['-1.01', '0.00'].map((actual, i) => ({
    period_start: `2026-${10 + i}-01`, entry_type: 'expense', category_key: 'offering', category: 'Offering', planned: null, actual,
  }));
  const html = renderToString(React.createElement(RollupPlan, { selection, data })).replace(/<!--.*?-->/g, '');
  assert.match(html, /<th scope="col">Oct<\/th><th scope="col">Nov<\/th><th scope="col">Dec<\/th>/);
  assert.match(html, />Offering<\/th><td>-GHS 1\.01<\/td><td>GHS 0\.00<\/td><td>—<\/td><td>-GHS 1\.01<\/td><td>-GHS 0\.51<small[^>]*> · 2 mo\./);
});

test('Budget balance view keeps account choices collapsed while showing recorded and missing balances', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: BudgetBalances } = await server.ssrLoadModule('/src/components/BudgetBalances.tsx');
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  t.after(() => client.clear());
  const selection = { period: 'weekly', date: '2026-11-02', currency: 'GHS' };
  const today = '2026-11-05';
  client.setQueryData(['financial-accounts', true], [
    { id: 'checking', name: 'Checking', account_type: 'checking', currency: 'GHS', is_archived: false },
    { id: 'card', name: 'Credit card', account_type: 'credit_card', currency: 'GHS', is_archived: false },
  ]);
  client.setQueryData(['budget-balances', selection, today, ['checking']], {
    start_date: '2026-11-02', opening_date: '2026-11-01', end_date: today, period_end: '2026-11-08',
    beginning_balance: '0.00', money_in: '20.00', money_out: '25.00', net_change: '-5.00',
    ending_balance: '-5.00', recorded_ending: null, difference: null, missing_opening: 0, missing_closing: 1,
  });
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(BudgetBalances, { selection, today }))).replace(/<!--.*?-->/g, '');
  assert.match(html, /<button[^>]*aria-expanded="false" aria-controls="([^"]+)">Show cash accounts \(1 selected\)<\/button><div id="\1" hidden=""><fieldset[^>]*>.*Checking/);
  assert.match(html, /Beginning balance<\/dt><dd>GHS 0\.00/);
  assert.match(html, /Calculated ending balance<\/dt><dd>-GHS 5\.00/);
  assert.match(html, /Recorded closing balance<\/dt><dd>Not available/);
  assert.match(html, /Day before period \(2026-11-01\)/);
  assert.match(html, /To date \(period ends 2026-11-08\)/);
  assert.doesNotMatch(html, /Credit card/);
});

test('Budget cash flow totals monthly activity and averages only the observed columns', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: CashFlow, cashFlowDatePresets } = await server.ssrLoadModule('/src/components/FinanceCashFlow.tsx');
  const activity = [
    { month: '2026-09', type: 'income', amount: '30.10' },
    { month: '2026-10', type: 'expense', amount: '40.00' },
    { month: '2026-10', type: 'expense', amount: '-0.15' },
    { month: '2026-11', type: 'expense', amount: '0.00' },
  ];
  const filters = { start_date: '2026-08-31', end_date: '2026-11-10', currency: 'USD' };
  const html = renderToString(React.createElement(CashFlow, { activity, filters })).replace(/<!--.*?-->/g, '');
  assert.match(html, /August 2026.*?No recorded activity/);
  assert.match(html, /October 2026.*?Deficit.*?Income<\/dt><dd>—<\/dd>.*?Expenses<\/dt><dd>\$39\.85<\/dd>.*?-\$39\.85/);
  assert.match(html, /November 2026.*?Balanced.*?Expenses<\/dt><dd>\$0\.00<\/dd>/);
  assert.match(html, /Total<\/th><td>\$30\.10<\/td><td>\$39\.85<\/td><td>-\$9\.75/);
  assert.match(html, /Monthly average<\/th><td>\$30\.10<small> · 1 mo\.<\/small><\/td><td>\$19\.93<small> · 2 mo\.<\/small><\/td><td>-\$3\.25<small> · 3 mo\./);
  assert.deepEqual(cashFlowDatePresets('2028-03-10').find(row => row.label === 'Last month'), {
    label: 'Last month', start_date: '2028-02-01', end_date: '2028-02-29',
  });
  assert.deepEqual(cashFlowDatePresets('2027-01-08').find(row => row.label === 'Last quarter'), {
    label: 'Last quarter', start_date: '2026-10-01', end_date: '2026-12-31',
  });
});

test('Report date ranges read as dates, months, or years instead of ISO strings', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { formatDateRange } = await server.ssrLoadModule('/src/utils/dateRange.ts');
  for (const [start, end, label] of [
    ['2026-01-01', '2026-12-22', 'Jan 1 – Dec 22, 2026'], ['2026-01-01', '2026-12-31', '2026'],
    ['2026-12-01', '2026-12-31', 'December 2026'], ['2024-02-01', '2024-02-29', 'February 2024'],
    ['2026-10-01', '2026-12-31', 'Oct – Dec 2026'], ['2025-11-01', '2026-02-28', 'Nov 2025 – Feb 2026'],
    ['2026-12-01', '2026-12-22', 'Dec 1 – 22, 2026'], ['2026-12-22', '2026-12-22', 'Dec 22, 2026'],
    ['2025-12-15', '2026-01-10', 'Dec 15, 2025 – Jan 10, 2026'], ['2026-02-30', '2026-03-01', '2026-02-30 – 2026-03-01'],
  ]) assert.equal(formatDateRange(start, end), label);
});

test('Statement imports show automatic matching without a toggle', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: StatementPreview } = await server.ssrLoadModule('/src/components/StatementPreview.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  const html = renderToString(React.createElement(QueryClientProvider, { client }, React.createElement(StatementPreview, {
    accounts: [{ id: 'checking', name: 'Checking', currency: 'USD', is_archived: false }],
    loading: false, onClose() {}, onImported() {},
  })));
  assert.match(html, /automatically recognizes small changes to supported PDF headers and flags similar transaction descriptions/);
  assert.match(html, /href="\/lifeos-sample-statement\.csv" download="">Download sample CSV<\/a>/);
  assert.match(html, /type="checkbox"[^>]*\/> Combined statement \(match accounts by last four digits\)/);
  assert.match(html, /id="statement-file" type="file"[^>]*multiple=""/);
  assert.match(html, />Import paystub<\/button>/);
  assert.doesNotMatch(html, /Use fuzzy matching/);
});

test('Payment reminders distinguish passed dates, today, and the seven-day threshold', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: UpcomingPayments } = await server.ssrLoadModule('/src/components/UpcomingPayments.tsx');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  client.setQueryData(['payment-reminders'], [...['2026-11-29', '2026-11-30', '2026-12-07', '2026-12-08'].map((date, index) => ({
    id: date, name: index === 0 ? 'Car loan' : `Card ${index}`, currency: 'GHS',
    account_type: index === 0 ? 'loan' : 'credit_card', minimum_payment: index === 1 ? '45.00' : null,
    payment_reminder_amount: index === 0 ? '40.86' : null, payment_due_date: date,
    payment_repeats_monthly: index === 1,
  })), {
    id: 'savings', name: 'Emergency fund', account_type: 'savings', currency: 'USD', minimum_payment: null,
    payment_due_date: '2026-11-30', contribution_amount: '75.00', contribution_frequency: 'biweekly',
  }]);
  const render = highlightedId => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(UpcomingPayments, { reportingDate: '2026-11-30', highlightedId }))).replace(/<!--.*?-->/g, '');
  const html = render();
  const [, first, more] = html.split(/<details[^>]*>/);
  assert.equal((first.match(/<li /g) ?? []).length, 3);
  assert.match(first, /Car loan.*Card 1.*Emergency fund/);
  assert.match(more, /Show more payments.*Card 2/);
  const highlighted = render('2026-12-07');
  assert.match(highlighted, /<details open="">/);
  const [, linked, remainder] = highlighted.split(/<details[^>]*>/);
  assert.match(linked, /data-highlighted="true"[^>]*>.*<strong>Card 2<\/strong>/);
  assert.match(remainder, /Emergency fund/);
  assert.match(html, /Due date passed — verify payment/);
  assert.match(html, /Due today/);
  assert.match(html, /Due in 7 days/);
  assert.doesNotMatch(html, /Card 3|2026-12-08/);
  assert.match(html, /Minimum payment: GHS 45\.00/);
  assert.match(html, /Scheduled amount: GHS 40\.86/);
  assert.match(html, /aria-label="Actions for Car loan"/);
  assert.match(html, /aria-label="Actions for Card 2"/);
  assert.doesNotMatch(html, /Actions for (Card 1|Emergency fund)/);
  assert.match(html, /Mark as paid: Car loan, due 2026-11-29/);
  assert.match(html, /Mark as paid: Card 1, due 2026-11-30/);
  assert.equal((html.match(/>Mark as paid<\/button>/g) ?? []).length, 2);
  assert.match(html, /Contribution: \$75\.00 · Bi-weekly \(every two weeks\)/);
  assert.match(html, /Mark as contributed: Emergency fund, due 2026-11-30/);
});

test('Payroll compares the latest pay period to its reported YTD and exports both separately', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Payroll, payrollCsv } = await server.ssrLoadModule('/src/components/PaystubImport.tsx');
  const { HistoryYearContext } = await server.ssrLoadModule('/src/hooks/useHistoryYear.ts');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  const stub = { id: 'stub', pay_date: '2026-04-04', gross: '100.00', taxes: '25.00', net: '75.00',
    deductions: [{ label: 'Benefits', amount: '5.00' }, { label: 'Other', amount: '-0.07' }],
    items: [
      { kind: 'employee_contribution', label: 'HSA EE Contribution', amount: '-5.00' },
      { kind: 'employer_contribution', label: '401(k) match', amount: '10.00' },
    ],
    deposits: [{ suffix: '0123', amount: '75.00' }] };
  const latest = { ...stub, ytd: { gross: '800.00', taxes: '200.00', net: '600.00', deductions: [],
    items: [{ kind: 'employer_contribution', label: '401(k) match', amount: '80.00' }] } };
  const key = ['paystub-imports', { year: '2026' }];
  client.setQueryData(['paystub-imports', 'years'], [2026, 2025]);
  client.setQueryData(key, [{ ...latest, linked_deposits: 1, matched_accounts: 1 }, { ...stub, id: 'older', pay_date: '2026-03-04',
    deposits: [...stub.deposits, { suffix: '4567', amount: '10.00' }], linked_deposits: 1, matched_accounts: 2 }]);
  const render = (year = null) => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(HistoryYearContext.Provider, { value: { year, selectYear() {} } },
      React.createElement(Payroll, { reportingDate: '2026-12-01' })))).replace(/<!--.*?-->/g, '');
  const html = render();
  assert.match(html, /Latest paystub for 2026.*Paystub totals as of <time[^>]*>2026-04-04<\/time>/);
  assert.match(html, /aria-label="Current pay period">.*?<dt>Taxes withheld<\/dt><dd>\$25\.00<\/dd>.*?<dt>Reported deduction subtotals<\/dt><dd>\$4\.93<\/dd>/);
  assert.match(html, /aria-label="Reported year to date">.*?<dt>Taxes withheld<\/dt><dd>\$200\.00<\/dd>/);
  assert.doesNotMatch(html, /\$50\.00/);
  assert.match(html, /<option value="2025">2025<\/option>/);
  assert.match(html, />Bank accounts matched: 1 of 1 deposits<\/span>.*?>Transactions linked: 1 of 1<\/span>/);
  assert.match(html, />Bank accounts matched: 2 of 2 deposits<\/span>.*?>Transactions linked: 1 of 2<\/span>/);
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*><strong>Paystub: 2026-04-04<\/strong>.*?View paystub details.*?<\/button><dialog[^>]*aria-labelledby="([^"]+)"[^>]*>.*?<h3 id="\1"[^>]*>Paystub: 2026-04-04<\/h3>/);
  const csv = payrollCsv([latest]);
  assert.match(csv, /"Paystub total","Taxes withheld","25\.00",""/);
  assert.match(csv, /"Deduction subtotal","Benefits","5\.00",""/);
  assert.match(csv, /"Employee contribution","HSA EE Contribution","-5\.00",""/);
  assert.match(csv, /"Employer contribution","401\(k\) match","10\.00",""/);
  assert.match(csv, /"Direct deposit","Net deposit","75\.00","0123"/);
  assert.match(csv, /"YTD Paystub total","Taxes withheld","200\.00",""/);
  assert.match(csv, /"YTD Employer contribution","401\(k\) match","80\.00",""/);
  client.setQueryData(key, [stub]);
  assert.match(render(), /aria-label="Reported year to date">[^]*?Not available\. Preview and save the original PDF again/);
  client.setQueryData(['paystub-imports', { year: '2025' }], [{ ...stub, pay_date: '2025-12-31' }]);
  assert.match(render(2025), /Latest paystub for 2025.*2025-12-31/);
  assert.doesNotMatch(render(2025), /2026-04-04/);
  client.setQueryData(['paystub-imports', { year: '2027' }], []);
  assert.match(render(2027), /No saved paystubs for 2027/);
});

async function loadDashboard(server) {
  const { default: Dashboard } = await server.ssrLoadModule('/src/pages/Dashboard.tsx');
  const { DailyActivityProvider } = await server.ssrLoadModule('/src/components/DailyActivityFeedback.tsx');
  return () => React.createElement(DailyActivityProvider, null, React.createElement(Dashboard));
}

test('Home keeps live and manual net worth private while showing savings insights', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const Dashboard = await loadDashboard(server);
  const { getReportingDate } = await server.ssrLoadModule('/src/utils/reportingPeriod.ts');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  client.setQueryData(['profile'], {});
  client.setQueryData(['current-quarter'], { quarter: 'Q4', year: 2026 });
  client.setQueryData(['latest-net-worth', undefined], { net_worth: '723.00' });
  const key = ['live-net-worth', getReportingDate()];
  const render = () => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard' }, React.createElement(Dashboard))
  )).replace(/<!--.*?-->/g, '');
  const total = { currency: 'USD', net: '33513.70', missing: 0, review: 0, stale: 0, estimated: 1 };
  client.setQueryData(key, { currencies: [total, { ...total, currency: 'GHS', net: '0.00', missing: 1 }] });
  assert.match(render(), /Open Finance/);
  assert.doesNotMatch(render(), /net worth|\$33,513\.70|GHS 0\.00/i);
  client.setQueryData(key, { currencies: [] });
  assert.doesNotMatch(render(), /net worth|\$723\.00/i);
  const financialKey = ['financial-dashboard', 'dashboard', getReportingDate().slice(0, 7), undefined];
  for (const [income, net, rate, expected] of [
    [0, 0, 0, /No USD income recorded this month/],
    [100, 0, 0, /USD income and spending broke even/],
    [100, -20, 0, /USD spending exceeded income this month/],
    [100, 20, 20, /20% USD savings rate/],
  ]) {
    client.setQueryData(financialKey, { overview: { income, net_cash_flow: net }, health_indicators: { savings_rate: rate } });
    assert.match(render(), expected);
  }
});

test('Main Dashboard merges reminder sources and keeps available reminders when one fails', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-30T12:00:00Z') });
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const Dashboard = await loadDashboard(server);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  client.setQueryData(['profile'], {});
  client.setQueryData(['current-quarter'], { quarter: 'Q4', year: 2026 });
  for (const key of ['status-timeline', 'document-checklist', 'uploaded-documents']) client.setQueryData([key], []);
  const deadlineKey = ['deadlines-reminders', 'incomplete'];
  const paymentKey = ['payment-reminders'];
  const scheduleKey = ['finance-payment-schedules', undefined];
  client.setQueryData(scheduleKey, []);
  client.setQueryData(deadlineKey, [
    { id: 'one', title: 'Earlier deadline', deadline_calendar_date: '2026-11-25', completed: false, notes: 'Private case notes' },
    { id: 'two', title: 'Completed deadline', deadline_calendar_date: '2026-11-30', completed: true },
    { id: 'three', title: 'Later deadline', deadline_calendar_date: '2026-12-07', completed: false, notes: 'Private case notes' },
    { id: 'today', title: 'Critical filing', deadline_calendar_date: '2026-11-30', completed: false, is_critical: true },
    { id: 'four', title: 'Outside window deadline', deadline_calendar_date: '2026-12-08', completed: false },
  ]);
  const card = { id: 'one', name: 'Test card', payment_due_date: '2026-11-30', minimum_payment: '145.00', currency: 'GHS', account_type: 'credit_card' };
  const pastCard = { ...card, id: 'past', name: 'Past card', payment_due_date: '2026-11-29' };
  const cards = [pastCard, card,
    { ...card, id: 'next', name: 'Car loan', account_type: 'loan', payment_due_date: '2026-12-07' },
    { ...card, id: 'future', name: 'Outside window contribution', account_type: 'savings', payment_due_date: '2026-12-08' }];
  client.setQueryData(paymentKey, cards);
  const { format } = await import('date-fns');
  const today = format(new Date(), 'yyyy-MM-dd');
  client.setQueryData(['planner-tasks', 'todo', today, undefined], []);
  client.setQueryData(['habits', '', undefined], []);
  client.setQueryData(['immigration-appointments'], []);
  client.setQueryData(['planner-tasks', 'daily', today, undefined], ['First task', 'Second task', 'Third task', 'Fourth task', 'Finished task']
    .map((title, index) => ({ id: String(index), title, completed_at: index === 4 ? `${today}T12:00:00Z` : null })));
  const renderDashboard = () => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(StaticRouter, { location: '/dashboard' }, React.createElement(Dashboard)))).replace(/<!--.*?-->/g, '');
  const renderReminders = () => renderDashboard().match(/<section[^>]*aria-labelledby="dashboard-reminders-title"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
  const dashboard = renderDashboard();
  assert.match(dashboard, /Home <time[^>]*dateTime="2026-11-30">/);
  assert.match(dashboard, /<h2 id="dashboard-today-title">Today<\/h2>/);
  assert.match(dashboard, /First task.*Second task.*Show 1 more.*Completed \(1\).*Finished task/);
  assert.match(dashboard, /href="\/dashboard\/planner\?task=0"[^>]*>First task/);
  const combined = renderReminders();
  assert.match(combined, /Needs attention.*Critical filing.*Critical · stays visible.*Other items today.*Test card/);
  assert.match(combined, /href="\/dashboard\/finance\?reminder=one"[^>]*>Test card<\/a>.*<time datetime="2026-11-30"[^>]*>Today<\/time>/i);
  assert.doesNotMatch(dashboard, /Past card|Earlier deadline|Completed deadline|Later deadline|Car loan|Outside window|Private case notes/);
  assert.doesNotMatch(combined, /145\.00|Credit card payment/);
  for (const [key, remaining, message] of [
    [paymentKey, 'Critical filing', 'Could not load payments.'],
    [deadlineKey, 'Test card', 'Could not load deadlines.'],
    [scheduleKey, 'Test card', 'Could not load bills and scheduled payments.'],
  ]) {
    const previous = client.getQueryData(key);
    client.removeQueries({ queryKey: key });
    await assert.rejects(client.fetchQuery({ queryKey: key, queryFn: async () => { throw new Error('Unavailable'); } }));
    const partial = key === deadlineKey ? renderDashboard() : renderReminders();
    assert.ok(partial.includes(remaining));
    assert.ok(partial.includes(message));
    assert.doesNotMatch(partial, /No other items due today/);
    client.setQueryData(key, previous);
  }
  client.setQueryData(paymentKey, [pastCard]);
  client.setQueryData(deadlineKey, []);
  assert.match(renderReminders(), /No other items due today/);
});

test('Investment price check shows live progress and keeps the dated results after it finishes', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { InvestmentPriceCheck } = await server.ssrLoadModule('/src/components/InvestmentValuations.tsx');
  const render = (status, tickerStatus) => renderToString(React.createElement(InvestmentPriceCheck, { report: {
    status, price_date: '2026-11-30', started_at: '2026-12-01T01:04:00Z',
    tickers: [
      { symbol: 'VOO', status: 'updated', close: '500', older_close_date: null, has_manual_price: false },
      { symbol: 'MISS', status: tickerStatus, close: null, older_close_date: '2026-11-27', has_manual_price: true },
    ],
  } })).replace(/<!--.*?-->/g, '');
  assert.match(render('checking', 'checking'), /role="status".*Checking closing prices/);
  const finished = render('finished', 'not_found');
  assert.doesNotMatch(finished, /Checking closing prices/);
  assert.match(finished, /<summary>Price check for .*2026-11-30.*1 updated · 1 awaiting prices<\/summary>/);
  assert.match(finished, /VOO<\/strong><span[^>]*>\$500\.00 closing price/);
  assert.match(finished, /MISS<\/strong><span[^>]*>No close returned yet · Using close from .*2026-11-27/);
  assert.match(render('provider_error', 'unavailable'), /MISS<\/strong><span[^>]*>Could not verify price/);
});

test('Holdings group by manual account and distinguish missing, stale and dated native values', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { InvestmentHoldings, InvestmentSummary } = await server.ssrLoadModule('/src/components/InvestmentValuations.tsx');
  const holding = {
    id: 'one', name: 'Cedi ETF', type: 'etf', quantity: '10.0000', currency: 'GHS', purchase_price: null,
    purchase_date: '2026-01-01', current_price: '50.00', valuation_date: '2026-08-03', valuation_stale: true,
    market_value: '500.00', cost_basis: null, gain_loss: null, financial_account_id: 'broker', account_name: 'Manual brokerage',
  };
  const html = renderToString(React.createElement(React.Fragment, null,
    React.createElement(InvestmentHoldings, { investments: [holding, {
      ...holding, id: 'two', name: 'Legacy holding', currency: 'USD', financial_account_id: null,
      valuation_date: null, current_price: '45.00', market_value: null,
    }], onEdit() {}, renderDelete: () => null }),
    React.createElement(InvestmentSummary, { totals: [{
      ...holding, total_investments: 2, missing_valuations: 1, missing_cost_basis: 2, stale_valuations: 1,
    }] })
  )).replace(/<!--.*?-->/g, '');
  assert.match(html, /Manual brokerage \(GHS\)/);
  assert.match(html, /<tr[^>]*>(?:(?!<\/tr>).)*<strong>Cedi ETF<\/strong>(?:(?!<\/tr>).)*GHS 500\.00(?:(?!<\/tr>).)*Stale manual price/s);
  assert.match(html, /Holdings without an account/);
  assert.match(html, /<tr[^>]*>(?:(?!<\/tr>).)*<strong>Legacy holding<\/strong>(?:(?!<\/tr>).)*<strong>—<\/strong>(?:(?!<\/tr>).)*Missing price/s);
  assert.doesNotMatch(html, /Unrealized:|Purchase date:|Saved price:/);
  assert.match(html, /Known value<\/dt><dd>GHS 500\.00/);
  assert.match(html, /1 holding is waiting for a price/);
  const quotes = renderToString(React.createElement(InvestmentHoldings, { investments: [{
    ...holding, id: 'automatic', name: 'VOO', currency: 'USD', financial_account_id: null,
    automatic_pricing: true, automatic_price: '500.00', automatic_price_date: '2026-11-27',
    automatic_price_stale: true, market_value: '5000.00',
  }, {
    ...holding, id: 'fallback', currency: 'USD', financial_account_id: null, automatic_pricing: true,
    automatic_price_date: null,
  }], onEdit() {}, renderDelete: () => null })).replace(/<!--.*?-->/g, '');
  assert.match(quotes, /<strong>VOO<\/strong>.*?\$5,000\.00.*?Older close.*?<time dateTime="2026-11-27">2026-11-27<\/time>/s);
  assert.match(quotes, /Stale manual price/);
  assert.doesNotMatch(quotes, /Used until a daily close is available/);

  const valuations = [
    { ...holding, id: 'gain', currency: 'USD', gain_loss: '25.00' },
    { ...holding, id: 'loss', currency: 'USD', gain_loss: '-10.50' },
    { ...holding, id: 'even', currency: 'USD', gain_loss: '0.00' },
  ];
  const changes = renderToString(React.createElement(React.Fragment, null,
    React.createElement(InvestmentHoldings, { investments: valuations, onEdit() {}, renderDelete: () => null }),
    React.createElement(InvestmentSummary, { totals: [{ ...valuations[0], total_investments: 3 }] }),
  )).replace(/<!--.*?-->/g, '');
  assert.match(changes, /investment-ledger-gain"><small[^>]*>Gain \/ loss<\/small><span class="investment-gain"><span aria-hidden="true">↑<\/span> \+\$25\.00/);
  assert.match(changes, /investment-ledger-gain"><small[^>]*>Gain \/ loss<\/small><span class="investment-loss"><span aria-hidden="true">↓<\/span> -\$10\.50/);
  assert.match(changes, /investment-ledger-gain"><small[^>]*>Gain \/ loss<\/small>\$0\.00<\/td>/);
});

test('Live net worth distinguishes counted investments from possible overlap and preserves currencies', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: LiveNetWorth } = await server.ssrLoadModule('/src/components/LiveNetWorth.tsx');
  const { refreshFinance } = await server.ssrLoadModule('/src/utils/finance.ts');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  const date = '2026-11-30';
  const key = ['live-net-worth', date];
  const holding = { kind: 'holding', source: 'market_close', currency: 'USD', value: '5200.00',
    value_date: '2026-11-27', stale: false, unlinked: true, standalone: null };
  client.setQueryData(key, {
    as_of: date,
    currencies: [
      { currency: 'USD', assets: '5800.00', liabilities: '300.00', net: '5500.00', missing: 0, review: 1, stale: 0, estimated: 1 },
      { currency: 'GHS', assets: '500.00', liabilities: '0.00', net: '500.00', missing: 0, review: 0, stale: 0, estimated: 1 },
    ],
    lines: [
      { ...holding, id: 'msft', name: 'Microsoft', status: 'included' },
      { ...holding, id: 'voo', name: 'Vanguard', status: 'review' },
      { id: 'savings', name: 'Test savings', currency: 'USD', kind: 'account', source: 'estimated_balance',
        account_type: 'savings', status: 'included', value: '600.00', stale: false },
      { id: 'credit', name: 'Test card', currency: 'USD', kind: 'account', source: 'amount_owed',
        account_type: 'credit_card', status: 'included', value: '-300.00', stale: false },
      { id: 'cash', name: 'Cash', currency: 'GHS', kind: 'account', source: 'estimated_balance',
        status: 'included', value: '500.00', value_date: '2026-11-25', stale: false },
    ],
  });
  client.setQueryData(['live-net-worth-snapshots'], []);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(LiveNetWorth, { reportingDate: date }))).replace(/<!--.*?-->/g, '');
  assert.match(html, /Known net worth<\/dt><dd>\$5,500\.00/);
  assert.match(html, /<dt>Savings accounts<\/dt><dd>\$600\.00/);
  assert.match(html, /<dt>Investments<\/dt><dd>\$5,200\.00/);
  assert.match(html, /<dt>Credit cards<\/dt><dd>\$300\.00/);
  assert.doesNotMatch(html, /<dt>Net worth<\/dt><dd>GHS 500\.00/);
  assert.match(html, /Microsoft[\s\S]*U\.S\. market close[\s\S]*Counted/);
  assert.match(html, /Vanguard[\s\S]*Check whether this holding is already in a brokerage balance/);
  assert.match(html, /Includes estimated cash balances/);
  assert.match(html, /Estimated from activity after recorded balance dated[\s\S]*2026-11-25/);
  assert.doesNotMatch(html, /Save as snapshot/);
  await refreshFinance(client, 'holdings');
  assert.equal(client.getQueryState(key).isInvalidated, true);
  assert.equal(client.getQueryState(['live-net-worth-snapshots']).isInvalidated, false);
});

test('Accounts group by type and flag only active cards over the utilization target', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: FinancialAccounts } = await server.ssrLoadModule('/src/components/FinancialAccounts.tsx');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  const account = {
    id: 'card', name: 'Cedi card', account_type: 'credit_card', currency: 'GHS', balance: '1200.00',
    balance_as_of: '2026-11-05', credit_limit: '4000.00', credit_utilization: '30.00', credit_utilization_over_target: true,
    payment_due_date: '2026-11-25', autopay_enabled: false, card_details_updated_at: '2026-11-05T12:00:00Z',
  };
  const accountsKey = ['financial-accounts', true];
  client.setQueryData(accountsKey, [
    account, { ...account, id: 'unknown', credit_limit: null, credit_utilization: null, credit_utilization_over_target: false },
    { ...account, id: 'credit', balance: '-10.00', credit_utilization: '0.00', credit_utilization_over_target: false },
    { ...account, id: 'archived', is_archived: true },
    { ...account, id: 'exact', credit_utilization: '25.00', credit_utilization_over_target: false },
    ...['checking', 'savings', 'investment', 'loan'].map(type => ({ ...account, id: type, name: type, account_type: type })),
    { ...account, id: 'retirement', name: '401(k)', account_type: 'investment', is_retirement: true, currency: 'USD' },
  ]);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(FinancialAccounts))).replace(/<!--.*?-->/g, '');
  assert.match(html, /Above 25% utilization/);
  assert.match(html, /Utilization: Not available/);
  assert.match(html, /Utilization: 0%/);
  assert.doesNotMatch(html, /Credit limit:|Autopay \(issuer\):|Payment due:|temporarily locking/);
  for (const heading of ['Savings accounts', 'Checking accounts', 'Investment accounts', 'Retirement accounts', 'Credit cards', 'Loans']) {
    assert.match(html, new RegExp(`<h3>${heading}</h3>`));
  }
  assert.match(html, /<h3>Retirement accounts<\/h3>(?:(?!<\/section>).)*<strong>401\(k\)<\/strong>/s);
  assert.equal((html.match(/class="[^"]*\baccount-card-over-target\b[^"]*"/g) ?? []).length, 1);
  assert.match(html, /aria-haspopup="dialog"/);

  const renderAccounts = () => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(FinancialAccounts)));
  client.setQueryData(accountsKey, [{ ...account, is_archived: true }]);
  assert.match(renderAccounts(), /No active accounts/);
  assert.doesNotMatch(renderAccounts(), /Add your first account/);
  client.setQueryData(accountsKey, []);
  const empty = renderAccounts();
  assert.match(empty, /<button[^>]*>Add your first account<\/button>/);
  assert.match(empty, /Importing a statement adds transactions without changing the balance/);
});

test('Finance identifies surplus, reporting dates, and absent activity without disguising zero balances', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Financial } = await server.ssrLoadModule('/src/pages/Financial.tsx');
  const { getReportingDate } = await server.ssrLoadModule('/src/utils/reportingPeriod.ts');
  const dashboardKey = ['financial-dashboard', getReportingDate(), ''];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  const dashboard = {
    period: { start_date: '2024-02-01', end_date: '2024-02-29', month: 2, year: 2024 },
    overview: { income: 0, expenses: 0, savings: 0, net_cash_flow: 0, income_count: 0, expense_count: 0 },
    budgets: [],
    savings_goals: [],
    recent_transactions: [],
    health_indicators: { savings_rate: 0, expense_to_income_ratio: 0, budget_adherence: 100 },
  };
  const render = (location = '/dashboard/finance') => renderToString(React.createElement(
    QueryClientProvider, { client }, React.createElement(StaticRouter, { location }, React.createElement(Financial))
  )).replace(/<!--.*?-->/g, '');
  client.setQueryData(dashboardKey, dashboard);
  client.setQueryData(['finance-receipt-drafts', undefined], []);
  client.setQueryData(['payment-reminders'], []);
  client.setQueryData(['finance-payment-schedules', undefined], []);
  const empty = render();
  const financeNav = html => html.match(/<nav[^>]*aria-label="Finance views">.*?<\/nav>/s)?.[0]
    ?.replace(/<div class="grouped-views-compact">.*?<\/details><\/div>/s, '') ?? '';
  const overviewNav = financeNav(empty);
  assert.match(overviewNav, /aria-pressed="true"[^>]*>Overview<\/button>/);
  assert.equal((overviewNav.match(/aria-pressed="true"/g) ?? []).length, 1);
  for (const destination of ['Accounts', 'Transactions', 'Payroll', 'Receipt drafts', 'Reports', 'Budget', 'Goals', 'Investments']) {
    assert.ok(overviewNav.includes(`>${destination}</button>`), `${destination} should be visible from Overview`);
  }
  assert.doesNotMatch(empty, /receipts? to review/);
  assert.match(empty, /No upcoming or overdue Finance reminders/);
  assert.doesNotMatch(empty, /aria-label="Upcoming payments"/);
  assert.doesNotMatch(empty, /<h3>Cash-flow Surplus<\/h3>/);
  assert.match(empty, /finance-overview-metric" data-tone="neutral"[^>]*>.*?<h3>Net cash flow<\/h3>.*?<strong>\$0\.00<\/strong>/);
  assert.match(empty, /Cash-flow surplus is \$0\.00: it counts only positive net cash flow and is zero during a deficit/);
  assert.match(empty, /not a savings account balance/);
  assert.match(empty, /2024-02-01/);
  assert.match(empty, /2024-02-29/);
  assert.match(empty, /Reporting period: .* \(UTC\)/);
  assert.match(empty, /Currencies are not combined. Transfers are excluded/);
  assert.match(empty, /No income or expense transactions recorded for this period/);
  assert.match(empty, /How income was used<\/h3><p[^>]*>No recorded income for this period/);
  assert.match(empty, /No active budgets/);
  client.setQueryData(['gmail-receipt-connections', undefined], { available: true, connections: [] });
  client.setQueryData(['finance-receipt-drafts', undefined], []);
  const returned = render('/dashboard/finance?gmail=error');
  assert.match(financeNav(returned), /aria-pressed="true"[^>]*>Receipt drafts<\/button>/);
  assert.match(returned, /<h2 id="receipt-drafts-title">Receipt drafts<\/h2>/);
  assert.match(returned, /role="alert">Gmail was not connected/);
  assert.match(returned, /<details><summary>Paste manually<\/summary>/);
  assert.doesNotMatch(empty, /receipt-drafts-title/);
  const direct = render('/dashboard/finance?view=receipts');
  assert.match(financeNav(direct), /aria-pressed="true"[^>]*>Receipt drafts<\/button>/);
  assert.match(direct, /<h2 id="receipt-drafts-title">Receipt drafts<\/h2>/);
  assert.doesNotMatch(direct, /Gmail was not connected/);
  assert.match(render('/dashboard/finance?view=payroll'), /<h2>Payroll<\/h2>/);
  assert.match(render('/dashboard/finance?view=transactions&panel=import'), /Set up statement import/);
  const inbox = { id: 'one', mailbox: 'first@example.test', paused: false, autoDiscovery: false, hasReceiptLabel: false };
  client.setQueryData(['gmail-receipt-connections', undefined], {
    available: true, connections: [inbox],
  });
  const unlabeled = render('/dashboard/finance?gmail=finish');
  assert.match(unlabeled, /aria-expanded="false">Manage Gmail \(1\)<\/button>/);
  assert.doesNotMatch(unlabeled, /first@example\.test|Enable automatic discovery/);
  client.setQueryData(['gmail-receipt-connections', undefined], {
    available: true, connections: [{ ...inbox, autoDiscovery: true, fullHistory: true, backfilling: true },
      { ...inbox, id: 'two', mailbox: 'second@example.test' }],
  });
  const discoveryEnabled = render('/dashboard/finance?gmail=error');
  assert.match(discoveryEnabled, />Manage Gmail \(2\)<\/button>/);
  assert.doesNotMatch(discoveryEnabled, /first@example\.test|second@example\.test|Enable automatic discovery/);
  assert.match(discoveryEnabled, /Checking older Gmail receipts in the background/);
  assert.match(discoveryEnabled, /need to be reconnected in Manage Gmail before older emails can be checked/);
  assert.equal((discoveryEnabled.match(/>Sync now<\/button>/g) ?? []).length, 1);
  client.setQueryData(['finance-receipt-drafts', undefined], [
    { id: 'medium', merchant: 'Partial receipt', amount: null, receipt_date: '2024-02-02' },
    { id: 'low', merchant: 'Name only' },
    { id: 'empty' },
    { id: 'linked', merchant: 'Already linked', amount: '12.00', receipt_date: '2024-02-01', transaction_id: 'transaction' },
    { id: 'archived', merchant: 'Archived bill', gmail_kind: 'bill', receipt_date: '2024-02-01', archived_at: '2024-02-02T00:00:00Z' },
    { id: 'added', merchant: 'Reviewed reminder', gmail_kind: 'scheduled_payment', reminder_added_at: '2024-02-02T00:00:00Z' },
    ...Array.from({ length: 97 }, (_, index) => ({
      id: `complete-${index + 1}`, merchant: `Full receipt #${index + 1}`, amount: '20.00',
      receipt_date: '2024-02-02', gmail_source: true,
    })),
  ]);
  const collapsed = render('/dashboard/finance?gmail=error');
  assert.match(collapsed, /Needs review \(100\)/);
  assert.match(render(), /aria-label="100 receipts to review">Review drafts<\/button>/);
  for (const label of ['High priority (97)', 'Medium priority (1)', 'Low priority (2)', 'Linked receipts (1)', 'Archived drafts (1)', 'Already added (1)']) {
    assert.ok(collapsed.includes(`aria-expanded="false" aria-controls="receipt-draft-group">${label}</button>`));
  }
  assert.doesNotMatch(collapsed, /aria-label="(?:Review|View) receipt:|aria-label="Receipt draft pages"/);

  client.setQueryData(dashboardKey, {
    ...dashboard, period: { start_date: '2023-10-01', end_date: '2023-10-31' },
    by_currency: [{ ...dashboard.overview, currency: 'GHS', income: 250, net_cash_flow: 250, savings: 250, income_count: 1 }],
  });
  const fallback = render();
  assert.match(fallback, /Latest month with income or expenses \(UTC\)/);
  assert.match(fallback, /GHS 250\.00/);
  assert.match(fallback, /Spent 0\.0%<\/span><span>Surplus 100\.0%/);
  assert.doesNotMatch(fallback, /No income or expense transactions recorded/);

  client.setQueryData(dashboardKey, {
    ...dashboard,
    overview: { income: 200, expenses: 200, savings: 0, net_cash_flow: 0, income_count: 1, expense_count: 1 },
    health_indicators: { savings_rate: 0, expense_to_income_ratio: 100, budget_adherence: 100 },
    budgets: [{
      id: 'grocery', category: 'Groceries', period: 'weekly', start_date: '2024-01-01', budget_amount: '100.00',
      spending_start_date: '2024-02-05', spending_end_date: '2024-02-11', spent: 40, remaining: 60, percentage_used: 40,
    }, {
      id: 'travel', category: 'Travel', period: 'quarterly', start_date: '2024-01-01', budget_amount: '100.00',
      spending_start_date: '2024-01-01', spending_end_date: '2024-03-31', spent: 20, remaining: 80, percentage_used: 20,
    }],
    recent_transactions: [
      { id: 'one', type: 'transfer', currency: 'GHS', amount: '200.25', category: 'Transfer', transaction_date: '2024-02-01' },
      { id: 'two', type: 'expense', currency: 'USD', amount: '50.00', category: 'Food', transaction_date: '2024-02-02' },
    ],
  });
  const zero = render();
  assert.doesNotMatch(zero, /No income or expense transactions recorded/);
  assert.doesNotMatch(zero, /Not applicable \(no income\)/);
  assert.match(zero, /Spent 100\.0%<\/span><span>Surplus 0\.0%/);
  assert.match(zero, /\$0\.00/);
  assert.match(zero, /<strong>Transfer<\/strong><time dateTime="2024-02-01">Feb 1<\/time><span[^>]*>transfer: <\/span><span[^>]*>GHS 200\.25<\/span>/);
  assert.match(zero, /<strong>Food<\/strong><time dateTime="2024-02-02">Feb 2<\/time><span[^>]*>expense: <\/span><span[^>]*>-\$50\.00<\/span>/);
  assert.match(zero, /weekly · 2024-02-05 through 2024-02-11/);
  assert.match(zero, /\$60\.00 remaining/);
  assert.match(zero, /quarterly · 2024-01-01 through 2024-03-31/);

  for (const queryKey of [['payment-reminders'], ['finance-payment-schedules', undefined], ['finance-receipt-drafts', undefined]]) {
    await assert.rejects(client.fetchQuery({
      queryKey, retry: false, queryFn: async () => { throw new Error('Temporarily unavailable'); },
    }), /Temporarily unavailable/);
  }
  const unavailable = render();
  assert.match(unavailable, /aria-labelledby="upcoming-finance"[\s\S]*?Could not check account reminders/);
  assert.match(unavailable, /Could not check bills and scheduled payments/);
  assert.match(unavailable, /Could not check receipt drafts/);
  assert.doesNotMatch(unavailable, /No upcoming or overdue Finance reminders|receipts? to review/);

  const { default: api } = await server.ssrLoadModule('/src/services/api.ts');
  const originalAdapter = api.defaults.adapter;
  t.after(() => { api.defaults.adapter = originalAdapter; });
  const snapshotLocation = '/dashboard/finance?view=networth';
  assert.match(render(snapshotLocation), /Loading net worth snapshots/);
  const snapshotQuery = client.getQueryCache().find({ queryKey: ['net-worth', null], exact: true });
  assert.ok(snapshotQuery);
  api.defaults.adapter = async (config) => {
    throw Object.assign(new Error('Database unavailable'), {
      config, response: { status: 500, data: { error: 'Database unavailable' } },
    });
  };
  await assert.rejects(client.fetchQuery({ ...snapshotQuery.options, retry: false }), /Database unavailable/);
  assert.match(render(snapshotLocation), /Database unavailable/);

  api.defaults.adapter = async (config) => ({
    config, status: 200, statusText: 'OK', headers: {}, data: [],
  });
  assert.deepEqual(await client.fetchQuery(snapshotQuery.options), []);
  assert.match(render(snapshotLocation), /No manual net worth snapshot recorded/);
});

test('Reporting date refreshes within the month, across a year boundary, and after sleep', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  const { getReportingDate, subscribeToReportingDate } = await server.ssrLoadModule('/src/utils/reportingPeriod.ts');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let unsubscribe;
  t.after(async () => {
    unsubscribe?.();
    t.mock.timers.reset();
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    await server.close();
  });

  const delays = [];
  const browser = new EventTarget();
  browser.setTimeout = (callback, delay) => {
    delays.push(delay);
    return setTimeout(callback, delay);
  };
  browser.clearTimeout = timer => clearTimeout(timer);
  const document = new EventTarget();
  document.hidden = false;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  const day = 24 * 60 * 60 * 1000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 27, 23, 59, 59, 999) });
  assert.equal(getReportingDate(new Date('2026-12-01T00:30:00+01:00')), '2026-11-30');
  const dates = [];
  unsubscribe = subscribeToReportingDate(date => dates.push(date));
  t.mock.timers.tick(1);
  assert.deepEqual(dates, ['2026-12-27', '2026-12-28']);
  t.mock.timers.setTime(Date.UTC(2026, 11, 31, 23, 59, 59, 999));
  browser.dispatchEvent(new Event('focus'));
  t.mock.timers.tick(1);
  assert.deepEqual(dates, ['2026-12-27', '2026-12-28', '2026-12-31', '2027-01-01']);
  assert.ok(delays.every(delay => delay > 0 && delay <= day));

  t.mock.timers.setTime(Date.UTC(2027, 1, 1));
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(dates.at(-1), '2027-01-01');
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(dates.at(-1), '2027-02-01');
  browser.dispatchEvent(new Event('focus'));
  assert.equal(dates.length, 5);

  t.mock.timers.setTime(Date.UTC(2027, 2, 1));
  browser.dispatchEvent(new Event('focus'));
  assert.equal(dates.at(-1), '2027-03-01');
  unsubscribe();
  t.mock.timers.setTime(Date.UTC(2027, 3, 1));
  browser.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(day);
  assert.equal(dates.at(-1), '2027-03-01');
});

test('Net worth distinguishes unavailable values from genuine zero snapshots', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { getNetWorthDisplay } = await server.ssrLoadModule('/src/utils/netWorthDisplay.ts');
  const missing = getNetWorthDisplay({});
  assert.equal(missing.assets, 'N/A');
  assert.equal(missing.liabilities, 'N/A');
  assert.equal(missing.netWorth, 'N/A');
  assert.equal(missing.date, 'N/A');
  assert.equal(missing.hasUnavailableValues, true);
  const partial = getNetWorthDisplay({
    total_assets: '0.00', total_liabilities: '', net_worth: 'Infinity', snapshot_date: 'invalid',
  });

  assert.equal(partial.assets, '$0.00');
  assert.equal(partial.liabilities, 'N/A');
  assert.equal(partial.netWorth, 'N/A');
  assert.equal(partial.netWorthValue, null);
  assert.equal(partial.date, 'N/A');
  assert.equal(partial.hasUnavailableValues, true);
  const zero = getNetWorthDisplay({
    total_assets: '0.00', total_liabilities: 0, net_worth: '0.00', snapshot_date: '2026-11-30',
  });
  assert.equal(zero.assets, '$0.00');
  assert.equal(zero.liabilities, '$0.00');
  assert.equal(zero.netWorth, '$0.00');
  assert.notEqual(zero.date, 'N/A');
  assert.equal(zero.hasUnavailableValues, false);
  const large = getNetWorthDisplay({
    total_assets: '1284500', total_liabilities: '18250.5', net_worth: '-5750.50', snapshot_date: '2026-11-30',
  });
  assert.equal(large.assets, '$1,284,500.00');
  assert.equal(large.liabilities, '$18,250.50');
  assert.equal(large.netWorth, '-$5,750.50');
});

test('USD estimates preserve decimal precision and withhold incomplete budget remaining amounts', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { usdAmount } = await server.ssrLoadModule('/src/utils/usdEstimates.ts');
  const { default: UsdReport } = await server.ssrLoadModule('/src/components/UsdReport.tsx');
  assert.equal(usdAmount('9999999999999999.99', '1'), '9999999999999999.99');
  assert.equal(usdAmount('-0.01', '2'), '-0.01');
  assert.equal(usdAmount('100', undefined), null);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  client.setQueryData(['usd-report', 'budgets', '2026-11-28'], {
    source: 'Open Exchange Rates', provider_configured: true,
    budgets: [{
      id: 'travel', category: 'Travel', start_date: '2026-10-01', end_date: '2026-12-31',
      spent: '60.00', remaining: null, missing: 1, first_rate_date: '2026-11-02', last_rate_date: '2026-11-02',
    }],
  });
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(UsdReport, { scope: 'budgets', reportingDate: '2026-11-28' })
  )).replace(/<!--.*?-->/g, '');
  assert.match(html, /2026-10-01 through 2026-12-31/);
  assert.match(html, /Incomplete spending: \$60\.00 counted; remaining N\/A/);
  assert.match(html, /Rate dates \(UTC\): 2026-11-02/);
});
