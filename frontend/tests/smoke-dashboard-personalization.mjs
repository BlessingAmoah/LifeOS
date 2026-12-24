import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const setup = async (timezoneId, timestamp, appointment = null, identityStatement = '', moduleFixtures = {}, todos = []) => {
      const page = await browser.newPage({ timezoneId, viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(5000);
      const time = new Date(timestamp);
      await page.clock.install({ time });
      await page.addInitScript(() => {
        const user = localStorage.getItem('fixture-user') ?? 'first';
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id: user, is_verified: true },
            lastActivityAt: Date.now() },
          version: 0,
        }));
      });
      const calls = [];
      let profile = { identityStatement };
      const entries = [
        ...[1, 2, 3].map(id => ({ id, year: 2026, title: `Newer entry ${id}` })),
        { id: 4, year: 2024, title: 'Older entry in selected year' },
      ].map(entry => ({ ...entry, created_at: `${entry.year}-12-01T00:00:00Z`, pillar: 'identity', quarter: 'Q4' }));
      await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace(/^\/api/, '');
        calls.push([path, Object.fromEntries(url.searchParams)]);
        if (path === '/profiles' && request.method() === 'PUT') profile = request.postDataJSON();
        if (path === '/stewardship/current-quarter') {
          await route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } });
          return;
        }
        const moduleFixture = moduleFixtures[path];
        if (moduleFixture) {
          await moduleFixture.wait;
          await route.fulfill({ json: moduleFixture.json, status: moduleFixture.status });
          return;
        }
        const year = url.searchParams.get('year');
        const limit = Number(url.searchParams.get('limit') ?? entries.length);
        const fixtures = {
          '/profiles': profile,
          '/profiles/identity-records/statements': {
            yearly: `Theme for ${url.searchParams.get('date')?.slice(0, 4)}`,
            quarterly: `Quarter focus on ${url.searchParams.get('date')}`,
          },
          '/planner-tasks': url.searchParams.get('period') === 'todo' ? todos
            : [{ id: 'task', title: `Task for ${url.searchParams.get('date')}`, notes: '', completed_at: null }],
          '/stewardship/evidence-of-grace': entries.filter(entry => !year || entry.year === Number(year)).slice(0, limit),
          '/deadlines-reminders': ['2026-12-31', '2027-01-01'].map(date => ({
            id: date, title: `Deadline ${date}`, deadline_calendar_date: date, completed: false,
          })),
          '/immigration-appointments': appointment ? [appointment] : [],
          '/stewardship/growth/christian_life': { content: {}, updated_at: null },
          '/stewardship/growth/personal_growth': { content: {}, updated_at: null },
        };
        await route.fulfill({ json: fixtures[path] ?? [] });
      });
      return { page, calls };
    };

    for (const [timezone, instant, beforeFinanceMonth, afterFinanceMonth] of [
      ['America/Los_Angeles', '2027-01-01T07:59:40Z', '1', '1'],
      ['Asia/Tokyo', '2026-12-31T14:59:40Z', '12', '12'],
    ]) {
      const { page, calls } = await setup(timezone, instant);
      await page.setViewportSize({ width: 390, height: 568 });
      await page.goto(`${origin}/dashboard`);
      const planLink = date => page.getByRole('region', { name: 'Today' }).getByRole('link', { name: `Next task Task for ${date}` });
      await planLink('2026-12-31').waitFor();
      await page.getByRole('heading', { name: 'Q4 2026' }).waitFor();
      await page.getByRole('region', { name: 'Year theme' }).getByText('Theme for 2026', { exact: true }).waitFor();
      await page.getByRole('region', { name: 'Quarter theme' }).getByText('Quarter focus on 2026-12-31', { exact: true }).waitFor();
      await page.getByText('Last day of the quarter').waitFor();
      assert.equal(await page.getByRole('progressbar', { name: 'Quarter progress' }).getAttribute('value'), '100');
      const dueDate = (region, date) => page.getByRole('region', { name: region }).locator(`time[datetime="${date}"]`);
      const next = /^Upcoming/;
      assert.equal(await dueDate(next, '2026-12-31').textContent(), 'Today');
      const upcoming = page.getByRole('region', { name: 'Upcoming (2)', exact: true });
      await upcoming.getByRole('link', { name: 'Deadline 2026-12-31', exact: true }).waitFor();
      assert.equal(await upcoming.getByRole('link', { name: 'Deadline 2027-01-01', exact: true }).count(), 1);
      assert.equal(await dueDate(next, '2027-01-01').textContent(), 'Tomorrow');
      assert.ok(!calls.some(([path]) => ['/financial-dashboard', '/net-worth/live', '/stewardship/evidence-of-grace'].includes(path)),
        'Reminders should be available before offscreen finance and Grace requests start');
      await page.getByRole('region', { name: 'Your modules' }).getByRole('heading', { name: 'Finance', exact: true }).scrollIntoViewIfNeeded();
      await page.getByText('Loading savings rate…', { exact: true }).waitFor({ state: 'hidden' });
      assert.ok(calls.some(([path, query]) => path === '/financial-dashboard' && query.month === beforeFinanceMonth));
      await page.clock.runFor(21000);
      await planLink('2027-01-01').waitFor();
      assert.deepEqual(calls.filter(([path, query]) => path === '/planner-tasks' && query.period === 'daily')
        .map(([, query]) => query.date), ['2026-12-31', '2027-01-01']);
      await page.getByRole('heading', { name: 'Q1 2027' }).waitFor();
      await page.getByRole('region', { name: 'Year theme' }).getByText('Theme for 2027', { exact: true }).waitFor();
      await page.getByRole('region', { name: 'Quarter theme' }).getByText('Quarter focus on 2027-01-01', { exact: true }).waitFor();
      await page.getByText('89 days remaining').waitFor();
      assert.equal(await dueDate('Needs attention', '2026-12-31').textContent(), '1 day overdue');
      assert.equal(await dueDate(next, '2027-01-01').textContent(), 'Today');
      assert.ok(calls.filter(([path]) => path === '/financial-dashboard').every(([, query]) => query.month === afterFinanceMonth));
      assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
      await page.getByRole('link', { name: 'Open quarter theme' }).click();
      const period = page.getByRole('combobox', { name: 'Period', exact: true });
      await period.waitFor();
      assert.equal(await period.inputValue(), 'quarterly');
      assert.equal(await page.getByRole('spinbutton', { name: 'Year', exact: true }).inputValue(), '2027');
      await page.goBack();
      await page.getByRole('link', { name: 'Grace log', exact: true }).click();
      await page.getByLabel('Year', { exact: true }).waitFor();
      assert.equal(await page.getByLabel('Year', { exact: true }).locator('option[value="2028"]').count(), 1);
      await page.close();
    }

    const utc = await setup('Asia/Tokyo', '2026-12-31T23:59:40Z');
    await utc.page.goto(`${origin}/dashboard`);
    await utc.page.getByRole('region', { name: 'Today' }).locator('time[datetime="2027-01-01"]').waitFor();
    await Promise.all([
      utc.page.waitForRequest(request => {
        const { pathname, searchParams } = new URL(request.url());
        return pathname.endsWith('/financial-dashboard') && searchParams.get('month') === '1' && searchParams.get('year') === '2027';
      }),
      utc.page.clock.runFor(21000),
    ]);
    await utc.page.getByRole('region', { name: 'Today' }).locator('time[datetime="2027-01-01"]').waitFor();
    await utc.page.close();

    const due = await setup('America/Los_Angeles', '2027-01-01T07:59:40Z', null, '', {}, [
      { id: 'renew', title: 'Renew membership', due_on: '2027-01-01', notes: '', completed_at: null },
    ]);
    await due.page.goto(`${origin}/dashboard`);
    const dueLink = due.page.getByRole('region', { name: 'Today', exact: true })
      .getByRole('link', { name: 'Due today Renew membership', exact: true });
    await due.page.getByRole('link', { name: 'Next task Task for 2026-12-31', exact: true }).waitFor();
    assert.equal(await dueLink.count(), 0, 'The to-do is not due before local midnight even if the UTC date has rolled over');
    await due.page.clock.runFor(21000);
    await dueLink.click();
    const dueCard = due.page.getByRole('region', { name: 'Tasks', exact: true }).getByRole('listitem')
      .filter({ has: due.page.getByRole('checkbox', { name: 'Complete Renew membership' }) });
    await dueCard.and(due.page.locator(':focus')).waitFor();
    await dueCard.getByRole('checkbox', { name: 'Complete Renew membership' }).waitFor();
    await due.page.close();

    const layout = await setup('America/Los_Angeles', '2027-01-03T01:00:00Z', null,
      'Make room for steady progress, meaningful work, and time for the people who need me.', {
        '/journal/entries/search': { json: { entries: [], hasMore: false } },
        '/habits': { json: [
          { id: 'walk', name: 'Walk', frequency: 'weekly', calendarDataWithStatus: [] },
          { id: 'read', name: 'Read', frequency: 'daily', calendarDataWithStatus: [{ date: '2027-01-02', status: 'partial' }] },
          { id: 'journal', name: 'Journal', frequency: 'daily', calendarDataWithStatus: [{ date: '2027-01-02', status: 'completed' }] },
          { id: 'stretch', name: 'Stretch', frequency: 'daily', calendarDataWithStatus: [{ date: '2027-01-02', status: 'not_today' }] },
          { id: 'future', name: 'Plan trip', frequency: 'daily', recurring: false, scheduled_on: '2027-01-03', calendarDataWithStatus: [] },
        ] },
      });
    await layout.page.goto(`${origin}/dashboard`);
    const home = layout.page.locator('.stewardship-dashboard');
    const banner = home.getByRole('heading', { name: 'Q1 2027', level: 1 });
    const attention = home.getByRole('region', { name: /Needs attention/ });
    const grid = home.getByRole('region', { name: 'Your modules' });
    const todayActions = home.getByRole('region', { name: 'Today' });
    const task = todayActions.getByRole('link', { name: 'Next task Task for 2027-01-02' });
    const checkIn = todayActions.getByRole('link', { name: 'Check in 2 check-ins left' });
    const expense = todayActions.getByRole('link', { name: 'Log an expense' });
    const journal = todayActions.getByRole('link', { name: 'New journal entry' });
    await task.waitFor();
    await checkIn.waitFor();
    await attention.getByRole('link', { name: 'Deadline 2026-12-31' }).waitFor();
    assert.equal(await grid.getByRole('link').count(), 7);
    await banner.waitFor();
    const quarterHeader = home.locator('.dashboard-quarter');
    await quarterHeader.getByRole('link', { name: 'Open quarter theme' }).focus();
    assert.deepEqual(await quarterHeader.getByRole('heading', { level: 2 }).allTextContents(), ['Year theme', 'Quarter theme']);
    assert.equal(await quarterHeader.getByText(/Make room for steady progress|Edit current/).count(), 0);
    await layout.page.keyboard.press('Tab');
    assert.equal(await attention.locator('summary').evaluate(element => element === element.ownerDocument.activeElement), true);
    for (const [width, columns] of [[1280, 3], [768, 2], [390, 1], [320, 1]]) {
      await layout.page.setViewportSize({ width, height: 844 });
      await layout.page.evaluate(() => window.scrollTo(0, 0));
      for (const colorScheme of ['light', 'dark']) {
        await layout.page.emulateMedia({ colorScheme });
        const bounds = await grid.getByRole('link').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().toJSON()));
        assert.equal(bounds.filter(card => Math.abs(card.top - bounds[0].top) < 1).length, columns);
        assert.ok((await banner.boundingBox()).y < (await attention.boundingBox()).y);
        assert.ok((await attention.boundingBox()).y < bounds[0].top);
        assert.ok(bounds.every(card => card.x >= 0 && card.right <= width));
        assert.ok(await home.evaluate(element => element.scrollWidth <= element.clientWidth));
        const customize = await grid.getByText('Customize modules', { exact: true }).boundingBox();
        for (const link of [task, checkIn, expense, journal]) {
          const box = await link.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44 && box.y >= 0 && box.y + box.height <= Math.min(844, customize.y),
            `Daily shortcut not on first screen at ${width}px: ${JSON.stringify(box)}`);
        }
        if (width === 390) {
          const height = (await home.boundingBox()).height;
          const sections = await home.locator(':scope > *').evaluateAll(elements => elements.map(element =>
            [element.className || element.getAttribute('aria-labelledby'), Math.round(element.getBoundingClientRect().height)]));
          assert.ok(height <= 1600, `${colorScheme} Home height at 390 px: ${height}px (${JSON.stringify(sections)})`);
          console.log(`Dashboard Home at 390 px (${colorScheme}): ${Math.round(height)} px`);
        }
      }
    }
    await task.click();
    await layout.page.getByText(/^Selected task · Daily task/).waitFor();
    await layout.page.goBack();
    await checkIn.click();
    await layout.page.getByText('2 habits still to check in', { exact: true }).waitFor();
    await layout.page.goBack();
    await expense.click();
    const expenseHeading = layout.page.getByRole('heading', { name: 'New Transaction', exact: true });
    await expenseHeading.and(layout.page.locator(':focus')).waitFor();
    const expenseForm = layout.page.locator('form').filter({ has: expenseHeading });
    assert.equal(await expenseForm.locator('[name=type]').inputValue(), 'expense');
    assert.equal(await expenseForm.locator('[name=transaction_date]').inputValue(), '2027-01-02');
    await expenseForm.getByRole('button', { name: 'Cancel' }).click();
    await expenseHeading.waitFor({ state: 'hidden' });
    await layout.page.goBack();
    await journal.click();
    const editor = layout.page.getByRole('region', { name: 'Entry editor' });
    await editor.and(layout.page.locator(':focus')).waitFor();
    assert.equal(await editor.getByRole('combobox', { name: 'Entry type' }).inputValue(), 'note');
    assert.equal(await editor.getByRole('textbox', { name: 'Title', exact: true }).inputValue(), '');
    await editor.getByRole('button', { name: 'Back to folders' }).click();
    await layout.page.getByRole('heading', { name: 'Journal', exact: true }).and(layout.page.locator(':focus')).waitFor();
    await layout.page.goBack();
    await journal.waitFor();
    await layout.page.goForward();
    await layout.page.getByRole('heading', { name: 'Journal', exact: true }).waitFor();
    assert.equal(await editor.count(), 0, 'Returning to Journal should not replay the shortcut');
    await layout.page.close();

    const tile = (page, name) => page.locator('.pillar-tile').filter({
      has: page.getByRole('heading', { name, exact: true }),
    });
    const christPath = '/stewardship/growth/christian_life';
    const personalPath = '/stewardship/growth/personal_growth';
    let releaseHealth;
    const holdHealth = new Promise(resolve => { releaseHealth = resolve; });
    const live = await setup('America/Los_Angeles', '2027-01-02T18:00:00Z', null, '', {
      '/career-goals': { json: [{ title: 'Update portfolio' }] },
      '/health': { wait: holdHealth, json: [{ logged_on: '2027-01-01T00:00:00.000Z', notes: 'Private health note' }] },
      [christPath]: { json: { content: { upward: 'Private prayer note', inward: '   ' } } },
      [personalPath]: { json: { content: { learning_themes: 'Private learning note', book_archive: 'Book notes' } } },
    });
    const liveModules = live.page.getByRole('region', { name: 'Your modules' });
    const health = tile(live.page, 'Health');
    try {
      await live.page.goto(`${origin}/dashboard`);
      await health.scrollIntoViewIfNeeded();
      await health.getByText('Loading health logs…').waitFor();
      for (const name of ['Employment', 'Christian Life', 'Personal Growth']) await tile(live.page, name).scrollIntoViewIfNeeded();
      await tile(live.page, 'Employment').getByText('Active goal: Update portfolio').waitFor();
      await tile(live.page, 'Christian Life').getByText('1 saved reflection', { exact: true }).waitFor();
      await tile(live.page, 'Personal Growth').getByText('2 saved reflections', { exact: true }).waitFor();
    } finally {
      releaseHealth();
    }
    await health.getByText('Latest log: Jan 1, 2027').waitFor();
    assert.equal(await liveModules.getByText(/Private (health|prayer|learning) note/).count(), 0);
    assert.equal(await tile(live.page, 'Employment').getAttribute('href'), '/dashboard/employment?view=goals');
    assert.equal(await health.getAttribute('href'), '/dashboard/health?view=logs');
    assert.deepEqual(live.calls.find(([path]) => path === '/career-goals')?.[1], { status: 'active', limit: '1' });
    assert.deepEqual(live.calls.find(([path]) => path === '/health')?.[1], { limit: '1' });
    await liveModules.getByText('Customize modules', { exact: true }).click();
    await liveModules.getByRole('button', { name: 'Hide Health', exact: true }).click();
    live.calls.length = 0;
    await live.page.reload();
    await tile(live.page, 'Employment').scrollIntoViewIfNeeded();
    await tile(live.page, 'Employment').getByText('Active goal: Update portfolio').waitFor();
    assert.equal(await health.count(), 0);
    assert.ok(!live.calls.some(([path]) => path === '/health'));
    await liveModules.getByText('Customize modules', { exact: true }).click();
    await liveModules.getByRole('button', { name: 'Show Health', exact: true }).click();
    await health.scrollIntoViewIfNeeded();
    await health.getByText('Latest log: Jan 1, 2027').waitFor();
    await live.page.close();

    const unavailable = { status: 503, json: { error: 'Fixture unavailable' } };
    const paymentFixture = { ...unavailable };
    const alternate = await setup('America/Los_Angeles', '2027-01-01T18:00:00Z', null, '', {
      '/career-goals': unavailable,
      '/planner-tasks': unavailable,
      '/habits': unavailable,
      '/financial-accounts/payment-reminders': paymentFixture,
      [personalPath]: unavailable,
    });
    await alternate.page.goto(`${origin}/dashboard`);
    const partial = alternate.page.getByRole('region', { name: 'Upcoming (1 shown)', exact: true });
    await partial.getByRole('link', { name: 'Deadline 2027-01-01', exact: true }).waitFor();
    const retryPayments = alternate.page.getByRole('button', { name: 'Retry payments', exact: true });
    await retryPayments.waitFor();
    await partial.getByText('Could not load payments.').waitFor();
    assert.equal(await alternate.page.getByText('No upcoming items.').count(), 0);
    Object.assign(paymentFixture, { status: 200, json: [] });
    await retryPayments.click();
    await retryPayments.waitFor({ state: 'hidden' });
    await partial.getByRole('link', { name: 'Deadline 2027-01-01' }).waitFor();
    for (const name of ['Health', 'Christian Life', 'Employment', 'Personal Growth']) await tile(alternate.page, name).scrollIntoViewIfNeeded();
    await tile(alternate.page, 'Health').getByText('No health logs yet').waitFor();
    await tile(alternate.page, 'Christian Life').getByText('No reflections saved yet').waitFor();
    await tile(alternate.page, 'Employment').getByText('Career goals unavailable').waitFor();
    await tile(alternate.page, 'Personal Growth').getByText('Personal Growth reflections unavailable').waitFor();
    const unavailableToday = alternate.page.getByRole('region', { name: 'Today' });
    await unavailableToday.getByRole('link', { name: 'Plan tasks Tasks unavailable' }).waitFor();
    await unavailableToday.getByRole('link', { name: 'Check in Habits unavailable' }).waitFor();
    await alternate.page.close();

    const employment = await setup('UTC', '2026-10-19T12:00:00Z');
    let feedbackUnavailable = true;
    await employment.page.route(/\/api\/feedback-notes(?:\?[^#]*)?$/, route => {
      const { searchParams } = new URL(route.request().url());
      const earlier = searchParams.get('start_date') === '2025-01-01';
      return feedbackUnavailable && !earlier
        ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
        : route.fulfill({ json: earlier ? [] : [{
          id: 'feedback', source: 'Project retrospective', content: 'Keep the weekly demo.',
          feedback_type: 'positive', received_date: '2026-08-03',
        }] });
    });
    await employment.page.goto(`${origin}/dashboard/employment?view=feedback&year=2026`);
    const feedbackPage = employment.page;
    const feedbackRetry = feedbackPage.getByRole('button', { name: 'Retry', exact: true });
    const feedbackRecord = feedbackPage.getByRole('heading', { name: 'Project retrospective' });
    const emptyFeedback = feedbackPage.getByRole('heading', { name: 'No feedback notes yet' });
    await feedbackPage.getByRole('alert').getByText('Could not load feedback notes.').waitFor();
    assert.equal(await emptyFeedback.count(), 0);
    const addFeedback = feedbackPage.getByRole('button', { name: /^\+? ?Add Feedback$/ });
    assert.equal(await addFeedback.count(), 0);
    feedbackUnavailable = false;
    await feedbackRetry.click();
    await feedbackRecord.waitFor();
    await feedbackPage.getByLabel('Year', { exact: true }).selectOption('2025');
    await emptyFeedback.waitFor();
    assert.equal(await feedbackRecord.count(), 0);
    assert.equal(await addFeedback.count(), 1);
    feedbackUnavailable = true;
    await feedbackPage.getByLabel('Year', { exact: true }).selectOption('2026');
    const staleFeedback = feedbackPage.getByText('Could not refresh feedback notes. Showing previously loaded records.');
    await staleFeedback.waitFor();
    assert.ok(await feedbackRecord.isVisible());
    feedbackUnavailable = false;
    await feedbackRetry.click();
    await staleFeedback.waitFor({ state: 'hidden' });
    assert.ok(await feedbackRecord.isVisible());
    await feedbackPage.close();

    const { page, calls } = await setup('America/Los_Angeles', '2026-10-19T06:59:40Z',
      { id: 'visit', title: 'Synthetic appointment', appointment_date: '2026-10-19', status: 'scheduled' });
    await page.goto(`${origin}/dashboard/tasks?view=weekly`);
    await page.getByText('Oct 12 – Oct 18, 2026', { exact: true }).waitFor();
    await page.clock.runFor(21000);
    await page.getByText('Oct 19 – Oct 25, 2026', { exact: true }).waitFor();
    assert.ok(calls.some(([path, query]) => path === '/planner-tasks' && query.period === 'weekly' && query.date === '2026-10-19'));
    await page.goto(`${origin}/dashboard`);
    await page.getByRole('link', { name: 'Quarterly Audit', exact: true }).waitFor();
    const nextAppointment = page.getByRole('region', { name: /^Upcoming/ }).getByRole('link', { name: 'Synthetic appointment' });
    assert.match(await nextAppointment.getAttribute('href'), /view=appointments&appointment=visit$/);
    const showRecentEntries = async () => {
      await page.getByRole('region', { name: /Recent Grace Log/ }).getByRole('heading').scrollIntoViewIfNeeded();
      await page.getByText(/^Show recent entries \(/).click();
    };
    const recentGraceEntry = page.getByText('Newer entry 3', { exact: true });
    await showRecentEntries();
    await recentGraceEntry.waitFor();
    assert.equal(await page.getByLabel('Year', { exact: true }).count(), 0);
    await page.goto(`${origin}/dashboard?year=2025&previous=1`);
    await showRecentEntries();
    await page.getByText('Older entry in selected year').waitFor();
    assert.equal(await recentGraceEntry.count(), 0);
    assert.ok(calls.some(([path, query]) => path === '/stewardship/evidence-of-grace' && query.year === '2024' && query.limit === '3'));
    let graceUnavailable = true;
    await page.route(/\/api\/stewardship\/evidence-of-grace(?:\?[^#]*)?$/, route =>
      graceUnavailable && !new URL(route.request().url()).searchParams.has('limit')
        ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
        : route.fallback());
    await page.getByRole('link', { name: 'Grace log', exact: true }).click();
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2025&previous=1');
    const graceYear = page.getByLabel('Year', { exact: true });
    assert.equal(await graceYear.inputValue(), '2024');
    await graceYear.selectOption('2026');
    await page.waitForURL('**/dashboard/evidence-of-grace?year=2026');
    await page.getByRole('alert').getByText('Could not load grace entries.').waitFor();
    assert.equal(await page.getByText('No grace entries yet', { exact: true }).count(), 0);
    graceUnavailable = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await recentGraceEntry.waitFor();
    const graceFilters = page.getByRole('button', { name: /^Filters/ });
    const filterDialog = page.getByRole('dialog', { name: 'Filter grace entries' });
    const applyGraceFilters = async (value, search = '') => {
      await graceFilters.click();
      await filterDialog.getByLabel('Filter by pillar').selectOption(value);
      await filterDialog.getByLabel('Search entries').fill(search);
      await filterDialog.getByRole('button', { name: 'Apply filters' }).click();
      await graceFilters.and(page.locator(':focus')).waitFor();
    };
    await applyGraceFilters('identity', 'Newer entry 3');
    await page.getByText('Search: Newer entry 3', { exact: true }).waitFor();
    assert.equal(await graceYear.inputValue(), '2026');
    await recentGraceEntry.waitFor();
    await page.getByRole('button', { name: 'Clear search' }).click();
    await graceFilters.click();
    assert.equal(await filterDialog.getByLabel('Filter by pillar').inputValue(), 'identity');
    await page.keyboard.press('Escape');
    await graceFilters.and(page.locator(':focus')).waitFor();
    graceUnavailable = true;
    await applyGraceFilters('');
    await page.getByRole('alert').getByText('Showing previously loaded entries.', { exact: false }).waitFor();
    await recentGraceEntry.waitFor();
    graceUnavailable = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await page.getByText('Showing previously loaded entries.', { exact: false }).waitFor({ state: 'hidden' });
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'Home', exact: true }).click();
    await page.waitForURL('**/dashboard');

    const modules = page.getByRole('region', { name: 'Your modules' });
    const tiles = modules.locator('.pillar-tile h3');
    await modules.getByText('Customize modules', { exact: true }).click();
    await modules.getByRole('button', { name: 'Pin Health', exact: true }).click();
    await modules.getByRole('button', { name: 'Hide Finance', exact: true }).click();
    const expenseAction = page.getByRole('region', { name: 'Today' }).getByRole('link', { name: 'Log an expense' });
    await expenseAction.waitFor({ state: 'hidden' });
    await page.getByRole('region', { name: 'Today' }).getByRole('link', { name: 'New journal entry' }).waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    const sidebarFavorites = page.getByRole('navigation', { name: 'Dashboard sections' })
      .getByRole('group', { name: 'Favorites', exact: true });
    const financeFavorite = sidebarFavorites.getByRole('link', { name: 'Finance', exact: true });
    await sidebarFavorites.getByText('Manage favorites', { exact: true }).click();
    await sidebarFavorites.getByRole('combobox', { name: 'Section to pin' }).selectOption('finance');
    await sidebarFavorites.getByRole('button', { name: 'Pin favorite' }).click();
    await financeFavorite.waitFor();
    assert.equal(await tiles.getByText('Finance').count(), 0, 'A sidebar favorite must not unhide a dashboard card');
    await modules.getByRole('button', { name: 'Move Employment down', exact: true }).click();
    await page.reload();
    await tiles.first().waitFor();
    assert.deepEqual((await tiles.allTextContents()).slice(0, 4), ['Health', 'Identity', 'Immigration', 'Employment']);
    assert.equal(await tiles.getByText('Finance').count(), 0);
    await expenseAction.waitFor({ state: 'hidden' });
    await modules.locator('a[href="/dashboard/identity"]').click();
    await page.getByRole('button', { name: 'Add statement', exact: true }).click();
    await page.getByRole('textbox', { name: 'Statement', exact: true }).fill('Make steady progress');
    await page.getByRole('button', { name: 'Save statement' }).click();
    await page.getByText('Changes saved.').waitFor();
    await page.getByText('Make steady progress', { exact: true }).waitFor();
    await page.goBack();
    await page.getByRole('link', { name: 'Open quarter theme' }).waitFor();
    assert.equal(await page.getByText('Make steady progress', { exact: true }).count(), 0);
    await page.evaluate(() => localStorage.setItem('fixture-user', 'second'));
    await page.reload();
    await tiles.first().waitFor();
    assert.equal(await tiles.first().textContent(), 'Identity');
    assert.ok((await tiles.allTextContents()).includes('Finance'));
    await expenseAction.waitFor();
    assert.equal(await financeFavorite.count(), 0, 'The second account can show Finance without pinning it');
    console.log('Dashboard verified: local midnight, UTC month, week and quarter rollover, year-filtered Grace Log, identity editing, per-user module settings and live module summaries.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
