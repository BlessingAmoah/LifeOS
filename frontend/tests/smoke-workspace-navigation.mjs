import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: sessionStorage.getItem('fixture-account') ?? 'fixture', is_verified: true },
        lastActivityAt: Number(sessionStorage.getItem('fixture-activity') ?? Date.now()) },
      version: 0,
    })));
    const due = { id: 'overdue', title: 'Send paperwork', deadline_calendar_date: '2026-12-20', completed: false };
    const appointment = { id: 'visit', title: 'Synthetic appointment', appointment_date: '2026-12-24', status: 'scheduled' };
    const status = { id: 'status', case_type: 'Example', current_status: 'Active',
      start_date: '2026-01-01', end_date: '2026-12-28' };
    const paystub = { id: 'pay', pay_date: '2026-12-10', gross: '100.00', taxes: '20.00', net: '80.00', deductions: [],
      deposits: [{ suffix: '0123', amount: '80.00' }], matched_accounts: 1, linked_deposits: 0 };
    const task = { id: 'task', title: 'A task with a longer name to check wrapping', notes: 'Bring the form', completed_at: null };
    let overdue = true;
    let applications = [];
    const applicationWrites = [];
    let careerProfile = {};
    let roles = [];
    const roleWrites = [];
    const feedbackWrites = [];
    const impactWrites = [];
    let employmentRecords = {};
    const interviewWrites = [];
    const resumeWrites = [];
    const careerGoalPatches = [];
    const milestoneWrites = [];
    const skillWrites = [];
    let skillsGate;
    let applicationDeleteAttempts = 0;
    let transactionRows = [];
    let linkedRefunds = [];
    const refundDeletes = [];
    let habitRows = [];
    const habitWrites = [];
    let failHabitDelete = false;
    const todos = [
      { id: 'deadline', title: 'Send a form', notes: '', due_on: '2026-12-22', completed_at: null },
      { id: 'late', title: 'Return a book', notes: '', due_on: '2026-12-20', completed_at: null },
      { id: 'later', title: 'Book a trip', notes: '', due_on: '2026-12-23', completed_at: null },
      { id: 'done', title: 'Completed deadline', notes: '', due_on: '2026-12-21', completed_at: '2026-12-20T12:00:00Z' },
    ];
    const budgetWrites = [];
    const recurringLimits = [];
    const customFinanceCategories = [];
    const bulkWrites = [];
    const sheetWrites = [];
    const sheetReads = [];
    const comparisonWrites = [];
    let comparisonSaveGate;
    let manualSnapshots = [{ id: 'snapshot', snapshot_date: '2026-11-30', total_assets: '100.00', total_liabilities: '10.00', net_worth: '90.00' }];
    const comparisonRows = [
      { period_start: '2025-01-01', entry_type: 'expense', category: 'Food', category_key: 'food', planned: '12.00', actual: null },
      { period_start: '2025-12-01', entry_type: 'expense', category: 'Winter supplies', category_key: 'winter supplies',
        planned: null, actual: '75.00' },
    ];
    let monthlySheetActive = false;
    const sheetRows = [
      { period_start: '2026-01-01', entry_type: 'expense', category: 'Food', category_key: 'food', planned: '0.00', actual: '0.00' },
      { period_start: '2026-02-01', entry_type: 'expense', category: 'Food', category_key: 'food', planned: null, actual: null },
      { period_start: '2026-12-01', entry_type: 'expense', category: 'Rent', category_key: 'rent', planned: '650.00', actual: '600.00' },
      ...Array.from({ length: 30 }, (_, index) => {
        const category = `Long sheet ${String(index + 1).padStart(2, '0')}`;
        return { period_start: '2026-12-01', entry_type: 'expense', category, category_key: category.toLowerCase(), planned: '10.00', actual: null };
      }),
    ];
    let spreadsheetBudget;
    const budgetReport = [
      { month: '2026-01', type: 'expense', category_key: 'tax payments', category: 'Tax Payments', amount: '100.00',
        purchases: '100.00', refunds: '0', transaction_count: 1 },
      { month: '2026-02', type: 'expense', category_key: 'tax payments', category: 'Tax Payments', amount: '-125.00',
        purchases: '0', refunds: '125.00', transaction_count: 1 },
      { month: '2026-02', type: 'expense', category_key: 'estimated taxes', category: 'Estimated Taxes', amount: '0.00',
        purchases: '50.00', refunds: '50.00', transaction_count: 2 },
      { month: '2026-02', type: 'expense', category_key: 'rent', category: 'Rent', amount: '600.00',
        purchases: '600.00', refunds: '0', transaction_count: 1 },
    ];
    const customSpendingGroups = [];
    const classifyExpense = ({ category, spending_group }) => {
      for (const row of budgetReport.filter(item => item.category === category)) row.spending_group = spending_group;
    };
    const taskWrites = [];
    const taskDeletes = [];
    const reads = new Set();
    let scheduleUnavailable = false;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api/, '');
      const options = Object.fromEntries(url.searchParams);
      if (path === '/skills' && skillsGate) await skillsGate;
      if (request.method() === 'GET') reads.add(path);
      if (path === '/interview-prep/next-schedule') {
        if (scheduleUnavailable) return route.fulfill({ status: 503, json: { error: 'Schedule unavailable' } });
        assert.ok(url.searchParams.has('zone'));
        assert.equal(options.mode, 'queue');
        assert.ok(!url.searchParams.has('start_date'));
        const record = employmentRecords['/interview-prep']?.[0];
        if (!record) return route.fulfill({ json: [] });
        const followUp = record.follow_up_at && !record.follow_up_completed_at;
        const items = [{ interview: record, kind: 'interview', date: record.interview_date.slice(0, 10), zone: null }];
        if (followUp) items.push({ interview: record, kind: 'follow-up', date: record.follow_up_at, zone: record.follow_up_time_zone });
        return route.fulfill({ json: items });
      }
      if (path === '/interview-prep/long-record' && request.method() === 'GET') {
        return route.fulfill({ json: employmentRecords['/interview-prep'][0] });
      }
      if (path === '/interview-prep' && url.searchParams.get('start_date')?.startsWith('2027')) {
        return route.fulfill({ json: [] });
      }
      if (path === '/interview-prep/long-record/follow-up' && request.method() === 'PATCH') {
        const record = employmentRecords['/interview-prep'][0];
        const body = request.postDataJSON();
        assert.equal(body.scheduled_at, record.follow_up_at);
        assert.equal(body.scheduled_zone, record.follow_up_time_zone);
        if (body.action === 'reschedule') {
          assert.equal(body.follow_up_local, '2027-01-02T11:00');
          assert.equal(body.follow_up_time_zone, 'America/New_York');
          record.follow_up_history = [{ scheduled_at: record.follow_up_at, time_zone: record.follow_up_time_zone }];
          record.follow_up_at = '2027-01-02T16:00:00.000Z';
        } else {
          assert.equal(body.action, 'complete');
          record.follow_up_completed_at = '2026-12-21T12:00:00.000Z';
        }
        return route.fulfill({ json: record });
      }
      if (path === '/interview-prep' && request.method() === 'POST') {
        const change = request.postDataJSON();
        interviewWrites.push(change);
        const row = { ...change, id: 'new-interview' };
        employmentRecords[path].push(row);
        return route.fulfill({ status: 201, json: row });
      }
      if (path.startsWith('/interview-prep/') && request.method() !== 'GET') {
        const rows = employmentRecords['/interview-prep'];
        const index = rows.findIndex(row => row.id === path.split('/')[2]);
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        const row = rows[index];
        if (request.method() === 'DELETE') {
          rows.splice(index, 1);
          return route.fulfill({ status: 204 });
        }
        const change = request.postDataJSON();
        interviewWrites.push(change);
        if (request.method() === 'PATCH') {
          assert.deepEqual(change, { action: 'complete', scheduled_at: row.follow_up_at, scheduled_zone: row.follow_up_time_zone });
          row.follow_up_completed_at = '2026-12-21T12:00:00.000Z';
        } else {
          if (change.follow_up_local) {
            row.follow_up_history = [...(row.follow_up_history ?? []), {
              scheduled_at: row.follow_up_at, time_zone: row.follow_up_time_zone, completed_at: row.follow_up_completed_at,
            }];
            row.follow_up_at = `${change.follow_up_local}:00.000Z`;
            row.follow_up_completed_at = null;
          }
          Object.assign(row, change);
        }
        return route.fulfill({ json: row });
      }
      if (path === '/finance-categories') {
        if (request.method() === 'POST') {
          const row = { ...request.postDataJSON(), custom: true };
          customFinanceCategories.push(row);
          return route.fulfill({ status: 201, json: row });
        }
        return route.fulfill({ json: customFinanceCategories });
      }
      if (path === '/budgets' && request.method() === 'POST') {
        const draft = request.postDataJSON();
        assert.equal(draft.category, 'Groceries & Food Essentials');
        assert.equal(Number(draft.budget_amount), 75);
        assert.equal(draft.period, 'weekly');
        const saved = { ...draft, id: 'limit', budget_amount: '75.00', spent: 0, remaining: 75, percentage_used: 0 };
        recurringLimits.push(saved);
        return route.fulfill({ status: 201, json: saved });
      }
      if (path === '/budgets' || path === '/budgets/summary') return route.fulfill({ json: recurringLimits });
      if (path === '/budgets/report') return route.fulfill({ json: options.currency === 'USD' ? budgetReport
        : options.currency === 'CAD' ? [budgetReport[2]] : options.currency === 'EUR'
          ? [{ month: '2026-02', type: 'income', category_key: 'salary', category: 'Salary', amount: '50.00', transaction_count: 1 }]
          : options.currency === 'GBP' ? ['Housing', 'Groceries', 'Dining', 'Clothing'].map((category, index) => ({
            month: '2026-02', type: 'expense', category, category_key: category.toLowerCase(), amount: String(30 - index * 10), transaction_count: 1,
          }))
          : [] });
      if (path === '/budgets/report/groups') {
        if (request.method() === 'GET') return route.fulfill({ json: customSpendingGroups });
        const { label, category } = request.postDataJSON();
        if (label === 'Family') return route.fulfill({ status: 409, json: { error: 'A spending group with that name already exists.' } });
        const group = { key: 'custom:fixture', label };
        customSpendingGroups.push(group);
        classifyExpense({ category, spending_group: group.key });
        return route.fulfill({ status: 201, json: group });
      }
      if (path === '/budgets/report/classification' && request.method() === 'PUT') {
        classifyExpense(request.postDataJSON());
        return route.fulfill({ status: 204 });
      }
      if (path === '/transactions-import/batches') return route.fulfill({ json: { batches: [], hasMore: false } });
      if (path === '/transactions/category-review') {
        assert.deepEqual(options, {});
        const rows = Array.from({ length: 26 }, (_, index) => ({
          id: `review-${index + 1}`, description: `Market ${index + 1}`, transaction_date: index === 25 ? '2024-10-01' : '2026-02-05',
          amount: '22.00', type: 'expense', kind: 'expense', currency: 'USD', account_name: index === 25 ? 'Savings' : 'Checking',
          suggestion: { category: 'Groceries & Food Essentials', title: `Market ${index + 1} POS`, reason: 'title_variant' },
        }));
        return route.fulfill({ json: [...rows, { ...rows[0], id: 'no-match', description: 'Unknown merchant',
          suggestion: undefined, reason: 'no_match' }] });
      }
      if (path === '/transactions/category-review/apply') {
        const { rows } = request.postDataJSON();
        assert.deepEqual(rows.map(row => row.id), ['review-1', 'review-26']);
        return route.fulfill({ json: rows.map(row => ({ ...row, previous_category: 'Uncategorized', version: 'applied' })) });
      }
      if (path === '/transactions/category-review/undo') {
        const { rows } = request.postDataJSON();
        assert.deepEqual(rows.map(row => [row.id, row.version]), [['review-1', 'applied'], ['review-26', 'applied']]);
        return route.fulfill({ json: rows.map(({ id }) => ({ id })) });
      }
      if (path === '/transactions' && options.view === 'page' && options.category === 'Investment') {
        assert.equal(options.type, 'expense');
        assert.equal(options.start_date, undefined);
        assert.equal(options.end_date, undefined);
        const rows = transactionRows.filter(row => row.category === 'Investment' && row.type === options.type);
        return route.fulfill({ json: { rows, total: rows.length, categories: ['Investment'],
          category_entries: [{ label: 'Investment', kind: 'expense' }] } });
      }
      if (path === '/transactions' && options.view === 'export') return route.fulfill({ json: transactionRows });
      if (path === '/transactions' && options.view === 'page' && options.category_key === 'tax payments'
        && options.start_date === '2026-01-01') {
        assert.equal(options.currency, 'USD');
        assert.equal(options.type, 'expense');
        assert.equal(options.end_date, '2026-12-21');
        return route.fulfill({ json: { rows: [
          { id: 'tax-refund', transaction_date: '2026-02-15', amount: '-125.00', description: 'Tax refund', refund_of_id: 'prior-payment' },
          { id: 'tax-payment', transaction_date: '2026-01-15', amount: '100.00', description: 'Tax payment', refund_of_id: null },
        ], total: 2 } });
      }
      if (path === '/transactions' && options.view === 'page' && options.start_date === '2026-02-05'
        && options.end_date === '2026-02-21' && options.currency === 'USD') {
        const rows = options.type === 'expense' ? [
          { id: 'report-refund', category_key: 'tax payments', transaction_date: '2026-02-15', amount: '-125.00', description: 'Tax refund', refund_of_id: 'prior-payment' },
          { id: 'report-rent', category_key: 'rent', transaction_date: '2026-02-08', amount: '600.00', description: 'February rent', refund_of_id: null },
        ].filter(row => !options.category_key || options.category_key === row.category_key) : [];
        return route.fulfill({ json: { rows, total: rows.length } });
      }
      if (path === '/transactions/txn-2' && request.method() === 'PUT') {
        const draft = request.postDataJSON();
        assert.equal(draft.category, 'Household groceries');
        transactionRows[1] = { ...transactionRows[1], category: draft.category };
        return route.fulfill({ json: transactionRows[1] });
      }
      if (path === '/transactions/txn-2/refunds') {
        return route.fulfill({ json: { purchase: transactionRows[1], refunds: linkedRefunds, remaining_refundable: '65.00' } });
      }
      if (path === '/transactions/refund' && request.method() === 'DELETE') {
        refundDeletes.push(path);
        linkedRefunds = [];
        return route.fulfill({ status: 204 });
      }
      if (path === '/applications/app' && request.method() === 'DELETE') {
        if (++applicationDeleteAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Application could not be deleted.' } });
        applications = [];
        return route.fulfill({ status: 204 });
      }
      if (path === '/applications/app' && request.method() === 'PUT') {
        const change = request.postDataJSON();
        applicationWrites.push(change);
        const app = applications.find(row => row.id === 'app');
        Object.assign(app, change);
        return route.fulfill({ json: app });
      }
      if (path === '/applications' && request.method() === 'POST') {
        const change = request.postDataJSON();
        applicationWrites.push(change);
        const app = { ...change, id: 'new-application' };
        applications.push(app);
        return route.fulfill({ status: 201, json: app });
      }
      if (path === '/roles/role' && request.method() === 'PUT') {
        const change = request.postDataJSON();
        roleWrites.push(change);
        Object.assign(roles[0], change);
        return route.fulfill({ json: roles[0] });
      }
      if (path === '/roles/long-record' && request.method() === 'PUT') {
        const change = request.postDataJSON();
        roleWrites.push(change);
        const role = employmentRecords['/roles'][0];
        Object.assign(role, change);
        if (change.start_date) role.start_date = `${change.start_date}T00:00:00.000Z`;
        return route.fulfill({ json: role });
      }
      if (path === '/roles' && request.method() === 'POST' && employmentRecords[path]) {
        const row = { ...request.postDataJSON(), id: 'new-role', updated_at: '2026-12-29' };
        employmentRecords[path].unshift(row);
        return route.fulfill({ status: 201, json: row });
      }
      if (path === '/roles/new-role' && request.method() === 'DELETE') {
        employmentRecords['/roles'] = employmentRecords['/roles'].filter(row => row.id !== 'new-role');
        return route.fulfill({ status: 204 });
      }
      if (path === '/feedback-notes/long-record' && request.method() === 'PUT') {
        const change = request.postDataJSON();
        feedbackWrites.push(change);
        const note = employmentRecords['/feedback-notes'][0];
        Object.assign(note, change);
        return route.fulfill({ json: note });
      }
      if (path === '/feedback-notes' && request.method() === 'POST') {
        const note = { ...request.postDataJSON(), id: 'new-feedback', created_at: '2026-12-29' };
        employmentRecords[path].push(note);
        return route.fulfill({ status: 201, json: note });
      }
      if (path === '/feedback-notes/new-feedback' && request.method() === 'DELETE') {
        employmentRecords['/feedback-notes'] = employmentRecords['/feedback-notes'].filter(note => note.id !== 'new-feedback');
        return route.fulfill({ status: 204 });
      }
      if (path === '/impact-notes/long-record' && request.method() === 'PUT') {
        const change = request.postDataJSON();
        impactWrites.push(change);
        const note = employmentRecords['/impact-notes'][0];
        Object.assign(note, change);
        return route.fulfill({ json: note });
      }
      if (path === '/impact-notes' && request.method() === 'POST') {
        const change = request.postDataJSON();
        impactWrites.push(change);
        const note = { ...change, id: 'new-impact', created_at: '2026-12-29' };
        employmentRecords[path].push(note);
        return route.fulfill({ status: 201, json: note });
      }
      if (path === '/impact-notes/new-impact' && request.method() === 'DELETE') {
        employmentRecords['/impact-notes'] = employmentRecords['/impact-notes'].filter(note => note.id !== 'new-impact');
        return route.fulfill({ status: 204 });
      }
      if (path === '/resume-versions' && request.method() === 'POST') {
        const change = request.postDataJSON();
        resumeWrites.push(change);
        const row = { ...change, id: 'new-resume', has_resume_content: Object.values(change.resume_content).some(Boolean) };
        if (row.is_current) employmentRecords[path].forEach(item => { item.is_current = false; });
        employmentRecords[path].push(row);
        return route.fulfill({ status: 201, json: row });
      }
      if (path.startsWith('/resume-versions/')) {
        const rows = employmentRecords['/resume-versions'];
        const index = rows.findIndex(row => path === `/resume-versions/${row.id}`);
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        if (request.method() === 'PUT') {
          const change = request.postDataJSON();
          resumeWrites.push(change);
          if (change.is_current) rows.forEach(row => { row.is_current = false; });
          Object.assign(rows[index], change);
        }
        if (request.method() === 'DELETE') {
          rows.splice(index, 1);
          return route.fulfill({ status: 204 });
        }
        return route.fulfill({ json: rows[index] });
      }
      if (path === '/career-milestones' && request.method() === 'POST') {
        const change = request.postDataJSON();
        milestoneWrites.push(change);
        const milestone = { ...change, id: 'new-milestone' };
        employmentRecords[path].push(milestone);
        return route.fulfill({ status: 201, json: milestone });
      }
      if (path.startsWith('/career-milestones/')) {
        const items = employmentRecords['/career-milestones'];
        const index = items?.findIndex(item => path === `/career-milestones/${item.id}`) ?? -1;
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        if (request.method() === 'PUT') {
          const change = request.postDataJSON();
          milestoneWrites.push(change);
          Object.assign(items[index], change);
          return route.fulfill({ json: items[index] });
        }
        if (request.method() === 'DELETE') {
          milestoneWrites.push('delete');
          items.splice(index, 1);
          return route.fulfill({ status: 204 });
        }
      }
      if (path === '/skills' && request.method() === 'POST') {
        const change = request.postDataJSON();
        skillWrites.push(change);
        const skill = { ...change, id: 'created-skill', target_level: change.target_level ?? null };
        (employmentRecords['/skills'] ??= []).push(skill);
        return route.fulfill({ status: 201, json: skill });
      }
      if (path.startsWith('/skills/')) {
        const skills = employmentRecords['/skills'];
        const index = skills?.findIndex(skill => path === `/skills/${skill.id}`) ?? -1;
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        if (request.method() === 'PUT') {
          const change = request.postDataJSON();
          skillWrites.push(change);
          Object.assign(skills[index], change);
          return route.fulfill({ json: skills[index] });
        }
        if (request.method() === 'DELETE') {
          skillWrites.push('delete');
          skills.splice(index, 1);
          return route.fulfill({ json: {} });
        }
      }
      if (path === '/career-goals' && request.method() === 'POST') {
        const goal = { ...request.postDataJSON(), id: 'created-goal', created_at: '2026-12-29' };
        employmentRecords[path].push(goal);
        return route.fulfill({ status: 201, json: goal });
      }
      if (path.startsWith('/career-goals/')) {
        const goals = employmentRecords['/career-goals'];
        const index = goals?.findIndex(goal => path === `/career-goals/${goal.id}`) ?? -1;
        if (index < 0) return route.fulfill({ status: 404, json: {} });
        if (request.method() === 'PUT') {
          const change = request.postDataJSON();
          careerGoalPatches.push(change);
          Object.assign(goals[index], change);
          return route.fulfill({ json: goals[index] });
        }
        if (request.method() === 'DELETE') {
          goals.splice(index, 1);
          return route.fulfill({ json: {} });
        }
      }
      if (spreadsheetBudget && path === '/budgets/planner/bulk') {
        const { changes } = request.postDataJSON();
        bulkWrites.push({ ...options, changes });
        if (bulkWrites.length === 2) {
          spreadsheetBudget[1].planned = '77.00';
          return route.fulfill({ status: 409, json: { error: 'The budget changed after preview. Nothing was saved.' } });
        }
        for (const { entry_type, category, planned } of changes) {
          const category_key = category.toLowerCase();
          const current = spreadsheetBudget.find(row => row.entry_type === entry_type && row.category_key === category_key);
          if (current) current.planned = planned;
          else spreadsheetBudget.push({ entry_type, category, category_key, planned, period_start: options.date, actual: null });
        }
        return route.fulfill({ status: 204 });
      }
      if (path === '/budgets/planner' || path === '/budgets/planner/targets') {
        if (path === '/budgets/planner' && options.view === 'sheet') {
          sheetReads.push(options);
          return route.fulfill({ json: options.date === '2025-01-01' && options.currency === 'CAD' ? comparisonRows
            : options.date === '2026-01-01' && options.currency === 'USD' ? sheetRows : [] });
        }
        if (path === '/budgets/planner' && options.period === 'monthly' && options.currency === 'CAD' && options.date.startsWith('2025-')) {
          if (request.method() === 'PUT') {
            const change = request.postDataJSON();
            comparisonWrites.push({ ...options, ...change });
            await comparisonSaveGate;
            const row = comparisonRows.find(line => line.period_start === options.date && line.category === change.category);
            assert.ok(row);
            row.planned = change.planned;
            return route.fulfill({ status: 204 });
          }
          return route.fulfill({ json: comparisonRows.filter(line => line.period_start === options.date) });
        }
        if (monthlySheetActive && path === '/budgets/planner' && request.method() === 'PUT') {
          const change = request.postDataJSON();
          sheetWrites.push({ ...options, ...change });
          if (change.planned === '999') return route.fulfill({ status: 422, json: { error: 'Test sheet save failed' } });
          const row = sheetRows.find(line => line.period_start === options.date
            && line.category === change.category && line.entry_type === change.entry_type);
          if (row) row.planned = change.planned;
          else sheetRows.push({ ...change, category_key: change.category.toLowerCase(), period_start: options.date, actual: null });
          return route.fulfill({ status: 204 });
        }
        if (spreadsheetBudget && path === '/budgets/planner/targets') {
          assert.deepEqual(options, { period: 'monthly', date: '2026-11-30', currency: 'USD' });
          return route.fulfill({ json: [{ period_start: '2026-11-01', entry_type: 'expense', category: 'Category 01', planned: '83.00' }] });
        }
        if (spreadsheetBudget && path === '/budgets/planner') {
          if (request.method() === 'PUT') {
            const write = request.postDataJSON();
            if (write.planned === '999') return route.fulfill({ status: 422, json: { error: 'Test save failed' } });
            spreadsheetBudget.find(line => line.category === write.category).planned = write.planned;
            return route.fulfill({ status: 204 });
          }
          return route.fulfill({ json: spreadsheetBudget });
        }
        if (request.method() === 'PUT') {
          budgetWrites.push({ ...options, ...request.postDataJSON() });
          return route.fulfill({ status: 204 });
        }
        const saved = budgetWrites.filter(item => item.date === options.date && item.currency === options.currency
          && item.period === options.period).slice(-1)[0];
        if (path === '/budgets/planner' && ['quarterly', 'yearly'].includes(options.period)) {
          const line = { entry_type: 'expense', category: 'Food', category_key: 'food', spending_group: 'needs', records: [] };
          const year = options.date.slice(0, 4);
          return route.fulfill({ json: [
            { ...line, period_start: `${year}-10-01`, planned: '20.00', actual: '-1.02' },
            { ...line, period_start: `${year}-12-01`, planned: null, actual: '12.34', manual_actual: '12.34' },
          ] });
        }
        return route.fulfill({ json: saved && saved.planned !== null ? [{
          ...saved, category_key: saved.category.toLowerCase(), period_start: saved.date, actual: null,
          spending_group: saved.category === 'Food' ? 'needs' : null,
        }] : [] });
      }
      const habitPath = path.match(/^\/habits\/([^/]+)$/);
      const habitLogPath = path.match(/^\/habits\/([^/]+)\/logs$/);
      if (path === '/habits' && request.method() === 'POST') {
        const draft = request.postDataJSON();
        habitWrites.push(['POST', draft]);
        const created = { ...draft, id: `new-${draft.frequency}`, calendarDataWithStatus: [] };
        habitRows.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      if (habitLogPath && request.method() === 'POST') {
        const { completed_on, status } = request.postDataJSON();
        habitRows = habitRows.map(habit => habit.id === habitLogPath[1] ? {
          ...habit, calendarDataWithStatus: [...(habit.calendarDataWithStatus ?? []).filter(log => log.date !== completed_on),
            { date: completed_on, status }],
        } : habit);
        return route.fulfill({ json: {} });
      }
      if (habitPath && request.method() === 'PUT') {
        habitWrites.push(['PUT', habitPath[1], request.postDataJSON()]);
        habitRows = habitRows.map(habit => habit.id === habitPath[1] ? { ...habit, ...request.postDataJSON() } : habit);
        return route.fulfill({ json: {} });
      }
      if (habitPath && request.method() === 'DELETE') {
        habitWrites.push(['DELETE', habitPath[1]]);
        if (failHabitDelete) return route.fulfill({ status: 503, json: { error: 'Could not delete the fixture habit.' } });
        habitRows = habitRows.filter(habit => habit.id !== habitPath[1]);
        return route.fulfill({ status: 204, body: '' });
      }
      if (path === '/planner-tasks' && options.period === 'todo') return route.fulfill({ json: todos });
      if (path === '/planner-tasks' && request.method() === 'POST') {
        const draft = request.postDataJSON();
        taskWrites.push(draft);
        if (draft.period === 'todo') {
          todos.push({ ...draft, id: 'new-todo', completed_at: null });
          return route.fulfill({ status: 201, body: '' });
        }
      }
      const todoCompletion = path.match(/^\/planner-tasks\/(late|deadline)\/completion$/);
      if (todoCompletion) {
        todos.find(task => task.id === todoCompletion[1]).completed_at = request.postDataJSON().completed ? new Date().toISOString() : null;
        return route.fulfill({ status: 204 });
      }
      if (path === '/planner-tasks/new-todo' && request.method() === 'DELETE') {
        taskDeletes.push('new-todo');
        todos.splice(todos.findIndex(task => task.id === 'new-todo'), 1);
        return route.fulfill({ status: 204 });
      }
      const fixtures = {
        '/net-worth': manualSnapshots,
        '/net-worth/live': { as_of: '2026-12-21', currencies: [], lines: [] },
        '/profiles': { preferred_name: 'Synthetic name '.repeat(8) },
        '/transactions': { rows: transactionRows, total: transactionRows.length, categories: [...new Set(transactionRows.map(row => row.category))],
          category_entries: transactionRows.map(row => ({ label: row.category, kind: row.allocation_kind ?? row.type })) },
        '/financial-dashboard': {
          period: { start_date: '2026-11-01', end_date: '2026-11-30' },
          overview: { income: 200, expenses: 75, savings: 0, net_cash_flow: 125, income_count: 1, expense_count: 1 },
          by_currency: [
            { currency: 'USD', income: 200, expenses: 75, savings: 125, net_cash_flow: 125, income_count: 1, expense_count: 1 },
            { currency: 'GHS', income: 300, expenses: 100, savings: 200, net_cash_flow: 200, income_count: 1, expense_count: 1 },
            { currency: 'CAD', income: 100, expenses: 150, savings: 0, net_cash_flow: -50, income_count: 1, expense_count: 2 },
            { currency: 'EUR', income: 75, expenses: 75, savings: 0, net_cash_flow: -0.00000001, income_count: 1, expense_count: 1 },
          ],
          recent_transactions: transactionRows,
        },
        '/financial-dashboard/cash-flow': [
          { month: '2026-11', income: 200, expenses: 75, net: 125 },
          { month: '2026-10', income: 125, expenses: 175, net: -50 },
        ],
        '/transactions/summary': options.start_date === '2025-01-01'
          ? { income: 250.15, expense: 250.15, net: -0.00000000001, income_count: 1, expense_count: 1 }
          : options.start_date === '2024-01-01'
            ? { income: 0, expense: 0, net: 0, income_count: 0, expense_count: 0 }
            : { income: 1_000_000_000.12, expense: 1_001_234_568.01, net: -1_234_567.89, income_count: 1, expense_count: 2 },
        '/exchange-rates/reports': { source: 'Test rates', provider_configured: true },
        '/transactions-import/paystubs/years': [2026, 2025],
        '/transactions-import/paystubs': [paystub],
        '/transactions-import/paystubs/preview': {
          ...paystub, deposit_accounts: [{ account_match_count: 1, matched_account: 'Checking' }],
        },
        '/planner-tasks': [task],
        '/deadlines-reminders': overdue ? [due] : [],
        '/immigration-appointments': [appointment],
        '/status-timeline': [status],
        '/career-profile': careerProfile,
        '/roles': roles,
        '/applications': applications,
        ...employmentRecords,
        '/habits': options.identity_link ? habitRows.filter(habit => habit.identity_link === options.identity_link) : habitRows,
      };
      if (path === '/transactions' && options.view === 'page' && options.search) {
        const rows = transactionRows.filter(row => row.description?.toLowerCase().includes(options.search.toLowerCase()));
        return route.fulfill({ json: { rows, total: rows.length, categories: [] } });
      }
      if (path === '/applications' && options.limit) {
        const offset = Number(options.offset ?? 0);
        return route.fulfill({ json: fixtures[path].slice(offset, offset + Number(options.limit)) });
      }
      if (path === '/impact-notes') {
        const rows = (fixtures[path] ?? []).filter(row => (!options.start_date || row.date_achieved.slice(0, 10) >= options.start_date) &&
          (!options.end_date || row.date_achieved.slice(0, 10) <= options.end_date));
        const offset = Number(options.offset ?? 0);
        return route.fulfill({ json: rows.slice(offset, offset + Number(options.limit ?? 100)) });
      }
      await route.fulfill({ json: Object.hasOwn(fixtures, path) ? fixtures[path] : [] });
    });

    const open = path => page.goto(`${origin}/dashboard/${path}`);
    const historyYear = page.getByLabel('Year', { exact: true });
    const inFirstScreen = async locator => {
      await locator.waitFor();
      const box = await locator.boundingBox();
      const viewport = page.viewportSize();
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width + 1
        && box.y >= 0 && box.y + box.height <= viewport.height, `Expected first-screen content: ${locator} (${JSON.stringify(box)})`);
      return box;
    };
    const checkViewDisclosure = async (label, shortcut) => {
      const navigation = page.getByRole('navigation', { name: label });
      const summary = navigation.locator('summary');
      const target = await inFirstScreen(summary);
      await inFirstScreen(navigation.getByRole('button', { name: shortcut, exact: true }));
      assert.ok(target.width >= 44 && target.height >= 44, `${label} needs a 44 px target`);
      return summary;
    };

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const { path, title, action, openForm, field, choice } of [
        { path: 'employment?view=feedback', title: 'No feedback notes yet', action: /^Add feedback$/,
          openForm: 'Add feedback', field: 'Source *' },
        { path: 'employment?view=impact', title: 'No impact notes yet', action: /^Add impact note$/,
          openForm: 'Add impact note', field: 'Title *' },
        { path: 'employment?view=goals', title: 'No career goals yet', action: /^(?:\+ New|Create) goal$/,
          openForm: 'New career goal', field: 'Title *' },
        { path: 'immigration?view=notes', title: 'No case notes yet', action: /^\+? ?Add note$/,
          openForm: 'Add case note', field: 'Title' },
        { path: 'finance?view=planning', title: 'No financial goals yet', action: /^\+ Add goal$/,
          openForm: 'Create financial plan', field: 'Plan type *', choice: 'Financial plan' },
      ]) {
        await open(path);
        const emptyHeading = page.getByRole('heading', { name: title, exact: true });
        await emptyHeading.waitFor();
        const create = page.getByRole('button', { name: action });
        assert.equal(await create.count(), 1, `${path} should offer a single creation action`);
        const box = await inFirstScreen(create);
        const empty = page.locator('.empty-state').filter({ has: emptyHeading });
        assert.equal(await empty.locator('.empty-icon').count(), 0);
        assert.ok((await empty.boundingBox()).height < 200 && box.height >= 44, `${path} at ${width}px`);
        await create.press('Enter');
        if (choice) await page.getByRole('button', { name: choice, exact: true }).click();
        await page.getByRole('heading', { name: openForm, exact: true }).waitFor();
        await page.getByLabel(field, { exact: true }).and(page.locator(':focus')).waitFor();
        assert.equal(await emptyHeading.count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} must not overflow at ${width}px`);
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await create.waitFor();
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });

    reads.clear();
    await open('finance?view=transactions');
    await inFirstScreen(page.getByRole('button', { name: /New transaction/ }));
    await inFirstScreen(page.getByRole('heading', { name: 'No transactions yet' }));
    const finance = page.getByRole('navigation', { name: 'Finance views' });
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/transactions') && searchParams.get('start_date') === '2025-01-01'
          && searchParams.get('end_date') === '2025-12-31';
      }),
      historyYear.selectOption('2025'),
    ]);
    assert.equal(new URL(page.url()).searchParams.get('year'), '2025');
    assert.deepEqual(await finance.getByRole('button').allTextContents(), ['Overview', 'Transactions', 'Budget', 'Goals']);
    const filterTransactions = page.getByRole('button', { name: /^Filter transactions/ });
    const transactionFiltersPanel = page.getByRole('dialog', { name: 'Transaction filters' });
    await filterTransactions.click();
    await transactionFiltersPanel.getByLabel('Filter by transaction type').selectOption('expense');
    await page.keyboard.press('Escape');
    await filterTransactions.and(page.locator(':focus')).waitFor();
    {
      const reviewTransactions = page.getByText('Review transactions', { exact: true });
      const reviewShortcuts = page.getByRole('group', { name: 'Transaction review shortcuts' });
      const reviewCategories = reviewShortcuts.getByRole('button', { name: 'Review categories', exact: true });
      await reviewTransactions.press('Enter');
      await page.keyboard.press('Tab');
      await reviewCategories.and(page.locator(':focus')).waitFor();
      await page.keyboard.press('Escape');
      await reviewShortcuts.waitFor({ state: 'hidden' });
      await reviewTransactions.and(page.locator(':focus')).waitFor();
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await reviewTransactions.click();
        await reviewShortcuts.waitFor();
        for (const button of await reviewShortcuts.getByRole('button').all()) {
          const box = await button.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await reviewTransactions.press('Escape');
      }
      await reviewTransactions.click();
      await reviewCategories.click();
      const categoryReview = page.getByRole('region', { name: 'Review uncategorized transactions' });
      const readyCategories = categoryReview.getByRole('region', { name: 'Ready to categorize' });
      await categoryReview.getByRole('heading', { level: 2 }).and(page.locator(':focus')).waitFor();
      await readyCategories.getByText('26 of 26 ready selected').waitFor();
      await readyCategories.getByRole('button', { name: 'Clear selection' }).click();
      await readyCategories.getByRole('checkbox', { name: /^Select Market 1,/ }).check();
      await readyCategories.getByRole('button', { name: 'Next rows' }).click();
      await readyCategories.getByRole('checkbox', { name: /^Select Market 26,/ }).check();
      await categoryReview.getByRole('button', { name: 'Apply to 2 transactions' }).click();
      await categoryReview.getByText('2 transactions categorized.', { exact: true }).waitFor();
      await categoryReview.getByText('Unknown merchant', { exact: true }).waitFor();
      await readyCategories.getByText('0 of 24 ready selected').waitFor();
      await categoryReview.getByRole('button', { name: 'Undo last apply' }).click();
      await readyCategories.getByText('2 of 26 ready selected').waitFor();
      await readyCategories.getByRole('button', { name: 'Select all ready' }).click();
      await categoryReview.getByRole('button', { name: 'Apply to 26 transactions' }).waitFor();
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await readyCategories.getByRole('button', { name: width === 320 ? 'Grid' : 'List' }).click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await categoryReview.getByRole('button', { name: 'Back to transactions' }).click();
      await reviewTransactions.and(page.locator(':focus')).waitFor();
      const search = page.getByRole('searchbox', { name: 'Search transaction descriptions' });
      await search.fill('Market');
      for (const [shortcut, heading, close] of [
        ['Expense drafts', 'Expenses', 'Close receipt drafts'],
        ['Import history', 'Import history', 'Close import history'],
      ]) {
        await reviewTransactions.click();
        await reviewShortcuts.getByRole('button', { name: shortcut, exact: true }).click();
        await page.getByRole('heading', { name: heading, exact: true }).and(page.locator(':focus')).waitFor();
        await page.getByRole('button', { name: close, exact: true }).click();
        await reviewTransactions.and(page.locator(':focus')).waitFor();
        await reviewShortcuts.waitFor({ state: 'hidden' });
        assert.equal(await search.inputValue(), 'Market');
        assert.equal(new URL(page.url()).searchParams.get('year'), '2025');
      }
      await search.fill('');
      await filterTransactions.click();
      assert.equal(await transactionFiltersPanel.getByLabel('Filter by transaction type').inputValue(), 'expense');
      await page.keyboard.press('Escape');
    }
    const allFinance = finance.getByText('More', { exact: true });
    const moreTarget = await inFirstScreen(allFinance);
    assert.ok(moreTarget.width >= 44 && moreTarget.height >= 44);
    await allFinance.focus();
    await page.keyboard.press('Enter');
    const importGroup = finance.getByRole('group', { name: 'Imports & receipts' });
    await importGroup.getByRole('button', { name: 'Import statement' }).waitFor();
    await importGroup.getByRole('button', { name: 'Receipt drafts' }).waitFor();
    await finance.getByRole('button', { name: 'Payroll', exact: true }).focus();
    await page.keyboard.press('Escape');
    assert.ok(await allFinance.evaluate(element => element === document.activeElement));
    assert.equal(await finance.locator('details').getByRole('button').count(), 0);
    await allFinance.click();
    await finance.getByRole('button', { name: 'Payroll', exact: true }).click();
    await inFirstScreen(page.getByRole('button', { name: 'Preview paystub' }));
    const payroll = page.getByRole('region', { name: 'Paystub import' });
    const payrollHelp = payroll.getByRole('button', { name: 'About what is saved from a paystub' });
    const paystubFile = payroll.getByLabel('USD paystub PDF');
    const previewPaystub = payroll.getByRole('button', { name: 'Preview paystub', exact: true });
    assert.equal(await paystubFile.getAttribute('accept'), '.pdf,application/pdf');
    assert.ok(await previewPaystub.isDisabled());
    await payroll.getByText('No transactions are created.', { exact: true }).waitFor();
    const payrollDetails = payroll.getByText(/^The PDF is not saved/);
    await payrollDetails.waitFor({ state: 'hidden' });
    await payrollHelp.click();
    await payroll.getByRole('tooltip').getByText(/masked deposit endings/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await payrollHelp.press('Escape');
    await payrollDetails.waitFor({ state: 'hidden' });
    await paystubFile.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a PDF') });
    await payroll.getByRole('alert').getByText('Choose or drop one USD paystub PDF.').waitFor();
    assert.ok(await previewPaystub.isDisabled());
    const droppedPaystub = await page.evaluateHandle(() => {
      const eventData = new DataTransfer();
      eventData.items.add(new File(['%PDF-1.4 fixture'], 'example-paystub.pdf', { type: 'application/pdf' }));
      return eventData;
    });
    await payroll.getByText('Choose paystub PDF', { exact: true }).dispatchEvent('drop', { dataTransfer: droppedPaystub });
    await droppedPaystub.dispose();
    await payroll.getByRole('status').getByText('example-paystub.pdf', { exact: true }).waitFor();
    assert.ok(await previewPaystub.isEnabled());
    await previewPaystub.click();
    await payroll.getByRole('region', { name: 'Paystub preview' }).getByText('Pay date: 2026-12-10').waitFor();
    assert.equal(await historyYear.count(), 0);
    assert.equal(await page.getByLabel('Pay year').inputValue(), '2026');
    await page.getByText('Bank accounts matched: 1 of 1 deposits').waitFor();
    await page.getByText('Transactions linked: 0 of 1').waitFor();
    const scopedReads = ['/transactions/summary', '/budgets', '/budgets/summary', '/savings-goals'];
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), [], 'Unrelated Finance requests should not run in Transactions or Payroll');
    await page.goBack();
    assert.equal(await historyYear.inputValue(), '2025');
    await page.getByRole('button', { name: 'Filter transactions · Active', exact: true }).click();
    assert.equal(await transactionFiltersPanel.getByLabel('Filter by transaction type').inputValue(), 'expense');

    await open('finance?year=2025&view=dashboard');
    const scope = page.getByRole('button', { name: /Overview scope:/ });
    await scope.click();
    const scopeDialog = page.getByRole('dialog', { name: 'Overview scope' });
    const overviewMonth = page.getByLabel('Overview month');
    await overviewMonth.waitFor();
    assert.equal(await historyYear.count(), 0);
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/financial-dashboard') && searchParams.get('year') === '2026'
          && searchParams.get('month') === '10';
      }),
      overviewMonth.fill('2026-10'),
    ]);
    await page.getByRole('button', { name: 'Use current or latest active month' }).click();
    await page.waitForURL(url => !url.searchParams.has('year'));
    await page.keyboard.press('Escape');
    await scopeDialog.waitFor({ state: 'hidden' });
    assert.ok(await scope.evaluate(button => button === document.activeElement));
    const overviewCurrency = page.getByLabel('Overview currency');
    await overviewCurrency.selectOption('GHS');
    const overviewDisplay = page.getByRole('button', { name: 'Display', exact: true });
    await overviewDisplay.click();
    const displayDialog = page.getByRole('dialog', { name: 'Overview display settings' });
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/exchange-rates/reports') && searchParams.get('scope') === 'month';
      }),
      displayDialog.getByLabel('Show USD estimates').check(),
    ]);
    await displayDialog.getByLabel('Show USD estimates').uncheck();
    await page.keyboard.press('Escape');
    await displayDialog.waitFor({ state: 'hidden' });
    assert.match(await scope.innerText(), /Nov 2026/);
    assert.match(await page.getByLabel('Overview metrics').innerText(), /GHS 300\.00/);
    assert.ok(await overviewDisplay.evaluate(button => button === document.activeElement));
    const periodHelp = page.getByRole('button', { name: 'About overview reporting period' });
    await periodHelp.focus();
    assert.match(await page.getByRole('tooltip').innerText(), /Based on recorded transactions/);
    await page.keyboard.press('Escape');
    await page.getByRole('tooltip').waitFor({ state: 'hidden' });

    const metrics = page.getByLabel('Overview metrics');
    assert.deepEqual(await metrics.getByRole('heading').allTextContents(), ['Income', 'Expenses', 'Net cash flow']);
    assert.deepEqual(await metrics.locator('.finance-overview-metric > strong').allTextContents(),
      ['GHS 300.00', 'GHS 100.00', '+GHS 200.00']);
    await page.getByRole('region', { name: 'How income was used' }).getByText('Spent 33.3%').waitFor();
    const netHelp = metrics.getByRole('button', { name: 'About Net cash flow' });
    await netHelp.press('Enter');
    await metrics.getByRole('tooltip').getByText(/Cash-flow surplus is GHS 200\.00/).waitFor();
    await netHelp.press('Escape');
    await metrics.getByText(/Cash-flow surplus is GHS 200\.00/).waitFor({ state: 'hidden' });
    for (const [label, amount, explanation] of [
      ['Income', 'GHS 300.00', /recorded income for the selected period and currency/],
      ['Expenses', 'GHS 100.00', /recorded expenses after refunds for the selected period and currency/],
    ]) {
      await metrics.getByText(amount, { exact: true }).waitFor();
      const helpText = metrics.getByText(explanation);
      await helpText.waitFor({ state: 'hidden' });
      const help = metrics.getByRole('button', { name: `About ${label}`, exact: true });
      await help.press('Enter');
      await metrics.getByRole('tooltip').getByText(explanation).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await help.press('Escape');
      await helpText.waitFor({ state: 'hidden' });
    }
    for (const [currency, value, status] of [['CAD', '-CAD 50.00', 'Deficit'], ['EUR', 'EUR 0.00', 'Balanced']]) {
      await overviewCurrency.selectOption(currency);
      const netTile = metrics.locator('.finance-overview-metric')
        .filter({ has: page.getByRole('heading', { name: 'Net cash flow', exact: true }) });
      await netTile.getByText(value, { exact: true }).waitFor();
      await netTile.getByText(status, { exact: true }).waitFor();
      await netHelp.press('Enter');
      await metrics.getByRole('tooltip').getByText(new RegExp(`surplus is ${currency} 0\\.00.*zero during a deficit`)).waitFor();
      await netHelp.press('Escape');
    }
    const canada = page.getByRole('region', { name: 'How income was used' });
    await overviewCurrency.selectOption('CAD');
    await canada.getByText('Over income by 50.0%').waitFor();
    await page.getByRole('link', { name: 'Open budget' }).click();
    await page.waitForURL(url => url.searchParams.get('budget') === 'limits');
    await page.goBack();
    await page.getByRole('button', { name: 'Open goals' }).click();
    await page.waitForURL(url => url.searchParams.get('view') === 'goals');
    await page.goBack();
    await page.getByRole('button', { name: 'View transactions' }).click();
    await page.waitForURL(url => url.searchParams.get('view') === 'transactions');

    await page.setViewportSize({ width: 320, height: 844 });
    await open('finance');
    reads.clear();
    await finance.getByRole('button', { name: 'Budget', exact: true }).click();
    await page.getByRole('heading', { name: 'Annual budget', exact: true }).waitFor();
    await page.getByRole('link', { name: 'Budget planner', exact: true }).click();
    await page.getByRole('heading', { name: 'Budget planner', exact: true }).waitFor();
    const budgetNav = finance.locator('details[aria-label="Budget tools"]');
    const budgetMenu = budgetNav.locator('summary');
    const openBudgetTools = async () => {
      await allFinance.press('Enter');
      if (!(await budgetNav.evaluate(element => element.open))) await budgetMenu.press('Enter');
    };
    await openBudgetTools();
    const budgetScopeHelp = page.getByRole('button', { name: 'About budget targets and recurring limits' });
    await budgetScopeHelp.focus();
    const budgetScope = page.getByRole('tooltip').getByText(/Planner targets apply only to the selected period and currency/);
    await budgetScope.waitFor();
    assert.match(await budgetScope.innerText(), /Recurring limits track USD spending.*does not create or change a cap/);
    await budgetScopeHelp.press('Escape');
    await budgetScope.waitFor({ state: 'hidden' });
    if (!(await budgetMenu.isVisible())) await openBudgetTools();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await budgetNav.getByRole('button', { name: 'Tax payments', exact: true }).count(), 0);
    await open('finance?view=budgets&budget=tax');
    assert.equal(new URL(page.url()).searchParams.get('budget'), 'tax');
    const tax = page.getByRole('region', { name: 'Tax payments', exact: true });
    await inFirstScreen(tax.getByText('Total: -$25.00', { exact: true }));
    await tax.getByText(/do not enter payroll withholding/).waitFor();
    const taxHelp = tax.getByRole('button', { name: 'About Tax payments calculations' });
    await taxHelp.focus();
    await tax.getByRole('tooltip').getByText(/Transfers are excluded/).waitFor();
    await taxHelp.press('Escape');
    const aliases = tax.getByRole('button', { name: 'Matching categories' });
    await aliases.click();
    const aliasPanel = page.getByRole('dialog', { name: 'Tax payments categories' });
    await aliasPanel.getByText('estimated taxes', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await aliases.and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: /^Jan 1 – .+, 2026 · USD$/ }).click();
    const reportScope = page.getByRole('dialog', { name: 'Report scope' });
    await reportScope.getByLabel('Report currency').selectOption('CAD');
    await reportScope.getByRole('button', { name: 'Close', exact: true }).click();
    await tax.getByText('Total: CAD 0.00', { exact: true }).waitFor();
    await page.getByRole('button', { name: /^Jan 1 – .+, 2026 · CAD$/ }).click();
    await reportScope.getByLabel('Report currency').selectOption('EUR');
    await reportScope.getByRole('button', { name: 'Close', exact: true }).click();
    await inFirstScreen(tax.getByText('No matching activity in this range and currency.'));
    await openBudgetTools();
    await budgetNav.getByRole('button', { name: 'Budget planner', exact: true }).click();
    const plannerTools = page.getByText('Tools', { selector: 'summary', exact: true });
    const budgetDisplay = page.getByRole('button', { name: 'Display', exact: true });
    await plannerTools.waitFor();
    assert.equal(await budgetDisplay.isVisible(), false);
    await plannerTools.click();
    await budgetDisplay.click();
    const display = page.getByRole('dialog', { name: 'Budget display settings' });
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/exchange-rates/reports') && searchParams.get('scope') === 'budgets';
      }),
      display.getByLabel('Show USD estimates').check(),
    ]);
    await display.getByRole('button', { name: 'Close', exact: true }).click();
    const enabledDisplay = page.getByRole('button', { name: 'Display · USD on', exact: true });
    await enabledDisplay.click();
    await display.getByLabel('Show USD estimates').uncheck();
    await display.getByRole('button', { name: 'Close', exact: true }).click();
    await plannerTools.click();
    await page.setViewportSize({ width: 390, height: 844 });
    const budgetTotals = page.getByLabel('Budget period totals');
    await page.locator('summary').filter({ hasText: 'Show period totals' }).click();
    await budgetTotals.waitFor();
    await page.locator('summary').filter({ hasText: 'Show period totals' }).click();
    await page.locator('.budget-scope-picker > summary').click();
    const budgetPeriod = page.getByRole('combobox', { name: 'Period', exact: true });
    const month = await page.getByLabel('Budget month').inputValue();
    const currency = await page.getByRole('combobox', { name: /Budget currency/ }).inputValue();
    await budgetPeriod.selectOption('yearly');
    await Promise.all([
      page.waitForResponse(response => {
        const { pathname, searchParams } = new URL(response.url());
        return pathname.endsWith('/budgets/planner') && searchParams.get('period') === 'yearly'
          && searchParams.get('date') === '2025-01-01';
      }),
      page.getByLabel('Budget year').selectOption('2025'),
    ]);
    assert.equal(budgetWrites.length, 0);
    await budgetPeriod.selectOption('monthly');
    assert.equal(await page.getByLabel('Budget month').inputValue(), month);
    await page.locator('.budget-scope-picker > summary').click();
    const planIncome = async () => {
      await page.getByRole('button', { name: '+ Plan', exact: true }).click();
      await page.getByRole('dialog', { name: 'Add a budget plan' }).getByRole('button', { name: 'Plan income' }).click();
    };
    await planIncome();
    await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Salary');
    await page.getByLabel('Salary planned income', { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await page.getByText('Salary: plan saved.', { exact: true }).waitFor();
    assert.deepEqual(budgetWrites.map(({ period, date, currency }) => [period, date, currency]), [['monthly', `${month}-01`, currency]]);
    const salaryRow = page.getByRole('region', { name: 'Income plan' }).getByRole('listitem').filter({ hasText: 'Salary' });
    await salaryRow.getByText('No activity', { exact: false }).waitFor();
    assert.doesNotMatch(await salaryRow.innerText(), /below plan|above plan|over plan/);
    const incomeGroup = page.getByRole('region', { name: 'Income plan' }).getByRole('button', { name: 'Income', exact: true });
    await incomeGroup.click();
    assert.equal(await incomeGroup.getAttribute('aria-expanded'), 'false');
    assert.equal(await salaryRow.count(), 0);
    await incomeGroup.click();
    await salaryRow.waitFor();
    await planIncome();
    await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Salary');
    await page.getByRole('button', { name: 'Edit Salary · $100.00' }).click();
    const salaryInput = page.getByRole('textbox', { name: 'Salary planned income', exact: true });
    assert.equal(await salaryInput.inputValue(), '100');
    await salaryInput.fill('0');
    await salaryRow.getByRole('button', { name: 'Save', exact: true }).click();
    await salaryRow.getByText('$0.00', { exact: false }).waitFor();
    const salaryActions = salaryRow.getByRole('button', { name: 'Actions for Salary income' });
    const salaryMenu = page.getByRole('dialog', { name: 'Salary · income actions' });
    const salaryAmount = salaryRow.getByRole('button', { name: 'Salary planned income: $0.00' });
    await salaryAmount.click();
    await salaryInput.fill('40');
    await page.keyboard.press('Escape');
    await salaryAmount.and(page.locator(':focus')).waitFor();
    await salaryActions.click();
    const removePlan = salaryMenu.getByRole('button', { name: 'Remove plan', exact: true });
    const confirmation = page.getByRole('alertdialog', { name: 'Remove the Salary plan for this month?' });
    await removePlan.click();
    await confirmation.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await removePlan.and(page.locator(':focus')).waitFor();
    assert.deepEqual(budgetWrites.map(item => item.planned), ['100', '0']);
    await removePlan.click();
    await confirmation.getByRole('button', { name: 'Remove plan', exact: true }).click();
    await page.getByText('Salary: plan cleared.').waitFor();
    assert.deepEqual(budgetWrites.map(item => item.planned), ['100', '0', null]);
    const foodRow = page.locator('.budget-plan-compact').getByRole('listitem').filter({ hasText: 'Food' });
    await page.locator('.budget-scope-picker > summary').click();
    for (const [label, amount] of [['Quarterly', '90'], ['Yearly', '400']]) {
      await budgetPeriod.selectOption(label.toLowerCase());
      await page.getByLabel('Budget year').selectOption('2026');
      await foodRow.getByRole('button', { name: /Food · expense actual.*\$11\.32/ }).waitFor();
      await foodRow.getByRole('button', { name: 'Food planned expense: Set amount' }).click();
      assert.equal(await page.getByRole('dialog').count(), 0);
      await page.getByRole('textbox', { name: 'Food planned expense', exact: true }).fill(amount);
      await foodRow.getByRole('button', { name: 'Save', exact: true }).click();
      await foodRow.getByRole('button', { name: `Food planned expense: $${amount}.00` }).waitFor();
      const periodTotals = page.locator('.budget-period-summary > summary');
      await periodTotals.getByText(label === 'Quarterly' ? '$78.68' : '$388.68', { exact: true }).waitFor();
      assert.match(await periodTotals.innerText(), /Net cash flow\s*-\$11\.32/);
      const groups = page.getByRole('table', { name: 'Planned and actual spending by group' });
      const group = groups.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Needs', exact: true }) });
      assert.deepEqual(await group.getByRole('cell').allTextContents(),
        [`$${amount}.00`, '$11.32', label === 'Quarterly' ? '$78.68 remaining' : '$388.68 remaining']);
    }
    assert.deepEqual(budgetWrites.slice(-2).map(({ period, date, planned }) => [period, date, planned]), [
      ['quarterly', '2026-10-01', '90'], ['yearly', '2026-01-01', '400'],
    ]);
    await page.getByText('Monthly breakdown', { exact: true }).click();
    await page.getByRole('group', { name: 'Rollup amounts' }).getByRole('button', { name: 'Planned' }).click();
    await page.getByLabel('Yearly budget categories').locator('summary').filter({ hasText: 'Food' }).getByText('$20.00').waitFor();
    await budgetPeriod.selectOption('quarterly');
    await foodRow.getByRole('button', { name: 'Food planned expense: $90.00' }).waitFor();
    await foodRow.getByRole('button', { name: /Food · expense actual.*\$11\.32/ }).click();
    const foodMenu = page.getByRole('dialog', { name: /Food · expense actual/ });
    await foodMenu.getByText('2026-12 · $12.34', { exact: true }).click();
    await foodMenu.getByText('Open the corresponding month to manage this manual actual.').waitFor();
    await foodMenu.getByRole('button', { name: 'Close', exact: true }).click();
    spreadsheetBudget = Array.from({ length: 12 }, (_, i) => ({
      period_start: '2026-12-01', entry_type: 'expense', category: `Category ${String(i + 1).padStart(2, '0')}`,
      category_key: `category ${String(i + 1).padStart(2, '0')}`, planned: i === 1 ? '1234.56' : '100.00',
      actual: i === 1 ? '1234.56' : '75.00',
    }));
    const priorSheetReads = sheetReads.length;
    await open('finance?view=budgets&budget=planner');
    const firstAmount = page.getByRole('button', { name: 'Category 01 planned expense: $100.00' });
    const filter = page.getByRole('searchbox', { name: 'Search budget categories' });
    const searchToggle = page.getByRole('button', { name: 'Search budget categories' });
    for (const [width, height] of [[320, 667], [1280, 720], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const box = await inFirstScreen(firstAmount);
      assert.ok(box.width >= 44 && box.height >= 44);
      await inFirstScreen(width < 769 ? searchToggle : filter);
      for (let index = 1; index <= (width === 320 ? 2 : 3); index++) {
        const control = page.getByRole('button', { name: `Category 0${index} planned expense: ${index === 2 ? '$1,234.56' : '$100.00'}` });
        const coveredBy = await control.evaluate(el => {
          const row = el.closest('tr, li');
          const bounds = row.getBoundingClientRect();
          const bottomNav = document.querySelector('nav[aria-label="Mobile navigation"]');
          const viewBottom = bottomNav?.getClientRects().length ? bottomNav.getBoundingClientRect().top : innerHeight;
          if (bounds.top < 0 || bounds.bottom > viewBottom) return `row ends at ${bounds.bottom}; visible through ${viewBottom}`;
          const { x, width, bottom } = el.getBoundingClientRect();
          const target = document.elementFromPoint(x + width / 2, bottom - 2);
          return el.contains(target) ? null : target?.outerHTML.slice(0, 160) ?? 'outside viewport';
        });
        if (coveredBy) {
          const bounds = await page.locator('.budget-planner-heading, .budget-plan-toolbar, .budget-period-summary, .budget-plan-wide').evaluateAll(nodes =>
            nodes.filter(node => node.getClientRects().length).map(node => [node.className, node.getBoundingClientRect().top, node.getBoundingClientRect().height]));
          assert.fail(`Amount ${index} is covered at ${width}×${height}: ${coveredBy}; ${JSON.stringify(bounds)}`);
        }
        if (width < 769) {
          const amounts = page.locator('.budget-plan-rows .budget-plan-row').locator('.budget-amount, .budget-actual');
          for (const button of (await amounts.all()).slice(0, 4)) {
            assert.ok(await button.evaluate(el => {
              const node = [...el.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.includes('$'));
              if (!node) return false;
              const range = document.createRange();
              range.selectNode(node);
              const [text, wrap] = range.getClientRects();
              const bounds = el.getBoundingClientRect();
              return text && !wrap && text.left >= bounds.left && text.right <= bounds.right;
            }), `${width}px budget amount should be readable on a single line`);
          }
          await searchToggle.click();
          await filter.and(page.locator(':focus')).waitFor();
          assert.ok(await filter.evaluate(el => {
            const context = document.createElement('canvas').getContext('2d');
            context.font = getComputedStyle(el).font;
            return el.clientWidth >= context.measureText(el.placeholder).width + 44;
          }), `${width}px search should have space for the complete prompt`);
          await filter.fill('Category 12');
          assert.equal(await page.locator('.budget-plan-compact').getByRole('listitem').count(), 1);
          await filter.press('Escape');
          await filter.waitFor({ state: 'hidden' });
          await searchToggle.and(page.locator(':focus')).waitFor();
          assert.equal(await page.locator('.budget-plan-compact').getByRole('listitem').count(), 12);
        }
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      console.log(`Budget Planner at ${width}×${height}: first editable amount ends at y=${Math.round(box.y + box.height)} with 12 categories`);
    }
    const layout = page.getByRole('button', { name: 'Rows / Cards', exact: true });
    assert.equal(await layout.getAttribute('aria-pressed'), 'true');
    await layout.click();
    await page.reload();
    await searchToggle.waitFor();
    assert.equal(await layout.getAttribute('aria-pressed'), 'false');
    const monthScope = page.locator('.budget-scope-picker > summary');
    await monthScope.click();
    await page.getByLabel('Budget month').fill('2026-11');
    assert.equal(await layout.getAttribute('aria-pressed'), 'false');
    await page.getByLabel('Budget month').fill('2026-12');
    await monthScope.click();
    await page.evaluate(() => sessionStorage.setItem('fixture-account', 'other-budget-owner'));
    await page.reload();
    await layout.waitFor();
    assert.equal(await layout.getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => sessionStorage.removeItem('fixture-account'));
    await page.reload();
    await layout.waitFor();
    assert.equal(await layout.getAttribute('aria-pressed'), 'false');
    const cardPositions = await page.locator('.budget-plan-row').evaluateAll(rows => rows.slice(0, 2).map(row => {
      const { x, y } = row.getBoundingClientRect();
      return { x, y };
    }));
    assert.ok(cardPositions[1].x > cardPositions[0].x && cardPositions[0].y === cardPositions[1].y);
    await layout.click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await firstAmount.focus();
    await page.keyboard.press('Enter');
    for (let i = 1; i <= 5; i++) {
      const input = page.getByRole('textbox', { name: `Category 0${i} planned expense`, exact: true });
      await input.waitFor();
      assert.ok(await input.evaluate(node => node === document.activeElement));
      await page.keyboard.insertText(String(100 + i));
      await page.keyboard.press(i % 2 ? 'Enter' : 'Tab');
    }
    const sixth = page.getByRole('textbox', { name: 'Category 06 planned expense', exact: true });
    await sixth.waitFor();
    assert.deepEqual(spreadsheetBudget.slice(0, 6).map(row => row.planned), ['101', '102', '103', '104', '105', '100.00']);
    await page.keyboard.insertText('999');
    await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText('Test save failed').waitFor();
    assert.equal(await sixth.inputValue(), '999');
    await sixth.fill('106');
    await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: 'Category 07 planned expense', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    const seventh = page.getByRole('button', { name: 'Category 07 planned expense: $100.00' });
    await seventh.and(page.locator(':focus')).waitFor();
    await page.setViewportSize({ width: 320, height: 844 });
    await plannerTools.click();
    const preview = page.getByRole('region', { name: 'Budget changes preview' });
    const saveTargets = page.getByRole('button', { name: 'Save previewed targets' });
    await page.getByRole('button', { name: 'Copy previous period' }).click();
    await preview.getByText('Replace target: $101.00 → $83.00').waitFor();
    assert.deepEqual(bulkWrites, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await saveTargets.click();
    await page.getByText('Saved 1 target.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Category 01 planned expense: $83.00' }).waitFor();
    const paste = page.getByLabel('Paste spreadsheet rows');
    const previewPaste = page.getByRole('button', { name: 'Preview paste' });
    const pasteExample = await page.locator('.budget-paste-example').textContent();
    await paste.fill(pasteExample);
    await previewPaste.click();
    await preview.getByText('Groceries (expense)', { exact: true }).waitFor();
    await preview.getByText('New target: Not planned → $125.50').waitFor();
    assert.equal(bulkWrites.length, 1, 'Previewing the sample should not write targets');
    await plannerTools.click();
    assert.equal(await preview.isVisible(), false);
    await page.getByRole('button', { name: 'Compare year', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Keep editing' }).click();
    await plannerTools.click();
    assert.equal(await paste.inputValue(), pasteExample);
    await preview.getByText('New target: Not planned → $125.50').waitFor();
    await paste.fill('Expense\tCategory 02\t1.255');
    await previewPaste.click();
    await page.getByRole('alert').getByText(/Row 1:/).waitFor();
    assert.equal(bulkWrites.length, 1);
    await paste.fill('Type\tCategory\tPlanned\r\nExpense\tCategory 01\t\r\nExpense\tCategory 02\t0\r\nIncome\tBonus\t20.50');
    await previewPaste.click();
    await preview.getByText('New target: Not planned → $20.50').waitFor();
    await preview.getByText('Replace target: $102.00 → $0.00').waitFor();
    assert.equal(await preview.getByText('Category 01', { exact: false }).count(), 0);
    await saveTargets.click();
    await page.getByRole('alert').getByText(/The budget changed after preview/).waitFor();
    assert.equal(await saveTargets.count(), 0);
    await previewPaste.click();
    await preview.getByText('Replace target: $77.00 → $0.00').waitFor();
    await saveTargets.click();
    await page.getByText('Saved 2 targets.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Category 02 planned expense: $0.00' }).waitFor();
    assert.equal(spreadsheetBudget[1].actual, '1234.56');
    assert.deepEqual(bulkWrites.map(({ date, period, currency, changes }) => [date, period, currency, changes.length]),
      [['2026-12-01', 'monthly', 'USD', 1], ['2026-12-01', 'monthly', 'USD', 2], ['2026-12-01', 'monthly', 'USD', 2]]);
    spreadsheetBudget = undefined;
    assert.equal(sheetReads.length, priorSheetReads);
    await page.setViewportSize({ width: 1280, height: 900 });
    const editorViews = page.getByRole('group', { name: 'Budget editor view' });
    const openSheet = editorViews.getByRole('button', { name: '12-month sheet', exact: true });
    const openPlanner = editorViews.getByRole('button', { name: 'Planner', exact: true });
    assert.equal(await openPlanner.getAttribute('aria-pressed'), 'true');
    const [plannerBox, sheetBox] = await Promise.all([openPlanner.boundingBox(), openSheet.boundingBox()]);
    assert.ok(plannerBox.height >= 44 && sheetBox.height >= 44 && plannerBox.y === sheetBox.y && plannerBox.x < sheetBox.x);
    monthlySheetActive = true;
    await openSheet.click();
    const sheet = page.getByRole('region', { name: 'Monthly sheet · 2026 · USD', exact: true });
    const sheetTable = page.getByRole('table', { name: '2026 monthly budget amounts in USD' });
    await sheetTable.waitFor();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await inFirstScreen(sheetTable.getByRole('button', { name: /, Jan 2026, planned:/ }).first());
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.deepEqual(await sheetTable.getByRole('columnheader').allTextContents(),
      ['Category', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Total', 'Average']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const visibleMonths = await sheetTable.locator('thead th:not(:first-child)').evaluateAll(headers => {
      const viewport = headers[0].closest('.budget-sheet-scroll').getBoundingClientRect();
      return headers.filter(header => {
        const { left, right } = header.getBoundingClientRect();
        return left >= viewport.left && right <= viewport.right;
      }).length;
    });
    assert.ok(visibleMonths > 6, `Only ${visibleMonths} whole months are visible at 1280px`);
    const sheetFood = sheetTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Food', exact: true }) });
    await sheetFood.getByRole('cell').nth(0).getByText('Actual: $0.00', { exact: true }).waitFor();
    assert.equal(await sheetFood.getByRole('cell').nth(1).textContent(), '—');
    await sheetFood.getByRole('button', { name: 'Food expense, Feb 2026, planned: Not planned' }).waitFor();
    await sheetFood.getByRole('button', { name: 'Food expense, Jan 2026, planned: $0.00' }).click();
    const jan = sheetFood.getByRole('textbox', { name: 'Food expense, Jan 2026, planned amount' });
    await jan.fill('999');
    await jan.press('Enter');
    await sheet.getByRole('alert').getByText('Test sheet save failed').waitFor();
    assert.equal(await jan.inputValue(), '999');
    await page.getByLabel('Sheet year').selectOption('2025');
    await page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await page.getByLabel('Sheet year').inputValue(), '2026');
    await jan.fill('42.50');
    await jan.press('Tab');
    const febCell = sheetFood.getByRole('button', { name: /Food expense, Feb 2026, planned: Not planned/ });
    await febCell.and(page.locator(':focus')).waitFor();
    await febCell.press('ArrowLeft');
    const janCell = sheetFood.getByRole('button', { name: /Food expense, Jan 2026, planned: \$42.50/ });
    await janCell.and(page.locator(':focus')).waitFor();
    await janCell.press('ArrowRight');
    await febCell.and(page.locator(':focus')).waitFor();
    await febCell.press('1');
    const feb = sheetFood.getByRole('textbox', { name: 'Food expense, Feb 2026, planned amount' });
    await feb.and(page.locator(':focus')).waitFor();
    await page.keyboard.type('0');
    assert.equal(await feb.inputValue(), '10');
    await feb.press('Escape');
    await sheetFood.getByRole('button', { name: 'Food expense, Feb 2026, planned: Not planned' }).and(page.locator(':focus')).waitFor();
    await febCell.press('ArrowDown');
    const down = sheetTable.getByRole('button', { name: /^(?!Food expense).*, Feb 2026, planned:/ }).and(page.locator(':focus'));
    await down.waitFor();
    await page.keyboard.press('F2');
    await page.keyboard.press('Shift+Enter');
    await febCell.and(page.locator(':focus')).waitFor();
    assert.deepEqual(sheetWrites.map(({ period, currency, date, planned }) => [period, currency, date, planned]), [
      ['monthly', 'USD', '2026-01-01', '999'], ['monthly', 'USD', '2026-01-01', '42.50'],
    ]);
    const sheetHelp = sheet.getByText(/Targets only · Actuals read-only/);
    await sheetHelp.click();
    await sheet.getByText(/Arrow keys select cells/).waitFor();
    await sheetHelp.click();
    const originalCell = sheetFood.getByRole('button', { name: 'Food expense, Feb 2026, planned: Not planned' });
    await originalCell.focus();
    await sheet.getByRole('button', { name: 'Add category', exact: true }).click();
    await sheet.getByRole('button', { name: 'Create shared category' }).click();
    const newAnnual = page.getByRole('dialog', { name: 'Add expense category' });
    await newAnnual.getByLabel('Category name').fill('New annual category');
    await newAnnual.getByRole('button', { name: 'Save category' }).click();
    await newAnnual.waitFor({ state: 'hidden' });
    await sheet.getByRole('combobox', { name: 'Category', exact: true }).selectOption('New annual category');
    await sheet.getByRole('textbox', { name: 'Target', exact: true }).fill('16.75');
    await sheet.getByRole('button', { name: 'Save category' }).click();
    await originalCell.and(page.locator(':focus')).waitFor();
    await sheet.getByRole('button', { name: 'New annual category expense, Feb 2026, planned: $16.75' }).waitFor();
    const totals = sheetTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Monthly expense targets' }) });
    assert.match(await totals.getByRole('cell').nth(1).textContent(), /\$16\.75/);
    await sheet.getByRole('searchbox', { name: 'Search monthly sheet categories' }).fill('Long sheet');
    assert.equal(await sheetTable.getByRole('rowheader', { name: /^Long sheet / }).count(), 30);
    const sheetScroll = sheet.getByRole('region', { name: 'Scroll monthly budget columns' });
    const bottomRow = sheetTable.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Long sheet 30', exact: true }) });
    const monthHeader = name => sheetTable.getByRole('columnheader', { name, exact: true });
    const headerOffset = header => header.evaluate(node => node.getBoundingClientRect().top
      - node.closest('.budget-sheet-scroll').getBoundingClientRect().top);
    await sheetScroll.evaluate(node => { node.scrollTop = node.scrollHeight; node.scrollLeft = node.scrollWidth; });
    assert.ok(await sheetScroll.evaluate(node => node.scrollTop > 1000 && node.scrollLeft > 0));
    assert.ok(Math.abs(await headerOffset(monthHeader('Dec'))) <= 2, 'December header should stay pinned while scrolling down');
    await bottomRow.getByRole('button', { name: /Long sheet 30 expense, Dec 2026, planned: \$10.00/ }).press('F2');
    const december = bottomRow.getByRole('textbox', { name: 'Long sheet 30 expense, Dec 2026, planned amount' });
    await december.and(page.locator(':focus')).waitFor();
    await december.fill('999');
    await december.press('Enter');
    const sheetError = sheet.getByRole('alert').getByText('Test sheet save failed', { exact: true });
    await sheetError.waitFor();
    assert.equal(await monthHeader('Dec').getAttribute('data-active'), 'true');
    assert.equal(await bottomRow.getAttribute('data-active'), 'true');
    await sheetScroll.evaluate(node => { node.scrollLeft = 0; });
    assert.ok(Math.abs(await headerOffset(monthHeader('Jan'))) <= 2, 'January header should stay pinned after scrolling back');
    await sheet.getByText('Editing Long sheet 30 expense, Dec 2026', { exact: true }).waitFor();
    const errorBox = await sheetError.boundingBox();
    assert.ok(errorBox && errorBox.y >= 0 && errorBox.y + errorBox.height <= 900, 'A failed December save should stay visible in January');
    assert.equal(await december.inputValue(), '999');
    await december.and(page.locator(':focus')).waitFor();
    await sheet.getByRole('button', { name: 'Return to edit' }).click();
    await december.and(page.locator(':focus')).waitFor();
    assert.ok(await december.evaluate(node => {
      const { left, right, top } = node.getBoundingClientRect();
      const scroll = node.closest('.budget-sheet-scroll').getBoundingClientRect();
      return left >= scroll.left && right <= scroll.right && top >= node.closest('table').tHead.getBoundingClientRect().bottom;
    }), 'Returning to edit should reveal the focused December draft below the sticky header');
    await december.fill('95.25');
    await december.press('Enter');
    await bottomRow.getByRole('button', { name: /Long sheet 30 expense, Dec 2026, planned: \$95.25/ })
      .and(page.locator(':focus')).waitFor();
    assert.equal(await sheetError.count(), 0);
    await sheetScroll.evaluate(node => { node.scrollLeft = 0; });
    const january = bottomRow.getByRole('button', { name: /Long sheet 30 expense, Jan 2026, planned: Not planned/ });
    await january.press('Shift+Tab');
    await sheetScroll.and(page.locator(':focus')).waitFor();
    await january.click();
    const januaryInput = bottomRow.getByRole('textbox', { name: 'Long sheet 30 expense, Jan 2026, planned amount' });
    await januaryInput.and(page.locator(':focus')).waitFor();
    assert.equal(await monthHeader('Jan').getAttribute('data-active'), 'true');
    assert.equal(await monthHeader('Dec').getAttribute('data-active'), null);
    await januaryInput.press('Escape');
    await january.and(page.locator(':focus')).waitFor();
    assert.deepEqual(sheetWrites.slice(-2).map(({ date, category, planned }) => [date, category, planned]),
      [['2026-12-01', 'Long sheet 30', '999'], ['2026-12-01', 'Long sheet 30', '95.25']]);
    await openPlanner.click();
    monthlySheetActive = false;
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await editorViews.getByRole('button', { name: 'Compare year', exact: true }).click();
      const food = page.getByRole('table', { name: 'Food (expense) monthly comparison for 2026 in USD' });
      await food.waitFor();
      assert.equal(await sheetTable.isVisible(), false);
      assert.deepEqual(await food.getByRole('row').nth(1).getByRole('cell').allTextContents(), ['$42.50', '$0.00']);
      assert.deepEqual(await food.getByRole('row').nth(2).getByRole('cell').allTextContents(), ['Not planned', 'No activity']);
      assert.deepEqual(await food.getByRole('row', { name: /Year total/ }).getByRole('cell').allTextContents(), ['$42.50', '$0.00']);
      await page.getByLabel('Category to compare').selectOption('expense:rent');
      const rent = page.getByRole('table', { name: 'Rent (expense) monthly comparison for 2026 in USD' });
      assert.deepEqual(await rent.getByRole('row').filter({ hasText: 'Dec' }).getByRole('cell').allTextContents(), ['$650.00', '$600.00']);
      const monthTarget = await rent.getByRole('button', { name: 'Open Dec 2026 for Rent (expense) in Planner' }).boundingBox();
      assert.ok(monthTarget.width >= 44 && monthTarget.height >= 44);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByLabel('Sheet year').selectOption('2025');
      await page.getByText('No monthly targets or activity to compare for 2025 in USD.').waitFor();
      await page.getByLabel('Sheet year').selectOption('2026');
      await openPlanner.click();
    }
    await editorViews.getByRole('button', { name: 'Compare year', exact: true }).click();
    await page.getByLabel('Sheet year').selectOption('2025');
    await page.locator('.budget-scope-picker > summary').click();
    await page.getByLabel('Budget currency').selectOption('CAD');
    await page.locator('.budget-scope-picker > summary').click();
    const comparisonCategory = page.getByLabel('Category to compare');
    await comparisonCategory.selectOption('expense:winter supplies');
    const winter = page.getByRole('table', { name: 'Winter supplies (expense) monthly comparison for 2025 in CAD' });
    const decemberAction = { name: 'Open Dec 2025 for Winter supplies (expense) in Planner' };
    const decemberLink = winter.getByRole('button', decemberAction);
    const decemberValues = winter.getByRole('row').filter({ has: page.getByRole('button', decemberAction) }).getByRole('cell');
    assert.deepEqual(await decemberValues.allTextContents(), ['Not planned', 'CAD 75.00']);
    await decemberLink.scrollIntoViewIfNeeded();
    const comparisonScroll = await page.evaluate(() => window.scrollY);
    assert.ok(comparisonScroll > 0, 'December is below the initial viewport');
    await decemberLink.press('Enter');
    await page.getByText('Monthly plan · 2025-12 · CAD', { exact: true }).waitFor();
    const winterAmount = page.getByRole('textbox', { name: 'Winter supplies planned expense', exact: true });
    await winterAmount.and(page.locator(':focus')).waitFor();
    assert.equal(await winterAmount.inputValue(), '');
    await winterAmount.fill('25');
    const backToComparison = page.getByRole('button', { name: 'Back to comparison', exact: true });
    await backToComparison.click();
    await page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await winterAmount.inputValue(), '25');
    await winterAmount.press('Escape');
    await decemberLink.and(page.locator(':focus')).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), comparisonScroll);
    assert.deepEqual(await decemberValues.allTextContents(), ['Not planned', 'CAD 75.00']);
    assert.deepEqual(comparisonWrites, []);

    await decemberLink.press('Enter');
    await winterAmount.fill('0');
    let finishComparisonSave;
    comparisonSaveGate = new Promise(resolve => { finishComparisonSave = resolve; });
    try {
      await winterAmount.press('Enter');
      await page.getByRole('button', { name: 'Saving…', exact: true }).waitFor();
      await backToComparison.and(page.locator(':disabled')).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Cancel', exact: true }).isDisabled(), true);
      await winterAmount.press('Escape');
      assert.equal(await winterAmount.inputValue(), '0');
    } finally { finishComparisonSave(); }
    await decemberLink.and(page.locator(':focus')).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), comparisonScroll);
    assert.equal(await page.getByLabel('Sheet year').inputValue(), '2025');
    assert.match(await page.locator('.budget-scope-picker > summary').innerText(), /Year sheet · CAD/);
    assert.equal(await comparisonCategory.inputValue(), 'expense:winter supplies');
    assert.deepEqual(await decemberValues.allTextContents(), ['CAD 0.00', 'CAD 75.00']);
    assert.deepEqual(comparisonWrites, [
      { date: '2025-12-01', currency: 'CAD', period: 'monthly', entry_type: 'expense', category: 'Winter supplies', planned: '0' },
    ]);
    const emptyMonth = winter.getByRole('button', { name: 'Open Feb 2025 for Winter supplies (expense) in Planner' });
    await emptyMonth.click();
    await winterAmount.and(page.locator(':focus')).waitFor();
    assert.equal(await winterAmount.inputValue(), '', 'A custom category can open even without any activity or target that month');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await emptyMonth.and(page.locator(':focus')).waitFor();
    await openPlanner.click();
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), [], 'The planner should not load unrelated reports or recurring limits');
    await open('finance?view=budgets&budget=limits');
    const emptyLimits = page.getByRole('heading', { name: 'No recurring limits', exact: true });
    await emptyLimits.waitFor();
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), ['/budgets', '/budgets/summary']);
    await page.getByRole('heading', { name: 'Recurring limits (USD)', exact: true }).waitFor();
    const addLimit = page.getByRole('button', { name: 'Add recurring limit', exact: true });
    assert.equal(await addLimit.count(), 1);
    assert.equal(await page.getByText('No budgets yet', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Create Budget', exact: true }).count(), 0);
    const limitsHelp = page.getByRole('button', { name: 'About recurring budget limits' });
    const limitsRules = page.getByText(/^Weekly limits reset on Mondays/);
    await limitsRules.waitFor({ state: 'hidden' });
    await limitsHelp.focus();
    await page.getByRole('tooltip').getByText(/Only USD expenses count toward limits/).waitFor();
    await limitsHelp.press('Escape');
    await limitsRules.waitFor({ state: 'hidden' });
    await addLimit.click();
    const limitForm = page.getByRole('form', { name: 'New recurring limit' });
    assert.deepEqual(await limitForm.locator('#recurring-limit-category option').evaluateAll(options => options.slice(1, 19).map(option => option.value)), [
      'Housing & Utilities', 'Insurance', 'Transportation', 'Groceries & Food Essentials', 'Grooming & Hygiene Essentials',
      'Cleaning Supplies', 'Household Essentials', 'Faith-Based Giving', 'Debt payments', 'Family', 'Fees & Charges',
      'Health & Medication', 'Dining & Entertainment', 'Car Maintainance', 'Shopping', 'Personal care', 'Travel', 'Miscellaneous',
    ]);
    await limitForm.getByLabel('Category').and(page.locator(':focus')).selectOption('Groceries & Food Essentials');
    await limitForm.getByLabel('Limit amount (USD)').fill('75');
    const resetFrequency = limitForm.getByLabel('Reset frequency');
    assert.equal(await resetFrequency.inputValue(), 'monthly');
    await resetFrequency.selectOption('weekly');
    assert.equal(await addLimit.count(), 0);
    await limitForm.getByRole('button', { name: 'Save recurring limit', exact: true }).click();
    await page.getByText('Resets weekly · $75.00 remaining', { exact: true }).waitFor();
    await emptyLimits.waitFor({ state: 'hidden' });
    assert.equal(await addLimit.count(), 1);
    await open('finance?view=budgets&budget=cashflow');
    const cashFlowHelp = page.getByRole('button', { name: 'About cash flow calculations' });
    const cashFlowRules = page.getByText(/^Income minus expenses gives net cash flow/);
    await cashFlowHelp.waitFor();
    await cashFlowRules.waitFor({ state: 'hidden' });
    await cashFlowHelp.click();
    await page.getByRole('tooltip').getByText(/averages skip missing amounts but count recorded zeros/).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Open in Finance reports' }).click();
    const unifiedReports = page.getByRole('region', { name: 'Finance reports' });
    await unifiedReports.getByRole('button', { name: 'Cash flow', exact: true, pressed: true }).waitFor();
    assert.equal(await unifiedReports.getByLabel('From').inputValue(), '2026-01-01');
    assert.equal(await unifiedReports.getByLabel('Report currency').inputValue(), 'USD');
    const period = unifiedReports.getByRole('combobox', { name: 'Period', exact: true });
    await period.selectOption('Last quarter');
    assert.equal(await unifiedReports.getByLabel('From').inputValue(), '2026-07-01');
    assert.equal(await unifiedReports.getByLabel('Through').inputValue(), '2026-09-30');
    await unifiedReports.getByRole('article', { name: 'August 2026' }).getByText('No recorded activity').waitFor();
    await unifiedReports.getByLabel('From').fill('2026-02-05');
    await unifiedReports.getByLabel('Through').fill('2026-02-21');
    const monthLayout = unifiedReports.getByRole('group', { name: 'Month layout' });
    await monthLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await monthLayout.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    const reviewMonth = unifiedReports.getByRole('button', { name: 'Review February 2026' });
    const reportViewport = page.viewportSize();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `Cash flow report overflows at ${width}px`);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await reviewMonth.click();
    const monthDetail = page.getByRole('dialog', { name: 'February 2026' });
    await monthDetail.getByRole('row', { name: /Tax refund/ }).getByRole('cell', { name: '-$125.00' }).waitFor();
    await monthDetail.getByRole('row', { name: /February rent/ }).getByRole('cell', { name: '$600.00' }).waitFor();
    await monthDetail.getByText('No income transactions on this page.').waitFor();
    assert.ok(await monthDetail.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1));
    await page.keyboard.press('Escape');
    await reviewMonth.and(page.locator(':focus')).waitFor();
    await page.setViewportSize(reportViewport);
    await unifiedReports.getByLabel('Report currency').selectOption('CAD');
    await unifiedReports.getByRole('article', { name: 'February 2026' }).getByText('Balanced', { exact: true }).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('USD');
    await period.selectOption('This year to date');
    await unifiedReports.getByRole('button', { name: 'Summary', exact: true }).click();
    const summary = unifiedReports.getByRole('region', { name: 'Income and spending summary' });
    await summary.getByText('Spending exceeded income').waitFor();
    assert.deepEqual(await summary.locator('dd').allTextContents(), ['-$575.00', '$0.00', '$575.00']);
    const summaryBreakdown = summary.getByRole('region', { name: 'Summary category breakdown' });
    const summaryLayout = summaryBreakdown.getByRole('group', { name: 'Category layout' });
    await summaryLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    const refundSummary = summaryBreakdown.getByRole('button', { name: 'View Tax Payments spending transactions' });
    await refundSummary.press('Enter');
    const summaryDetail = page.getByRole('dialog', { name: 'Tax Payments transactions' });
    await summaryDetail.getByText('Net spending: -$25.00', { exact: true }).waitFor();
    await summaryDetail.getByText(/Refund ·/).waitFor();
    await page.keyboard.press('Escape');
    await refundSummary.and(page.locator(':focus')).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('GBP');
    const expandSummary = summaryBreakdown.getByRole('button', { name: 'Show all 4 categories' });
    await expandSummary.waitFor();
    assert.equal(await summaryBreakdown.getByRole('listitem').count(), 3);
    await expandSummary.click();
    await summaryLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    assert.equal(await summaryBreakdown.getByRole('listitem').count(), 4);
    assert.equal(await unifiedReports.getByLabel('Report currency').inputValue(), 'GBP');
    await page.reload();
    await summaryLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    for (const [width, columns] of [[320, 1], [390, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      const positions = await summaryBreakdown.getByRole('listitem').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
      assert.equal(positions.filter(top => top === positions[0]).length, columns, `Summary grid at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize(reportViewport);
    await unifiedReports.getByLabel('Report currency').selectOption('EUR');
    await summaryBreakdown.getByText('No spending categories in this period and currency.').waitFor();
    await summaryBreakdown.getByRole('button', { name: 'Income', exact: true }).click();
    await summaryBreakdown.getByRole('button', { name: 'View Salary income transactions' }).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('JPY');
    await summary.getByText('No income or spending was recorded for this period and currency.').waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('USD');
    await unifiedReports.getByRole('button', { name: 'Report display settings' }).click();
    const reportDisplay = page.getByRole('dialog', { name: 'Report display settings' });
    const reportEstimate = reportDisplay.getByLabel('Show separate estimated USD report');
    await Promise.all([
      page.waitForRequest(request => {
        const url = new URL(request.url());
        return url.pathname.endsWith('/exchange-rates/reports') && url.searchParams.get('scope') === 'cashflow'
          && url.searchParams.get('start_date') === '2026-01-01';
      }),
      reportEstimate.check(),
    ]);
    await reportEstimate.uncheck();
    await page.keyboard.press('Escape');
    await reportDisplay.waitFor({ state: 'hidden' });
    await unifiedReports.getByLabel('Report currency').selectOption('CAD');
    await unifiedReports.getByText('CAD 0.00', { exact: true }).first().waitFor();
    await summary.getByText('Income and spending were equal').waitFor();
    await unifiedReports.getByRole('button', { name: 'Categories', exact: true }).click();
    assert.equal(await unifiedReports.getByLabel('Report currency').inputValue(), 'CAD');
    const categoriesReport = unifiedReports.getByRole('region', { name: 'Report categories' });
    const categoryLayout = categoriesReport.getByRole('group', { name: 'Category layout' });
    await categoryLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await categoriesReport.getByRole('article', { name: 'Estimated Taxes' }).getByText(/Balanced at zero/).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('EUR');
    await categoriesReport.getByText('No spending recorded', { exact: false }).waitFor();
    await categoriesReport.getByRole('button', { name: 'Income', exact: true }).click();
    await categoriesReport.getByRole('article', { name: 'Salary' }).getByText('1 transaction', { exact: true }).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('USD');
    await categoriesReport.getByRole('button', { name: 'Spending', exact: true }).click();
    const categoryTotals = categoriesReport.locator('dd');
    await categoriesReport.getByRole('article', { name: 'Tax Payments' }).getByText(/Net credit/).waitFor();
    assert.deepEqual(await categoryTotals.allTextContents(), ['$575.00', '$750.00', '$175.00']);
    const categorySearch = categoriesReport.getByRole('searchbox', { name: 'Find a category' });
    await categorySearch.fill('tax payments');
    assert.equal(await categoriesReport.getByRole('article').count(), 1);
    assert.deepEqual(await categoryTotals.allTextContents(), ['$575.00', '$750.00', '$175.00']);
    const reviewCategory = categoriesReport.getByRole('button', { name: 'View transactions for Tax Payments' });
    await reviewCategory.press('Enter');
    const categoryTransactions = page.getByRole('dialog', { name: 'Tax Payments transactions' });
    await categoryTransactions.getByText('Tax refund', { exact: true }).waitFor();
    await categoryTransactions.getByText('Net spending: -$25.00', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await reviewCategory.and(page.locator(':focus')).waitFor();
    await categorySearch.fill('');
    await categoriesReport.getByLabel('Sort by').selectOption('name');
    assert.equal(await categoriesReport.getByRole('article').first().getAttribute('aria-label'), 'Estimated Taxes');
    await categoryLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await categoryLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    for (const [width, columns] of [[320, 1], [390, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      const positions = await categoriesReport.getByRole('article').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
      assert.equal(positions.filter(top => top === positions[0]).length, columns, `Category grid at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize(reportViewport);
    await unifiedReports.getByRole('button', { name: 'Trends', exact: true }).click();
    const trends = unifiedReports.getByRole('region', { name: 'Spending trends' });
    const trendCategory = trends.getByRole('combobox', { name: 'Category', exact: true });
    const trendLayout = trends.getByRole('group', { name: 'Month layout' });
    const trendMonths = trends.getByRole('list', { name: 'Exact monthly breakdown' });
    const trendMonth = name => trends.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await trendMonth('March 2026').getByText('No activity', { exact: true }).waitFor();
    assert.equal(await trendMonth('March 2026').getByRole('button').count(), 0);
    await trendCategory.selectOption({ label: 'Estimated Taxes' });
    await trendMonth('February 2026').getByText('Balanced at zero', { exact: true }).waitFor();
    await trendLayout.getByRole('button', { name: 'List', exact: true, pressed: true }).waitFor();
    for (const [width, columns] of [[320, 1], [390, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['Grid', 'List']) {
        await trendLayout.getByRole('button', { name: mode, exact: true }).click();
        const positions = await trendMonths.getByRole('listitem').evaluateAll(months => months.map(month => month.getBoundingClientRect().top));
        assert.equal(positions.filter(top => top === positions[0]).length, mode === 'Grid' ? columns : 1, `Trends ${mode} at ${width}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    await trendLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    assert.equal(await trendCategory.inputValue(), 'category:estimated taxes');
    await trendCategory.selectOption({ label: 'Tax Payments' });
    await unifiedReports.getByLabel('Through').fill('2026-02-21');
    await trends.getByText('-$225.00', { exact: true }).waitFor();
    await unifiedReports.getByLabel('From').fill('2026-02-05');
    await trendMonth('February 2026').getByText('Net credit', { exact: true }).waitFor();
    await trendLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await trends.getByText('Not comparable', { exact: true }).waitFor();
    const reviewTrend = trends.getByRole('button', { name: 'Review February 2026 transactions' });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok((await reviewTrend.boundingBox()).height >= 44);
    }
    await Promise.all([
      page.waitForRequest(request => {
        const url = new URL(request.url());
        return url.pathname.endsWith('/transactions') && url.searchParams.get('category_key') === 'tax payments'
          && url.searchParams.get('type') === 'expense' && url.searchParams.get('currency') === 'USD'
          && url.searchParams.get('start_date') === '2026-02-05' && url.searchParams.get('end_date') === '2026-02-21';
      }),
      reviewTrend.press('Enter'),
    ]);
    const trendDetail = page.getByRole('dialog', { name: 'February 2026', exact: true });
    await trendDetail.getByRole('row', { name: /Tax refund/ }).waitFor();
    assert.equal(await trendDetail.getByRole('row', { name: /February rent/ }).count(), 0);
    await page.keyboard.press('Escape');
    await reviewTrend.and(page.locator(':focus')).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('CAD');
    await trendMonth('February 2026').getByText('CAD 0.00', { exact: true }).waitFor();
    await unifiedReports.getByLabel('Report currency').selectOption('USD');
    await trendCategory.selectOption({ label: 'All spending' });
    await period.selectOption('This year to date');
    await page.setViewportSize(reportViewport);
    await page.reload();
    await trendLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await unifiedReports.getByRole('button', { name: 'Needs, wants & debt', exact: true }).click();
    await unifiedReports.getByLabel('Report currency').selectOption('USD');
    const spendingGroups = unifiedReports.getByRole('region', { name: 'Needs, wants and debt' });
    const groupLayout = spendingGroups.getByRole('group', { name: 'Expense category layout' });
    await groupLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    const groupCards = spendingGroups.getByRole('article');
    for (const [width, columns] of [[320, 1], [390, 2], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['List', 'Grid']) {
        await groupLayout.getByRole('button', { name: mode, exact: true }).click();
        const tops = await groupCards.evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
        assert.equal(tops.filter(top => top === tops[0]).length, mode === 'List' ? 1 : columns);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    await page.setViewportSize(reportViewport);
    const unclassified = spendingGroups.getByRole('button', { name: /^Unclassified/ });
    await unclassified.click();
    const groupSearch = spendingGroups.getByRole('searchbox', { name: 'Find a category' });
    await groupSearch.fill('rent');
    await groupLayout.getByRole('button', { name: 'List', exact: true }).click();
    assert.equal(await groupSearch.inputValue(), 'rent');
    assert.equal(await unclassified.getAttribute('aria-pressed'), 'true');
    assert.equal(await groupCards.count(), 1);
    const editRentGroup = spendingGroups.getByRole('button', { name: 'Change group for Rent' });
    const groupForm = page.getByRole('form', { name: 'Change spending group' });
    const rentGroup = groupForm.getByRole('combobox', { name: 'Spending group' });
    const saveGroup = groupForm.getByRole('button', { name: 'Save group' });
    const groupName = groupForm.getByRole('textbox', { name: 'New group name' });
    await editRentGroup.press('Enter');
    await rentGroup.and(page.locator(':focus')).waitFor();
    assert.deepEqual(await rentGroup.locator('option').allTextContents(),
      ['Needs', 'Wants', 'Savings', 'Investments', 'Family', 'Debt', 'Tithe', 'Car maintenance', 'Unclassified', '+ Add new group']);
    await rentGroup.selectOption('family');
    await saveGroup.click();
    await unifiedReports.getByText('Category group saved.', { exact: true }).waitFor();
    await unclassified.and(page.locator(':focus')).waitFor();
    assert.equal(await groupCards.count(), 0);
    assert.match(await spendingGroups.locator('dl').innerText(), /Total net spending\s+\$575\.00/);
    await spendingGroups.getByRole('button', { name: 'Show all categories' }).click();
    await editRentGroup.click();
    assert.equal(await rentGroup.inputValue(), 'family');
    await rentGroup.selectOption('add-new');
    await groupName.and(page.locator(':focus')).waitFor();
    await groupForm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await editRentGroup.and(page.locator(':focus')).waitFor();
    await editRentGroup.click();
    assert.equal(await rentGroup.inputValue(), 'family');
    await rentGroup.selectOption('add-new');
    await groupName.fill('Family');
    await saveGroup.click();
    await groupForm.getByText(/that name already exists/).waitFor();
    await groupName.fill('Home projects');
    await saveGroup.click();
    await groupForm.waitFor({ state: 'hidden' });
    await editRentGroup.and(page.locator(':focus')).waitFor();
    const customGroupTotal = spendingGroups.getByRole('button', { name: /^Home projects/ });
    await customGroupTotal.getByText('$600.00', { exact: true }).waitFor();
    await groupLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await groupLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await editRentGroup.click();
    await rentGroup.getByRole('option', { name: 'Home projects' }).waitFor({ state: 'attached' });
    assert.equal(await rentGroup.inputValue(), 'custom:fixture');
    await page.keyboard.press('Escape');
    await spendingGroups.getByRole('button', { name: 'Change group for Tax Payments' }).click();
    await rentGroup.selectOption({ label: 'Home projects' });
    await saveGroup.click();
    await unifiedReports.getByText('Category group saved.', { exact: true }).waitFor();
    await customGroupTotal.getByText('$575.00', { exact: true }).waitFor();
    await spendingGroups.getByRole('button', { name: 'View transactions for Tax Payments' }).press('Enter');
    await page.getByRole('dialog', { name: 'Tax Payments transactions' }).getByText('Tax refund', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await open('finance?view=summary');
    const incomeAndSpending = page.getByRole('region', { name: 'Income & spending' });
    const summaryAmounts = incomeAndSpending.locator('dd > strong');
    await incomeAndSpending.getByText('Deficit', { exact: true }).waitFor();
    assert.deepEqual(await summaryAmounts.allTextContents(), ['-$1,234,567.89', '$1,000,000,000.12', '$1,001,234,568.01']);
    await incomeAndSpending.getByText('1 transaction', { exact: true }).waitFor();
    await incomeAndSpending.getByText('2 transactions', { exact: true }).waitFor();
    for (const width of [320, 1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const amount of await summaryAmounts.all()) await inFirstScreen(amount);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await incomeAndSpending.getByText('All dates · USD · All categories', { exact: true }).waitFor();
    const summaryHelp = page.getByRole('button', { name: 'About Financial summary scope' });
    const scopeRules = page.getByText('Transfers and non-USD transactions are excluded. No currency conversion is applied.', { exact: true });
    const reportTooltip = page.getByRole('tooltip');
    await reportTooltip.waitFor({ state: 'hidden' });
    await summaryHelp.focus();
    await reportTooltip.getByText(/No currency conversion.*expenses after recorded refunds/).waitFor();
    await summaryHelp.press('Escape');
    await reportTooltip.waitFor({ state: 'hidden' });
    await historyYear.selectOption('2025');
    await incomeAndSpending.getByText('2025 · USD · All categories', { exact: true }).waitFor();
    await incomeAndSpending.getByText('Balanced', { exact: true }).waitFor();
    assert.deepEqual(await summaryAmounts.allTextContents(), ['$0.00', '$250.15', '$250.15']);
    assert.equal(await incomeAndSpending.getByText('No income or expense transactions recorded.').count(), 0);
    await Promise.all([
      page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/exchange-rates/reports') && searchParams.get('scope') === 'all'
          && searchParams.get('start_date') === '2025-01-01' && searchParams.get('end_date') === '2025-12-31';
      }),
      page.getByLabel('Show USD estimates').check(),
    ]);
    await page.getByRole('heading', { name: '2025 USD estimates' }).waitFor();
    for (const amount of await summaryAmounts.all()) await inFirstScreen(amount);
    await page.getByLabel('Show USD estimates').uncheck();
    await historyYear.selectOption('2024');
    await incomeAndSpending.getByText('No income or expense transactions recorded.').waitFor();
    assert.deepEqual(await summaryAmounts.allTextContents(), ['$0.00', '$0.00', '$0.00']);
    await open('finance?view=cashflow&year=2025');
    await page.getByText('2025 · Monthly · USD income and expenses', { exact: true }).waitFor();
    await scopeRules.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'About Cash flow scope' }).click();
    await page.getByRole('tooltip').getByText(/Transfers and non-USD transactions/).waitFor();
    await page.getByRole('heading', { name: 'Cash flow overview' }).click();
    await scopeRules.waitFor({ state: 'hidden' });
    await open('finance?view=goals');
    await page.getByRole('heading', { name: 'No financial goals yet' }).waitFor();
    assert.deepEqual(scopedReads.filter(path => reads.has(path)), scopedReads);

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [path, selector] of [['employment', '.career-dashboard > section'], ['identity', '.identity-sections > button']]) {
        await open(path);
        const cards = page.locator(selector);
        await cards.last().waitFor();
        const boxes = await cards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.equal(boxes.length, path === 'identity' ? 6 : 4);
        assert.equal(boxes.filter(box => box.top === boxes[0].top).length,
          path === 'identity' ? width === 1280 ? 6 : 2 : width === 1280 ? 2 : 1, `${path} at ${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} overflow at ${width}`);
        if (path === 'employment') {
          await page.getByRole('region', { name: 'Action queue' }).getByText('No interviews or follow-ups scheduled.').waitFor();
          const main = page.locator('main');
          assert.equal(await main.locator('.btn-primary').count(), 1);
          await inFirstScreen(main.getByRole('button', { name: 'Add application' }));
          await page.getByRole('button', { name: 'Set career focus' }).click();
          await page.getByRole('textbox', { name: 'Current theme' }).and(page.locator(':focus')).waitFor();
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        } else {
          await inFirstScreen(page.getByRole('region', { name: 'Identity statement' })
            .getByRole('button', { name: 'Add statement', exact: true }));
          await page.getByRole('tab', { name: 'Core values', exact: true }).click();
          await page.getByRole('button', { name: 'Add value' }).click();
          await inFirstScreen(page.getByRole('textbox', { name: 'Name', exact: true }));
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
      }
      await open('finance?view=budgets&budget=planner');
      await inFirstScreen(page.getByRole('button', { name: '+ Plan', exact: true }));
      await open('finance?view=budgets&budget=start');
      const budgetHelp = page.getByRole('button', { name: 'How budgeting works' });
      if (width < 769) await budgetHelp.click();
      else await budgetHelp.press('Enter');
      await page.getByRole('dialog', { name: 'How budgeting works' }).getByText(/Record transactions once/).waitFor();
      await page.keyboard.press('Escape');
      await budgetHelp.and(page.locator(':focus')).waitFor();
      await open('finance?view=networth');
      const snapshots = page.getByRole('table', { name: 'Manual snapshots' });
      await snapshots.getByRole('cell', { name: '$90.00', exact: false }).waitFor();
      await snapshots.getByRole('button', { name: /^View Snapshot/ }).click();
      await page.getByRole('dialog', { name: /^Snapshot · / }).waitFor();
      await page.keyboard.press('Escape');
      const snapshotHelp = page.getByRole('button', { name: 'About net worth snapshots' });
      assert.equal(await snapshotHelp.count(), 1);
      assert.equal(await page.getByText(/does not update or feed into Live net worth/i).count(), 0);
      await snapshotHelp.press('Enter');
      await page.getByRole('dialog', { name: 'Snapshot and live net worth' }).getByText(/can differ/).waitFor();
      await page.keyboard.press('Escape');
      await snapshotHelp.and(page.locator(':focus')).waitFor();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const snapshotHelp = page.getByRole('button', { name: 'About net worth snapshots' });
    manualSnapshots = [];
    await open('finance?view=networth');
    await page.getByText('No manual net worth snapshot recorded.').waitFor();
    await snapshotHelp.click();
    await page.getByRole('dialog', { name: 'Snapshot and live net worth' }).getByText(/does not update/).waitFor();
    await page.keyboard.press('Escape');
    await snapshotHelp.and(page.locator(':focus')).waitFor();
    manualSnapshots = [{ id: 'invalid', snapshot_date: '2026-11-30', total_assets: 'invalid', total_liabilities: '10.00', net_worth: null }];
    await open('finance?view=networth');
    await page.getByText(/Some snapshot amounts or the date are missing or invalid/).waitFor();
    await open('planner/tasks?view=daily');
    await inFirstScreen(page.getByRole('checkbox', { name: /Complete A task/ }));
    await page.setViewportSize({ width: 320, height: 844 });
    const date = await inFirstScreen(page.getByLabel('Go to date'));
    for (const label of ['Previous day', 'Next day']) {
      const arrow = await inFirstScreen(page.getByRole('button', { name: label }));
      assert.ok(Math.abs(arrow.y - date.y) < 3, 'Date and both arrows should be in one row.');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Previous day' }).click();
    await page.waitForURL(url => url.searchParams.get('date') === '2026-12-20');
    const pastActions = page.getByRole('button', { name: `Actions for ${task.title}`, exact: true });
    await pastActions.click();
    await page.getByRole('button', { name: `Move ${task.title} to today`, exact: true }).waitFor();
    await page.getByRole('button', { name: `Move ${task.title}`, exact: true }).click();
    await page.getByRole('form', { name: 'Move task' }).getByLabel('Destination plan').waitFor();
    await page.getByRole('form', { name: 'Move task' }).getByRole('button', { name: 'Cancel' }).click();

    await open('immigration?view=dashboard');
    const overdueLink = page.getByRole('link', { name: due.title });
    const appointmentLink = page.getByRole('link', { name: appointment.title });
    assert.ok((await inFirstScreen(overdueLink)).y < (await appointmentLink.boundingBox()).y);
    await overdueLink.click();
    await page.locator('[data-highlighted="true"]').getByRole('heading', { name: due.title }).waitFor();
    await page.goBack();
    await appointmentLink.click();
    await page.locator('[data-highlighted="true"]').getByRole('heading', { name: appointment.title }).waitFor();
    overdue = false;
    await open('immigration?view=dashboard');
    await page.getByRole('link', { name: due.title }).waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: 'Example status expires', exact: true }).click();
    await inFirstScreen(page.locator('.status-card[data-highlighted="true"]:focus'));
    await open('immigration?view=status');
    const immigrationMenu = await checkViewDisclosure('Immigration views', 'Deadlines');
    await immigrationMenu.click();
    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await page.getByRole('heading', { name: 'Checklist items', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Private files', exact: true }).click();
    await page.getByRole('heading', { name: 'Unlinked private case files' }).waitFor();
    await open('immigration?view=uploads');
    await page.getByRole('heading', { name: 'Unlinked private case files' }).waitFor();

    await open('employment?year=2025');
    const employmentMenu = await checkViewDisclosure('Employment views', 'Applications');
    const employmentViews = page.getByRole('navigation', { name: 'Employment views' });
    assert.equal(await employmentViews.locator('.grouped-views-tabs > button', { hasText: 'Promotion' }).count(), 0,
      'Promotion moves into More on phones');
    await employmentMenu.click();
    await employmentViews.getByRole('button', { name: 'Promotion', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Skills roadmap', exact: true }).click();
    await page.getByRole('button', { name: /Add skill/ }).first().waitFor();
    assert.equal(await historyYear.count(), 0);
    assert.match(await employmentMenu.innerText(), /Skills roadmap/);
    await page.getByRole('button', { name: 'Goals', exact: true }).click();
    await page.getByRole('button', { name: 'Create goal', exact: true }).waitFor();
    assert.equal(await historyYear.count(), 0);
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    assert.equal(await historyYear.count(), 0);
    await page.getByRole('navigation', { name: 'Employment views' }).getByRole('button', { name: 'Applications', exact: true }).click();
    assert.equal(await historyYear.inputValue(), '2025');
    await open('employment');
    await inFirstScreen(page.getByRole('button', { name: 'Add application', exact: true }));
    await page.getByRole('button', { name: 'Add application', exact: true }).click();
    await page.getByRole('heading', { name: /Add Application/i }).waitFor();
    await page.getByLabel('Company *').and(page.locator(':focus')).waitFor();
    applications = [
      { id: 'app', company: 'Example company', role: 'Example engineer', stage: 'applied', application_date: '2026-12-01T00:00:00.000Z',
        notes: 'Review the handoff examples', salary_range: '$90k–$110k', job_url: 'https://example.com/posting', location: 'Remote' },
      { id: 'final', company: 'Another company', role: 'Analyst', stage: 'final', application_date: '2026-12-10' },
      ...Array.from({ length: 98 }, (_, index) =>
        ({ id: `closed-${index}`, company: 'Earlier company', role: 'Writer', stage: 'rejected', application_date: '2026-11-01' })),
      { id: 'offer', company: 'Third company', role: 'Researcher', stage: 'offer', application_date: '2026-12-12' },
    ];
    careerProfile = { current_theme: 'Interview readiness', current_focus: 'Practice examples' };
    roles = [{ id: 'role', title: 'Engineer', company: 'Current company', role_type: 'current', status: 'Contracting',
      requirements: ['Keep this requirement'] }];
    let releaseSkills;
    skillsGate = new Promise(resolve => { releaseSkills = resolve; });
    scheduleUnavailable = true;
    try {
      await open('employment');
      const pipeline = page.getByRole('region', { name: 'Application pipeline' });
      await pipeline.getByRole('link', { name: 'Example engineer at Example company' }).waitFor();
      assert.deepEqual(await pipeline.locator('dd').allTextContents(), ['3', '1', '1']);
      assert.deepEqual(await pipeline.getByRole('listitem').getByRole('link').allTextContents(), ['Researcher', 'Analyst', 'Example engineer']);
      const focus = page.getByRole('region', { name: 'Current role & focus' });
      await focus.getByText('Interview readiness', { exact: true }).waitFor();
      await focus.getByText('Current company', { exact: true }).waitFor();
      await focus.getByRole('button', { name: 'Edit career focus' }).click();
      assert.equal(await focus.getByLabel('Current focus', { exact: true }).inputValue(), 'Practice examples');
      await focus.getByRole('button', { name: 'Cancel' }).click();
      await focus.getByRole('button', { name: 'Update current role' }).click();
      const currentStatus = focus.getByRole('combobox', { name: 'Status', exact: true });
      assert.equal(await currentStatus.inputValue(), 'Contracting');
      await currentStatus.selectOption({ label: 'Interviewing' });
      await focus.getByRole('button', { name: 'Save', exact: true }).click();
      await focus.getByText('Status: Interviewing', { exact: true }).waitFor();
      assert.equal(roleWrites[0].status, 'interviewing');
      assert.ok(!('requirements' in roleWrites[0]));
      const scheduleError = page.getByRole('region', { name: 'Action queue' });
      await scheduleError.getByText('Could not load schedule.').waitFor();
      assert.equal(await page.getByRole('link', { name: 'Open application' }).count(), 0);
      scheduleUnavailable = false;
      await scheduleError.getByRole('button', { name: 'Retry' }).click();
      await scheduleError.getByRole('heading', { name: 'Application follow-up' }).waitFor();
      assert.equal(await scheduleError.locator('time[datetime="2026-12-01"]').textContent(), 'Dec 1');
      await page.setViewportSize({ width: 320, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.setViewportSize({ width: 390, height: 844 });
    } finally {
      releaseSkills();
      skillsGate = undefined;
    }
    const roleFocus = page.getByRole('region', { name: 'Current role & focus' });
    await roleFocus.getByRole('button', { name: 'Update current role' }).click();
    await roleFocus.getByLabel('Company', { exact: true }).fill('Draft company');
    await roleFocus.getByRole('button', { name: 'More Options' }).click();
    const roleDraft = page.getByRole('dialog', { name: 'Edit role', exact: true });
    await roleDraft.waitFor();
    assert.equal(await roleDraft.getByLabel('Company', { exact: true }).inputValue(), 'Draft company');
    assert.equal(await roleDraft.getByLabel('Requirements, one per line').inputValue(), 'Keep this requirement');
    await roleDraft.getByRole('button', { name: 'Cancel' }).click();
    await page.goBack();
    await page.getByRole('link', { name: 'Open application' }).click();
    const application = page.getByRole('heading', { name: 'Example engineer', exact: true });
    await application.waitFor();
    assert.ok(await application.evaluate(element => element === document.activeElement));
    await page.goBack();
    await page.getByRole('link', { name: 'Open application' }).waitFor();
    await page.getByRole('link', { name: 'Example engineer at Example company' }).click();
    await application.and(page.locator(':focus')).waitFor();
    const applicationPanel = page.getByRole('region', { name: 'Your applications' });
    const applicationRecord = applicationPanel.locator('.application-card').filter({ has: application });
    const pipelineFilters = applicationPanel.getByRole('group', { name: 'Pipeline filters' });
    const applicationActions = page.getByRole('button', { name: 'Actions for Example engineer at Example company', exact: true });
    const applicationMenu = page.getByRole('dialog', { name: 'Actions for Example engineer at Example company' });
    const searchApplications = applicationPanel.getByRole('searchbox', { name: 'Search applications' });
    await pipelineFilters.getByRole('button', { name: 'All applications 101', exact: true }).waitFor();
    await open('employment?view=applications&year=2025');
    await applicationPanel.getByText('No applications match these filters.').waitFor();
    await applicationPanel.getByRole('button', { name: 'Clear filters' }).click();
    await searchApplications.fill('handoff');
    await pipelineFilters.getByRole('button', { name: 'In progress 1', exact: true }).click();
    await applicationRecord.getByText('Application details', { exact: true }).click();
    await applicationRecord.getByText('Review the handoff examples').waitFor();
    assert.equal(await applicationRecord.getByRole('link').getAttribute('href'), 'https://example.com/posting');
    await applicationActions.click();
    await applicationMenu.getByRole('button', { name: 'Change stage', exact: true }).click();
    const stageEditor = page.getByRole('dialog', { name: 'Change stage' });
    await stageEditor.getByLabel('New stage').selectOption('offer');
    await stageEditor.getByRole('button', { name: 'Save stage', exact: true }).click();
    await applicationPanel.getByText('Stage changed to Offer. The application is outside the current filters.').waitFor();
    assert.deepEqual(applicationWrites[0], { stage: 'offer' });
    await pipelineFilters.getByRole('button', { name: 'Offers 1', exact: true }).click();
    await applicationActions.click();
    await applicationMenu.getByRole('button', { name: 'Edit application', exact: true }).click();
    const editApplication = page.getByRole('dialog', { name: 'Edit application' });
    assert.equal(await editApplication.getByLabel('Date applied *').inputValue(), '2026-12-01');
    assert.equal(await editApplication.getByLabel('Salary range').inputValue(), '$90k–$110k');
    await editApplication.getByLabel('Location').fill('Hybrid');
    await editApplication.getByRole('button', { name: 'Save application' }).click();
    await applicationRecord.getByText('Hybrid', { exact: true }).waitFor();
    assert.deepEqual(applicationWrites[1], { location: 'Hybrid' });
    await applicationPanel.getByRole('button', { name: 'Grid', exact: true }).click();
    await open('employment?view=applications&year=2025&record=app');
    await application.and(page.locator(':focus')).waitFor();
    assert.equal(await historyYear.inputValue(), '');
    await applicationPanel.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await applicationPanel.getByRole('combobox', { name: 'Stage', exact: true }).selectOption('offer');
    await applicationPanel.getByRole('combobox', { name: 'Sort by', exact: true }).selectOption('oldest');
    assert.equal(await applicationPanel.locator('.application-card h3').first().textContent(), 'Example engineer');
    const deleteApplication = page.getByRole('button', { name: 'Delete application: Example engineer at Example company', exact: true });
    const deletePrompt = page.getByRole('alertdialog', { name: 'Delete application "Example engineer at Example company"?' });
    assert.equal(await deleteApplication.count(), 0);
    await applicationActions.click();
    await deleteApplication.click();
    await deletePrompt.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await applicationActions.and(page.locator(':focus')).waitFor();
    assert.equal(applicationDeleteAttempts, 0);
    await applicationActions.click();
    await deleteApplication.click();
    await deletePrompt.getByRole('button', { name: 'Delete application', exact: true }).click();
    await page.getByRole('alert').getByText('Application could not be deleted.', { exact: true }).waitFor();
    await application.waitFor();
    await applicationActions.click();
    await deleteApplication.click();
    await deletePrompt.getByRole('button', { name: 'Delete application', exact: true }).click();
    await page.getByRole('status').getByText('Application deleted.', { exact: true }).waitFor();
    await application.waitFor({ state: 'detached' });
    assert.equal(applicationDeleteAttempts, 2);
    await page.getByRole('button', { name: 'Add application', exact: true }).click();
    const newApplication = page.getByRole('dialog', { name: 'Add application' });
    await newApplication.getByLabel('Company *').fill('New example company');
    await newApplication.getByLabel('Role *').fill('New example analyst');
    await newApplication.getByRole('button', { name: 'Save application' }).click();
    await applicationPanel.getByRole('heading', { name: 'New example analyst', exact: true }).waitFor();
    assert.equal(applicationWrites[2].application_date, '2026-12-21');

    const longTitle = 'LongEmploymentRecord'.repeat(7);
    const recordDate = '2026-12-27';
    const baseRecord = { id: 'long-record', created_at: recordDate, updated_at: recordDate };
    const longRecords = [
      ['goals', '/career-goals', { title: longTitle, status: 'active', priority: 'high', target_date: recordDate }, 'goal'],
      ['skills', '/skills', { name: longTitle, proficiency_level: 'advanced', resources: [] }, 'skill'],
      ['milestones', '/career-milestones', { title: longTitle, milestone_type: 'promotion', achieved_date: recordDate }, 'milestone'],
      ['applications', '/applications', { role: longTitle, company: 'Example company', application_date: recordDate, stage: 'applied' }, 'application'],
      ['resumes', '/resume-versions', { version_name: longTitle, last_updated: recordDate }, 'resume'],
      ['interviews', '/interview-prep', { role: longTitle, company: 'Example company', interview_date: `${recordDate}T12:00:00Z`, outcome: 'pending' }, 'interview'],
      ['roles', '/roles', { title: longTitle, role_type: 'current', company: 'Example company', start_date: `${recordDate}T00:00:00.000Z`,
        end_date: '2027-01-03T00:00:00.000Z', status: 'Contracting', requirements: ['Databases, including PostgreSQL'],
        salary_range: '$90k - $110k' }, 'role'],
      ['feedback', '/feedback-notes', { source: longTitle, received_date: `${recordDate}T00:00:00.000Z`, feedback_type: 'improvement',
        content: 'Share the rollback plan with support.', action_items: ['Document rollback, alerts, and owners'], tags: ['Delivery'] }, 'feedback'],
      ['impact', '/impact-notes', { title: longTitle, date_achieved: `${recordDate}T00:00:00.000Z`, impact_type: 'project',
        description: 'Profiled the deploy pipeline.', metrics: 'Reduced build time by 40%', skills_demonstrated: ['DevOps, including CI/CD'],
        tags: ['Platform'] }, 'impact'],
    ];
    employmentRecords = Object.fromEntries(longRecords.map(([, path, values]) => [path, [{ ...baseRecord, ...values }]]));
    employmentRecords['/feedback-notes'].push({ ...baseRecord, id: 'strength', source: 'Platform teammate', feedback_type: 'strength',
      received_date: '2026-11-30', content: 'Clear handoff.' });
    employmentRecords['/impact-notes'].push({ ...baseRecord, id: 'legacy-impact', title: 'Published the handoff guide',
      date_achieved: '2025-11-30', impact_type: 'achievement', description: 'Made rollout steps easier to find.' });
    await page.setViewportSize({ width: 390, height: 568 });
    await open('employment');
    const queue = page.getByRole('region', { name: 'Action queue' });
    const interview = queue.getByRole('link', { name: 'Open interview prep' });
    await page.getByText('Time not set', { exact: false }).waitFor();
    await interview.click();
    const workspace = page.getByRole('dialog', { name: new RegExp(longTitle) });
    await workspace.getByRole('heading', { name: 'Prep notes' }).waitFor();
    await workspace.getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('#career-interview-title-long-record').and(page.locator(':focus')).waitFor();
    employmentRecords['/interview-prep'][0].follow_up_at = '2026-12-20T14:00:00.000Z';
    employmentRecords['/interview-prep'][0].follow_up_time_zone = 'America/New_York';
    await open('employment?year=2027');
    await queue.getByRole('heading', { name: 'Overdue follow-up', exact: true }).waitFor();
    assert.deepEqual(await queue.getByRole('heading', { level: 3 }).allTextContents(), ['Overdue follow-up', 'Next interview']);
    await page.getByText(/9:00 AM \(America\/New_York\)/).waitFor();
    await queue.getByRole('link', { name: 'Open follow-up' }).click();
    await workspace.getByRole('heading', { name: 'Debrief', exact: true }).waitFor();
    await open('employment?year=2027');
    await page.setViewportSize({ width: 320, height: 568 });
    const queueActions = async kind => {
      await queue.getByRole('button', { name: `Actions for ${kind}: ${longTitle} at Example company`, exact: true }).click();
      return page.getByRole('dialog', { name: `Actions for ${kind}: ${longTitle} at Example company`, exact: true });
    };
    await (await queueActions('follow-up')).getByRole('button', { name: 'Reschedule follow-up' }).click();
    const reschedule = page.getByRole('dialog', { name: 'Reschedule follow-up' });
    await reschedule.getByLabel('New follow-up date and time').fill('2027-01-02T11:00');
    await reschedule.getByRole('button', { name: 'Save new time' }).click();
    await page.getByText(/11:00 AM \(America\/New_York\)/).waitFor();
    assert.deepEqual(await queue.getByRole('heading', { level: 3 }).allTextContents(), ['Next interview', 'Next follow-up']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await (await queueActions('follow-up')).getByRole('button', { name: 'Mark follow-up complete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mark complete' }).click();
    await page.getByText('Follow-up completed.', { exact: true }).waitFor();
    assert.deepEqual(await queue.getByRole('heading', { level: 3 }).allTextContents(), ['Next interview']);
    await page.setViewportSize({ width: 390, height: 568 });
    await (await queueActions('interview')).getByRole('button', { name: 'Reschedule interview' }).click();
    const overviewInterviewEdit = page.getByRole('dialog', { name: 'Edit interview' });
    await overviewInterviewEdit.waitFor();
    assert.equal(await overviewInterviewEdit.getByLabel('Interview date').inputValue(), recordDate);
    await overviewInterviewEdit.getByRole('button', { name: 'Cancel' }).click();
    for (const [view, , , kind] of longRecords) {
      await open(`employment?view=${view}`);
      const card = page.locator(`.${kind}-card`).filter({ hasText: longTitle });
      const cardHeader = card.locator(`.${kind}-header`);
      const title = cardHeader.getByRole('heading', { name: new RegExp(longTitle) });
      const actions = card.getByRole('button', { name: new RegExp(view === 'impact' ? `^Open impact note: ${longTitle}$` : `^Actions for .*${longTitle}`) });
      await title.waitFor();
      await actions.waitFor();
      const header = await cardHeader.boundingBox();
      const [text, controls] = await Promise.all([title.boundingBox(), actions.boundingBox()]);
      assert.ok(header && text && controls && controls.x + controls.width <= 391
        && (controls.x >= text.x + text.width - 1 || controls.y >= text.y + text.height - 1),
      `${view}: the long title must not overlap its actions`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view} must not overflow`);
      if (view === 'roles') {
        const library = page.getByRole('region', { name: 'Role library' });
        assert.equal(await card.getByText('$90k - $110k', { exact: false }).isVisible(), false);
        await card.getByText('Role details').click();
        await card.getByText('$90k - $110k', { exact: false }).waitFor({ state: 'visible' });
        await library.getByRole('button', { name: 'Grid', exact: true }).click();
        await page.reload();
        await library.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
        await library.getByRole('button', { name: 'List', exact: true }).click();
        await library.getByLabel('Search roles').fill('PostgreSQL');
        await card.waitFor();
        await library.getByLabel('Search roles').fill('not a matching skill');
        await card.waitFor({ state: 'detached' });
        await library.getByRole('button', { name: 'Clear filters' }).click();
        await actions.click();
        const editAction = page.getByRole('dialog', { name: `Actions for ${longTitle}` }).getByRole('button', { name: 'Edit role', exact: true });
        await editAction.click();
        const editor = page.getByRole('dialog', { name: 'Edit role', exact: true });
        assert.equal(await editor.getByRole('textbox', { name: 'Title *', exact: true }).inputValue(), longTitle);
        assert.equal(await editor.getByRole('textbox', { name: 'Salary', exact: true }).inputValue(), '$90k - $110k');
        const startDate = editor.getByLabel('Start date', { exact: true });
        const endDate = editor.getByLabel('End date', { exact: true });
        assert.equal(await startDate.inputValue(), recordDate);
        assert.equal(await endDate.inputValue(), '2027-01-03');
        const status = editor.getByRole('combobox', { name: 'Status', exact: true });
        assert.equal(await status.inputValue(), 'Contracting');
        await status.selectOption({ label: 'Employed' });
        await status.selectOption({ label: 'Not started' });
        await editor.getByLabel('Role type').selectOption('next');
        assert.equal(await editor.getByRole('textbox', { name: 'Status', exact: true }).inputValue(), 'not started');
        await endDate.fill('2026-01-01');
        const save = editor.getByRole('button', { name: 'Save role', exact: true });
        await save.click();
        await editor.getByText('End date must be on or after the start date.').waitFor();
        await endDate.fill('');
        await startDate.fill('2026-12-28');
        await save.click();
        await startDate.waitFor({ state: 'detached' });
        assert.deepEqual(roleWrites.at(-1), { role_type: 'next', status: 'not started', start_date: '2026-12-28', end_date: null });
        await actions.click();
        await editAction.click();
        assert.equal(await startDate.inputValue(), '2026-12-28');
        assert.equal(await endDate.inputValue(), '');
        await editor.getByRole('button', { name: 'Cancel' }).click();
        await library.getByRole('button', { name: 'Next 1', exact: true }).click();
        await library.getByLabel('Status').selectOption({ label: 'Not started' });
        await card.waitFor();
        await page.getByRole('button', { name: 'Add role', exact: true }).click();
        const create = page.getByRole('dialog', { name: 'Add role', exact: true });
        await create.getByLabel('Title *').fill('Platform lead');
        await create.getByLabel('Role type').selectOption('dream');
        await create.getByRole('button', { name: 'Save role' }).click();
        const createdTitle = library.getByRole('heading', { name: 'Platform lead', exact: true });
        await createdTitle.and(page.locator(':focus')).waitFor();
        await library.getByRole('button', { name: 'Actions for Platform lead' }).click();
        await page.getByRole('dialog', { name: 'Actions for Platform lead' }).getByRole('button', { name: 'Delete role' }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: 'Delete role' }).click();
        await createdTitle.waitFor({ state: 'detached' });
      }
      if (view === 'impact') {
        const library = page.getByRole('region', { name: 'Impact library' });
        const spotlight = page.getByRole('region', { name: 'Latest measured result' });
        await spotlight.getByText('Reduced build time by 40%').waitFor();
        await library.getByRole('button', { name: 'With metrics (1)', exact: true }).click();
        assert.equal(await library.getByRole('heading', { name: 'Published the handoff guide' }).count(), 0);
        await library.getByRole('button', { name: 'Clear filters' }).click();
        await library.getByLabel('Year', { exact: true }).selectOption('2025');
        await library.getByRole('heading', { name: 'Published the handoff guide' }).waitFor();
        assert.equal(await spotlight.count(), 0);
        await library.getByLabel('Year', { exact: true }).selectOption('');
        await library.getByRole('button', { name: 'Grid', exact: true }).click();
        await page.reload();
        await library.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
        await library.getByLabel('Type', { exact: true }).selectOption('project');
        await library.getByLabel('Skill', { exact: true }).selectOption('DevOps, including CI/CD');
        await library.getByRole('searchbox').fill('40%');
        await actions.click();
        const detail = page.getByRole('dialog', { name: longTitle, exact: true });
        await detail.getByRole('button', { name: 'Draft a resume bullet' }).click();
        const bullet = detail.getByLabel('Resume bullet draft');
        assert.equal(await bullet.inputValue(), `- ${longTitle} — Reduced build time by 40%`);
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: async value => { window.fixtureCopiedImpact = value; },
          } });
        });
        await bullet.fill('- Reduced median CI builds by 40%.');
        await detail.getByRole('button', { name: 'Copy bullet' }).click();
        await detail.getByText('Copied resume bullet.').waitFor();
        assert.equal(await page.evaluate(() => window.fixtureCopiedImpact), '- Reduced median CI builds by 40%.');
        assert.deepEqual(impactWrites, []);
        await detail.getByRole('button', { name: 'Edit note' }).click();
        const edit = page.getByRole('dialog', { name: 'Edit impact note' });
        assert.equal(await edit.getByLabel('Date achieved').inputValue(), recordDate);
        await edit.getByLabel('Measured result').fill('Reduced build time by 42%.');
        await edit.getByRole('button', { name: 'Save impact note' }).click();
        await library.getByText('Impact note updated. This note is outside the current filters.').waitFor();
        assert.deepEqual(impactWrites[0], { metrics: 'Reduced build time by 42%.' });
        await spotlight.getByText('Reduced build time by 42%.').waitFor();
        await page.getByRole('button', { name: 'Add impact note' }).click();
        const create = page.getByRole('dialog', { name: 'Add impact note' });
        await create.getByLabel('Title *').fill('Updated the on-call guide');
        await create.getByLabel('What you did *').fill('Wrote a handoff checklist.');
        await create.getByLabel('Counts toward goal').selectOption('long-record');
        await create.getByRole('button', { name: 'Save impact note' }).click();
        await library.getByRole('heading', { name: 'Updated the on-call guide' }).and(page.locator(':focus')).waitFor();
        const added = library.getByRole('button', { name: 'Open impact note: Updated the on-call guide' });
        await added.click();
        const addedDetails = page.getByRole('dialog', { name: 'Updated the on-call guide' });
        assert.equal(await addedDetails.getByRole('heading', { name: 'Measured result' }).count(), 0);
        assert.equal(impactWrites.at(-1).career_goal_id, 'long-record', 'Impact notes can count toward a career goal');
        await addedDetails.locator('.career-goal-link-chip', { hasText: longTitle }).waitFor();
        await addedDetails.getByRole('button', { name: 'Delete note' }).click();
        const confirm = page.getByRole('alertdialog', { name: 'Delete impact note?' });
        await confirm.getByRole('button', { name: 'Cancel' }).click();
        await addedDetails.getByRole('button', { name: 'Delete note' }).click();
        await confirm.getByRole('button', { name: 'Delete note' }).click();
        await added.waitFor({ state: 'detached' });
      }
      if (view === 'feedback') {
        const library = page.getByRole('region', { name: 'Feedback library' });
        await page.getByRole('button', { name: /With action items/ }).click();
        assert.equal(await library.getByRole('heading', { name: 'Platform teammate' }).count(), 0);
        await library.getByRole('button', { name: 'Clear filters' }).click();
        await library.getByRole('button', { name: 'Grid', exact: true }).click();
        await page.reload();
        await library.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
        await library.getByLabel('Type', { exact: true }).selectOption('improvement');
        await library.getByLabel('Tag', { exact: true }).selectOption('Delivery');
        await library.getByRole('searchbox').fill('rollback, alerts');
        await card.getByText('Read feedback', { exact: true }).click();
        await card.getByText('Document rollback, alerts, and owners', { exact: true }).waitFor();
        await actions.click();
        const menu = page.getByRole('dialog', { name: `Actions for ${longTitle}`, exact: true });
        await menu.getByRole('button', { name: 'Edit feedback' }).click();
        const edit = page.getByRole('dialog', { name: 'Edit feedback' });
        const source = edit.getByLabel('Source *');
        await source.and(page.locator(':focus')).waitFor();
        assert.equal(await edit.getByLabel('Received date').inputValue(), recordDate);
        const content = edit.getByLabel('Feedback *');
        await content.click();
        await content.fill('Include a support escalation contact.');
        assert.equal(await content.inputValue(), 'Include a support escalation contact.');
        assert.equal(await source.inputValue(), longTitle);
        await edit.getByRole('button', { name: 'Save feedback' }).click();
        await library.getByText('Feedback updated.', { exact: true }).waitFor();
        assert.deepEqual(feedbackWrites[0], { content: 'Include a support escalation contact.' });
        await title.and(page.locator(':focus')).waitFor();
        await actions.click();
        await menu.getByRole('button', { name: 'Edit feedback' }).click();
        await source.and(page.locator(':focus')).waitFor();
        const actionItems = edit.getByLabel('Action items, one per line');
        assert.equal(await actionItems.inputValue(), 'Document rollback, alerts, and owners');
        await actionItems.click();
        await actionItems.fill('');
        assert.equal(await actionItems.inputValue(), '');
        const cleared = page.waitForResponse(response => response.url().endsWith('/feedback-notes/long-record')
          && response.request().method() === 'PUT');
        await edit.getByRole('button', { name: 'Save feedback' }).click();
        assert.ok((await cleared).ok());
        assert.deepEqual(feedbackWrites[1], { action_items: [] });
        await library.getByText('Feedback updated. This note is outside the current filters.').waitFor();
        await title.waitFor({ state: 'detached' });
        await page.getByRole('button', { name: 'Add feedback', exact: true }).click();
        const create = page.getByRole('dialog', { name: 'Add feedback' });
        await create.getByLabel('Source *').fill('Mentor');
        await create.getByLabel('Feedback *').fill('Write up the release.');
        await create.getByLabel('Action items, one per line').fill('Outline the release, including risks.\nShare the draft.');
        await create.getByRole('button', { name: 'Save feedback' }).click();
        const createdTitle = library.getByRole('heading', { name: 'Mentor', exact: true });
        await createdTitle.and(page.locator(':focus')).waitFor();
        assert.deepEqual(employmentRecords['/feedback-notes'].at(-1).action_items, ['Outline the release, including risks.', 'Share the draft.']);
        await library.getByRole('button', { name: 'Actions for Mentor' }).click();
        await page.getByRole('dialog', { name: 'Actions for Mentor' }).getByRole('button', { name: 'Delete feedback' }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: 'Delete feedback' }).click();
        await createdTitle.waitFor({ state: 'detached' });
      }
    }
    employmentRecords['/interview-prep'] = [
      { ...baseRecord, id: 'screen', company: 'Northstar Labs', role: 'Backend Engineer', interview_date: '2026-12-18',
        interview_type: 'video', outcome: 'passed', feedback: 'Explain trade-offs first.',
        follow_up_at: '2026-12-20T13:00:00.000Z', follow_up_time_zone: 'UTC', follow_up_actions: ['Send a thank-you'] },
      { ...baseRecord, id: 'technical', company: 'Cedarline Systems', role: 'Platform Engineer', interview_date: '2026-12-22',
        interview_type: 'technical', outcome: 'pending', preparation_notes: 'Review rollout gates.',
        questions_prepared: ['How do you roll back safely?'], answers_prepared: ['Use the canary error rate.'] },
    ];
    await open('employment?view=interviews');
    const interviewPriorities = page.getByRole('region', { name: 'Up next' });
    const interviewLibrary = page.getByRole('region', { name: 'Interview library' });
    await interviewPriorities.getByText('Overdue', { exact: true }).waitFor();
    await interviewPriorities.getByRole('button', { name: 'Open prep' }).click();
    const practice = page.getByRole('dialog', { name: 'Cedarline Systems · Platform Engineer' });
    await practice.getByRole('button', { name: 'Practice Q&A' }).click();
    assert.equal(await practice.getByText('Use the canary error rate.').isVisible(), false);
    await practice.getByText('How do you roll back safely?').click();
    await practice.getByText('Use the canary error rate.').waitFor();
    await practice.getByRole('button', { name: 'Close', exact: true }).click();
    await interviewPriorities.getByRole('button', { name: 'Open prep' }).and(page.locator(':focus')).waitFor();
    await interviewPriorities.getByRole('button', { name: 'Open follow-up' }).click();
    const debrief = page.getByRole('dialog', { name: 'Northstar Labs · Backend Engineer' });
    await debrief.getByText('Explain trade-offs first.').waitFor();
    await debrief.getByRole('button', { name: 'Edit debrief or follow-up' }).click();
    const editFollowUp = page.getByRole('dialog', { name: 'Edit interview' });
    assert.equal(await editFollowUp.getByLabel('Follow-up date and time').inputValue(), '2026-12-20T13:00');
    await editFollowUp.getByLabel('Follow-up date and time').fill('2026-12-23T09:00');
    await editFollowUp.getByRole('button', { name: 'Save interview' }).click();
    await debrief.getByText(/9:00 AM \(UTC\)/).waitFor();
    assert.deepEqual(interviewWrites.at(-1), { follow_up_local: '2026-12-23T09:00', follow_up_time_zone: 'UTC' });
    await debrief.getByText('Previous follow-up times').click();
    await debrief.getByText(/1:00 PM \(UTC\).*Replaced/).waitFor();
    await debrief.getByRole('button', { name: 'Mark follow-up complete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Mark complete' }).click();
    await debrief.getByText('Follow-up completed.', { exact: true }).and(page.locator(':focus')).waitFor();
    await debrief.getByRole('button', { name: 'Close', exact: true }).click();
    await interviewPriorities.getByText('No open follow-ups.').waitFor();
    await interviewLibrary.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await interviewLibrary.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await interviewLibrary.getByRole('button', { name: /^History/ }).click();
    await interviewLibrary.getByRole('heading', { name: /Northstar Labs/ }).waitFor();
    assert.equal(await interviewLibrary.getByRole('heading', { name: /Cedarline Systems/ }).count(), 0);
    await interviewLibrary.getByRole('combobox', { name: 'Interview type' }).selectOption('technical');
    await interviewLibrary.getByText('No interviews match this view.').waitFor();
    await page.getByRole('button', { name: 'Add interview', exact: true }).click();
    const addInterview = page.getByRole('dialog', { name: 'Add interview' });
    await addInterview.getByLabel('Company').fill('Waypoint Cloud');
    await addInterview.getByLabel('Role').fill('Infrastructure Engineer');
    await addInterview.getByLabel('Questions, one per line').fill('First question?\nSecond question?');
    await addInterview.getByLabel('Answers, on matching lines').fill('\nAnswer for the second question.');
    await addInterview.getByRole('button', { name: 'Save interview' }).click();
    await interviewLibrary.getByRole('heading', { name: /Waypoint Cloud/ }).waitFor();
    assert.deepEqual(interviewWrites.at(-1).answers_prepared, ['', 'Answer for the second question.']);
    await interviewLibrary.getByRole('button', { name: /Open workspace for Infrastructure Engineer at Waypoint Cloud/ }).click();
    const newWorkspace = page.getByRole('dialog', { name: 'Waypoint Cloud · Infrastructure Engineer' });
    await newWorkspace.getByRole('button', { name: 'Practice Q&A' }).click();
    await newWorkspace.getByText('First question?').click();
    await newWorkspace.getByText('No answer drafted yet.').waitFor();
    await newWorkspace.getByText('Second question?').click();
    await newWorkspace.getByText('Answer for the second question.').waitFor();
    await newWorkspace.getByRole('button', { name: 'Close', exact: true }).click();
    const newActions = interviewLibrary.getByRole('button', { name: 'Actions for Infrastructure Engineer at Waypoint Cloud' });
    await newActions.click();
    await page.getByRole('button', { name: 'Edit interview', exact: true }).click();
    const clearPractice = page.getByRole('dialog', { name: 'Edit interview' });
    await clearPractice.getByLabel('Answers, on matching lines').clear();
    await clearPractice.getByRole('button', { name: 'Save interview' }).click();
    await clearPractice.waitFor({ state: 'detached' });
    assert.deepEqual(interviewWrites.at(-1), { answers_prepared: [] });
    await newActions.click();
    await page.getByRole('button', { name: 'Delete interview', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete interview', exact: true }).click();
    await interviewLibrary.getByText('Interview deleted.', { exact: true }).waitFor();
    assert.equal(await interviewLibrary.getByRole('heading', { name: /Waypoint Cloud/ }).count(), 0);
    employmentRecords['/resume-versions'] = [
      { ...baseRecord, id: 'old-resume', version_name: 'Backend archive', last_updated: '2025-11-06', is_current: true },
    ];
    await open('employment?view=resumes&year=2026&record=old-resume');
    const resumes = page.getByRole('region', { name: 'Your resume library' });
    await resumes.getByRole('heading', { name: 'Backend archive' }).and(page.locator(':focus')).waitFor();
    await resumes.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await resumes.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    await page.getByRole('button', { name: 'Add resume version' }).click();
    const resumeEditor = page.getByRole('dialog', { name: 'Add resume version' });
    await resumeEditor.getByLabel('Version name').fill('Platform application');
    await resumeEditor.getByLabel('Last updated').fill('2026-09-10');
    await resumeEditor.getByLabel('Private notes').fill('Private library note, never exported.');
    await resumeEditor.getByLabel('Full name').fill('Alex Morgan');
    await resumeEditor.getByLabel('Professional summary').fill('Platform engineer who improves delivery and reliability.');
    await resumeEditor.getByLabel('Experience (newest first)').fill('Senior Engineer | Cedarline\n- Cut deployment time by 35%.');
    await resumeEditor.getByText('Fits on one US Letter page', { exact: false }).waitFor();
    await resumeEditor.getByRole('button', { name: 'Save version' }).click();
    const resumeCard = resumes.locator('.resume-card').filter({ hasText: 'Platform application' });
    await resumeCard.getByRole('button', { name: 'Preview application PDF' }).click();
    const resumePreview = page.getByRole('dialog', { name: 'Application PDF preview' });
    const downloadEvent = page.waitForEvent('download');
    await resumePreview.getByRole('button', { name: 'Download PDF' }).click();
    const downloaded = await downloadEvent;
    assert.equal(downloaded.suggestedFilename(), 'Alex-Morgan-Resume.pdf');
    const pdf = (await readFile(await downloaded.path())).toString('latin1');
    assert.equal((pdf.match(/\/Type\s+\/Page\b/g) ?? []).length, 1);
    const stream = inflateSync(Buffer.from(pdf.match(/stream\r?\n([\s\S]*?)\r?\nendstream/)[1], 'latin1')).toString('latin1');
    for (const text of ['Alex Morgan', 'Platform engineer who improves delivery and reliability.', 'Cut deployment time by 35%.']) {
      assert.ok(stream.includes(`(${text}) Tj`), `${text} is selectable PDF text`);
    }
    assert.ok(stream.includes('(\x95) Tj'), 'A hyphen-prefixed achievement exports as a bullet');
    assert.doesNotMatch(stream, /Private library note|Platform application/);
    await resumePreview.getByRole('button', { name: 'Close', exact: true }).click();
    const resumeActions = resumeCard.getByRole('button', { name: 'Actions for Platform application' });
    await resumeActions.click();
    await page.getByRole('button', { name: 'Set as current', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Set as current', exact: true }).click();
    await resumeCard.getByText('Current', { exact: true }).waitFor();
    assert.deepEqual(resumeWrites.at(-1), { is_current: true });
    await resumes.getByLabel('Search versions').fill('Backend');
    await resumes.getByRole('heading', { name: 'Backend archive' }).waitFor();
    assert.equal(await resumeCard.count(), 0);
    await resumes.getByLabel('Search versions').clear();
    await resumeActions.click();
    await page.getByRole('button', { name: 'Edit version', exact: true }).click();
    const editResume = page.getByRole('dialog', { name: 'Edit resume version' });
    assert.equal(await editResume.getByLabel('Last updated').inputValue(), '2026-09-10');
    assert.match(await editResume.getByLabel('Professional summary').inputValue(), /improves delivery/);
    await editResume.getByLabel('Experience (newest first)').fill('Senior Engineer | Cedarline\n' + '- Maintained critical production services.\n'.repeat(65));
    await editResume.getByText('This exceeds one page', { exact: false }).waitFor();
    await editResume.getByRole('button', { name: 'Cancel' }).click();
    await resumeActions.click();
    await page.getByRole('button', { name: 'Delete version', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete version', exact: true }).click();
    await resumes.getByText('Resume version deleted.', { exact: true }).waitFor();
    assert.equal(await resumeCard.count(), 0);
    employmentRecords['/career-milestones'] = [
      { ...baseRecord, id: 'report', title: 'Shipped the reporting dashboard', milestone_type: 'project_completion',
        achieved_date: '2026-02-01T00:00:00.000Z', description: 'Combined four reports', impact: 'Saved three hours a week',
        recognition: 'Operations review', skills_gained: ['Research, qualitative', 'Dashboard design'] },
      { ...baseRecord, id: 'award', title: 'Received the collaboration award', milestone_type: 'recognition', achieved_date: '2025-11-06' },
    ];
    await page.setViewportSize({ width: 1280, height: 900 });
    await open('employment?view=milestones&year=2025&record=report');
    const milestonePanel = page.getByRole('region', { name: 'Your milestones' });
    const milestoneTitle = milestonePanel.getByRole('heading', { name: 'Shipped the reporting dashboard', exact: true });
    const milestoneCard = milestonePanel.locator('.milestone-card').filter({
      has: page.getByRole('heading', { name: 'Shipped the reporting dashboard', exact: true }),
    });
    await milestoneTitle.and(page.locator(':focus')).waitFor();
    assert.equal(await historyYear.inputValue(), '');
    assert.deepEqual(await milestonePanel.locator('.career-milestone-year h3').allTextContents(), ['2026', '2025']);
    await milestonePanel.getByRole('combobox', { name: 'Sort by' }).selectOption('oldest');
    assert.deepEqual(await milestonePanel.locator('.career-milestone-year h3').allTextContents(), ['2025', '2026']);
    await milestonePanel.getByRole('button', { name: 'Grid', exact: true }).click();
    const [leftCard, rightCard] = await Promise.all([0, 1].map(index => milestonePanel.locator('.milestone-card').nth(index).boundingBox()));
    assert.ok(leftCard && rightCard && leftCard.y === rightCard.y && leftCard.x < rightCard.x);
    await page.setViewportSize({ width: 320, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 390, height: 844 });
    await open('employment?view=milestones');
    await milestonePanel.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await milestonePanel.getByRole('button', { name: 'List', exact: true }).click();
    assert.equal(await milestonePanel.locator('.career-milestone-year').count(), 0);
    await historyYear.selectOption('2025');
    await milestonePanel.getByRole('combobox', { name: 'Type', exact: true }).selectOption('project_completion');
    await milestonePanel.getByText('No milestones match these filters.').waitFor();
    await milestonePanel.getByRole('button', { name: 'Clear filters' }).click();
    await milestonePanel.getByRole('searchbox', { name: 'Search milestones' }).fill('qualitative');
    await milestoneCard.getByText('Milestone details', { exact: true }).click();
    await milestoneCard.getByText('Saved three hours a week', { exact: false }).waitFor();
    assert.deepEqual(await milestoneCard.getByRole('list', { name: 'Skills gained' }).getByRole('listitem').allTextContents(),
      ['Research, qualitative', 'Dashboard design']);
    const milestoneActions = milestoneCard.getByRole('button', { name: 'Actions for Shipped the reporting dashboard', exact: true });
    const milestoneMenu = page.getByRole('dialog', { name: 'Actions for Shipped the reporting dashboard' });
    await milestoneActions.click();
    await milestoneMenu.getByRole('button', { name: 'Edit milestone' }).click();
    const editMilestone = page.getByRole('dialog', { name: 'Edit milestone' });
    assert.equal(await editMilestone.getByLabel('Date achieved *').inputValue(), '2026-02-01');
    await editMilestone.getByLabel('Skills gained').fill('');
    await editMilestone.getByRole('button', { name: 'Save milestone' }).click();
    await milestonePanel.getByText('Milestone saved. The milestone is outside the current filters.').waitFor();
    assert.deepEqual(milestoneWrites[0], { skills_gained: [] });
    await milestonePanel.getByRole('button', { name: 'Clear filters' }).click();
    await milestoneActions.click();
    await milestoneMenu.getByRole('button', { name: 'Delete milestone' }).click();
    await page.keyboard.press('Escape');
    await milestoneActions.and(page.locator(':focus')).waitFor();
    await milestoneActions.click();
    await milestoneMenu.getByRole('button', { name: 'Delete milestone' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete milestone' }).click();
    await milestoneTitle.waitFor({ state: 'detached' });
    assert.equal(milestoneWrites[1], 'delete');
    await page.getByRole('button', { name: 'Add milestone', exact: true }).click();
    const newMilestone = page.getByRole('dialog', { name: 'Add milestone' });
    await newMilestone.getByLabel('Milestone title *').fill('Completed the portfolio');
    await newMilestone.getByLabel('Skills gained').fill('Research, qualitative\nWriting');
    await newMilestone.getByRole('button', { name: 'Save milestone' }).click();
    await milestonePanel.getByRole('heading', { name: 'Completed the portfolio' }).waitFor();
    assert.deepEqual(milestoneWrites[2].skills_gained, ['Research, qualitative', 'Writing']);

    employmentRecords['/skills'] = [
      { ...baseRecord, id: 'design', name: 'System design', category: 'Engineering', proficiency_level: 'intermediate',
        target_level: 'expert', notes: 'Practice trade-offs', resources: ['Guide, first edition', 'https://example.com/guide', 'javascript:void(0)'] },
      { ...baseRecord, id: 'writing', name: 'Writing', category: 'Communication', proficiency_level: 'advanced', target_level: 'intermediate' },
    ];
    await open('employment?view=skills&record=design');
    const roadmap = page.getByRole('region', { name: 'Your skills' });
    const designSkill = roadmap.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'System design', exact: true }) });
    const designTitle = designSkill.getByRole('heading', { name: 'System design' });
    await designTitle.and(page.locator(':focus')).waitFor();
    assert.equal(await designTitle.count(), 1);
    await designSkill.getByText('2 levels to target', { exact: true }).waitFor();
    const searchSkills = roadmap.getByLabel('Search skills');
    const category = roadmap.getByLabel('Category', { exact: true });
    await category.selectOption({ label: 'Engineering' });
    await roadmap.getByRole('button', { name: 'Target met (0)', exact: true }).waitFor();
    await searchSkills.fill('first edition');
    await roadmap.getByRole('button', { name: 'Needs development (1)', exact: true }).click();
    await designSkill.getByText('Notes and resources (3)', { exact: true }).click();
    await designSkill.getByText('Practice trade-offs', { exact: true }).waitFor();
    assert.equal(await designSkill.getByRole('link').count(), 1);
    assert.equal(await designSkill.getByRole('link').getAttribute('href'), 'https://example.com/guide');
    await roadmap.getByRole('button', { name: 'Grid', exact: true }).click();
    await open('employment?view=skills');
    await roadmap.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    const skillActions = designSkill.getByRole('button', { name: 'Actions for System design', exact: true });
    const skillMenu = page.getByRole('dialog', { name: 'Actions for System design' });
    await skillActions.click();
    await skillMenu.getByRole('button', { name: 'Update proficiency' }).click();
    const quickSkill = page.getByRole('dialog', { name: 'Update proficiency: System design' });
    await quickSkill.getByLabel('Current proficiency').selectOption('expert');
    await quickSkill.getByRole('button', { name: 'Save proficiency' }).click();
    await designSkill.getByText('Target met', { exact: true }).waitFor();
    assert.deepEqual(skillWrites[0], { proficiency_level: 'expert' });
    await skillActions.and(page.locator(':focus')).waitFor();
    await skillActions.click();
    await skillMenu.getByRole('button', { name: 'Edit skill' }).click();
    const editSkill = page.getByRole('dialog', { name: 'Edit skill' });
    await editSkill.getByLabel('Target level').selectOption('');
    await editSkill.getByRole('button', { name: 'Save skill' }).click();
    await designSkill.getByText('No target', { exact: true }).waitFor();
    assert.deepEqual(skillWrites[1], { target_level: null });
    await skillActions.click();
    await skillMenu.getByRole('button', { name: 'Delete skill' }).click();
    const deleteSkill = page.getByRole('alertdialog');
    await deleteSkill.getByRole('button', { name: 'Cancel' }).click();
    await skillActions.and(page.locator(':focus')).waitFor();
    assert.equal(skillWrites.length, 2);
    await roadmap.getByRole('button', { name: 'Add skill', exact: true }).click();
    const addSkill = page.getByRole('dialog', { name: 'Add skill' });
    await addSkill.getByLabel('Skill name *').fill('Learning maps');
    await addSkill.getByLabel('Resources').fill('Guide, revised\nhttps://example.com/map');
    await addSkill.getByRole('button', { name: 'Save skill' }).click();
    await roadmap.getByRole('heading', { name: 'Learning maps', exact: true }).waitFor();
    assert.ok(!Object.hasOwn(skillWrites[2], 'target_level'));
    assert.deepEqual(skillWrites[2].resources, ['Guide, revised', 'https://example.com/map']);
    await skillActions.click();
    await skillMenu.getByRole('button', { name: 'Delete skill' }).click();
    await deleteSkill.getByRole('button', { name: 'Delete skill' }).click();
    await designTitle.waitFor({ state: 'detached' });
    assert.equal(skillWrites[3], 'delete');

    employmentRecords['/career-goals'] = [
      { ...baseRecord, id: 'portfolio', title: 'Portfolio case study', description: 'Document reporting wins',
        category: 'Portfolio', priority: 'medium', status: 'active', target_date: '2020-12-22' },
      { ...baseRecord, id: 'promotion', title: 'Prepare promotion packet', category: 'Career growth',
        priority: 'high', status: 'active' },
      { ...baseRecord, id: 'certificate', title: 'Earn certificate', priority: 'low', status: 'completed', target_date: '2020-12-18' },
    ];
    await open('employment?view=goals&record=portfolio');
    const careerGoals = page.getByRole('region', { name: 'Your goals' });
    const statusFilters = careerGoals.getByRole('group', { name: 'Goal status' });
    const layouts = careerGoals.getByRole('group', { name: 'Goal layout' });
    const portfolio = careerGoals.getByRole('listitem').filter({ hasText: 'Portfolio case study' });
    await portfolio.getByRole('heading').and(page.locator(':focus')).waitFor();
    await portfolio.getByText('Overdue', { exact: true }).waitFor();
    assert.equal(await careerGoals.getByText('Overdue', { exact: true }).count(), 1);
    await statusFilters.getByRole('button', { name: 'Active (2)', exact: true }).click();
    assert.equal(await careerGoals.getByRole('listitem').count(), 2);
    await careerGoals.getByLabel('Sort by').selectOption('priority');
    await careerGoals.getByRole('listitem').first().getByRole('heading', { name: 'Prepare promotion packet' }).waitFor();
    const action = portfolio.getByRole('button', { name: 'Actions for Portfolio case study' });
    const panel = page.getByRole('dialog', { name: 'Actions for Portfolio case study' });
    await action.press('Enter');
    await panel.getByRole('button', { name: 'Mark complete' }).click();
    await statusFilters.getByRole('button', { name: 'Completed (2)', exact: true }).click();
    assert.deepEqual(careerGoalPatches[0], { status: 'completed' });
    await action.click();
    await panel.getByRole('button', { name: 'Reopen goal' }).click();
    await statusFilters.getByRole('button', { name: 'Active (2)', exact: true }).click();
    assert.deepEqual(careerGoalPatches[1], { status: 'active' });
    await action.click();
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    const goalEditor = page.getByRole('dialog', { name: 'Edit career goal' });
    await goalEditor.getByLabel('Title *').and(page.locator(':focus')).waitFor();
    await goalEditor.getByLabel('Target date').fill('');
    await goalEditor.getByRole('button', { name: 'Save goal' }).click();
    await portfolio.getByText('No target date', { exact: true }).waitFor();
    await action.and(page.locator(':focus')).waitFor();
    assert.deepEqual(careerGoalPatches[2], { target_date: null });
    await careerGoals.getByRole('searchbox').fill('reporting');
    assert.equal(await careerGoals.getByRole('listitem').count(), 1);
    await action.click();
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    const removeGoal = page.getByRole('alertdialog', { name: /Delete “Portfolio case study”/ });
    await removeGoal.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await action.and(page.locator(':focus')).waitFor();
    await action.click();
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    await removeGoal.getByRole('button', { name: 'Delete goal' }).click();
    await careerGoals.getByText('No goals match these filters.').waitFor();
    await careerGoals.getByRole('button', { name: 'Add goal', exact: true }).click();
    await page.getByRole('dialog', { name: 'New career goal' }).getByLabel('Title *').fill('Review new portfolio');
    await page.getByRole('button', { name: 'Save goal', exact: true }).click();
    await careerGoals.getByRole('button', { name: 'Actions for Review new portfolio' }).and(page.locator(':focus')).waitFor();
    await statusFilters.getByRole('button', { name: 'All (3)', exact: true }).click();
    await careerGoals.getByLabel('Sort by').selectOption('recent');
    await careerGoals.getByRole('listitem').first().getByRole('heading', { name: 'Review new portfolio' }).waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['List', 'Grid']) {
        await layouts.getByRole('button', { name: mode, exact: true }).click();
        const [first, second] = await careerGoals.getByRole('listitem').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
        assert.equal(first === second, mode === 'Grid' && width === 1280);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    await open('employment?view=goals');
    await layouts.getByRole('button', { name: 'Grid', pressed: true }).waitFor();

    employmentRecords = {
      '/promotion': { plan: { current_level: '59', target_level: '60', target_date: null, evidence_since: null, notes: '' },
        competencies: ['Technical skills', 'Scope and impact', 'Collaboration'].map((name, index) =>
          ({ id: `competency-${index}`, name, rating: index ? 'developing' : 'meeting', evidence: index === 1 ? 'Led migration\nMentored peers' : '',
            next_step: '' })) },
      '/promotion/compensation': [{ id: 'cycle-future', cycle: 'FY27 review', effective_date: '2027-04-01', currency: 'USD', level: '62',
        base_salary: null, merit_increase_percent: null, cash_reward: null, stock_reward: null, reward_rating: '', notes: '',
        stock_first_vest_months: 6, stock_vest_every_months: 6, stock_vest_count: 8 },
      ...['2026 annual', '2025 annual'].map((cycle, index) => ({ id: `cycle-${index}`, cycle,
        effective_date: `${2026 - index}-04-01`, currency: 'USD', level: '59', base_salary: '150000.00', merit_increase_percent: '4.00',
        cash_reward: '10000.00', stock_reward: '20000.00', reward_rating: 'Exceeds', notes: '',
        stock_first_vest_months: 6, stock_vest_every_months: 6, stock_vest_count: 8 }))],
      '/promotion/stock-grants': [{ id: 'grant-sign-on', grant_type: 'sign_on', granted_on: '2026-03-01', currency: 'USD', amount: '40000.00',
        first_vest_months: 6, vest_every_months: 12, vest_count: 4, notes: '' }],
      '/promotion/bonuses': [
        { id: 'bonus-spot', bonus_type: 'spot', received_on: '2026-05-01', currency: 'USD', amount: '5000.00', notes: 'Launch' },
        { id: 'bonus-eur', bonus_type: 'referral', received_on: '2026-05-02', currency: 'EUR', amount: '900.00', notes: '' },
        { id: 'bonus-sign-on', bonus_type: 'sign_on', received_on: '2026-03-15', currency: 'USD', amount: '2000.00', notes: '' },
        { id: 'bonus-old', bonus_type: 'retention', received_on: '2025-12-21', currency: 'USD', amount: '3000.00', notes: '' },
      ],
    };
    await open('employment?view=promotion');
    const promotionLayouts = page.getByRole('group', { name: 'Promotion layout' });
    const competencyTops = () => page.locator('.promotion-competency-list > li').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().top));
    await promotionLayouts.getByRole('button', { name: 'List', pressed: true }).waitFor();
    await page.getByRole('table').getByRole('rowheader', { name: '2025 annual' }).waitFor();
    assert.match(await page.getByLabel('Promotion readiness').innerText(), /59[\s\S]*60[\s\S]*1 of 3 competencies at level/);
    await page.getByLabel('Promotion readiness').getByRole('progressbar').waitFor();
    const competencyList = page.getByRole('list', { name: 'Competencies' });
    assert.equal(await competencyList.getByRole('listitem').count(), 3);
    assert.equal(await page.locator('.promotion-competency-list form').count(), 0, 'Competencies are read-only until edited');
    await competencyList.getByText('2 pieces of evidence', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Actions for Scope and impact' }).click();
    await page.getByRole('button', { name: 'Edit competency', exact: true }).click();
    const competencyForm = page.getByRole('form', { name: 'Edit Scope and impact' });
    assert.equal(await competencyForm.getByLabel('Competency').inputValue(), 'Scope and impact');
    await competencyForm.getByRole('button', { name: 'Cancel' }).click();
    await competencyForm.waitFor({ state: 'detached' });
    await page.locator('#promotion-competency-actions-competency-1:focus').waitFor();
    await page.getByRole('button', { name: 'Edit plan', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await page.locator('#promotion-edit-plan:focus').waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const mode of ['List', 'Grid']) {
        await promotionLayouts.getByRole('button', { name: mode, exact: true }).click();
        await promotionLayouts.getByRole('button', { name: mode, pressed: true }).waitFor();
        const [first, second] = await competencyTops();
        assert.equal(first === second, mode === 'Grid' && width === 1280, `${mode} competencies at ${width}px`);
        assert.equal(await page.getByRole('table').count(), mode === 'List' ? 1 : 0, `${mode} compensation history at ${width}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${mode} promotion fits ${width}px`);
      }
    }
    const currentPackage = page.getByLabel('Current package', { exact: true });
    // A review that takes effect later waits as Upcoming instead of replacing the current package.
    await currentPackage.getByRole('heading', { name: 'Current package · 2026 annual' }).waitFor();
    const upcomingReview = page.getByLabel('Upcoming FY27 review', { exact: true });
    await upcomingReview.getByText('Takes effect Apr 1, 2027 · Level 62', { exact: true }).waitFor();
    await upcomingReview.getByRole('button', { name: 'Actions for FY27 review' }).waitFor();
    assert.equal((await page.getByRole('button', { name: 'Add review cycle', exact: true }).textContent()).trim(), '+');
    assert.match(await currentPackage.locator('dl > div', { has: page.getByText('Cash bonuses, last 12 months') }).locator('dd').textContent(), /7,000/);
    // FY2027 (Sep 2026 – Aug 2027): two 2,500 review vests per cycle plus the Sep 1, 2026 sign-on vest of 10,000.
    assert.match(await currentPackage.locator('dl > div', { has: page.getByText('Stock vesting in FY2027', { exact: true }) }).locator('dd').textContent(), /20,000/);
    assert.match(await currentPackage.locator('dl > div', { has: page.getByText('Total compensation', { exact: true }) }).locator('dd').textContent(), /187,000/,
      'The total adds base, cash, 12-month bonuses (including a sign-on before the review), and stock vesting in the fiscal year');
    // Vested by Dec 21, 2026: three 2025 review vests, the first 2026 review vest, and the first sign-on vest.
    const packageValue = label => currentPackage.locator('dl > div', { has: page.getByText(label, { exact: true }) }).locator('dd').textContent();
    assert.match(await packageValue('Stock vested to date'), /\$20,000\.00/);
    assert.match(await packageValue('Stock left to vest'), /\$60,000\.00/);
    const grantList = page.getByRole('list', { name: 'Stock grant history' });
    await grantList.getByText('Vested $10,000.00', { exact: true }).waitFor();
    await grantList.getByText('Left $30,000.00', { exact: true }).waitFor();
    await grantList.getByText(/1 of 4 vested · Next Sep 1, 2027/).waitFor();
    assert.equal(await grantList.getByText(/Granted Mar 1, 2026/).isVisible(), false, 'Grant details sit behind the info icon');
    await grantList.getByRole('button', { name: 'About Sign-on stock details' }).click();
    await grantList.getByRole('tooltip').getByText('Granted Mar 1, 2026. Next vest Sep 1, 2027: $10,000.00.').waitFor();
    await page.keyboard.press('Escape');
    for (const text of [/^Record each review cycle/, /^Sign-on, spot, referral/, /^Total = base/, /^Sign-on and other one-off stock grants/]) {
      assert.equal(await page.getByText(text).isVisible(), false, `${text} is behind an info icon`);
    }
    await page.getByRole('button', { name: 'About total compensation' }).hover();
    await page.getByRole('tooltip').getByText(/Base \+ cash reward \+ cash bonuses from the last 12 months/).waitFor();
    await currentPackage.getByRole('button', { name: 'Edit stock vesting for 2026 annual' }).click();
    const vestingForm = page.getByRole('form', { name: 'Stock vesting for 2026 annual' });
    const vestRows = vestingForm.getByRole('group', { name: /Vest dates and values/ }).getByRole('listitem');
    assert.equal(await vestRows.count(), 8);
    assert.equal(await vestingForm.getByLabel('Vest 1 date').inputValue(), '2026-10-01');
    assert.equal(await vestingForm.getByLabel('Vest 1 value').inputValue(), '2500.00');
    await vestingForm.getByLabel('Number of vests').fill('4');
    assert.equal(await vestRows.count(), 4);
    assert.equal(await vestingForm.getByLabel('Vest 1 value').inputValue(), '5000.00');
    await vestingForm.getByLabel('Vest 1 date').fill('2026-10-15');
    await vestingForm.getByLabel('Vest 1 value').fill('6125.50');
    await vestingForm.getByText('Total $21,125.50', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Vest rows fit the screen');
    const vestingSave = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/promotion/compensation/cycle-0'));
    await vestingForm.getByRole('button', { name: 'Save vesting' }).click();
    const savedVesting = (await vestingSave).postDataJSON();
    assert.equal(savedVesting.stock_vest_count, 4);
    assert.deepEqual(savedVesting.stock_vests, [{ date: '2026-10-15', amount: '6125.50' }, { date: '2027-04-01', amount: '5000.00' },
      { date: '2027-10-01', amount: '5000.00' }, { date: '2028-04-01', amount: '5000.00' }], 'Each vest keeps its own date and value');
    await vestingForm.waitFor({ state: 'detached' });
    const bonusList = page.getByRole('list', { name: 'Cash bonus history' });
    assert.equal(await bonusList.getByRole('listitem').count(), 4);
    await bonusList.getByRole('heading', { name: /Spot bonus/ }).waitFor();
    await page.getByRole('button', { name: 'Actions for Spot bonus' }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const bonusForm = page.getByRole('form', { name: 'Edit Spot bonus' });
    assert.equal(await bonusForm.getByLabel('Amount').inputValue(), '5000.00');
    assert.deepEqual(await bonusForm.getByLabel('Currency').locator('option').allTextContents(),
      ['USD', 'GHS', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'JPY']);
    await bonusForm.getByLabel('Amount').fill('5100');
    await bonusForm.getByRole('button', { name: 'Cancel' }).click();
    const discardBonus = page.getByRole('alertdialog', { name: 'Discard changes?' });
    await discardBonus.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await bonusForm.getByLabel('Amount').inputValue(), '5100', 'Keep editing leaves the change in place');
    await bonusForm.getByRole('button', { name: 'Cancel' }).click();
    await discardBonus.getByRole('button', { name: 'Discard', exact: true }).click();
    await bonusForm.waitFor({ state: 'detached' });
    await page.locator('#promotion-bonus-actions-bonus-spot:focus').waitFor();
    await currentPackage.getByText('Stock award (RSU grant)', { exact: true }).waitFor();
    assert.equal(await page.getByText('Total this cycle').count(), 0);
    assert.ok(await currentPackage.locator('dt').first().evaluate(label => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--text-light)';
      document.body.append(probe);
      const themed = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(label).color === themed && getComputedStyle(label.closest('.promotion-package')).borderTopColor !== 'rgb(217, 222, 229)';
    }), 'Promotion labels and borders use the app theme colors');
    const history = page.getByRole('region', { name: 'Compensation history' });
    await history.getByRole('heading', { name: '2025 annual' }).waitFor();
    const futureCard = history.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'FY27 review' }) });
    assert.equal(await futureCard.getByText('Base salary', { exact: true }).count(), 0, 'History cards list only filled fields');
    await history.getByRole('button', { name: 'Actions for 2025 annual' }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await open('employment?view=promotion');
    await promotionLayouts.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    employmentRecords = {};

    await page.setViewportSize({ width: 320, height: 844 });
    await open('finance?view=transactions');
    await inFirstScreen(page.getByRole('button', { name: /New transaction/ }));
    await inFirstScreen(finance.getByText('More', { exact: true }));

    await page.setViewportSize({ width: 1280, height: 844 });
    await open('finance?view=transactions');
    await page.getByRole('heading', { name: 'Finance', exact: true }).waitFor();
    assert.deepEqual(await finance.getByRole('button').allTextContents(), ['Overview', 'Transactions', 'Budget', 'Goals']);
    await allFinance.click();
    await finance.getByRole('button', { name: 'Manual review', exact: true }).waitFor();
    transactionRows = [
      { id: 'txn-1', transaction_date: '2026-11-30', category: 'Salary', description: 'Example transfer description '.repeat(3), amount: '200.00', type: 'income', currency: 'USD' },
      { id: 'txn-2', transaction_date: '2026-11-29', category: 'Groceries', description: 'Example grocery payment', amount: '75.00', type: 'expense', currency: 'USD' },
    ];
    transactionRows.push(
      { id: 'invest-review', transaction_date: '2024-11-28', category: 'Investment', description: 'Saved investment payment', amount: '45.00', type: 'expense', currency: 'USD' },
      { id: 'interest-review', transaction_date: '2026-11-27', category: 'Interest', description: 'Bank interest earned', amount: '5.00', type: 'income', currency: 'USD' },
    );
    await open('finance?view=transactions&year=2026');
    await page.getByLabel('More actions', { exact: true }).click();
    await page.getByRole('button', { name: 'Review saved categories', exact: true }).click();
    const savedCategoryDialog = page.getByRole('dialog', { name: 'Saved categories to review' });
    assert.equal(await savedCategoryDialog.getByText('Interest', { exact: true }).count(), 0);
    await savedCategoryDialog.getByRole('button', { name: 'Review Investment expense transactions' }).click();
    await page.getByRole('heading', { name: 'Transactions', exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: 'Saved investment payment', exact: true }).waitFor();
    await page.getByText('Category: Investment', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.has('year'), false);
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    transactionRows.splice(2);
    const pdfModule = /\/assets\/jspdf\.es[^/]*\.js$/;
    await page.route(pdfModule, route => route.abort());
    await open('finance?view=transactions');
    await page.getByLabel('More actions', { exact: true }).click();
    await page.getByRole('button', { name: 'Review saved categories', exact: true }).click();
    const categoryReview = page.getByRole('dialog', { name: 'Saved categories to review' });
    await categoryReview.getByText('Groceries', { exact: true }).waitFor();
    assert.equal(await categoryReview.getByText('Salary', { exact: true }).count(), 0);
    await categoryReview.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
    await page.getByRole('alert').getByText(/^Export failed:/).waitFor();
    await page.unroute(pdfModule);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [view, selector] of [
        ['dashboard', '.finance-overview-ledger .finance-record-trigger'],
        ['transactions', '.transaction-ledger tbody tr'],
        ['cashflow', '.monthly-comparison section'],
      ]) {
        await open(`finance?view=${view}`);
        const cards = page.locator(selector);
        await cards.nth(1).waitFor();
        const [first, second] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
        assert.ok(first && second && (view !== 'cashflow'
          ? first.x === second.x && first.y + first.height <= second.y + 1
          : first.y === second.y && first.x + first.width <= second.x),
        `${view} should show ${view !== 'cashflow' ? 'stacked ledger rows' : 'side-by-side cards'} at ${width}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          `${view} should not overflow at ${width}px`);
        if (view === 'transactions') {
          if (width === 390) {
            assert.ok(first.y >= 0 && first.y <= 545, `First transaction should start by y=545; got y=${first.y}`);
            await inFirstScreen(page.getByRole('button', { name: /New transaction/ }));
            await inFirstScreen(page.getByRole('button', { name: 'Import statement', exact: true }));
            console.log(`Transactions at 390px: first record starts at y=${Math.round(first.y)}`);
          }
          const ledger = page.getByRole('table', { name: 'Transaction ledger' });
          const expensePill = ledger.locator('.finance-pill[data-kind="expense"]').first();
          const lineCount = () => expensePill.evaluate(pill => {
            const label = document.createRange();
            label.selectNodeContents(pill);
            return label.getClientRects().length;
          });
          const actions = ledger.getByRole('button', { name: 'Actions for Example grocery payment', exact: true });
          if (width <= 600) {
            assert.equal(await expensePill.isVisible(), false, `Phone rows rely on the minus sign instead of an Expense pill at ${width}px`);
            const row = ledger.getByRole('row').filter({ has: page.getByRole('button', { name: 'Actions for Example grocery payment', exact: true }) });
            const usd = row.locator('.transaction-ledger-amount small');
            assert.equal(await usd.isVisible(), false, `USD amounts drop the currency code at ${width}px`);
            const rowBox = await row.boundingBox();
            assert.ok(rowBox.height <= 80, `Phone rows should take two lines; got ${rowBox.height}px at ${width}px`);
            const toolbar = await page.locator('.transaction-toolbar').evaluate(bar =>
              [...bar.children].map(child => Math.round(child.getBoundingClientRect().top)));
            assert.equal(new Set(toolbar).size, 1, `Transaction toolbar should share one row at ${width}px`);
            const [search, filter] = await Promise.all([
              page.locator('.transaction-search').getByRole('button', { name: 'Search', exact: true }).boundingBox(),
              page.getByRole('button', { name: /^Filter transactions/ }).boundingBox()]);
            assert.ok(Math.abs(search.y - filter.y) < 1 && search.width >= 44, `Search and Filter should share one row at ${width}px`);
          } else {
            assert.equal(await lineCount(), 1, `Expense must stay on one line at ${width}px`);
            // Flex buttons put a newline between items in innerText; the space must survive inside the label.
            assert.deepEqual(await Promise.all([page.getByRole('button', { name: /New transaction/ }),
              page.getByRole('button', { name: /^Filter transactions/ })].map(async button => (await button.innerText()).replace(/\n/g, ''))),
            ['+ New transaction', 'Filter transactions'],
            `Toolbar labels keep their spaces at ${width}px`);
          }
          const actionBounds = await actions.boundingBox();
          assert.ok(actionBounds.width >= 44 && actionBounds.height >= 44);
          if (width === 1280) {
            assert.deepEqual(await ledger.getByRole('columnheader').allTextContents(),
              ['Date', 'Description', 'Category', 'Account', 'Type', 'Amount', 'Actions']);
          }
          const grid = page.getByRole('button', { name: 'Grid view', exact: true });
          assert.equal(await grid.getAttribute('aria-pressed'), 'false');
          await grid.press('Enter');
          assert.equal(await grid.getAttribute('aria-pressed'), 'true');
          const [firstCard, secondCard] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
          if (width >= 390) assert.ok(firstCard.x + firstCard.width <= secondCard.x && firstCard.y === secondCard.y,
            `Transaction cards should fit side by side at ${width}px`);
          else assert.ok(firstCard.x === secondCard.x && firstCard.y + firstCard.height <= secondCard.y);
          assert.equal(await lineCount(), 1, `Expense must stay on one line in grid view at ${width}px`);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await actions.click();
          await page.getByRole('dialog', { name: 'Actions for Example grocery payment' }).getByRole('button', { name: 'Edit', exact: true }).waitFor();
          await page.keyboard.press('Escape');
          await grid.click();
          assert.equal(await grid.getAttribute('aria-pressed'), 'false');
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await open('finance?view=categories');
    await page.getByRole('heading', { name: 'Category catalog' }).waitFor();
    await page.getByLabel('Category type').selectOption('savings');
    await page.getByText('Rent Fund', { exact: true }).waitFor();
    assert.equal(await page.getByText('Housing & Utilities', { exact: true }).count(), 0);
    await page.getByLabel('Category type').selectOption('expense');
    await page.getByRole('button', { name: 'Add category', exact: true }).click();
    const categoryEditor = page.getByRole('dialog', { name: 'Add expense category' });
    await categoryEditor.getByLabel('Category name').fill('Household groceries');
    await categoryEditor.getByRole('button', { name: 'Save category' }).click();
    await page.getByText('Household groceries', { exact: true }).waitFor();
    const catalogLayout = page.getByRole('button', { name: 'Grid view' });
    await catalogLayout.click();
    await page.reload();
    await page.getByText('Household groceries', { exact: true }).waitFor();
    assert.equal(await catalogLayout.getAttribute('aria-pressed'), 'true');
    for (const width of [320, 1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await open('finance?view=transactions');
    await page.getByRole('button', { name: 'Actions for Example grocery payment', exact: true }).press('Enter');
    await page.getByRole('dialog', { name: 'Actions for Example grocery payment' }).getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Category *', { exact: true }).selectOption('Household groceries');
    await page.getByRole('button', { name: 'Update transaction', exact: true }).click();
    const ledger = page.getByRole('table', { name: 'Transaction ledger' });
    await ledger.getByRole('cell', { name: 'Household groceries', exact: true }).waitFor();
    transactionRows[1].has_refunds = true;
    linkedRefunds = [{ ...transactionRows[1], id: 'refund', description: 'Store refund', amount: '10.00', refund_of_id: 'txn-2', has_refunds: false }];
    transactionRows.push(linkedRefunds[0], { ...transactionRows[0], id: 'transfer', description: 'Move to savings', category: 'Transfer',
      type: 'transfer', financial_account_id: 'checking', destination_account_id: 'savings' });
    await open('finance?view=transactions');
    const resultsHeader = page.getByRole('region', { name: 'Transactions', exact: true });
    await resultsHeader.getByRole('status').getByText('4 transactions', { exact: true }).waitFor();
    const refundRow = ledger.getByRole('row').filter({ hasText: 'Store refund' });
    await refundRow.getByText('refund', { exact: true }).waitFor();
    await refundRow.getByText('+$10.00', { exact: true }).waitFor();
    const transferRow = ledger.getByRole('row').filter({ hasText: 'Move to savings' });
    await transferRow.getByText('From Linked account to Linked account', { exact: true }).waitFor();
    await transferRow.getByText('$200.00', { exact: true }).waitFor();
    const viewport = page.viewportSize();
    const gridToggle = resultsHeader.getByRole('button', { name: 'Grid view', exact: true });
    await gridToggle.click();
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const toolbar = resultsHeader.locator('.transaction-result-bar');
      const [bar, count, toggle, card] = await Promise.all([
        toolbar.boundingBox(), toolbar.getByRole('status').boundingBox(), gridToggle.boundingBox(),
        ledger.locator('tbody tr').first().boundingBox(),
      ]);
      const spacing = await toolbar.evaluate(element => {
        const style = getComputedStyle(element);
        return [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth, style.columnGap]
          .reduce((total, value) => total + parseFloat(value), 0);
      });
      if (width <= 600) assert.ok(Math.abs(count.x - bar.x) <= 1 && Math.abs(toggle.x + toggle.width - (bar.x + bar.width)) <= 1,
        `${width}px: count sits left and the layout toggle right`);
      else assert.ok(bar.width <= count.width + toggle.width + spacing + 1,
        `${width}px: results toolbar fits its controls (width ${bar.width}, controls ${count.width + toggle.width}, spacing ${spacing})`);
      const gap = card.y - (bar.y + bar.height);
      assert.ok(gap > 0 && gap <= 8, `${width}px: grid starts just below the toolbar`);
    }
    await page.setViewportSize(viewport);
    await gridToggle.click();
    await resultsHeader.getByRole('searchbox').fill('grocery');
    await resultsHeader.getByRole('button', { name: 'Search', exact: true }).click();
    await resultsHeader.getByRole('status').getByText('1 transaction', { exact: true }).waitFor();
    await resultsHeader.getByRole('list', { name: 'Active transaction filters' }).getByText('Search: grocery').waitFor();
    await resultsHeader.getByRole('button', { name: 'Grid view', exact: true }).click();
    assert.equal(await resultsHeader.getByRole('searchbox').inputValue(), 'grocery');
    assert.equal(await ledger.locator('tbody tr').count(), 1);
    await ledger.getByRole('cell', { name: 'Nov 29, 2026', exact: true }).waitFor();
    await ledger.getByRole('button', { name: 'Actions for Example grocery payment', exact: true }).click();
    const purchaseActions = page.getByRole('dialog', { name: 'Actions for Example grocery payment' });
    await purchaseActions.getByRole('button', { name: 'View refunds', exact: true }).waitFor();
    assert.equal(await purchaseActions.getByRole('button', { name: /^(Edit|Delete)$/ }).count(), 0);
    await purchaseActions.press('Escape');
    await ledger.getByRole('button', { name: 'Example grocery payment', exact: true }).click();
    const purchaseDetails = page.getByRole('dialog', { name: 'Example grocery payment' });
    await purchaseDetails.getByRole('button', { name: 'View refunds', exact: true }).click();
    const removeRefund = page.getByRole('button', { name: 'Remove refund', exact: true });
    const refundConfirmation = page.getByRole('alertdialog', { name: /Remove refund of/ });
    await removeRefund.click();
    await refundConfirmation.getByText('The original purchase will remain.').waitFor();
    await refundConfirmation.getByRole('button', { name: 'Cancel' }).click();
    assert.deepEqual(refundDeletes, []);
    await removeRefund.click();
    await refundConfirmation.getByRole('button', { name: 'Remove refund', exact: true }).click();
    await page.getByRole('status').getByText('Refund removed.', { exact: true }).waitFor();
    await removeRefund.waitFor({ state: 'detached' });
    await page.getByText(/Example grocery payment ·/).waitFor();
    assert.deepEqual(refundDeletes, ['/transactions/refund']);
    await page.clock.setFixedTime(new Date('2026-12-21T00:00:00Z'));
    await open('planner/tasks?view=daily');
    await page.getByRole('link', { name: 'Send a form' }).click();
    const dueSoon = page.getByRole('region', { name: 'Due in the next 48 hours (1)' });
    await dueSoon.getByRole('checkbox', { name: 'Complete Send a form' }).waitFor();
    assert.equal(await dueSoon.getByRole('checkbox').count(), 1);
    await page.getByRole('region', { name: 'Other open to-dos (1)' }).getByText('Book a trip', { exact: true }).waitFor();
    const addActivity = page.getByRole('dialog', { name: 'Add an activity' });
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await addActivity.getByLabel('Task name').fill('Buy light bulbs');
    await addActivity.getByLabel('Date (optional)').fill('2026-12-21');
    await addActivity.getByRole('button', { name: 'Add task', exact: true }).click();
    const assignedToToday = page.getByRole('link', { name: 'Due today in Today (1)', exact: true });
    await assignedToToday.waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Buy light bulbs' }).count(), 0);
    await open('planner/tasks?view=todo&task=late');
    await page.getByRole('checkbox', { name: 'Complete Return a book' }).click();
    await page.getByRole('checkbox', { name: 'Reopen Return a book' }).waitFor();
    await open('planner/tasks?view=todo');
    assert.ok((await page.getByText('Completed (2)', { exact: true }).boundingBox()).height >= 44);
    const openInTasks = async title => {
      await page.getByRole('button', { name: title, exact: true }).click();
      await page.getByRole('dialog', { name: title }).getByRole('link', { name: 'Open in Tasks' }).click();
    };
    await assignedToToday.click();
    await page.waitForURL(url => url.pathname === '/dashboard/planner');
    await openInTasks('Buy light bulbs');
    const bulbActions = page.getByRole('button', { name: 'Actions for Buy light bulbs', exact: true });
    await bulbActions.click();
    await page.getByRole('button', { name: 'Edit Buy light bulbs', exact: true }).click();
    const editor = page.getByRole('form', { name: 'Edit task' });
    assert.equal(await editor.getByLabel('Due date (optional)').inputValue(), '2026-12-21');
    const dueHelp = editor.getByRole('button', { name: 'About due date', exact: true });
    const dueTip = editor.getByRole('tooltip').filter({ hasText: 'end of the selected day in your local time' });
    await dueTip.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 320, height: 844 });
    await dueHelp.hover();
    await dueTip.waitFor();
    const tipBox = await dueTip.boundingBox();
    assert.ok(tipBox && tipBox.x >= 0 && tipBox.x + tipBox.width <= 320);
    await dueHelp.focus();
    await dueHelp.press('Escape');
    await dueTip.waitFor({ state: 'hidden' });
    await dueHelp.press('Enter');
    await dueTip.waitFor();
    await dueHelp.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    const taskEdit = editor.getByLabel('Task name');
    await taskEdit.fill('Unsaved task title');
    const removeTask = page.getByRole('button', { name: 'Delete Buy light bulbs', exact: true });
    const taskConfirmation = page.getByRole('alertdialog', { name: 'Delete "Buy light bulbs"?' });
    await bulbActions.click();
    await removeTask.click();
    await taskConfirmation.getByText(/unsaved task edits will also be discarded/).waitFor();
    await taskConfirmation.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await taskEdit.inputValue(), 'Unsaved task title');
    assert.deepEqual(taskDeletes, []);
    await removeTask.click();
    await taskConfirmation.getByRole('button', { name: 'Delete task' }).click();
    await page.getByText('Task deleted.', { exact: true }).waitFor();
    await bulbActions.waitFor({ state: 'detached' });
    assert.deepEqual(taskDeletes, ['new-todo']);
    todos.find(task => task.id === 'later').completed_at = '2026-12-21T00:00:00Z';
    await open('planner/tasks?view=todo');
    await page.getByRole('region', { name: 'Due in the next 48 hours (1)' }).getByText('Send a form', { exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: /Other open to-dos/ }).count(), 0);
    const visitBeforeMidnight = async date => {
      const time = new Date(`${date}T23:59:40Z`);
      await page.evaluate(value => sessionStorage.setItem('fixture-activity', String(value)), time.getTime());
      await page.clock.setFixedTime(time);
      await open('planner/tasks?view=daily&task=deadline');
    };
    await visitBeforeMidnight('2026-12-21');
    await page.getByRole('link', { name: 'Send a form', exact: true }).waitFor();
    const dueToday = page.getByRole('region', { name: 'To-dos due today (1)', exact: true });
    assert.equal(await dueToday.count(), 0);
    const writesBeforeDueDate = taskWrites.length;
    await page.clock.setFixedTime(new Date('2026-12-22T00:00:00Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const finishForm = dueToday.getByRole('checkbox', { name: 'Complete Send a form' });
    await finishForm.waitFor();
    assert.equal(await page.getByRole('link', { name: 'Send a form', exact: true }).count(), 0);
    assert.equal(taskWrites.length, writesBeforeDueDate, 'Reaching the due date must not copy or move the record');
    await open('planner/tasks?view=todo');
    await assignedToToday.waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Send a form' }).count(), 0);
    await open('planner/tasks?view=todo&task=deadline');
    await assignedToToday.click();
    await page.locator('li:focus').getByRole('checkbox', { name: 'Complete Send a form' }).waitFor();
    await openInTasks('Send a form');
    await finishForm.waitFor();
    await dueToday.getByRole('listitem').and(page.locator(':focus')).waitFor();
    await dueToday.getByRole('button', { name: 'Actions for Send a form', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Send a form', exact: true }).click();
    assert.equal(await editor.getByLabel('Due date (optional)').inputValue(), '2026-12-22');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await finishForm.click();
    await dueToday.waitFor({ state: 'hidden' });
    await open('planner/tasks?view=todo');
    await page.getByText('Completed (4)', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Reopen Send a form' }).click();
    await assignedToToday.click();
    await openInTasks('Send a form');
    await finishForm.waitFor();
    await visitBeforeMidnight('2026-12-22');
    await finishForm.waitFor();
    await page.clock.setFixedTime(new Date('2026-12-23T00:00:00Z'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await dueToday.waitFor({ state: 'hidden' });
    await open('planner/tasks?view=todo&task=deadline');
    await page.getByRole('checkbox', { name: 'Complete Send a form' }).waitFor();
    await page.evaluate(() => sessionStorage.removeItem('fixture-activity'));
    await page.clock.setFixedTime(new Date('2026-12-21T00:00:00Z'));
    const compactHabitCard = async (card, grid) => {
      await card.waitFor();
      const [row, lane] = await Promise.all([card.boundingBox(), grid.boundingBox()]);
      assert.ok(row && lane && Math.abs(row.x - lane.x) < 1);
      assert.ok(row.width <= lane.width / 2 + 1, 'A lone card must leave room for another column on desktop');
      return row.width;
    };
    const plannerHabit = name => page.locator('.planner-habit-card')
      .filter({ has: page.locator('.habit-header > .planner-detail').getByText(name, { exact: true }) });
    const shownHabit = async name => {
      const card = plannerHabit(name);
      await card.waitFor({ state: 'attached' });
      const closed = page.locator('details[data-habit-group="checked-in"]:not([open])').filter({ has: card });
      if (await closed.count()) await closed.locator('summary').click();
      await card.waitFor();
      return card;
    };
    const openHabitDetails = async name => {
      await (await shownHabit(name)).getByRole('button', { name, exact: true }).click();
      return page.getByRole('dialog', { name, exact: true });
    };
    const habitGroup = name => page.getByRole('region', { name, exact: true });
    const habitFrequency = page.locator('.habit-frequency-filter select');
    const addActivityButton = page.getByRole('button', { name: 'Add', exact: true });
    await page.setViewportSize({ width: 390, height: 844 });
    const logs = entries => entries.map(([date, status]) => ({ date, status }));
    habitRows = [
      { id: 'h1', name: 'Daily Devotion', frequency: 'daily', calendarDataWithStatus: logs([['2026-12-21', 'completed']]) },
      { id: 'h2', name: 'Evening walk', frequency: 'daily', calendarDataWithStatus: [] },
      { id: 'h3', name: 'Call parents', frequency: 'weekly', calendarDataWithStatus: logs([['2026-12-18', 'completed']]) },
      { id: 'h4', name: 'Budget review', frequency: 'monthly', calendarDataWithStatus: logs([['2026-12-05', 'completed']]) },
      { id: 'h5', name: 'Retreat', frequency: 'yearly', calendarDataWithStatus: [] },
      { id: 'h6', name: 'Quarterly planning', frequency: 'quarterly', scheduled_on: '2026-12-29', calendarDataWithStatus: [] },
    ];
    await open('planner?filter=habits');
    await page.getByText('2 habits still to check in').waitFor();
    await open('planner/habits');
    await (await shownHabit('Call parents')).getByText('0 of 1 · by Sun', { exact: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    await habitFrequency.selectOption('monthly');
    await (await shownHabit('Budget review')).getByText('Done this month · Dec 5', { exact: true }).waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Budget review' }).count(), 0);
    await habitFrequency.selectOption('quarterly');
    await habitGroup('Not due today').getByText('Tue, Dec 29', { exact: true }).waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Quarterly planning' }).count(), 0);
    await habitFrequency.selectOption('yearly');
    await (await shownHabit('Retreat')).getByText(/Overdue · Jan 1/).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await addActivityButton.click();
    assert.equal(await addActivity.getByLabel('Activity type').inputValue(), 'habit');
    assert.equal(await addActivity.getByLabel('Frequency *').inputValue(), 'yearly');
    await addActivity.getByRole('button', { name: 'Cancel', exact: true }).click();
    await addActivityButton.and(page.locator(':focus')).waitFor();
    await habitFrequency.selectOption('all');
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    const actionsFor = name => page.getByRole('button', { name: `Actions for ${name}`, exact: true });
    const actionPanel = name => page.getByRole('dialog', { name: `Actions for ${name}`, exact: true });
    const eveningActions = actionsFor('Evening walk');
    await eveningActions.focus();
    await eveningActions.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Enter');
    const eveningPanel = actionPanel('Evening walk');
    await eveningPanel.getByRole('button', { name: 'Edit', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await eveningActions.and(page.locator(':focus')).waitFor();
    await eveningActions.click();
    await eveningPanel.getByRole('button', { name: 'Edit', exact: true }).click();
    const habitForm = page.getByRole('form', { name: 'Edit Evening walk' });
    assert.equal(await habitForm.getByPlaceholder('Or type custom habit name').inputValue(), 'Evening walk');
    await habitForm.getByLabel('Frequency *').selectOption('weekly');
    await habitForm.getByLabel('Start date (optional)').fill('2026-12-21');
    await habitForm.getByRole('button', { name: 'Save changes' }).click();
    await (await shownHabit('Evening walk')).locator('.planner-habit-tag').getByText('Weekly', { exact: true }).waitFor({ state: 'attached' });
    assert.deepEqual(habitWrites.at(-1).slice(0, 2), ['PUT', 'h2']);
    assert.equal(habitWrites.at(-1)[2].frequency, 'weekly');
    assert.equal(habitWrites.at(-1)[2].scheduled_on, '2026-12-21');
    assert.equal(habitWrites.at(-1)[2].recurring, true);
    const parentActions = actionsFor('Call parents');
    const deleteHabit = actionPanel('Call parents').getByRole('button', { name: 'Delete', exact: true });
    const habitConfirmation = page.getByRole('alertdialog', { name: 'Delete "Call parents"?' });
    await parentActions.click();
    await deleteHabit.click();
    await habitConfirmation.getByText(/check-in history will be removed/).waitFor();
    await habitConfirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await deleteHabit.and(page.locator(':focus')).waitFor();
    assert.equal(habitWrites.filter(([method]) => method === 'DELETE').length, 0);
    failHabitDelete = true;
    await deleteHabit.click();
    await habitConfirmation.getByRole('button', { name: 'Delete habit' }).click();
    await page.getByRole('alert').getByText('Could not delete the fixture habit.').waitFor();
    await parentActions.waitFor();
    failHabitDelete = false;
    await parentActions.click();
    await deleteHabit.click();
    await habitConfirmation.getByRole('button', { name: 'Delete habit' }).click();
    await page.getByRole('status').getByText('Deleted Call parents.').waitFor();
    await parentActions.waitFor({ state: 'detached' });
    await addActivityButton.click();
    assert.equal(await addActivity.getByLabel('Frequency *').inputValue(), 'daily');
    assert.equal(await addActivity.locator('.predefined-habits-select option', { hasText: /^Devotion$/ }).count(), 1);
    assert.equal(await addActivity.locator('.predefined-habits-select option', { hasText: /Morning Devotion|Daily Devotion/ }).count(), 0);
    await addActivity.getByRole('button', { name: 'Cancel', exact: true }).click();

    habitRows = [
      { id: 'walk', name: 'Walk outside', identity_link: 'Health', frequency: 'daily',
        calendarDataWithStatus: logs([['2025-12-30', 'completed'], ['2026-12-19', 'partial'],
          ['2026-12-20', 'completed'], ['2026-12-21', 'completed']]) },
      { id: 'review', name: 'Weekly review', identity_link: 'Growth', frequency: 'weekly',
        calendarDataWithStatus: logs([['2026-12-18', 'completed']]) },
    ];
    await page.setViewportSize({ width: 320, height: 844 });
    await open('planner/habits');
    let habitDetails = await openHabitDetails('Walk outside');
    const strip = habitDetails.getByRole('list', { name: 'Seven-day check-ins for Walk outside' });
    await strip.getByRole('listitem', { name: 'December 19, 2026: partially complete' }).waitFor();
    assert.equal(await strip.getByRole('listitem').count(), 7);
    await habitDetails.getByText('Streak: 2 check-ins', { exact: true }).waitFor();
    await habitDetails.getByRole('button', { name: 'Close', exact: true }).click();
    habitDetails = await openHabitDetails('Weekly review');
    await habitDetails.getByRole('listitem', { name: 'December 20, 2026: not scheduled' }).waitFor();
    await habitDetails.getByRole('button', { name: 'Close', exact: true }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const walkActions = page.getByRole('button', { name: 'Actions for Walk outside' });
    assert.ok((await walkActions.boundingBox()).width >= 44);
    await walkActions.click();
    const habitActions = page.getByRole('dialog', { name: 'Actions for Walk outside' });
    await habitActions.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog', { name: 'Delete "Walk outside"?' }).getByRole('button', { name: 'Cancel' }).click();
    await habitActions.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('form', { name: 'Edit Walk outside' }).waitFor();
    await page.getByRole('form', { name: 'Edit Walk outside' }).getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Filter by identity link').fill('Health');
    await page.getByRole('button', { name: 'Apply filter' }).click();
    const activeHabitFilter = page.getByRole('button', { name: 'Filter · Active' });
    await plannerHabit('Weekly review').waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 1280, height: 844 });
    const filteredHabitWidth = (await (await shownHabit('Walk outside')).boundingBox()).width;
    await activeHabitFilter.click();
    await page.getByRole('button', { name: 'Clear filter' }).click();
    await shownHabit('Weekly review');
    assert.ok(Math.abs(filteredHabitWidth - (await (await shownHabit('Walk outside')).boundingBox()).width) < 1,
      'Filtering must not change the width of the remaining card');
    await historyYear.selectOption('2025');
    habitDetails = await openHabitDetails('Walk outside');
    await strip.getByRole('listitem', { name: 'December 30, 2025: completed' }).waitFor();
    assert.equal(await strip.getByRole('listitem', { name: /2026/ }).count(), 0);

    await page.setViewportSize({ width: 390, height: 844 });
    const newYear = new Date('2027-01-01T12:00:00Z');
    await page.evaluate(time => sessionStorage.setItem('fixture-activity', String(time)), newYear.getTime());
    await page.goto('about:blank');
    await page.clock.setFixedTime(newYear);
    habitRows = [
      { id: 'weekly', name: 'Weekly review', frequency: 'weekly', calendarDataWithStatus: logs([['2026-12-31', 'completed']]) },
      { id: 'monthly', name: 'Monthly review', frequency: 'monthly', calendarDataWithStatus: logs([['2026-12-01', 'completed']]) },
      { id: 'quarterly', name: 'Quarterly review', frequency: 'quarterly', calendarDataWithStatus: logs([['2026-10-01', 'completed']]) },
      { id: 'yearly', name: 'Yearly review', frequency: 'yearly', calendarDataWithStatus: logs([['2026-01-01', 'completed']]) },
    ];
    await open('planner/habits');
    await (await shownHabit('Weekly review')).getByText('Done this week · Dec 31', { exact: true }).waitFor();
    for (const frequency of ['Monthly', 'Quarterly', 'Yearly']) {
      await habitFrequency.selectOption(frequency.toLowerCase());
      await habitGroup('Due today').getByRole('button', { name: `${frequency} review`, exact: true }).waitFor();
      await plannerHabit(`${frequency} review`).getByText('Not done today', { exact: true }).waitFor();
    }

    await open('planner/habits?view=check-ins&record=weekly');
    const habitPicker = page.getByLabel('Habit', { exact: true });
    const habitCalendar = page.getByRole('region', { name: 'Habit calendar dates' });
    assert.equal(await habitPicker.inputValue(), 'weekly');
    await page.getByRole('button', { name: 'Previous month' }).click();
    await habitCalendar.getByRole('button', { name: 'Weekly review, December 28, 2026: Yes' }).waitFor();
    await page.getByRole('button', { name: 'Next month' }).click();
    for (const frequency of ['Monthly', 'Quarterly', 'Yearly']) {
      await habitPicker.selectOption(frequency.toLowerCase());
      await habitCalendar.getByRole('button', { name: `${frequency} review, January 1, 2027: Not logged` }).waitFor();
    }

    await open('planner/habits?frequency=monthly');
    await habitGroup('Due today').getByRole('checkbox', { name: 'Complete Monthly review' }).click();
    await plannerHabit('Monthly review').getByText(/Done this month · Jan 1$/).waitFor({ state: 'attached' });
    await (await shownHabit('Monthly review')).getByText(/Done this month · Jan 1$/).waitFor();
    await habitFrequency.selectOption('all');
    const monthlyHabit = await shownHabit('Monthly review');
    await monthlyHabit.getByText('Done this month · Jan 1', { exact: true }).waitFor();
    await monthlyHabit.getByRole('button', { name: 'Actions for Monthly review' }).click();
    await page.getByRole('dialog', { name: 'Actions for Monthly review' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const monthlyForm = page.getByRole('form', { name: 'Edit Monthly review' });
    await monthlyForm.getByLabel('Start date (optional)').fill('2026-01-15');
    await monthlyForm.getByRole('button', { name: 'Save changes' }).click();
    await habitGroup('Not due today').getByRole('button', { name: 'Monthly review', exact: true }).waitFor();
    assert.equal(await plannerHabit('Monthly review').locator('.habit-current-status').count(), 0);
    habitDetails = await openHabitDetails('Monthly review');
    await habitDetails.getByRole('listitem', { name: 'January 1, 2027: completed' }).waitFor();
    await open('planner/habits?view=check-ins&record=monthly');
    assert.equal(await habitPicker.inputValue(), 'monthly');
    await habitCalendar.getByRole('button', { name: 'Monthly review, January 15, 2027: Not logged' }).waitFor();
    await page.getByText('Saved check-ins (1)', { exact: true }).click();
    await page.getByText('Jan 1, 2027 · Yes', { exact: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    const savedCheckIns = page.locator('.habit-saved-check-ins').getByRole('list');
    await compactHabitCard(savedCheckIns.getByRole('listitem'), savedCheckIns);
    await page.setViewportSize({ width: 390, height: 844 });

    const visitHabitDay = async (date, search = '') => {
      const time = Date.parse(`${date}T12:00:00Z`);
      await page.evaluate(value => sessionStorage.setItem('fixture-activity', String(value)), time);
      await page.goto('about:blank');
      await page.clock.setFixedTime(new Date(time));
      await open(`planner/habits${search}`);
    };
    habitRows = [
      { id: 'due-weekly', name: 'Monday planning', frequency: 'weekly', scheduled_on: '2027-01-04' },
      { id: 'daily', name: 'Daily reading', frequency: 'daily' },
    ];
    await visitHabitDay('2027-01-04', '?frequency=weekly');
    await habitGroup('Due today').getByRole('checkbox', { name: 'Complete Monday planning' }).waitFor();
    await addActivityButton.click();
    assert.equal(await addActivity.getByLabel('Frequency *').inputValue(), 'weekly');
    await addActivity.getByLabel('Habit name').fill('Wednesday planning');
    await addActivity.getByLabel('Repeat on').selectOption({ label: 'Wednesday' });
    assert.equal(await addActivity.getByLabel('Start date (optional)').inputValue(), '2027-01-06');
    await addActivity.getByRole('button', { name: 'Add habit', exact: true }).click();
    await habitGroup('Not due today').getByText('Wed, Jan 6', { exact: true }).waitFor();
    assert.deepEqual(habitWrites.at(-1), ['POST', {
      name: 'Wednesday planning', category: '', frequency: 'weekly', identity_link: '', recurring: true, scheduled_on: '2027-01-06', weekly_target: 1,
    }]);
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Wednesday planning' }).count(), 0);
    await visitHabitDay('2027-01-06', '?frequency=weekly');
    await habitGroup('Due today').getByRole('checkbox', { name: 'Complete Wednesday planning' }).waitFor();
    await habitFrequency.selectOption('all');
    await addActivityButton.click();
    await addActivity.getByLabel('Frequency *').selectOption('weekdays');
    await addActivity.getByLabel('Habit name').fill('Weekday reading');
    await addActivity.getByLabel('Start date (optional)').fill('2027-01-06');
    await addActivity.getByRole('button', { name: 'Add habit', exact: true }).click();
    await habitGroup('Due today').getByRole('checkbox', { name: 'Complete Weekday reading', exact: true }).waitFor();
    assert.equal(habitWrites.at(-1)[1].frequency, 'weekdays');
    await visitHabitDay('2027-01-09');
    await habitGroup('Due today').getByRole('checkbox', { name: 'Complete Daily reading' }).waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Complete Weekday reading', exact: true }).count(), 0);
    await visitHabitDay('2027-01-11');
    await habitGroup('Due today').getByRole('checkbox', { name: 'Complete Weekday reading', exact: true }).waitFor();
    console.log('Workspaces verified: navigation, responsive Finance grids, habit sections and editing, and to-do deadlines.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
