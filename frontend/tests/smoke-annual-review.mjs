import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const writeupId = 'd1c925bd-e338-431f-8467-050020270101';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const width of [320, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'America/Los_Angeles', hasTouch: width < 768 });
      page.setDefaultTimeout(5000);
      await page.clock.install({ time: new Date('2028-01-05T20:00:00Z') });
      await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture', user: { id: 'annual-fixture', is_verified: true }, lastActivityAt: Date.now() },
        version: 0,
      })));
      const goal = (id, title, fields) => ({ id, title, notes: '', completed_at: null, goal_status: null, life_area: null,
        goal_year: 2027, annual_target: null, milestones: [], ...fields });
      const resolutions = [
        goal('g-done', 'Run a half marathon', { completed_at: '2027-10-12T18:00:00Z', life_area: 'health' }),
        goal('g-partial', 'Read 24 books', { goal_status: 'partial', life_area: 'personal_development', annual_target: '24 books',
          milestones: [{ quarter: 1, title: 'Read 6 books', status: 'completed' }] }),
        goal('g-open', 'Save an emergency fund', { goal_status: 'not_completed', life_area: 'finance', annual_target: '$10,000' }),
        goal('g-late', 'Pay off the car', { completed_at: '2028-01-03T18:00:00Z', life_area: 'finance' }),
        goal('g-no-year', 'Learn to swim', { goal_year: null, life_area: 'health' }),
        goal('g-fund-next', ' save an  Emergency fund ', { life_area: 'finance', goal_year: 2028 }),
        goal('g-old', 'Learn Spanish', { goal_year: 2026, life_area: 'personal_development' }),
        goal('g-old-done', 'Paint the fence', { goal_year: 2026, completed_at: '2026-06-01T18:00:00Z' }),
      ];
      let journal = null;
      let graceFails = true;
      const writes = [];
      const reads = [];
      await page.route('**/api/**', async route => {
        const request = route.request();
        const method = request.method();
        const url = new URL(request.url());
        const path = url.pathname.replace(/^\/api/, '');
        const params = Object.fromEntries(url.searchParams);
        const body = method === 'GET' || method === 'DELETE' ? undefined : request.postDataJSON();
        if (method === 'GET') reads.push([path, params]);
        // The planner's background overlap sync can fire at any time; keep it out of the review's write log.
        else if (path !== '/planner-activities/auto-overlaps') writes.push([method, path, body]);
        if (path === '/planner-tasks' && method === 'POST') {
          resolutions.push(goal(`created-${resolutions.length}`, body.title, { life_area: body.life_area, goal_year: body.goal_year,
            annual_target: body.annual_target }));
          return route.fulfill({ status: 201 });
        }
        const status = path.match(/^\/planner-tasks\/([^/]+)\/goal-status$/);
        if (status) {
          resolutions.find(item => item.id === status[1]).goal_status = body.status;
          return route.fulfill({ status: 204 });
        }
        if (path === '/planner-tasks' && params.period === 'resolution') return route.fulfill({ json: resolutions });
        if (path === '/planner-tasks/period-review') return route.fulfill({
          json: { items: [], dated: { total: 0, completed: 0 }, breakdown: [] } });
        if (path === `/journal/entries/${writeupId}`) {
          if (method === 'PUT') {
            const { revision, ...saved } = body;
            assert.equal(revision, journal?.revision ?? 0);
            journal = { id: writeupId, ...saved, revision: revision + 1, created_at: '2028-01-05T20:00:00Z',
              updated_at: `2028-01-05T20:0${revision}:00Z`, trashed_at: null };
            const { content: _content, ...summary } = journal;
            return route.fulfill({ status: revision ? 200 : 201, json: summary });
          }
          assert.equal(params.optional, '1', 'A missing write-up is looked up without a 404');
          return route.fulfill({ json: journal });
        }
        if (path === '/learning-log') {
          assert.equal(params.year, '2027');
          return route.fulfill({ json: [
            { id: 'l1', entry_type: 'book', title: 'Atomic Habits', source: '', status: 'done', progress: '',
              key_lesson: 'Make it easy', application: 'Laid out running shoes nightly', applied_on: '2027-03-04' },
            { id: 'l2', entry_type: 'lesson', title: 'Sabbath rest', source: '', status: 'done', progress: '',
              key_lesson: 'Rest is trust', application: 'Kept Sunday afternoons offline', applied_on: '2027-09-10' },
          ] });
        }
        if (path === '/prayer-requests') {
          assert.deepEqual(params, { status: 'answered', year: '2027' });
          return route.fulfill({ json: [{ id: 'p1', title: 'New job', for_whom: '', scripture: '', notes: '', started_on: '2027-01-10',
            answered_on: '2027-06-01', answer: 'Offer arrived in June.', testimony_entry_id: null }] });
        }
        if (path === '/stewardship/evidence-of-grace') {
          assert.equal(params.year, '2027');
          if (graceFails) return route.fulfill({ status: 500, json: { error: 'Unavailable' } });
          return route.fulfill({ json: [{ id: 9, title: 'Provision in a lean month', pillar: 'finance', description: 'Rent was covered.',
            testimony: null, quarter: 'Q4', year: 2027, created_at: '2028-01-01T05:30:00Z' }] });
        }
        if (path === '/impact-notes') {
          assert.equal(params.start_date, '2027-01-01');
          return route.fulfill({ json: [
            { id: 'i1', title: 'Led the billing migration', impact_type: 'achievement', description: '', date_achieved: '2027-04-02',
              metrics: null, skills_demonstrated: null, tags: null, created_at: '2027-04-02' },
            { id: 'i2', title: 'Team award', impact_type: 'recognition', description: '', date_achieved: '2027-11-20',
              metrics: null, skills_demonstrated: null, tags: null, created_at: '2027-11-20' },
            { id: 'i3', title: 'Refactored the queue', impact_type: 'technical', description: '', date_achieved: '2027-05-20',
              metrics: null, skills_demonstrated: null, tags: null, created_at: '2027-05-20' },
          ] });
        }
        if (path === '/career-milestones') return route.fulfill({ json: [
          { id: 'm1', title: 'Promoted to Senior Engineer', milestone_type: 'promotion', achieved_date: '2027-08-15',
            description: null, impact: null, skills_gained: null, recognition: null },
        ] });
        return route.fulfill({ json: path === '/profiles' ? {} : [] });
      });
      const noOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${label} should not overflow at ${width}px`);

      const reviewUrl = `${origin}/dashboard/planner?view=review&period=yearly&date=2027-01-01`;
      await page.goto(reviewUrl);
      const review = page.getByRole('region', { name: '2027 review & 2028 preparation' });
      await review.waitFor();
      const heading = name => review.getByRole('heading', { name, exact: true });
      const stepLabel = review.locator('#planner-year-end-step');
      const stepper = review.getByRole('list', { name: 'Review steps' });
      const stepNav = review.getByRole('navigation', { name: 'Review step navigation' });
      const nextStep = name => stepNav.getByRole('button', { name: `Next: ${name}`, exact: true });
      const picks = review.getByRole('group', { name: 'Focus areas for 2027' });
      const pick = label => picks.getByRole('checkbox', { name: new RegExp(`^${label}`) });
      assert.equal(await stepLabel.textContent(), 'Step 1 of 6 · Focus areas');
      assert.equal(await stepper.getByRole('button', { name: 'Focus areas' }).getAttribute('aria-current'), 'step');
      assert.equal(await stepper.getByRole('button', { name: 'Lessons' }).isDisabled(), true, 'Later steps wait for focus areas');
      const proceed = stepNav.getByRole('button', { name: 'Continue', exact: true });
      assert.equal(await proceed.isDisabled(), true);
      assert.equal(await picks.getByRole('checkbox').count(), 11);
      await noOverflow('The focus-area step');
      for (const label of ['Health & Wellness', 'Finance & Wealth Building', 'Personal Development', 'Career & Professional Life']) await pick(label).check();
      await review.getByText('4 of 4 selected — maximum reached').waitFor();
      assert.equal(await pick('Immigration').isDisabled(), true, 'A fifth area cannot be picked');
      await pick('Career & Professional Life').uncheck();
      await review.getByText('3 of 4 selected').waitFor();
      assert.equal(await proceed.isDisabled(), false);
      await proceed.click();

      assert.equal(await stepLabel.textContent(), 'Step 2 of 6 · Lessons');
      await heading('Lessons').and(page.locator(':focus')).waitFor();
      await heading('Lessons applied (2)').waitFor();
      await review.getByText('Key lesson: Make it easy').waitFor();
      await review.getByText('How I applied it: Kept Sunday afternoons offline').waitFor();
      assert.deepEqual(await review.locator('.planner-year-end-prompts li').allTextContents(),
        ['Health & Wellness', 'Finance & Wealth Building', 'Personal Development']);
      assert.equal(await review.getByRole('link', { name: 'Write your lessons in the annual write-up' }).getAttribute('href'),
        `/dashboard/journal?entry=${writeupId}`);
      assert.equal(await stepper.getByRole('button', { name: 'Focus areas' }).getAttribute('data-done'), 'true');

      await nextStep('Testimonies').click();
      await heading('Testimonies').and(page.locator(':focus')).waitFor();
      await heading('Answered prayers (1)').waitFor();
      await review.getByText('Could not load evidence of grace.').waitFor();
      graceFails = false;
      await review.getByRole('button', { name: 'Retry evidence of grace' }).click();
      await heading('Evidence of Grace (1)').waitFor();
      await review.getByRole('link', { name: 'Provision in a lean month' }).waitFor();
      const graceDate = review.getByRole('listitem').filter({ hasText: 'Provision in a lean month' }).locator('time');
      assert.deepEqual([await graceDate.textContent(), await graceDate.getAttribute('datetime')], ['Dec 31, 2027', '2027-12-31'],
        'A Dec 31 evening entry shows its local day, not the UTC day');

      await nextStep('Achievements').click();
      for (const name of ['My goals completed for 2027 (2)', 'Employment accomplishments (2)', 'Career milestones (1)']) await heading(name).waitFor();
      assert.equal(await review.getByRole('link', { name: 'Team award' }).getAttribute('href'),
        '/dashboard/employment?view=impact&record=i2');
      assert.equal(await review.getByText('Refactored the queue').count(), 0);
      await review.getByRole('link', { name: 'Pay off the car' }).waitFor();
      await noOverflow('The achievements step');

      await nextStep('Unfinished goals').click();
      await heading('2027 goals not completed (3)').waitFor();
      const noYear = review.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Learn to swim' }) });
      await noYear.getByText(/No year set/).waitFor();
      assert.equal(await review.getByText('Learn Spanish').count(), 0);
      // The annual prompts stay below the stepped review.
      const order = await page.evaluate(() => {
        const year = document.querySelector('#planner-year-end-title');
        const writeup = document.querySelector('#planner-review-writing');
        return Boolean(year && writeup && year.compareDocumentPosition(writeup) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      assert.ok(order, 'Year-end sections should come before the annual write-up');

      const books = review.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Read 24 books' }) });
      const fund = review.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Save an emergency fund' }) });
      assert.deepEqual(await review.locator('.planner-year-end-goal strong').allTextContents(), ['Read 24 books', 'Save an emergency fund', 'Learn to swim']);
      assert.equal(await fund.getByRole('button', { name: 'Carried into 2028' }).isDisabled(), true);
      await noOverflow('The unfinished-goals step');
      await books.getByRole('button', { name: 'Carry into 2028' }).dblclick();
      await books.getByRole('button', { name: 'Carried into 2028' }).waitFor();
      assert.equal(await books.getByRole('button', { name: 'Carried into 2028' }).isDisabled(), true);
      const carries = writes.filter(([method, path]) => method === 'POST' && path === '/planner-tasks');
      assert.deepEqual(carries, [['POST', '/planner-tasks', { title: 'Read 24 books', notes: '', period: 'resolution',
        date: '2028-01-01', life_area: 'personal_development', goal_year: 2028, annual_target: '24 books' }]]);

      await fund.getByText('Not completed').waitFor();
      await fund.getByRole('button', { name: 'Let go' }).click();
      await review.getByText('Released (1) ·').waitFor();
      assert.equal(await fund.count(), 0, 'A released goal leaves the list and has no Carry or Rework');
      assert.deepEqual(writes.at(-1), ['PATCH', '/planner-tasks/g-open/goal-status', { status: 'released' }]);

      await nextStep('2028 preparation').click();
      assert.equal(await stepLabel.textContent(), 'Step 6 of 6 · 2028 preparation');
      assert.equal(await stepNav.getByRole('button', { name: /^Next/ }).count(), 0);
      const prep = review.getByRole('form', { name: '2028 preparation' });
      assert.deepEqual(await prep.locator('legend').allTextContents(),
        ['Finance & Wealth Building', 'Personal Development', 'Health & Wellness'], 'Only focus areas are shown at first');
      const showAll = prep.getByRole('button', { name: 'Show all 11 life areas' });
      await showAll.click();
      assert.equal(await prep.locator('legend').count(), 11);
      await prep.getByRole('button', { name: 'Show focus areas only' }).click();
      await prep.getByLabel('Theme for 2028').fill('Rooted and steady');
      await prep.getByLabel('Health & Wellness priority 1').fill('Sleep by 10:30');
      await prep.getByLabel('Finance & Wealth Building priority 1').fill('Max out retirement');
      await prep.getByLabel('Finance & Wealth Building priority 2').fill('Save an emergency fund');
      await stepNav.getByRole('button', { name: 'Back', exact: true }).click();
      await nextStep('2028 preparation').click();
      assert.equal(await prep.getByLabel('Theme for 2028').inputValue(), 'Rooted and steady', 'An unsaved draft survives moving between steps');
      const create = review.getByRole('button', { name: 'Create 2028 goals from this review' });
      assert.equal(await create.isDisabled(), true);
      await noOverflow('The preparation form');
      await prep.getByRole('button', { name: 'Save 2028 preparation' }).click();
      await review.getByText('Saved under “2028 preparation” in the annual review write-up.').waitFor();
      const saved = writes.filter(([method, path]) => method === 'PUT' && path === `/journal/entries/${writeupId}`);
      assert.equal(saved.length, 1);
      const blocks = saved[0][2].content.content;
      const headings = blocks.filter(block => block.type === 'heading').map(block => block.content[0].text);
      assert.deepEqual(headings.slice(0, 2), ['2028 preparation', 'Perspective & learning']);
      assert.equal(headings.at(-1), 'One decision');
      assert.equal(await prep.getByLabel('Theme for 2028').inputValue(), 'Rooted and steady');
      assert.equal(await prep.getByLabel('Finance & Wealth Building priority 2').inputValue(), 'Save an emergency fund');

      const before = writes.length;
      await create.click();
      await review.getByText('Created 2 goals; 1 already existed.').waitFor();
      assert.deepEqual(writes.slice(before).map(([, , body]) => [body.title, body.life_area, body.goal_year, body.annual_target]), [
        ['Max out retirement', 'finance', 2028, null], ['Sleep by 10:30', 'health', 2028, null],
      ]);
      const afterCreate = writes.length;
      await create.click();
      await review.getByText('Created 0 goals; 3 already existed.').waitFor();
      assert.equal(writes.length, afterCreate, 'Creating goals twice should not post duplicates');

      // Without a saved choice, focus starts from areas with saved priorities, and saved areas stay visible.
      await page.evaluate(() => localStorage.removeItem('lifeos-year-end-focus:annual-fixture:2027'));
      await page.reload();
      await review.getByText('2 of 4 selected — choose 1 more').waitFor();
      assert.deepEqual(await picks.getByRole('checkbox', { checked: true }).evaluateAll(boxes =>
        boxes.map(box => box.closest('label').querySelector('strong').textContent)), ['Finance & Wealth Building', 'Health & Wellness']);
      await pick('Identity & Character').check();
      await stepper.getByRole('button', { name: '2028 preparation' }).click();
      assert.deepEqual(await prep.locator('legend').allTextContents(),
        ['Finance & Wealth Building', 'Health & Wellness', 'Identity & Character']);
      await stepper.getByRole('button', { name: 'Focus areas' }).click();
      await pick('Health & Wellness').uncheck();
      await pick('Personal Development').check();
      await pick('Career & Professional Life').check();
      await stepper.getByRole('button', { name: '2028 preparation' }).click();
      assert.equal(await prep.getByLabel('Health & Wellness priority 1').inputValue(), 'Sleep by 10:30',
        'An area with saved priorities stays visible after it leaves the focus list');

      await stepNav.getByRole('button', { name: 'Back', exact: true }).click();
      await heading('Unfinished goals').and(page.locator(':focus')).waitFor();
      await books.getByRole('link', { name: 'Rework' }).click();
      await page.getByRole('heading', { name: 'My goals' }).waitFor();
      assert.equal(new URL(page.url()).search, '?view=goals&year=2027&goal=g-partial');
      assert.equal(await page.getByRole('combobox', { name: 'Year', exact: true }).inputValue(), '2027');
      const revised = page.locator('.planner-goal-row[data-selected]').filter({ hasText: 'Read 24 books' });
      await revised.getByRole('spinbutton', { name: 'Year' }).waitFor();
      await noOverflow('My goals');
      await page.close();
    }
    console.log('Annual review smoke passed.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise(resolve => server.httpServer.close(resolve));
}
