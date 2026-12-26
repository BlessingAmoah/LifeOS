import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { createServer } from 'vite';
import React from 'react';
import { renderToPipeableStream, renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, createMemoryRouter } from 'react-router-dom';

test('sign-in keeps dashboard view context without forwarding private or external destinations', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { signInDestination, signInUrl } = await server.ssrLoadModule('/src/utils/signInDestination.ts');
  const date = '2027-04-03';
  const login = new URL(signInUrl('/dashboard/tasks', `?view=weekly&date=${date}&year=2027&notes=private`), 'https://app.example');
  assert.equal(login.searchParams.get('next'), `/dashboard/tasks?view=weekly&date=${date}&year=2027`);
  assert.equal(signInDestination('//external.example', '?view=weekly'), '/dashboard');
  assert.equal(signInDestination('/dashboard/unknown', ''), '/dashboard');
  assert.equal(signInDestination('/dashboard/finance', '?view=transactions&panel=import&gmail=private'),
    '/dashboard/finance?view=transactions&panel=import');
  assert.equal(signInDestination('/dashboard/planner/calendar', `?view=habits&date=${date}`),
    `/dashboard/planner/calendar?view=habits&date=${date}`);
});

test('a task link restores its dated plan and shows action panel triggers for open and completed tasks', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Tasks } = await server.ssrLoadModule('/src/pages/Tasks.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(['planner-tasks', 'weekly', '2027-05-31', undefined], [
    { id: 'target', title: 'Call the office', notes: 'Bring the form', completed_at: null },
    { id: 'done', title: 'Book the appointment', notes: '', completed_at: '2027-05-31T12:00:00Z' },
  ]);
  const html = renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(MemoryRouter, { initialEntries: ['/dashboard/tasks?view=weekly&date=2027-06-03&task=target'] },
      React.createElement(Tasks)))).replace(/<!--.*?-->/g, '');
  assert.match(html, /Selected task.*<details open="">.*Bring the form/);
  assert.match(html, /aria-label="Actions for Call the office" aria-haspopup="dialog".*Completed \(1\).*aria-label="Actions for Book the appointment" aria-haspopup="dialog"/);
});

test('Immigration separates pending cases and shows active expirations through day 60', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: Immigration } = await server.ssrLoadModule('/src/pages/Immigration.tsx');
  const client = new QueryClient();
  t.after(() => client.clear());
  const { addDays, format } = await import('date-fns');
  const now = new Date();
  const date = offset => format(addDays(now, offset), 'yyyy-MM-dd');
  const entry = (title, state, start, end) => ({
    id: title, case_type: title, current_status: state, start_date: date(start), end_date: end === null ? null : date(end),
  });
  client.setQueryData(['status-timeline'], [
    entry('Pending Renewal', 'pEnDiNg review', 0, 10),
    entry('Biometrics Case', 'Biometrics scheduled', -3, null),
    entry('Decision Case', 'Waiting for decision', -3, null),
    entry('Closed Case', 'Denied', -3, null),
    entry('Future Status', 'Active', 1, 2),
    entry('Expired Permit', 'Active', -3, -1),
    entry('Over Sixty', 'Active', -3, 61),
    entry('Ongoing Permit', 'Active', -3, null),
    entry('Due in Sixty', 'Active', -3, 60),
    entry('Work Permit', ' active ', -3, 0),
  ]);
  client.setQueryData(['deadlines-reminders'], []);
  client.setQueryData(['document-checklist'], [
    { id: 'renewal-card', document_name: 'Renewal card', expiry_date: `${date(7)}T00:00:00.000Z`, status: 'submitted' },
    { id: 'missing-card', document_name: 'Missing card', expiry_date: date(7), status: 'missing' },
  ]);
  client.setQueryData(['uploaded-documents'], [
    { id: 'residence', file_name: 'Residence card', expiry_date: date(60) },
    { id: 'passport', file_name: 'Far future passport', expiry_date: date(61) },
  ]);
  client.setQueryData(['immigration-appointments'], [
    { id: 'one', title: 'Upcoming interview', appointment_date: date(0), status: 'scheduled' },
    { id: 'two', title: 'Past biometrics', appointment_date: date(-1), status: 'scheduled' },
  ]);
  const render = (view, query = '') => renderToString(React.createElement(QueryClientProvider, { client },
    React.createElement(MemoryRouter, { initialEntries: [`/dashboard/immigration?view=${view}${query}`] },
      React.createElement(Immigration))
  )).replace(/<!--.*?-->/g, '');
  const overview = render('dashboard');
  const cases = overview.match(/<section [^>]*aria-labelledby="immigration-overview"[^>]*>.*?<\/section>/)?.[0];
  assert.ok(cases, 'Overview shows the Cases and status section');
  assert.match(cases, /aria-pressed="true">All open cases/);
  for (const title of ['Work Permit', 'Pending Renewal', 'Biometrics Case', 'Decision Case']) {
    assert.ok(cases.includes(`aria-label="${title}"`), `Overview includes ${title}`);
  }
  assert.match(cases, /aria-label="Ongoing Permit"(?:(?!<\/article>).)*No end date recorded/);
  assert.doesNotMatch(cases, /Future Status|Expired Permit|Closed Case/);
  const deadlines = render('deadlines');
  assert.match(deadlines, /Upcoming deadlines.*Work Permit status expires.*Today<\/time>.*Due in Sixty status expires/);
  assert.match(deadlines, /Renewal card expires.*view=documents&amp;checklistItem=renewal-card/);
  assert.match(deadlines, /Residence card expires.*view=documents&amp;upload=residence/);
  assert.doesNotMatch(deadlines, /Over Sixty|Ongoing Permit|Pending Renewal|Future Status|Expired Permit|Missing card|Far future passport/);
  const appointments = render('appointments');
  assert.match(appointments, /Next appointment.*Upcoming interview.*Appointment agenda.*Upcoming \(1\).*History \(1\)/);
  assert.doesNotMatch(appointments, /Past biometrics/);
  const linkedAppointment = render('appointments', '&appointment=two');
  assert.match(linkedAppointment, /data-highlighted="true".*Past biometrics/);
});

test('the navbar profile destination renders the profile without ending the session', async (t) => {
  const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  await t.test('Grace Log preserves the linked pillar and groups compact entries by their stored quarter', async (t) => {
    const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
    t.after(() => server.close());
    const { default: EvidenceOfGrace } = await server.ssrLoadModule('/src/pages/EvidenceOfGrace.tsx');
    const client = new QueryClient();
    t.after(() => client.clear());
    client.setQueryData(['evidence-of-grace', 'christian_life'], [{
      id: 'grace-entry', pillar: 'christian_life', title: 'A timely call',
      description: 'A friend called to encourage me.', testimony: 'I felt less alone.',
      quarter: 'Q3', year: 2026, created_at: '2026-11-29T18:00:00Z',
    }, {
      id: 'later-quarter', pillar: 'christian_life', title: 'A quiet moment',
      description: 'Time to pause.', testimony: null,
      quarter: 'Q4', year: 2026, created_at: '2026-11-28T18:00:00Z',
    }]);
    const html = renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(MemoryRouter, { initialEntries: ['/dashboard/evidence-of-grace?pillar=christian_life'] },
        React.createElement(EvidenceOfGrace))
    )).replace(/<!--.*?-->/g, '');
    assert.match(html, /href="\/dashboard\/christian-life"[^>]*>Back to Christian Life/);
    assert.match(html, /<option value="christian_life" selected="">Christian Life<\/option>/);
    assert.match(html, /2026 · Q4 \(1\).*A quiet moment.*2026 · Q3 \(1\).*A timely call.*Has testimony/);
    assert.doesNotMatch(html, /I felt less alone/);
  });

  await t.test('Quarterly Audit resumes saved progress, counts only completed pillars, and honors deep links', async (t) => {
    const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
    t.after(() => server.close());
    const { default: QuarterlyAudit } = await server.ssrLoadModule('/src/pages/QuarterlyAudit.tsx');
    const client = new QueryClient();
    t.after(() => client.clear());
    client.setQueryData(['current-quarter'], { quarter: 'Q4', year: 2026 });
    for (const pillar of ['identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth']) {
      client.setQueryData(['quarterly-audit', pillar, 'Q4', 2026], null);
    }
    client.setQueryData(['quarterly-audit', 'employment', 'Q4', 2026], { completed_at: '2026-11-25' });
    client.setQueryData(['quarterly-audit', 'finance', 'Q4', 2026], {
      completed_at: null, vision: 'Build a buffer', next_commitments: ['Review the budget each Friday'],
    });
    const render = path => renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(QuarterlyAudit))
    )).replace(/<!--.*?-->/g, '');
    const html = render('/dashboard/quarterly-audit');
    assert.match(html, /1 of 7 pillars completed/);
    assert.match(html, /Resume review.*<h3>Finance<\/h3>.*data-status="In progress">In progress/);
    assert.doesNotMatch(html, /<textarea[^>]*>Build a buffer<\/textarea>/);
    const commitments = render('/dashboard/quarterly-audit?auditView=commitments');
    assert.match(commitments, /From this audit.*Review the budget each Friday/);
    const linked = render('/dashboard/quarterly-audit?pillar=christian_life');
    assert.match(linked, /<h2[^>]*>Christian Life<\/h2>.*data-status="Not started">Not started/);
    assert.match(linked, /href="\/dashboard\/christian-life"[^>]*>Back to Christian Life/);
    assert.doesNotMatch(linked, /<textarea[^>]*>Build a buffer<\/textarea>/);
  });

  await t.test('Immigration defaults to active deadlines and uses the calendar date supplied by the API', async (t) => {
    const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
    t.after(() => server.close());
    const { default: Immigration } = await server.ssrLoadModule('/src/pages/Immigration.tsx');
    const client = new QueryClient();
    t.after(() => client.clear());
    const { addDays, format } = await import('date-fns');
    const today = new Date();
    const calendarDate = offset => format(addDays(today, offset), 'yyyy-MM-dd');
    client.setQueryData(['deadlines-reminders'], [
      { id: 'later', title: 'Renew permit', deadline_date: calendarDate(7), deadline_type: 'Renewal' },
      { id: 'done', title: 'Paid fee', deadline_date: calendarDate(-3), completed: true, deadline_type: 'Fee' },
      { id: 'now', title: 'Submit form', deadline_date: `${calendarDate(-1)}T23:00:00Z`, deadline_calendar_date: calendarDate(0), deadline_type: 'Filing' },
      { id: 'late', title: 'Book appointment', deadline_date: calendarDate(-2), deadline_type: 'Appointment' },
    ]);
    const render = path => renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(Immigration))
    )).replace(/<!--.*?-->/g, '');
    const html = render('/dashboard/immigration');
    assert.match(html, /Overdue \(1\).*Book appointment.*Upcoming deadlines.*Today \(1\).*Submit form.*Today<\/time>.*Next 7 days \(1\).*Renew permit/);
    assert.doesNotMatch(html, /Paid fee/);
    const completed = render('/dashboard/immigration?view=deadlines&deadline=done');
    assert.match(completed, /Completed \(1\).*data-highlighted="true".*Paid fee/);
    assert.doesNotMatch(completed, /Renew permit/);
  });

  await t.test('Employment overview surfaces the oldest open application without treating closed entries as follow-ups', async (t) => {
    const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
    t.after(() => server.close());
    const { default: Career } = await server.ssrLoadModule('/src/pages/Career.tsx');
    const { careerApplicationsQuery } = await server.ssrLoadModule('/src/pages/CareerApplications.tsx');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    t.after(() => client.clear());
    client.setQueryData(['interview-prep', 'next-schedule', Intl.DateTimeFormat().resolvedOptions().timeZone], null);
    client.setQueryData(careerApplicationsQuery(null).queryKey, [
      { id: 'later', company: 'Later Company', role: 'Developer', stage: 'applied', application_date: '2026-03-01' },
      { id: 'closed', company: 'Closed Company', role: 'Developer', stage: 'withdrawn', application_date: '2026-01-01' },
      { id: 'open', company: 'Open Company', role: 'Developer', stage: 'screening', application_date: '2026-02-01' },
    ]);
    const html = renderToString(React.createElement(QueryClientProvider, { client },
      React.createElement(MemoryRouter, null, React.createElement(Career)))).replace(/<!--.*?-->/g, '');
    assert.match(html, /aria-label="Employment views"/);
    const upNext = html.match(/<section[^>]*aria-labelledby="career-follow-up-title"[^>]*>(.*?)<\/section>/s)?.[1];
    assert.ok(upNext);
    assert.match(upNext, /Application follow-up.*Developer at Open Company.*Oldest open application/s);
    assert.doesNotMatch(upNext, /Closed Company|Later Company/);
    assert.doesNotMatch(html, /Closed Company/);
  });
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  t.after(() => {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else delete globalThis.localStorage;
  });
  const { default: Navbar } = await server.ssrLoadModule('/src/components/Navbar.tsx');
  const { default: App, appRoutes } = await server.ssrLoadModule('/src/App.tsx');
  const { useAuthStore } = await server.ssrLoadModule('/src/context/AuthContext.tsx');
  useAuthStore.getState().setAuth({ id: 'test-user', email: 'test@example.com', is_verified: true }, 'test-token');
  Object.assign(useAuthStore.getInitialState(), useAuthStore.getState());
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  t.after(() => client.clear());
  const profile = { email: 'test@example.com', full_name: 'Test User', phone_numbers: [] };
  client.setQueryData(['profile'], profile);
  const wrap = (child) => React.createElement(QueryClientProvider, { client }, child);
  const navbar = renderToString(wrap(
    React.createElement(MemoryRouter, { initialEntries: ['/dashboard'] }, React.createElement(Navbar))
  ));
  const profileLink = navbar.match(/<a\b[^>]*>Profile<\/a>/)?.[0];
  const destination = profileLink?.match(/href="([^"]+)"/)?.[1];
  assert.equal(destination, '/dashboard/profile', navbar);

  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = {
    document: {},
    location: { pathname: destination, search: '', hash: '', origin: 'http://localhost' },
    history: { state: { idx: 0 }, replaceState() {}, pushState() {} },
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.document = { defaultView: globalThis.window };
  t.after(() => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  });
  const renderApp = path => new Promise((resolve, reject) => {
    const stream = new PassThrough();
    const { pipe } = renderToPipeableStream(wrap(React.createElement(App, {
      router: createMemoryRouter(appRoutes, { initialEntries: [path] }),
    })), { onAllReady: () => pipe(stream), onError: reject });
    text(stream).then(resolve, reject);
  });
  const html = await renderApp(destination);
  assert.match(html, /aria-pressed="true"[^>]*>Account<\/button>/);
  assert.match(html, /aria-label="Profile settings"/);
  assert.match(html, /Test User/);
  assert.match(await renderApp(`${destination}?view=privacy`),
    /<h2 id="finance-data-export-title">Download Finance data<\/h2>.*Not a full LifeOS backup/);
  assert.equal(useAuthStore.getState().isAuthenticated, true);
  assert.equal(useAuthStore.getState().token, 'test-token');
  for (const [path, pillar, heading] of [
    ['/dashboard/christian-life', 'christian_life', 'Rule of Life'],
    ['/dashboard/personal', 'personal_growth', 'Learning Themes'],
  ]) {
    client.setQueryData(['growth-content', pillar, 'editor', 'test-user'], {
      content: { [pillar === 'christian_life' ? 'upward' : 'learning_themes']: 'Saved reflection',
        [pillar === 'christian_life' ? 'scripture_anchors' : 'character_notes']: 'Featured reflection' },
      latest_section: pillar === 'christian_life' ? 'scripture_anchors' : 'character_notes',
      updated_at: '2026-01-01T10:00:00Z',
    });
    globalThis.window.location.pathname = path;
    const page = await renderApp(path);
    assert.ok(page.includes(heading), `${path} must render the intended page`);
    assert.match(page, /Saved reflection/);
    assert.doesNotMatch(page, /<textarea\b|History year/);
    const reflection = pillar === 'christian_life' ? 'Upward' : 'Learning Themes';
    assert.ok(!page.includes(`aria-label="Edit ${reflection}"`));
    assert.ok(!page.includes(`aria-label="Delete ${reflection}"`));
    assert.ok(page.includes(`quarterly-audit?pillar=${pillar}`));
    if (pillar === 'christian_life') {
      const clean = page.replace(/<!--.*?-->/g, '');
      assert.match(clean, /Isaiah 43:19 \(WEB\)<\/h2><blockquote>Behold, I will do a new thing\. It springs out now\. Don&#x27;t you know it\? I will even make a way in the wilderness, and rivers in the desert\.<\/blockquote>/);
      assert.match(clean, /Last reflection.*Faith Notes · Scripture Anchors.*Resume reflection.*Reflection workspace/);
      assert.ok(page.includes('aria-label="Read reflection: Upward"'));
      assert.ok(page.includes('aria-label="Write reflection: Inward"'));
    } else {
      assert.match(page.replace(/<!--.*?-->/g, ''), /Last reflection.*Reflections · Character Formation Notes.*Open Core Identity.*Growth workspace/);
      assert.ok(page.includes('aria-label="Read reflection: Learning Themes"'));
      assert.ok(page.includes('aria-label="Write reflection: Book Archive"'));
      assert.doesNotMatch(page, /Isaiah 43:19/);
      client.setQueryData(['growth-content', pillar, 'editor', 'test-user'], {
        content: { learning_themes: 'Recent lesson', relational_reflections: 'Older note', character_notes: 'Most recent reflection here' },
        latest_section: 'learning_themes',
        field_edit_times: {
          relational_reflections: '2026-01-01T09:00:00Z',
          character_notes: '2026-01-01T10:00:00Z',
          learning_themes: '2026-01-01T11:00:00Z',
        },
      });
      const scoped = (await renderApp(`${path}?section=reflections`)).replace(/<!--.*?-->/g, '');
      assert.match(scoped, /Last reflection.*Reflections · Character Formation Notes.*Resume reflection/);
      assert.match(scoped, /Older note.*Most recent reflection here/);
      assert.doesNotMatch(scoped, /Recent lesson|Featured reflection|Book Archive|Open Core Identity/);
    }
    assert.equal(useAuthStore.getState().isAuthenticated, true);
  }
});
