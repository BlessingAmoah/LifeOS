import { chromium } from 'playwright';

const dashboardViews = new Set([
  'planner', 'habits', 'finance', 'financial', 'career', 'employment', 'health', 'immigration', 'journal', 'calendar',
  'profile', 'documents', 'identity', 'personal', 'personal-growth', 'christian-life', 'evidence-of-grace',
  'quarterly-audit', 'audit', 'tasks', 'goals', 'settings',
]);
const publicRoutes = new Set(['/', '/login', '/signin', '/signup', '/register', '/faq', '/contact', '/privacy-policy', '/terms-of-service',
  '/verify-email', '/forgot-password', '/reset-password']);
const errorTypes = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'AggregateError']);

export function smokeException(url, error) {
  const pathname = new URL(url, 'http://localhost').pathname;
  const [, area, view] = pathname.split('/');
  const route = area === 'dashboard' ? view ? `/dashboard/${dashboardViews.has(view) ? view : '[other]'}` : '/dashboard'
    : publicRoutes.has(pathname) ? pathname : '[other route]';
  const type = errorTypes.has(error.name) ? error.name : 'Error';
  // App messages, query strings, record IDs, and raw stack frames may contain private data.
  const cause = /^Cannot read propert(?:y|ies) of (?:null|undefined)\b/.test(error.message) ? ' (read from null or undefined)'
    : / is not a function$/.test(error.message) ? ' (called a non-function)'
      : /^Failed to fetch dynamically imported module\b/.test(error.message) ? ' (could not load a route bundle)'
      : /^Maximum call stack size exceeded$/.test(error.message) ? ' (stack limit exceeded)' : '';
  const location = error.stack?.match(/\/assets\/[A-Za-z0-9_-]+\.js:(\d{1,8}):(\d{1,8})\b/);
  return `[browser exception] ${route}: ${type}${cause}${location ? ` (bundle line ${location[1]}, column ${location[2]})` : ''}`;
}

export async function launchSmokeBrowser(options, report = console.error) {
  const browser = await chromium.launch(options);
  const observe = page => {
    const seen = new Set();
    const emit = (url, error) => {
      const diagnostic = smokeException(url, error);
      if (!seen.has(diagnostic)) {
        seen.add(diagnostic);
        report(diagnostic);
      }
    };
    page.on('pageerror', error => emit(page.url(), error));
    page.on('console', async message => {
      if (message.type() !== 'error' || !message.text().startsWith('React Router caught the following error during render')) return;
      const url = page.url();
      const error = await message.args()[1]?.evaluate(value => value instanceof Error ? {
        name: value.name, message: value.message, stack: value.stack,
      } : null).catch(() => null);
      if (error) emit(url, error);
    });
  };
  return {
    async newPage(options) {
      const page = await browser.newPage(options);
      observe(page);
      page.context().on('page', observe);
      return page;
    },
    async newContext(options) {
      const context = await browser.newContext(options);
      context.on('page', observe);
      return context;
    },
    close: () => browser.close(),
  };
}
