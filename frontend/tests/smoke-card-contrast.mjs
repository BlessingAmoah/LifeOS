import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const today = '2026-12-22';
const tx = (id, date, category, description, amount, type) => ({ id, transaction_date: date, category, description, amount, type,
  currency: 'USD', financial_account_id: 'acc-1', is_recurring: false });
const transactions = [
  tx('t1', '2026-12-20', 'Groceries', 'Weekly shop', '84.12', 'expense'),
  tx('t2', '2026-12-19', 'Salary', 'Payroll deposit', '3200.00', 'income'),
  tx('t3', '2026-12-18', 'Transfer', 'To savings', '200.00', 'transfer'),
  tx('t4', '2026-12-17', 'Dining', 'Dinner', '40.00', 'expense'),
  tx('t5', '2026-12-16', 'Utilities', 'Water bill', '70.00', 'expense'),
  tx('t6', '2026-12-15', 'Travel', 'Train fare', '100.00', 'expense'),
];
const goal = (id, name, current, status, emergency = false) => ({ id, name, currency: 'USD', target_amount: '5000.00',
  current_amount: current, target_date: '2027-06-30', description: 'Synthetic goal', status, is_emergency_fund: emergency,
  created_at: '2026-01-01', updated_at: '2026-12-01' });
const savingsGoals = [goal('g1', 'Emergency fund', '2500.00', 'active', true), goal('g2', 'Vacation', '5000.00', 'completed'),
  goal('g3', 'New laptop', '400.00', 'paused')];
const budget = (id, category, amount, spent) => ({ id, category, budget_amount: amount, period: 'monthly', start_date: '2026-01-01',
  end_date: null, description: null, created_at: '2026-01-01', updated_at: '2026-01-01', spending_start_date: '2026-12-01',
  spending_end_date: '2026-12-31', spent: Number(spent), remaining: Number(amount) - Number(spent),
  percentage_used: 100 * Number(spent) / Number(amount) });
const budgets = [budget('b1', 'Groceries', '500.00', '420.00'), budget('b2', 'Dining', '100.00', '130.00'), budget('b3', 'Fuel', '200.00', '40.00')];
const fixtures = {
  '/profiles': { preferred_name: 'Sample', identity_statement: 'I steward my time with purpose.' },
  '/transactions': { rows: transactions, total: transactions.length, categories: ['Groceries', 'Salary'] },
  '/transactions/summary': { income: 3200, expense: 84.12, net: 3115.88, income_count: 1, expense_count: 1 },
  '/financial-dashboard': {
    period: { start_date: '2026-12-01', end_date: '2026-12-31' },
    overview: { income: 3200, expenses: 2900, savings: 300, net_cash_flow: 300, income_count: 1, expense_count: 4 },
    recent_transactions: transactions, budgets,
    savings_goals: savingsGoals.map(item => ({ ...item, progress: 100 * Number(item.current_amount) / Number(item.target_amount) })),
    health_indicators: { savings_rate: 9.4, expense_to_income_ratio: 90.6, budget_adherence: 66.7 },
  },
  '/financial-dashboard/cash-flow': [{ month: '2026-12', income: 3200, expenses: 2900, net: 300 },
    { month: '2026-11', income: 3000, expenses: 3300, net: -300 }],
  '/savings-goals': savingsGoals,
  '/budgets': budgets,
  '/budgets/summary': budgets,
  '/net-worth/live': { as_of: today, currencies: [{ currency: 'USD', assets: '9000.00', liabilities: '1200.00', net: '7800.00',
    missing: 0, review: 0, stale: 0 }], lines: [] },
  '/net-worth': [{ id: 'n1', snapshot_date: '2026-11-30', total_assets: '9000.00', total_liabilities: '1200.00', net_worth: '7800.00',
    currency: 'USD' }],
  '/budgets/review/manual': null,
  '/budgets/planner': [{ period_start: '2026-12-01', entry_type: 'income', category_key: 'salary', category: 'Salary',
    planned: '6400.00', actual: '3200.00', manual_actual: null, records: [] },
  { period_start: '2026-12-01', entry_type: 'expense', category_key: 'groceries', category: 'Groceries',
    planned: '500.00', actual: '420.00', manual_actual: null, records: [] }],
  '/budgets/planner/balances': { start_date: '2026-12-01', opening_date: '2026-11-30', period_end: '2026-12-31', end_date: null,
    missing_opening: 0, missing_closing: 0, beginning_balance: '1000.00', money_in: '3200.00', money_out: '84.12',
    net_change: '3115.88', ending_balance: '4115.88', recorded_ending: null, difference: null },
  '/investments/page': { holdings: [], total: 0, offset: 0, accounts: [] },
  '/investments/price-check': null,
  '/integrations/gmail': { available: true, connections: [] },
  '/habits': [{ id: 'h1', name: 'Morning prayer', frequency: 'daily', status: 'active',
    calendarDataWithStatus: [['2026-12-18', 'completed'], ['2026-12-19', 'not_completed'], ['2026-12-20', 'partial'],
      ['2026-12-21', 'not_today']].map(([date, status]) => ({ date, status })) }],
  '/health-goals': [{ id: 'hg1', title: 'Sleep 7 hours', goal_type: 'sleep', target_value: 7, current_value: 6, unit: 'hours',
    status: 'active', target_date: '2027-01-31' }, { id: 'hg2', title: 'Walk daily', goal_type: 'exercise', target_value: 30,
    current_value: 30, unit: 'minutes', status: 'completed', target_date: null }],
  '/skills': [{ id: 's1', name: 'System design', category: 'Engineering', proficiency_level: 'intermediate', target_level: 'expert',
    notes: null, resources: [], created_at: '2026-01-01' }],
  '/document-checklist': [{ id: 'c1', document_name: 'Passport copy', status: 'submitted' },
    { id: 'c2', document_name: 'Employment letter', status: 'missing' }],
  '/visa-milestones': [{ id: 'm1', title: 'STEM-OPT', milestone_type: 'Filed', milestone_date: '2026-12-10', status: 'pending',
    next_steps: 'Waiting for decision' }],
  '/status-timeline': [{ id: 'st1', case_type: 'OPT', current_status: 'Active', start_date: '2026-02-02', end_date: '2027-02-01' }],
  '/stewardship/evidence-of-grace': [{ id: 'e1', pillar: 'christian_life', title: 'Answered prayer', description: 'A clear answer.',
    testimony: '', created_at: '2026-12-18T10:00:00Z' }],
  '/applications': [{ id: 'ap1', company: 'Example Co', role: 'Engineer', stage: 'interview', application_date: '2026-12-01',
    job_url: null, notes: null, salary_range: null }],
  '/career-profile': { id: 'cp', user_id: 'fixture', current_theme: 'Growth', current_focus: 'Platform depth', updated_at: '2026-12-01' },
  '/deadlines-reminders': [{ id: 'd1', title: 'File renewal', deadline_calendar_date: '2026-12-28', deadline_date: '2026-12-28', completed: false }],
  '/immigration-appointments': [{ id: 'a1', title: 'Biometrics', appointment_date: '2027-01-08', appointment_time: '13:00',
    time_zone: 'America/Los_Angeles', status: 'scheduled' }],
  '/documents': [{ id: 'doc1', file_name: 'Lease.pdf', document_type: 'file', folder_id: null, created_at: '2026-11-01T10:00:00Z' }],
  '/documents/folders': [{ id: 'f1', name: 'Housing' }],
  '/financial-accounts': [{ id: 'acc-1', name: 'Checking', account_type: 'checking', currency: 'USD', balance: '4210.55',
    balance_as_of: '2026-12-20', is_archived: false }],
  '/planner-tasks': [{ id: 'p1', title: 'Renew license', notes: '', completed_at: null, due_on: '2026-12-23' }],
};
const pages = ['', 'identity', 'christian-life', 'personal', 'evidence-of-grace', 'quarterly-audit', 'documents',
  ...['daily', 'todo', 'overdue', 'resolution'].map(view => `tasks?view=${view}`),
  ...['today', 'list', 'calendar'].map(view => `habits?view=${view}`),
  ...['today', 'logs', 'trends', 'goals', 'summary'].map(view => `health?view=${view}`),
  ...['dashboard', 'goals', 'skills', 'milestones', 'applications', 'resumes', 'interviews', 'roles', 'feedback', 'impact']
    .map(view => `employment?view=${view}`),
  ...['dashboard', 'accounts', 'networth', 'transactions', 'payroll', 'receipts', 'cashflow', 'summary', 'review', 'goals',
    'investments', 'insurance'].map(view => `finance?view=${view}`),
  ...['planner', 'limits', 'start', 'cashflow', 'needs', 'debt', 'giving', 'savings', 'portfolio']
    .map(view => `finance?view=budgets&budget=${view}`),
  ...['deadlines', 'appointments', 'dashboard', 'status', 'documents', 'uploads', 'notes', 'milestones']
    .map(view => `immigration?view=${view}`),
  ...['account', 'contact', 'avatar', 'password', 'privacy'].map(view => `profile?view=${view}`)];

const auditPage = (page, theme) => page.evaluate(theme => {
        const parse = value => {
          const match = value.match(/rgba?\(([^)]+)\)/);
          if (!match) return null;
          const [r, g, b, a = 1] = match[1].split(/[ ,/]+/).filter(Boolean).map(Number);
          return { r, g, b, a };
        };
        const blend = (top, bottom) => ({
          r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a),
          b: top.b * top.a + bottom.b * (1 - top.a), a: 1,
        });
        const luminance = ({ r, g, b }) => [r, g, b].map(v => v / 255)
          .map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const contrast = (a, b) => {
          const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
          return (x + 0.05) / (y + 0.05);
        };
        const backgroundOf = element => {
          const layers = [];
          for (let node = element; node; node = node.parentElement) {
            const color = parse(getComputedStyle(node).backgroundColor);
            if (color && color.a > 0) layers.push(color);
            if (color?.a === 1) break;
          }
          return layers.reverse().reduce((under, layer) => blend(layer, under), parse(getComputedStyle(document.body).backgroundColor));
        };
        const visible = element => {
          const box = element.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && !element.closest('[hidden], details:not([open]) > :not(summary)')
            && getComputedStyle(element).visibility !== 'hidden';
        };
        const label = element => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} “${
          (element.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}”`;
        const main = document.querySelector('main');
        const found = [];
        for (const element of main.querySelectorAll('*')) {
          if (!visible(element)) continue;
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          const radius = parseFloat(style.borderTopLeftRadius);
          const own = parse(style.backgroundColor);
          const border = parseFloat(style.borderTopWidth) >= 1 && style.borderTopStyle !== 'none' ? parse(style.borderTopColor) : null;
          const isCard = radius >= 6 && box.width >= 120 && box.height >= 44 && ((own && own.a > 0) || border)
            && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'A', 'SUMMARY'].includes(element.tagName)
            && (element.innerText ?? '').trim().length > 0;
          if (isCard) {
            const outer = backgroundOf(element.parentElement);
            const inner = backgroundOf(element);
            const edge = Math.max(contrast(inner, outer), border && border.a > 0 ? contrast(blend(border, outer), outer) : 1);
            if (edge < 1.25) found.push(`faint card edge ${edge.toFixed(2)}:1 ${label(element)}`);
            if (theme === 'dark' && luminance(inner) > 0.35) found.push(`light card in dark mode ${label(element)}`);
          }
          const ownText = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
          if (!ownText || element.closest(':disabled, [aria-disabled="true"]') || parseFloat(style.opacity) < 1) continue;
          const color = parse(style.color);
          if (!color) continue;
          const back = backgroundOf(element);
          const ratio = contrast(blend(color, back), back);
          const size = parseFloat(style.fontSize);
          const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
          if (ratio < (large ? 3 : 4.5)) found.push(`text ${ratio.toFixed(2)}:1 ${label(element)}`);
        }
        return [...new Set(found)];
      }, theme);

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch();
const failures = [];
try {
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  for (const appearance of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
    await context.clock.setFixedTime(new Date(`${today}T18:00:00Z`));
    await context.addInitScript(mode => {
      localStorage.setItem('lifeos-appearance', mode);
      localStorage.setItem('lifeos-auth', JSON.stringify({ state: { isAuthenticated: true, token: 'fixture',
        user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() }, version: 0 }));
    }, appearance);
    await context.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '').replace(/\/$/, '');
      return route.fulfill({ json: path in fixtures ? fixtures[path] : [] });
    });
    const page = await context.newPage();
    for (const target of pages) {
      await page.goto(`${origin}/dashboard${target ? `/${target}` : ''}`);
      await page.waitForLoadState('networkidle');
      await page.locator('main').waitFor();
      assert.equal(await page.getByText('This section couldn’t load.').count(), 0, `${target} failed to render`);
      const views = [[target, null]];
      if (target === 'finance?view=budgets&budget=planner') views.push([`${target} (quarterly rollup)`, 'Quarterly']);
      for (const [name, period] of views) {
        if (period) {
          await page.getByRole('button', { name: period, exact: true }).click();
          await page.getByText('Monthly breakdown', { exact: true }).click();
          await page.locator('.budget-planner-rollup').waitFor();
        }
        const problems = await auditPage(page, appearance);
        for (const problem of problems) failures.push(`${appearance} /dashboard/${name}: ${problem}`);
      }
      if (target === 'habits?view=calendar') {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('.habit-calendar-day').first().waitFor();
        const problems = await auditPage(page, appearance);
        for (const problem of problems) failures.push(`${appearance} /dashboard/${target} (phone): ${problem}`);
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      if (target === 'finance?view=dashboard') {
        const metrics = page.locator('.finance-overview-metric');
        const columns = async () => new Set(await metrics.evaluateAll(tiles =>
          tiles.map(tile => tile.getBoundingClientRect().x))).size;
        assert.equal(await columns(), 4);
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          assert.equal(await columns(), 2);
          assert.equal(await page.locator('.financial-dashboard .transactions-list .finance-record-trigger').count(), 6);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Finance Overview clips at ${width}px`);
          const height = Math.ceil((await page.locator('main').boundingBox()).height);
          if (width === 390) {
            assert.ok(height <= 1400, `${appearance} Finance Overview is ${height}px tall`);
            console.log(`${appearance} Finance Overview at ${width}px: ${height}px with six transactions`);
          }
          for (const disclosure of ['Budget Overview (3)', 'Savings Goals (3)']) {
            await page.getByText(disclosure, { exact: true }).click();
          }
          const problems = await auditPage(page, appearance);
          for (const problem of problems) failures.push(`${appearance} /dashboard/${target} (${width}px): ${problem}`);
          for (const disclosure of ['Budget Overview (3)', 'Savings Goals (3)']) {
            await page.getByText(disclosure, { exact: true }).click();
          }
        }
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      if (target === 'finance?view=budgets&budget=planner') {
        await page.getByRole('button', { name: 'Monthly', exact: true }).click();
        await page.locator('.budget-planner-editable').waitFor();
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          const planner = page.getByRole('region', { name: 'Budget planner', exact: true });
          const rows = planner.locator('.budget-plan-row');
          await rows.first().waitFor();
          assert.equal(await rows.count(), 2);
          assert.equal(await page.getByText('Budget planner', { exact: true }).filter({ visible: true }).count(), 1);
          await rows.first().getByRole('button', { name: 'Salary planned income: $6,400.00' }).waitFor();
          assert.match(await rows.first().innerText(), /\$3,200\.00 below plan/);
          assert.ok(await rows.first().locator('.budget-spending-track').isVisible());
          const actions = await rows.first().getByRole('button', { name: 'Actions for Salary income' }).boundingBox();
          assert.ok(actions && actions.width >= 44 && actions.height >= 44,
            `Budget row actions need a 44px touch target at ${width}px: ${JSON.stringify(actions)}`);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Budget Planner clips at ${width}px`);
          const height = Math.ceil((await page.locator('main').boundingBox()).height);
          if (width === 390) {
            assert.ok(height <= 1500, `${appearance} Budget Planner is ${height}px tall`);
            console.log(`${appearance} Budget Planner at ${width}px: ${height}px with two categories`);
          }
          const problems = await auditPage(page, appearance);
          for (const problem of problems) failures.push(`${appearance} /dashboard/${target} (${width}px): ${problem}`);
        }
        await page.setViewportSize({ width: 1280, height: 900 });
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
assert.deepEqual(failures, [], `Card visibility problems:\n${failures.join('\n')}`);
console.log(`Card edges and text contrast verified in light and dark mode on ${pages.length} screens.`);
