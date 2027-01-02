import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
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
  goal('g3', 'New laptop', '400.00', 'paused'), goal('g4', 'Future car', '750.00', 'active'),
  { ...goal('g5', 'Home fund', '0.09', 'active'), target_amount: '0.10' }, goal('g6', 'Travel fund', '4999.99', 'active')];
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
  '/financial-plans': [{ id: 'plan1', title: 'Emergency savings', plan_type: 'emergency_fund',
    current_amount: '1250.00', target_amount: '5000.00', status: 'active', priority: 'medium', target_date: '2026-12-30' }],
  '/budgets': budgets,
  '/budgets/summary': budgets,
  '/budgets/report': [
    { month: '2026-12', type: 'expense', category_key: 'groceries', category: 'Groceries', amount: '320.00',
      purchases: '330.00', refunds: '10.00', transaction_count: 2 },
    { month: '2026-12', type: 'expense', category_key: 'clothing', category: 'Clothing', amount: '-65.00',
      purchases: '0', refunds: '65.00', transaction_count: 1 },
  ],
  '/net-worth/live': { as_of: today, currencies: [{ currency: 'USD', assets: '9000.00', liabilities: '1200.00', net: '7800.00',
    missing: 0, review: 0, stale: 0 }], lines: [
    { id: 'savings', name: 'Sample savings', kind: 'account', account_type: 'savings', currency: 'USD', source: 'balance',
      status: 'included', value: '9000.00', stale: false },
    { id: 'card', name: 'Sample credit card', kind: 'account', account_type: 'credit_card', currency: 'USD', source: 'amount_owed',
      status: 'included', value: '-1200.00', stale: false },
  ] },
  '/net-worth/live/snapshots': [],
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
  '/investments/cash-activity': { start_date: '2026-01-01', end_date: '2026-11-05', flows: [], brokerage_cash: [] },
  '/investments/price-check': null,
  '/integrations/gmail': { available: true, connections: [] },
  '/habits': [{ id: 'h1', name: 'Morning prayer', frequency: 'daily', status: 'active',
    calendarDataWithStatus: [['2026-12-18', 'completed'], ['2026-12-19', 'not_completed'], ['2026-12-20', 'partial'],
      ['2026-12-21', 'not_today']].map(([date, status]) => ({ date, status })) }],
  '/health': [{ id: 'ht', logged_on: today, sleep_hours: '7.5', energy_level: 7, mood: '😌', water_liters: '1.50',
    updated_at: `${today}T12:00:00Z` }, { id: 'hp', logged_on: '2026-12-21', sleep_hours: 6, energy_level: 5 },
  { id: 'he', logged_on: '2026-12-20', sleep_hours: '5.28', steps: 0 }],
  '/health/water-goal': { target_liters: '2.00' },
  '/health/water-goals': [{ period: 'daily', target_liters: '2.00', logged_liters: '1.50' }],
  '/health-goals': [{ id: 'hg1', title: 'Sleep 7 hours', goal_type: 'sleep', target_value: 7, current_value: 6, unit: 'hours',
    status: 'active', target_date: '2027-01-31' }, { id: 'hg2', title: 'Walk daily', goal_type: 'exercise', target_value: 30,
    current_value: 30, unit: 'minutes', status: 'completed', target_date: null }],
  '/career-goals': [{ id: 'cg1', title: 'Build a portfolio case study', category: 'Portfolio', priority: 'high',
    status: 'active', target_date: '2020-12-22', created_at: '2020-12-01' },
  { id: 'cg2', title: 'Present at a community meetup', category: 'Networking', priority: 'low',
    status: 'paused', target_date: null, created_at: '2026-12-01' }],
  '/skills': [{ id: 's1', name: 'System design', category: 'Engineering', proficiency_level: 'intermediate', target_level: 'expert',
    notes: null, resources: [], created_at: '2026-01-01' }],
  '/interview-prep': [{ id: 'ci1', company: 'Cedarline Systems', role: 'Senior Platform Engineer',
    interview_date: '2026-12-23', interview_type: 'technical', stage: 'Infrastructure deep dive', outcome: 'pending',
    questions_prepared: ['How would you design a safe rollout?'], follow_up_at: '2026-12-21T18:00:00Z', follow_up_time_zone: 'UTC' }],
  '/roles': [{ id: 'cr1', title: 'Infrastructure Engineer', company: 'Cedarline Systems', role_type: 'current',
    status: 'employed', start_date: '2026-07-01', salary_range: '$120,000', updated_at: '2026-12-21' }],
  '/feedback-notes': [{ id: 'cf1', source: 'Engineering manager', feedback_type: 'improvement', received_date: '2026-12-21',
    content: 'Involve customer support earlier.', action_items: ['Invite support to the next review.'], tags: ['Delivery'] }],
  '/impact-notes': [{ id: 'ci2', title: 'Cut CI build time', impact_type: 'metric', date_achieved: '2026-12-17',
    metrics: 'Reduced median build time by 40%.', description: 'Profiled the pipeline and added dependency caching.', skills_demonstrated: ['CI/CD'] }],
  '/document-checklist': [{ id: 'c1', document_name: 'Passport copy', status: 'submitted' },
    { id: 'c2', document_name: 'Employment letter', status: 'missing' }],
  '/visa-milestones': [{ id: 'm1', title: 'STEM-OPT', milestone_type: 'Filed', milestone_date: '2026-12-10', status: 'pending',
    next_steps: 'Waiting for decision' }],
  '/status-timeline': [{ id: 'st1', case_type: 'OPT', current_status: 'Active', start_date: '2026-02-02', end_date: '2027-02-01' }],
  '/stewardship/evidence-of-grace': [{ id: 'e1', pillar: 'life_systems', title: 'Answered prayer', description: 'A clear answer.',
    testimony: '', quarter: 'Q4', year: 2026, created_at: '2026-12-18T10:00:00Z' }],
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
  '/planner-tasks/overview': [
    { id: 'p1', title: 'Renew license', period: 'todo', starts_on: null, due_on: '2026-12-23', completed_at: null },
    { id: 'p2', title: 'Previous task', period: 'daily', starts_on: '2026-12-18', due_on: null, completed_at: '2026-12-18T18:00:00Z' },
  ],
  '/planner-tasks/calendar': [
    { id: 'p1', title: 'Renew license', period: 'todo', starts_on: null, due_on: '2026-12-23', completed_at: null },
  ],
  '/planner-tasks/period-review': {
    items: [{ id: 'p2', title: 'Review the weekly plan', completed_at: '2026-12-18T18:00:00Z' }],
    dated: { completed: 0, total: 1 },
    breakdown: [],
  },
  '/journal/folders': [{ id: 'notes', name: 'Personal notes', parent_id: null },
    { id: 'weekly-notes', name: 'Weekly notes', parent_id: 'notes' }],
  '/journal/entries/search': { entries: [{ id: 'entry', title: 'Morning check-in', subtitle: 'A few notes',
    kind: 'note', folder_id: 'notes', updated_at: `${today}T12:00:00Z` }], hasMore: false },
  '/journal/entries/entry': { id: 'entry', title: 'Morning check-in', subtitle: 'A few notes', kind: 'note',
    folder_id: 'notes', revision: 1, created_at: `${today}T12:00:00Z`, updated_at: `${today}T12:00:00Z`, trashed_at: null,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Make room to write.' }] }] } },
  '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
};
const responsiveAudit = process.argv.includes('--responsive-audit');
fixtures['/planner-activities/conversions'] = { more: false, rows: [{
  id: 'archived-task', kind: 'task', title: 'Review the weekly plan', notes: 'Keep the original notes.',
  day: today, completed_at: `${today}T12:00:00Z`, converted_at: `${today}T18:00:00Z`,
  logs: [], destination: 'new-habit', destination_archived: false,
}] };
fixtures['/planner-activities/overlaps'] = { more: false, rows: [{
  task: { id: 'weekly-task', kind: 'series', title: 'Review the weekly plan', day: today, frequency: 'weekly' },
  habit: { id: 'weekly-habit', kind: 'habit', title: 'Review the weekly plan', day: today, frequency: 'weekly' },
}] };

const pages = ['', 'identity', 'christian-life', 'personal', 'evidence-of-grace', 'quarterly-audit', 'documents',
  'journal', 'journal?view=notes', 'journal?view=weekly-notes', 'journal?entry=entry', 'journal?view=trash',
  'planner', 'planner?view=conversions', 'planner?view=overlaps', 'planner?view=goals', 'planner?view=review&period=weekly',
  'planner/tasks', 'planner/tasks?view=todo', 'planner/habits', 'planner/calendar',
  ...['weekly', 'monthly', 'quarterly', 'yearly', 'resolution'].map(view => `planner/tasks?view=${view}`),
  'planner/calendar?mode=month&date=2026-12-23', 'planner/calendar?mode=day&date=2026-12-23', 'planner/calendar?mode=history&date=2026-12-23',
  ...['daily', 'todo', 'overdue', ...(responsiveAudit ? ['weekly', 'monthly', 'quarterly', 'yearly'] : []), 'resolution']
    .map(view => `tasks?view=${view}`),
  ...['today', 'weekly', 'list', 'calendar'].map(view => `habits?view=${view}`),
  ...['today', 'logs', 'trends', 'goals', 'summary'].map(view => `health?view=${view}`),
  ...['dashboard', 'goals', 'skills', 'milestones', 'applications', 'resumes', 'interviews', 'roles', 'feedback', 'impact']
    .map(view => `employment?view=${view}`),
  ...['dashboard', 'accounts', 'networth', 'transactions', 'payroll', 'receipts', 'cashflow', 'summary', 'review', 'goals',
    'investments', 'insurance', 'planning'].map(view => `finance?view=${view}`),
  'finance?view=reports&report=summary',
  'finance?view=reports&report=categories',
  'finance?view=reports&report=trends',
  'finance?view=reports&report=needs',
  ...['planner', 'limits', 'start', 'cashflow', 'needs', 'debt', 'giving', 'savings', 'portfolio',
    'rent', 'car', 'tax', 'family', 'loans', 'investments', 'ghana']
    .map(view => `finance?view=budgets&budget=${view}`),
  ...['deadlines', 'appointments', 'dashboard', 'status', 'documents', 'uploads', 'notes', 'milestones']
    .map(view => `immigration?view=${view}`),
  ...['account', 'contact', 'avatar', 'password', 'privacy'].map(view => `profile?view=${view}`)];

const auditPage = (page, theme, includeFooter = false) => page.evaluate(({ theme, includeFooter }) => {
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
        const found = [];
        for (const element of document.querySelectorAll(includeFooter ? 'main *, footer *' : 'main *')) {
          if (!visible(element)) continue;
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          if (element.matches('details > summary') && (box.width < 44 || box.height < 44)) {
            found.push(`disclosure target ${box.width} × ${box.height}px ${label(element)}`);
          }
          const radius = parseFloat(style.borderTopLeftRadius);
          const own = parse(style.backgroundColor);
          const border = parseFloat(style.borderTopWidth) >= 1 && style.borderTopStyle !== 'none' ? parse(style.borderTopColor) : null;
          if (element.matches(':focus-visible') || (includeFooter && element.matches('input:not([type="checkbox"])'))) {
            const outline = parseFloat(style.outlineWidth) >= 2 && style.outlineStyle !== 'none' ? parse(style.outlineColor) : null;
            const edge = element.matches(':focus-visible') ? outline : border;
            const backdrop = parseFloat(style.outlineOffset) < 0 ? element : element.parentElement;
            const ratio = edge ? contrast(edge, backgroundOf(backdrop)) : 1;
            if (ratio < 3) found.push(`control boundary ${ratio.toFixed(2)}:1 ${label(element)}`);
          }
          if (element.matches('.grouped-views [aria-pressed="true"], .budget-planner-controls [aria-pressed="true"], .audit-views [aria-current="page"], .audit-section [aria-pressed="true"]')) {
            const ratio = border ? contrast(border, backgroundOf(element)) : 1;
            if (ratio < 3 || !style.boxShadow.includes('inset')) found.push(`selected state ${ratio.toFixed(2)}:1 ${label(element)}`);
          }
          if (element.matches('button:is(.btn-primary, .btn-secondary, .btn-danger):disabled')) {
            const color = parse(style.color);
            const ratio = color ? contrast(color, backgroundOf(element)) : 1;
            if (ratio < 4.5 || style.opacity !== '1' || style.borderTopStyle !== 'solid' || style.cursor !== 'not-allowed') {
              found.push(`disabled state ${ratio.toFixed(2)}:1 ${label(element)}`);
            }
          }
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
      }, { theme, includeFooter });

const measureLayout = page => page.evaluate(() => {
  const visible = element => {
    const style = getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility === 'visible' && Number(style.opacity) > 0
      && !element.closest('[hidden], details:not([open]) > :not(summary)');
  };
  const controls = [...document.querySelectorAll('button, summary, select, input:not([type="hidden"]), textarea, [role="button"], a.btn-primary, a.btn-secondary, a.nav-item, label.btn-primary')].filter(visible);
  const label = element => (element.getAttribute('aria-label') || element.innerText || element.getAttribute('placeholder')
    || element.id || element.localName).trim().replace(/\s+/g, ' ').slice(0, 60);
  const short = controls.flatMap(element => {
    const targets = element.matches('input[type="checkbox"], input[type="radio"], .avatar-upload-label > input[type="file"]')
      ? [element, ...Array.from(element.labels).filter(visible)] : [element];
    if (targets.some(target => {
      const { width, height } = target.getBoundingClientRect();
      return width >= 44 && height >= 44;
    })) return [];
    const box = element.getBoundingClientRect();
    return box.width < 44 || box.height < 44 ? [`${label(element)} (${Math.round(box.width)}×${Math.round(box.height)})`] : [];
  });
  const primary = controls.find(element => element.matches('main .btn-primary'));
  const main = document.querySelector('main');
  return {
    width: innerWidth,
    path: location.pathname + location.search,
    height: Math.ceil(main.getBoundingClientRect().height),
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    short,
    primary: primary ? label(primary) : null,
    late: primary && primary.getBoundingClientRect().bottom + scrollY > 844 ? label(primary) : null,
    emoji: [...main.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(element => visible(element)
      && /\p{Extended_Pictographic}/u.test(element.textContent)).map(label),
    inlineHex: [...main.querySelectorAll('[style]')].filter(element => visible(element)
      && /#[\da-f]{3,8}\b/i.test(element.getAttribute('style'))).map(label),
    renderError: main.innerText.includes('This section couldn’t load.'),
  };
});

const firstViewport = async (result, description, width) => {
  await result.waitFor();
  const box = await result.boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 844 && box.x >= 0 && box.x + box.width <= width + 1,
    `${description} must fit the first viewport at ${width}px: ${JSON.stringify(box)}`);
};

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await launchSmokeBrowser();
const failures = [];
const layouts = [];
const nativeDialogs = [];
try {
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  for (const appearance of responsiveAudit ? ['light'] : ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
    await context.clock.setFixedTime(new Date(`${today}T18:00:00Z`));
    await context.addInitScript(mode => localStorage.setItem('lifeos-appearance', mode), appearance);
    const page = await context.newPage();
    page.on('dialog', async dialog => {
      nativeDialogs.push(`${page.url()}: ${dialog.type()}`);
      await dialog.dismiss();
    });
    for (const [path, heading, focus] of [
      ['/', 'See what needs your attention today', page.getByRole('link', { name: 'Get started' })],
      ['/login', 'Sign in', page.getByLabel('Email', { exact: true })],
    ]) {
      await page.goto(`${origin}${path}`);
      await page.getByRole('heading', { name: heading, exact: true }).waitFor();
      await focus.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      assert.ok(await focus.evaluate(el => el.matches(':focus-visible')), `${path} keyboard focus`);
      for (const problem of await auditPage(page, appearance, true)) failures.push(`${appearance} ${path}: ${problem}`);
    }
    await context.addInitScript(() => {
      localStorage.setItem('lifeos-auth', JSON.stringify({ state: { isAuthenticated: true, token: 'fixture',
        user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() }, version: 0 }));
    });
    let failLiveSnapshots = false;
    let auditReminders = false;
    await context.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '').replace(/\/$/, '');
      if (auditReminders && path === '/deadlines-reminders') {
        return route.fulfill({ json: [
          { id: 'renewal', title: 'Send renewal', deadline_calendar_date: today, completed: false, is_critical: true },
          { id: 'forms', title: 'Collect forms', deadline_calendar_date: today, completed: false },
        ] });
      }
      if (path === '/journal/entries/search' && route.request().postDataJSON().view === 'trash') {
        return route.fulfill({ json: { entries: [{ id: 'deleted-entry', title: 'Notes for the next weekly review',
          kind: 'reflection', folder_id: 'weekly-notes', trashed_at: `${today}T12:00:00Z` }], hasMore: false } });
      }
      if (path.startsWith('/stewardship/quarterly-audit/')) return route.fulfill({ json: null });
      if (failLiveSnapshots && path === '/net-worth/live/snapshots') {
        return route.fulfill({ status: 503, json: { message: 'Live snapshots temporarily unavailable' } });
      }
      return route.fulfill({ json: path in fixtures ? fixtures[path] : [] });
    });
    const liveNetWorth = page.getByRole('region', { name: 'Live net worth', exact: true });
    const retryLiveSnapshots = liveNetWorth.getByRole('button', { name: 'Retry', exact: true });
    for (const target of pages) {
      failLiveSnapshots = responsiveAudit && target === 'finance?view=networth';
      auditReminders = !responsiveAudit && !target;
      await page.goto(`${origin}/dashboard${target ? `/${target}` : ''}`);
      await page.waitForLoadState('networkidle');
      await page.locator('main').waitFor().catch(error => {
        throw new Error(`Could not load ${target || 'dashboard'} (${page.url()}): ${error.message}`);
      });
      if (target === 'journal?view=trash') await page.getByText(/Restores to Personal notes \/ Weekly notes/).waitFor();
      if (target === 'finance?view=reports&report=categories') {
        const categories = page.getByRole('region', { name: 'Report categories' });
        await categories.getByRole('article', { name: 'Clothing' }).getByText(/Net credit/).waitFor();
        await categories.getByRole('button', { name: 'Grid', exact: true }).click();
      }
      if (responsiveAudit) {
        for (const width of [320, 390, 1280]) {
          await page.setViewportSize({ width, height: 844 });
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const selectors = [
            '.btn-empty-action',
            '.financial label:has(> input[type="checkbox"])',
            '.financial .btn-retry',
          ];
          const smallTargets = await page.evaluate(() => [
            ...[...document.querySelectorAll('main input[type="checkbox"]')].filter(box => {
              const { width, height } = box.getBoundingClientRect();
              return width && (width < 24 || height < 24);
            }),
            ...[...document.querySelectorAll(['.task-list > li > a', '.grace-header > div > a', '.audit-header > a',
              '.immigration-event-list > li > a', '.immigration-overview-case h3 > a', '.habit-current-status a',
              '.daily-row strong > a', '.habit-matrix tbody .habit-matrix-name a'].join())]
              .filter(link => { const { height } = link.getBoundingClientRect(); return height && height < 44; }),
          ].map(element => element.outerHTML.slice(0, 80)));
          assert.deepEqual(smallTargets, [], `${target || 'dashboard'} checkboxes need 24px and standalone links 44px at ${width}px`);
          if (target === 'finance?view=reports&report=categories') {
            selectors.push('.finance-categories :is(button, input, select, summary):not(dialog *)');
          }
          if (target === 'finance?view=reports&report=summary') {
            const summary = page.getByRole('region', { name: 'Summary category breakdown' });
            await summary.getByRole('button', { name: 'Grid', exact: true }).click();
            selectors.push('.finance-summary button:not(dialog *)');
          }
          if (target === 'finance?view=reports&report=trends') {
            const trends = page.getByRole('region', { name: 'Spending trends' });
            await trends.getByRole('button', { name: 'Grid', exact: true }).click();
            selectors.push('.finance-trends :is(button, select):not(dialog *)');
          }
          if (target === 'finance?view=reports&report=needs') {
            const groups = page.getByRole('region', { name: 'Needs, wants and debt' });
            await groups.getByRole('button', { name: 'Grid', exact: true }).click();
            selectors.push('.finance-spending-groups :is(button, input):not(dialog *)');
          }
          if (target === 'journal?view=trash') selectors.push('.journal-trash-actions summary', '.journal-trash-title', '.journal-trash-kind select');
          if (target === 'journal' && width < 1280) {
            const search = await page.locator('.journal-workspace-search > *').evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
            assert.ok(search.every(item => item.y === search[0].y), `journal search, Search and Filters should share one row at ${width}px`);
            const filters = page.locator('.journal-workspace-search .journal-dropdown');
            await filters.locator('summary').click();
            const menu = await filters.locator('.journal-dropdown-content').boundingBox();
            assert.ok(menu.x >= 0 && menu.x + menu.width <= width, `journal Filters menu should stay on screen at ${width}px`);
            await filters.locator('summary').click();
          }
          if (target === 'journal?entry=entry') {
            const help = await page.locator('.journal-editor .visually-hidden').first().boundingBox();
            assert.ok(help.width <= 1 && help.height <= 1, 'journal editor tab help should be visually hidden');
            if (width === 1280) {
              assert.ok((await page.locator('.journal-toolbar').boundingBox()).height <= 120,
                'journal toolbar selects should size to their labels on desktop');
              const body = page.getByRole('textbox', { name: 'Entry body' });
              await body.evaluate(editor => {
                editor.focus();
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 8;
                const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0));
                const clipboardData = new DataTransfer();
                clipboardData.items.add(new File([bytes], 'shot.png', { type: 'image/png' }));
                editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
              });
              assert.equal(await body.getByRole('img', { name: 'Pasted picture' }).getAttribute('data-writing-image'), 'medium',
                'A copied picture pastes straight into a Journal entry');
              await page.locator('.journal-editor').getByText('Saved', { exact: true }).waitFor();
            } else {
              const toolbar = page.locator('.journal-toolbar');
              assert.ok((await toolbar.boundingBox()).height <= 64, `journal toolbar should be one row at ${width}px`);
              const clipped = await toolbar.locator('select, summary, .writing-insert-button').evaluateAll(controls =>
                controls.filter(control => control.scrollWidth > control.clientWidth + 1).map(control => control.textContent.slice(0, 20)));
              assert.deepEqual(clipped, [], `journal toolbar labels should not be cut off at ${width}px`);
              const colors = toolbar.locator('.journal-dropdown').first();
              await colors.locator('summary').scrollIntoViewIfNeeded();
              await colors.locator('summary').click();
              const panel = await colors.locator('.journal-dropdown-content').boundingBox();
              assert.ok(panel.x >= 0 && panel.x + panel.width <= width && panel.y >= 0 && panel.y + panel.height <= 844,
                `journal Colors menu should stay on screen at ${width}px`);
              await colors.locator('summary').click();
            }
          }
          if (target === 'evidence-of-grace') {
            await page.getByRole('button', { name: 'Grid', exact: true }).click();
            const badges = await page.locator('.grace-pillar').evaluateAll(items => items.map(badge => {
              const rect = badge.getBoundingClientRect();
              const card = badge.closest('li, article')?.getBoundingClientRect() ?? rect;
              return { lines: Math.round(rect.height / parseFloat(getComputedStyle(badge).lineHeight)), inside: rect.right <= card.right + 0.5 };
            }));
            assert.ok(badges.length && badges.every(badge => badge.lines === 1 && badge.inside),
              `Grace pillar badges should stay on one line inside their card at ${width}px: ${JSON.stringify(badges)}`);
          }
          if (target === 'health?view=logs' || target === 'health?view=goals') {
            const history = target.endsWith('logs');
            const panel = page.getByRole('region', { name: history ? 'Health logs' : 'Health goals', exact: true });
            const views = panel.getByRole('group', { name: history ? 'Health log layout' : 'Goal layout' });
            const entries = panel.getByRole('listitem');
            await entries.nth(2).waitFor();
            await views.getByRole('button', { name: 'List', exact: true }).click();
            const first = await entries.first().boundingBox();
            assert.ok((await entries.nth(1).boundingBox()).y >= first.y + first.height);
            await views.getByRole('button', { name: 'Grid', exact: true }).click();
            const [a, b, c] = await Promise.all([entries.first().boundingBox(), entries.nth(1).boundingBox(), entries.nth(2).boundingBox()]);
            const beside = (left, right) => right.x >= left.x + left.width && right.y === left.y;
            const below = (upper, lower) => lower.x === upper.x && lower.y >= upper.y + upper.height;
            if (history) {
              // History's grid is a month calendar: days sit side by side at every width, seven per week down to a four-column phone fallback.
              // The calendar's second row is always a full week (or four days in the phone fallback).
              const week = await entries.evaluateAll(days => days.map(day => day.getBoundingClientRect().toJSON())
                .filter((day, _, all) => day.y === all[7].y));
              assert.equal(week.length, width === 320 ? 4 : 7, `${target} calendar columns at ${width}px`);
              assert.ok(week.every((day, index) => index === 0 || beside(week[index - 1], day)),
                `${target} calendar should keep days side by side at ${width}px`);
              await views.getByRole('button', { name: 'List', exact: true }).click();
              const menus = await entries.evaluateAll(rows => rows.map(row => row.querySelector('.health-history-menu')?.getBoundingClientRect().toJSON()));
              assert.ok(menus.length >= 3 && menus.every(menu => menu && menu.width >= 44 && menu.height >= 44),
                `${target} rows should each have a 44px actions menu at ${width}px`);
              selectors.push('.health-history button', '.health-history input', '.health-history select');
            } else {
              assert.ok(width === 1280 ? beside(a, b) && beside(b, c) :
                width === 390 ? beside(a, b) && below(a, c) : below(a, b) && below(b, c),
              `${target} grid should adapt at ${width}px`);
              const rows = await entries.evaluateAll(cards => cards.map(card => [...card.querySelectorAll('.health-icon-action')]
                .map(control => control.getBoundingClientRect().toJSON())));
              for (const row of rows) {
                assert.equal(row.length, 2);
                assert.ok(row.every(({ y, width, height }) => y === row[0].y && width >= 44 && height >= 44),
                  `${target} actions should fit on one row at ${width}px`);
              }
            }
          }
          if (target.startsWith('planner/calendar') && !target.includes('mode=day') && !target.includes('mode=history')) {
            const modes = await page.getByRole('group', { name: 'Calendar view' }).getByRole('button').evaluateAll(buttons =>
              buttons.map(button => button.getBoundingClientRect().toJSON()));
            assert.ok(modes.length === 4 && modes.every(mode => mode.y === modes[0].y && mode.height >= 44),
              `${target} calendar modes should share one row at ${width}px`);
            if (target === 'planner/calendar') {
              await page.getByRole('status').filter({ hasText: '9 activities across 7 days' }).waitFor();
              const merged = page.getByRole('heading', { name: 'Thu, Dec 24 – Sun, Dec 27', level: 4 });
              assert.deepEqual(await merged.locator('time').evaluateAll(times => times.map(time => time.dateTime)), ['2026-12-24', '2026-12-27']);
              const habitsLine = page.getByRole('region', { name: 'Thu, Dec 24 – Sun, Dec 27' }).locator('.planner-calendar-habits');
              assert.equal(await habitsLine.getByRole('link', { name: 'Morning prayer', exact: true }).count(), 1);
            } else {
              const cells = await page.locator('.planner-month-grid > button').evaluateAll(days => days.map(day => ({
                ...day.getBoundingClientRect().toJSON(), dots: day.querySelectorAll('.planner-month-dots i').length })));
              const week = cells.filter(cell => cell.y === cells[7].y);
              assert.equal(week.length, width === 320 ? 4 : 7, `${target} month columns at ${width}px`);
              assert.ok(cells.every(cell => cell.width >= 44 && cell.height >= 44), `${target} days should be 44px targets at ${width}px`);
              assert.equal(cells[27].dots, 2, 'Dec 28 shows a dot for each activity');
            }
          }
          if (target === 'habits?view=calendar' && width === 1280) {
            await page.locator('.habit-calendar-entry').first().waitFor();
            selectors.push('.habit-calendar-entry');
            const matrix = page.getByRole('region', { name: 'Habit calendar dates' });
            assert.equal(await matrix.evaluate(region => region.scrollWidth <= region.clientWidth), true, 'The habit month fits at 1280px');
            assert.deepEqual(await matrix.locator('caption').allTextContents(), ['Dec 1–16', 'Dec 17–31']);
            assert.equal(await matrix.getByRole('link', { name: 'Morning prayer', exact: true }).count(), 2);
            await matrix.getByRole('button', { name: 'Morning prayer, December 18, 2026: Yes' }).waitFor();
          }
          if (target === 'employment?view=goals') {
            await page.getByRole('heading', { name: 'Build a portfolio case study', exact: true }).waitFor();
            selectors.push('.career-goals-panel .card-actions-trigger', '.career-goals-panel .career-goal-options button');
          }
          if (target === 'employment?view=interviews') {
            await page.getByRole('region', { name: 'Up next' }).getByText('Overdue', { exact: true }).waitFor();
            await page.getByRole('region', { name: 'Interview library' }).getByRole('heading', { name: /Cedarline Systems/ }).waitFor();
            selectors.push('.career-interview-panel button', '.career-interview-filters input', '.career-interview-filters select');
          }
          if (target === 'employment?view=roles') {
            const roles = page.getByRole('region', { name: 'Role library' });
            await roles.getByRole('heading', { name: 'Infrastructure Engineer', exact: true }).waitFor();
            await roles.getByRole('button', { name: 'Grid', exact: true }).click();
            await roles.getByText('Role details').click();
            selectors.push('.career-role-panel button', '.career-role-panel input', '.career-role-panel select', '.career-role-panel summary');
          }
          if (target === 'employment?view=feedback') {
            const feedback = page.getByRole('region', { name: 'Feedback library' });
            await feedback.getByRole('heading', { name: 'Engineering manager' }).waitFor();
            await feedback.getByRole('button', { name: 'Grid', exact: true }).click();
            await feedback.getByText('Read feedback', { exact: true }).click();
            selectors.push('.career-feedback-panel button', '.career-feedback-panel input',
              '.career-feedback-panel select', '.career-feedback-panel summary');
          }
          if (target === 'employment?view=impact') {
            const impact = page.getByRole('region', { name: 'Impact library' });
            await impact.getByRole('heading', { name: 'Cut CI build time' }).waitFor();
            await impact.getByRole('button', { name: 'Grid', exact: true }).click();
            selectors.push('.career-impact-panel button', '.career-impact-panel input', '.career-impact-panel select');
          }
          if (target === 'finance?view=accounts') {
            await page.getByRole('combobox', { name: 'Show', exact: true }).waitFor();
            selectors.push('.account-filters input', '.account-filters select', '.account-record-action', '.account-review button');
          }
          if (failLiveSnapshots) {
            await liveNetWorth.getByText('$7,800.00', { exact: true }).waitFor();
            await retryLiveSnapshots.waitFor();
          }
          if (target === 'finance?view=summary') {
            const amounts = page.getByRole('region', { name: 'Income & spending' }).locator('dd > strong');
            await amounts.first().waitFor();
            assert.deepEqual(await amounts.allTextContents(), ['+$3,115.88', '$3,200.00', '$84.12']);
            for (const amount of await amounts.all()) {
              await firstViewport(amount, 'Income & spending amount', width);
            }
          }
          if (target === 'employment?view=skills') {
            const skill = page.locator('.skill-card');
            await firstViewport(skill.getByText('2 levels to target', { exact: true }), 'Saved skill proficiency gap', width);
            assert.equal(await page.getByRole('heading', { name: 'System design', exact: true }).count(), 1);
            assert.equal(await skill.locator('.career-skill-ladder li').count(), 4);
          }
          if (target === 'immigration?view=dashboard') {
            const nextUp = page.getByRole('region', { name: 'Needs attention' });
            await firstViewport(nextUp.getByRole('link', { name: 'OPT status expires', exact: true }), 'Critical status reminder', width);
          }
          if (target === 'finance?view=planning') {
            const plan = page.getByRole('region', { name: 'Needs attention', exact: true })
              .getByRole('button', { name: /^Emergency savings/ });
            await firstViewport(plan.getByText('Recorded progress: $1,250.00 / $5,000.00', { exact: true }), 'Saved financial plan amounts', width);
            await firstViewport(plan.getByText(/25\.0% complete$/), 'Saved financial plan progress', width);
            await page.evaluate(() => window.scrollTo(0, 0));
          }
          if (target === 'finance?view=goals') {
            await page.getByText('Making progress · 50.0% complete', { exact: true }).waitFor();
            if (width === 390) {
              const plans = page.getByRole('region', { name: 'Needs attention', exact: true });
              await firstViewport(plans.getByRole('progressbar', { name: 'Emergency savings progress' }), 'Plan due soon', width);
              const type = page.getByRole('combobox', { name: 'Type', exact: true });
              await type.selectOption('savings');
              await firstViewport(page.getByText('Making progress · 50.0% complete', { exact: true }), 'Savings goal progress', width);
              assert.equal(await plans.count(), 0);
              await type.selectOption('all');
              await page.getByText('More filters', { exact: true }).click();
              const status = page.getByRole('combobox', { name: 'Status', exact: true });
              await status.selectOption('completed');
              await page.getByRole('button', { name: /^Vacation/ }).waitFor();
              assert.equal(await plans.getByRole('button', { name: /^Emergency savings/ }).count(), 0);
              await page.getByRole('button', { name: 'Reset filters' }).click();
              await page.getByText('More filters', { exact: true }).click();
              const grid = page.getByRole('button', { name: 'Grid', exact: true });
              await grid.click();
              await page.reload();
              await grid.and(page.locator('[aria-pressed=true]')).waitFor();
              await page.getByRole('button', { name: 'List', exact: true }).click();
              await page.getByRole('button', { name: /^Emergency fund/ }).waitFor();
            }
          }
          const small = await page.locator(selectors.join(',')).filter({ visible: true }).evaluateAll(controls =>
            controls.flatMap(control => {
              const { width, height } = control.getBoundingClientRect();
              return width < 44 || height < 44
                ? [`${control.getAttribute('aria-label') || control.textContent}: ${width} × ${height}`] : [];
            }));
          assert.deepEqual(small, [], `${target} at ${width}px has undersized audited controls`);
          layouts.push(await measureLayout(page));
          if (target === 'finance?view=planning') {
            await page.getByRole('button', { name: 'Actions for Emergency savings', exact: true }).press('Enter');
            await page.getByRole('dialog', { name: 'Actions for Emergency savings' }).getByRole('button', { name: 'Edit', exact: true }).click();
            const title = page.getByRole('textbox', { name: 'Title *', exact: true });
            await firstViewport(title, 'Financial plan title editor', width);
            assert.equal(await title.inputValue(), 'Emergency savings');
            const targetAmount = page.getByRole('spinbutton', { name: 'Target amount *', exact: true });
            await firstViewport(targetAmount, 'Financial plan target amount editor', width);
            assert.equal(Number(await targetAmount.inputValue()), 5000);
            const { overflow, short } = await measureLayout(page);
            assert.equal(overflow, 0, `Financial plan editor must fit at ${width}px`);
            assert.deepEqual(short, [], `Financial plan editor must have 44px controls at ${width}px`);
            await page.getByRole('button', { name: 'Cancel', exact: true }).click();
            await page.evaluate(() => window.scrollTo(0, 0));
          }
        }
        if (failLiveSnapshots) {
          failLiveSnapshots = false;
          await retryLiveSnapshots.click();
          await retryLiveSnapshots.waitFor({ state: 'hidden' });
        }
        if (target === 'profile?view=avatar') {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.getByRole('button', { name: 'Change picture', exact: true }).click();
          const [chooser] = await Promise.all([
            page.waitForEvent('filechooser'),
            page.getByText('Choose photo', { exact: true }).click(),
          ]);
          assert.ok(await chooser.element().evaluate(input => input.matches('.avatar-upload-label > input[type="file"]')));
        }
        continue;
      }
      assert.equal(await page.getByText('This section couldn’t load.').count(), 0, `${target} failed to render`);
      const views = [[target, null]];
      if (auditReminders) {
        await page.getByRole('link', { name: 'Send renewal', exact: true }).waitFor();
        await page.getByRole('button', { name: 'Snooze Collect forms', exact: true }).waitFor();
      }
      if (target === 'finance?view=payroll') {
        assert.ok(await page.getByRole('button', { name: 'Preview paystub', exact: true }).isDisabled());
      }
      if (target === 'finance?view=budgets&budget=planner') views.push([`${target} (quarterly rollup)`, 'quarterly']);
      for (const [name, period] of views) {
        if (period) {
          await page.locator('.budget-scope-picker > summary').click();
          await page.getByRole('combobox', { name: 'Period', exact: true }).selectOption(period);
          await page.getByText('Monthly breakdown', { exact: true }).click();
          await page.locator('.budget-planner-rollup').waitFor();
        }
        const problems = await auditPage(page, appearance);
        for (const problem of problems) failures.push(`${appearance} /dashboard/${name}: ${problem}`);
      }
      if (auditReminders) {
        await page.getByRole('button', { name: 'Snooze Collect forms', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Snooze Collect forms' });
        await dialog.getByRole('button', { name: 'Later today' }).click();
        await page.getByRole('button', { name: 'Restore Collect forms', exact: true }).waitFor();
        for (const problem of await auditPage(page, appearance)) failures.push(`${appearance} snoozed reminders: ${problem}`);
      }
      if (target === 'finance?view=goals') {
        await page.getByText('Paused (1)', { exact: true }).click();
        await page.getByText('Completed (1)', { exact: true }).click();
        const colors = new Map();
        for (const [name, text, percent, tone] of [
          ['New laptop', 'Under 15% · 8.0% complete', 8, 'red'],
          ['Future car', 'Getting started · 15.0% complete', 15, 'amber'],
          ['Emergency fund', 'Making progress · 50.0% complete', 50, 'blue'],
          ['Home fund', 'Almost there · 90.0% complete', 90, 'green'],
          ['Travel fund', 'Almost there · 99.9% complete', 99.9998, 'green'],
          ['Vacation', 'Fully funded · 100.0% complete', 100, 'green'],
        ]) {
          const card = page.getByRole('button', { name: new RegExp(`^${name}\\b.*Manual savings:`) });
          const label = card.getByText(text, { exact: true });
          await label.waitFor();
          const color = await label.evaluate(element => getComputedStyle(element).color);
          if (colors.has(tone)) assert.equal(color, colors.get(tone));
          colors.set(tone, color);
          const progress = await card.locator('progress').evaluate(element => element.value);
          assert.ok(Math.abs(progress - percent) < 0.00001, `${name}: expected ${percent}, got ${progress}`);
        }
        assert.equal(new Set(colors.values()).size, 4, `${appearance}: savings bands should have distinct colors`);
        await page.getByRole('button', { name: /^Home fund\b.*Manual savings:/ }).click();
        const detail = page.getByRole('dialog', { name: 'Home fund', exact: true });
        await detail.getByText('Almost there · 90.0% complete', { exact: true }).waitFor();
      }
      if (target === 'habits?view=calendar') {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('.habit-calendar-day').first().waitFor();
        const problems = await auditPage(page, appearance);
        for (const problem of problems) failures.push(`${appearance} /dashboard/${target} (phone): ${problem}`);
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      if (target === 'finance?view=dashboard') {
        const allViews = page.getByRole('navigation', { name: 'Finance views' }).getByText('More', { exact: true });
        await allViews.press('Enter');
        assert.ok(await allViews.evaluate(el => el.matches(':focus-visible')));
        await page.getByRole('button', { name: 'Overview', exact: true, pressed: true }).waitFor();
        for (const problem of await auditPage(page, appearance)) failures.push(`${appearance} Finance view picker: ${problem}`);
        await allViews.press('Escape');
        const metrics = page.locator('.finance-overview-metric');
        const measureMetrics = () => metrics.evaluateAll(tiles => tiles.map(tile => ({
          ...tile.getBoundingClientRect().toJSON(),
          amountSize: getComputedStyle(tile.querySelector('strong')).fontSize,
        })));
        const assertEqualMetrics = (boxes, width) => {
          const [net, income, expenses] = boxes;
          assert.ok(Math.max(net.width, income.width, expenses.width) - Math.min(net.width, income.width, expenses.width) < 1
            && net.height === income.height && net.height === expenses.height
            && net.amountSize === income.amountSize && net.amountSize === expenses.amountSize,
          `Overview cards and amounts should be equal-sized at ${width}px`);
        };
        const desktop = await measureMetrics();
        assertEqualMetrics(desktop, 1280);
        assert.equal(new Set(desktop.map(tile => tile.y)).size, 1);
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          const boxes = await measureMetrics();
          assertEqualMetrics(boxes, width);
          const [income, expenses, net] = boxes;
          assert.ok(net.x === income.x && net.x === expenses.x && income.bottom <= expenses.top
            && expenses.bottom <= net.top && net.bottom <= 844,
          `Overview cards should stack with all three amounts on screen at ${width}px`);
          const netHelp = page.getByRole('button', { name: 'About Net cash flow' });
          await netHelp.press('Enter');
          await page.getByRole('tooltip').getByText(/zero during a deficit/).waitFor();
          for (const problem of await auditPage(page, appearance)) failures.push(`${appearance} net cash flow details (${width}px): ${problem}`);
          await netHelp.press('Escape');
          assert.equal(await page.getByRole('region', { name: 'Recent transactions' }).locator('.finance-record-trigger').count(), 6);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Finance Overview clips at ${width}px`);
          const height = Math.ceil((await page.locator('main').boundingBox()).height);
          if (width === 390) {
            const recent = await page.getByRole('region', { name: 'Recent transactions' }).boundingBox();
            const main = await page.locator('main').boundingBox();
            assert.ok(recent.y + recent.height - main.y <= 1400,
              `${appearance} Finance Overview must keep recent transactions above the secondary summaries`);
            assert.ok(height <= 1800, `${appearance} Finance Overview is ${height}px tall with visible limits and goals`);
            console.log(`${appearance} Finance Overview at ${width}px: ${height}px with six transactions`);
          }
          const budgetCards = page.getByRole('region', { name: 'Recurring limits' });
          await budgetCards.getByText('Near limit · 84.0% used · $80.00 remaining', { exact: true }).waitFor();
          await budgetCards.getByText('130.0% used · $30.00 over budget', { exact: true }).waitFor();
          const goals = page.getByRole('region', { name: 'Savings goals' });
          await goals.getByText('Emergency fund', { exact: true }).waitFor();
          await goals.getByText('Making progress · 50.0% complete', { exact: true }).waitFor();
          const problems = await auditPage(page, appearance);
          for (const problem of problems) failures.push(`${appearance} /dashboard/${target} (${width}px): ${problem}`);
        }
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      if (target === 'finance?view=budgets&budget=planner') {
        await page.getByRole('combobox', { name: 'Period', exact: true }).selectOption('monthly');
        await page.locator('.budget-scope-picker > summary').click();
        await page.locator('.budget-planner-editable').waitFor();
        const planner = page.getByRole('region', { name: 'Budget planner', exact: true });
        for (const width of [1280, 390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          const edit = planner.getByRole('button', { name: 'Salary planned income: $6,400.00', exact: true });
          await edit.waitFor();
          const amount = await edit.boundingBox();
          assert.ok(amount && amount.height >= 44 && amount.y >= 0 && amount.y + amount.height <= 844,
            `Budget edit must fit the first viewport at ${width}px: ${JSON.stringify(amount)}`);
          if (width === 1280) continue;
          const rows = planner.locator('.budget-plan-row');
          await rows.first().waitFor();
          assert.equal(await rows.count(), 2);
          assert.equal(await page.getByText('Budget planner', { exact: true }).filter({ visible: true }).count(), 1);
          assert.match(await rows.first().innerText(), /\$3,200\.00 below plan/);
          assert.equal(await rows.first().locator('.budget-spending-track').isVisible(), false);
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
          const income = planner.getByRole('region', { name: 'Income plan', exact: true });
          const variance = income.getByText('$3,200.00 below plan', { exact: true });
          assert.equal(await variance.count(), 1);
          const incomeToggle = income.getByRole('button', { name: 'Income', exact: true });
          await incomeToggle.click();
          assert.equal(await variance.count(), 1, 'The collapsed one-row group still shows its variance');
          await incomeToggle.click();
          const compact = planner.getByRole('button', { name: 'Rows / Cards', exact: true });
          assert.equal(await compact.getAttribute('aria-pressed'), 'true');
          const compactRow = income.locator('.budget-plan-row');
          assert.equal(await variance.count(), 1);
          assert.ok(await compactRow.evaluate(row => row.scrollWidth <= row.clientWidth + 1), `Compact row clips at ${width}px`);
          await edit.click();
          await compactRow.getByRole('button', { name: 'Cancel', exact: true }).click();
          await compact.click();
          assert.equal(await compact.getAttribute('aria-pressed'), 'false');
          assert.ok(await rows.first().locator('.budget-spending-track').isVisible());
          await compact.click();
          await page.evaluate(() => window.scrollTo(0, 0));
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
if (responsiveAudit) {
  for (const width of [320, 390, 1280]) {
    const rows = layouts.filter(row => row.width === width);
    console.log(JSON.stringify({
      width,
      screens: rows.length,
      home: rows.find(row => row.path === '/dashboard').height,
      finance: rows.find(row => row.path === '/dashboard/finance?view=dashboard').height,
      overflow: rows.filter(row => row.overflow).map(row => [row.path, row.overflow]),
      undersizedScreens: rows.filter(row => row.short.length).length,
      undersizedTargets: rows.reduce((count, row) => count + row.short.length, 0),
      undersizedExamples: rows.filter(row => row.short.length).slice(0, 5).map(row => [row.path, row.short.slice(0, 3)]),
      latePrimaryActions: rows.filter(row => row.late).map(row => [row.path, row.late]),
      emojiHeadings: rows.filter(row => row.emoji.length).map(row => [row.path, row.emoji]),
      inlineHex: rows.filter(row => row.inlineHex.length).map(row => [row.path, row.inlineHex]),
      renderErrors: rows.filter(row => row.renderError).map(row => row.path),
    }));
  }
  console.log(`Native dialogs during render: ${JSON.stringify(nativeDialogs)}`);
  assert.deepEqual(nativeDialogs, [], 'Native dialogs must not interrupt rendering');
  const layoutProblems = layouts.flatMap(row => {
    const problems = [
      row.overflow && `horizontal overflow (${row.overflow}px)`,
      row.late && `primary action below 844px (${row.late})`,
      row.renderError && 'route failed to render',
      row.emoji.length > 0 && `emoji in headings (${row.emoji.join(', ')})`,
      row.inlineHex.length > 0 && `inline hex colors (${row.inlineHex.join(', ')})`,
    ];
    return problems.filter(Boolean).map(problem => `${row.path} at ${row.width}px: ${problem}`);
  });
  assert.deepEqual(layoutProblems, [], 'Audited views must meet responsive layout requirements');
  assert.deepEqual(layouts.flatMap(({ path, width, short }) =>
    short.map(control => `${path} at ${width}px: ${control}`)), [], 'Visible control targets must be at least 44 × 44px');
  // Home now shows Grace metadata and a 44px Read control without opening a disclosure.
  for (const [path, maxHeight] of [['/dashboard', 1700], ['/dashboard/finance?view=dashboard', 1800]]) {
    const view = layouts.find(row => row.width === 390 && row.path === path);
    assert.ok(view && view.height <= maxHeight, `${path} is ${view?.height ?? 'unmeasured'}px at 390px (maximum ${maxHeight}px)`);
  }
  const narrow = path => layouts.find(row => row.width === 320 && row.path === `/dashboard/${path}`);
  assert.equal(narrow('employment?view=skills').overflow, 0, 'Employment Skills should fit at 320px');
  for (const [path, action] of [
    ['finance?view=budgets&budget=start', 'Open budget planner'],
    ['profile?view=privacy', 'Download Finance data'],
  ]) {
    const row = narrow(path);
    assert.equal(row.primary, action);
    assert.equal(row.late, null, `${action} should fit within the first 844px`);
  }
} else {
  console.log(`Contrast verified in light and dark mode on ${pages.length} dashboard screens, landing, and sign-in.`);
}
