import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const shots = process.env.GROWTH_LOGS_SHOTS;

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const runs = shots ? [[390, 'light'], [1280, 'light'], [390, 'dark'], [1280, 'dark']] : [[320, 'light'], [1280, 'light']];
    for (const [width, scheme] of runs) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'UTC', hasTouch: width < 768, colorScheme: scheme });
      page.setDefaultTimeout(5000);
      await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() },
        version: 0,
      })));
      const prayers = [
        { id: 'open', title: 'Rest for my sister', for_whom: 'Ama', scripture: '', notes: '', started_on: '2026-11-02',
          answered_on: null, answer: '', testimony_entry_id: null },
        { id: 'done', title: 'New job', for_whom: '', scripture: 'Psalm 37:5', notes: '', started_on: '2026-01-10',
          answered_on: '2026-06-01', answer: 'Offer arrived in June.', testimony_entry_id: null },
        { id: 'old', title: 'Safe travel', for_whom: '', scripture: '', notes: '', started_on: '2025-03-01',
          answered_on: '2025-04-01', answer: 'Arrived safely.', testimony_entry_id: null },
      ];
      const learning = [{ id: 'planned-lesson', entry_type: 'lesson', title: 'Negotiation basics', source: '', status: 'planned',
        progress: '', key_lesson: '', application: '', applied_on: null },
        { id: 'old-lesson', entry_type: 'book', title: 'Deep Work', source: 'Cal Newport', status: 'done',
          progress: '', key_lesson: 'Protect focus.', application: 'Blocked mornings.', applied_on: '2025-05-01' }];
      const sermons = [];
      const writes = [];
      await page.route('**/api/**', async route => {
        const request = route.request();
        const method = request.method();
        const path = new URL(request.url()).pathname.replace(/^\/api/, '');
        const body = method === 'GET' || method === 'DELETE' ? undefined : request.postDataJSON();
        if (method !== 'GET') writes.push([method, path, body]);
        if (path === '/prayer-requests' && method === 'POST') {
          const saved = { id: 'added', answered_on: null, answer: '', testimony_entry_id: null, ...body };
          prayers.unshift(saved);
          return route.fulfill({ status: 201, json: saved });
        }
        const prayerAction = path.match(/^\/prayer-requests\/([^/]+)\/(answer|testimony)$/);
        if (prayerAction) {
          const prayer = prayers.find(row => row.id === prayerAction[1]);
          Object.assign(prayer, body);
          return route.fulfill({ json: prayer });
        }
        if (path === '/stewardship/evidence-of-grace' && method === 'POST') {
          return route.fulfill({ status: 201, json: { id: 77, ...body, quarter: 'Q4', year: 2026, created_at: '2026-12-21T12:00:00Z' } });
        }
        if (path === '/sermon-notes' && method === 'POST') {
          const saved = { id: 'sermon-1', updated_at: '2026-12-21T12:00:00Z', ...body,
            excerpt: body.content.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() };
          sermons.unshift(saved);
          return route.fulfill({ status: 201, json: saved });
        }
        const sermonPath = path.match(/^\/sermon-notes\/([^/]+)$/);
        if (sermonPath) {
          const sermon = sermons.find(row => row.id === sermonPath[1]);
          if (method === 'PUT') Object.assign(sermon, body, { updated_at: '2026-12-21T12:05:00Z' });
          return route.fulfill({ json: sermon });
        }
        const learningUpdate = path.match(/^\/learning-log\/([^/]+)$/);
        if (learningUpdate && method === 'PUT') {
          const entry = learning.find(row => row.id === learningUpdate[1]);
          Object.assign(entry, body);
          return route.fulfill({ json: entry });
        }
        if (path === '/learning-log' && method === 'POST') {
          const saved = { id: `learning-${learning.length}`, ...body };
          learning.unshift(saved);
          return route.fulfill({ status: 201, json: saved });
        }
        const fixtures = { '/profiles': {}, '/prayer-requests': prayers, '/learning-log': learning,
          '/career-goals': [{ id: 'lead-goal', title: 'Lead the platform team', status: 'active' },
            { id: 'old-goal', title: 'Dropped goal', status: 'abandoned' }],
          '/sermon-notes': sermons.map(({ content: _content, ...summary }) => summary),
          '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 } };
        return route.fulfill({ json: fixtures[path] ?? [] });
      });
      const noOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${label} should not overflow at ${width}px`);

      await page.goto(`${origin}/dashboard/christian-life`);
      const prayer = page.getByRole('region', { name: 'Prayer requests' });
      const filter = name => prayer.getByRole('group', { name: 'Show prayer requests' }).getByRole('button', { name });
      await filter('All (2)').waitFor();
      assert.equal(await filter('All (2)').getAttribute('aria-pressed'), 'true');
      assert.ok(await page.evaluate(() => {
        const section = document.getElementById('faith-prayer');
        const last = [...document.querySelectorAll('h2, h3')].find(heading => /Last reflection|Reflection archive/.test(heading.textContent ?? ''));
        return !last || Boolean(section.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING);
      }), 'Prayer requests sit above the reflection content');
      const open = prayer.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Rest for my sister' }) });
      await open.getByText('For Ama · Since Nov 2, 2026').waitFor();
      assert.equal(await open.locator('.growth-status').textContent(), 'Praying');
      assert.equal(await open.getByRole('button').count(), 1, 'Secondary prayer actions live in the ⋯ menu');
      const archive = prayer.locator('details.growth-log-archive');
      assert.equal(await archive.locator('summary').textContent(), 'Archive · 1 answered before 2026');
      assert.equal(await archive.evaluate(node => node.open), false, 'The archive starts collapsed');
      assert.equal(await prayer.getByRole('heading', { name: 'Safe travel' }).isVisible(), false);
      await filter('Praying (1)').click();
      assert.equal(await prayer.getByRole('heading', { name: 'New job' }).count(), 0);
      await filter('Answered (1)').click();
      await prayer.getByText('Since Jan 10, 2026 · Answered Jun 1, 2026').waitFor();
      await filter('All (2)').click();
      await prayer.getByRole('button', { name: 'Add prayer request' }).click();
      const form = prayer.getByRole('form', { name: 'New prayer request' });
      await form.getByLabel('Prayer request').fill('Wisdom for the move');
      await form.getByLabel('For (optional)').fill('Our family');
      await noOverflow('The prayer form');
      await form.getByRole('button', { name: 'Save prayer request' }).click();
      await filter('Praying (2)').waitFor();
      assert.deepEqual(writes.at(-1), ['POST', '/prayer-requests',
        { title: 'Wisdom for the move', for_whom: 'Our family', scripture: '', notes: '', started_on: '2026-12-21' }]);
      const added = prayer.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Wisdom for the move' }) });
      await added.getByRole('button', { name: 'Actions for Wisdom for the move' }).click();
      const prayerMenu = page.getByRole('dialog', { name: 'Actions for Wisdom for the move' });
      await prayerMenu.getByRole('button', { name: 'Mark answered' }).click();
      const answer = prayerMenu.getByRole('form', { name: 'Answer for Wisdom for the move' });
      assert.equal(await answer.getByLabel('Answered on').inputValue(), '2026-12-21');
      assert.deepEqual(await answer.getByLabel('Answered on').evaluate(input => [input.min, input.max]), ['2026-12-21', '2026-12-21']);
      await answer.getByLabel('How it was answered').fill('We found a home near church.');
      await answer.getByRole('button', { name: 'Mark answered' }).click();
      await added.getByText('Answered Dec 21, 2026', { exact: false }).waitFor();
      await filter('Answered (2)').waitFor();
      assert.equal(await added.locator('.growth-status').textContent(), 'Answered');
      await noOverflow('Prayer cards');
      if (shots) await prayer.screenshot({ path: `${shots}/prayer-requests-${width}-${scheme}.png` });
      await added.getByRole('button', { name: 'Actions for Wisdom for the move' }).click();
      await prayerMenu.getByRole('button', { name: 'Share as testimony' }).click();
      const grace = page.getByRole('dialog', { name: 'New grace entry' });
      assert.equal(await grace.getByLabel('Title').inputValue(), 'Answered prayer: Wisdom for the move');
      assert.equal(await grace.getByLabel('Pillar').inputValue(), 'christian_life');
      assert.equal(await grace.getByLabel('Short reflection').inputValue(), 'We found a home near church.');
      await grace.getByRole('button', { name: 'Save entry' }).click();
      await page.waitForFunction(() => !document.querySelector('[role="dialog"] form.grace-form'));
      await expectWrite(writes, ['PUT', '/prayer-requests/added/testimony', { testimony_entry_id: 77 }]);

      await page.goto(`${origin}/dashboard/christian-life`);
      const shared = prayer.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Wisdom for the move' }) });
      assert.equal(await shared.getByRole('link', { name: 'Testimony' }).getAttribute('href'), '/dashboard/evidence-of-grace?pillar=christian_life');
      const job = prayer.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'New job' }) });
      await job.getByRole('button', { name: 'Actions for New job' }).click();
      const jobMenu = page.getByRole('dialog', { name: 'Actions for New job' });
      await jobMenu.getByRole('button', { name: 'Mark as praying' }).click();
      const reopen = page.getByRole('alertdialog', { name: 'Move back to Praying?' });
      await reopen.getByRole('button', { name: 'About this action' }).waitFor();
      await reopen.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(writes.some(([method, path]) => path === '/prayer-requests/done/reopen'), false, 'Cancel keeps the answer');
      await jobMenu.getByRole('button', { name: 'Mark as praying' }).click();
      await reopen.getByRole('button', { name: 'Move to Praying' }).click();
      await expectWrite(writes, ['POST', '/prayer-requests/done/reopen', undefined]);
      await page.getByRole('navigation', { name: 'Faith sections' }).getByRole('link', { name: 'Sermon notes' }).click();
      assert.match(page.url(), /\?section=sermons$/);
      const sermonPanel = page.getByRole('region', { name: 'Sermon notes' });
      await sermonPanel.getByText('No sermon notes yet.').waitFor();
      assert.equal(await page.getByRole('heading', { name: 'Reflection archive' }).count(), 0, 'Sermon notes keep their focused view');
      await sermonPanel.getByRole('button', { name: 'New sermon note' }).click();
      const sermonForm = sermonPanel.getByRole('form', { name: 'New sermon note' });
      assert.equal(await sermonForm.getByLabel('Date').inputValue(), '2026-12-21');
      await sermonForm.getByLabel('Sermon title').fill('The God who makes a way');
      await sermonForm.getByLabel('Preacher (optional)').fill('Pastor Ama');
      await sermonForm.getByLabel('Scripture (optional)').fill('Isaiah 43:16-21');
      for (const name of ['Bold', 'Italic', 'Bullet list', 'Numbered list', 'Checklist']) {
        await sermonForm.getByRole('group', { name: 'Text formatting' }).locator(`[title="${name}"], [aria-label="${name}"]`).first().waitFor();
      }
      const sermonBody = sermonForm.locator('.editor-content');
      await sermonBody.click();
      await page.keyboard.type('He makes a way ');
      await sermonForm.locator('[title="Bold"]').click();
      await page.keyboard.type('in the wilderness');
      await noOverflow('The sermon editor');
      if (shots) await sermonPanel.screenshot({ path: `${shots}/sermon-editor-${width}-${scheme}.png` });
      await sermonForm.getByRole('button', { name: 'Save sermon notes' }).click();
      const sermonCard = sermonPanel.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'The God who makes a way' }) });
      await sermonCard.getByText('Dec 21, 2026 · Pastor Ama').waitFor();
      await sermonCard.getByText('Scripture: Isaiah 43:16-21').waitFor();
      await sermonCard.getByText('He makes a way in the wilderness').waitFor();
      const posted = writes.find(([method, path]) => method === 'POST' && path === '/sermon-notes')[2];
      assert.match(posted.content, /He makes a way <(b|strong)>in the wilderness<\/(b|strong)>/, 'Sermon notes keep rich formatting');
      if (shots) await sermonPanel.screenshot({ path: `${shots}/sermon-notes-${width}-${scheme}.png` });
      await sermonPanel.getByRole('button', { name: 'The God who makes a way', exact: true }).click();
      const sermonEdit = sermonPanel.getByRole('form', { name: 'Edit The God who makes a way' });
      await sermonEdit.locator('.editor-content strong, .editor-content b').getByText('in the wilderness').waitFor();
      await sermonEdit.getByLabel('Church or series (optional)').fill('Advent');
      await sermonEdit.getByRole('button', { name: 'Save changes' }).click();
      await sermonCard.getByText('Dec 21, 2026 · Pastor Ama · Advent').waitFor();
      await sermonPanel.getByLabel('Search sermon notes').fill('Isaiah');
      await sermonCard.waitFor();
      await sermonPanel.getByLabel('Search sermon notes').fill('Romans');
      await sermonPanel.getByText('No sermon notes match this search.').waitFor();
      await noOverflow('Sermon notes');

      await page.goto(`${origin}/dashboard/personal?section=books`);
      const log = page.getByRole('region', { name: 'Learning log' });
      await log.getByRole('button', { name: 'About the learning log' }).waitFor();
      assert.equal(await log.getByText(/shown ·/).count(), 0, 'Learning counts live in the chips and the ⓘ note');
      await log.getByRole('button', { name: 'Add learning entry' }).click();
      const entry = log.getByRole('form', { name: 'New learning entry' });
      await entry.getByLabel('Type').selectOption('course');
      await entry.getByLabel('Title').fill('Writing for clarity');
      await entry.getByLabel('Status').selectOption('in_progress');
      await entry.getByLabel('Progress (optional)').fill('Module 4 of 9');
      assert.equal(await entry.getByLabel('Applied on').count(), 0, 'Applied date appears only with an application');
      await entry.getByLabel('How I applied it').fill('Rewrote the weekly update.');
      assert.equal(await entry.getByLabel('Applied on').inputValue(), '2026-12-21');
      await noOverflow('The learning form');
      await entry.getByRole('button', { name: 'Save entry' }).click();
      await log.getByText('Applied Dec 21, 2026:').waitFor();
      assert.deepEqual(writes.at(-1)[2], { entry_type: 'course', title: 'Writing for clarity', source: '', status: 'in_progress',
        progress: 'Module 4 of 9', key_lesson: '', application: 'Rewrote the weekly update.', applied_on: '2026-12-21',
        career_goal_id: null });
      const course = log.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Writing for clarity' }) });
      await course.getByText('Course · In progress · Module 4 of 9').waitFor();
      assert.equal(await course.locator('.growth-status').textContent(), 'Applied');
      const chips = log.getByRole('group', { name: 'Filter learning by status' });
      for (const name of ['All (2)', 'Planned (1)', 'In progress (0)', 'Completed (0)', 'Applied (1)']) await chips.getByRole('button', { name }).waitFor();
      const learningArchive = log.locator('details.growth-log-archive');
      assert.equal(await learningArchive.locator('summary').textContent(), 'Archive · 1 from earlier years');
      assert.equal(await learningArchive.evaluate(node => node.open), false);
      const planned = log.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Negotiation basics' }) });
      assert.equal(await planned.locator('.growth-status').textContent(), 'Planned');
      assert.equal(await planned.getByText('Not applied yet').count(), 0, 'Planned entries do not show an application status');
      await planned.getByRole('button', { name: 'Actions for Negotiation basics' }).click();
      const learningMenu = page.getByRole('dialog', { name: 'Actions for Negotiation basics' });
      assert.equal(await learningMenu.getByRole('button', { name: 'Mark applied' }).count(), 0, 'Planned entries cannot be marked applied');
      await learningMenu.getByRole('button', { name: 'Mark in progress' }).click();
      await expectWrite(writes, ['PUT', '/learning-log/planned-lesson', { entry_type: 'lesson', title: 'Negotiation basics', source: '',
        status: 'in_progress', progress: '', key_lesson: '', application: '', applied_on: null, career_goal_id: null }]);
      await planned.locator('.growth-status', { hasText: 'In progress' }).waitFor();
      await planned.getByRole('button', { name: 'Actions for Negotiation basics' }).click();
      await learningMenu.getByRole('button', { name: 'Mark applied' }).click();
      const apply = learningMenu.getByRole('form', { name: 'Application for Negotiation basics' });
      await apply.getByLabel('How I applied it').fill('Asked for the raise.');
      await apply.getByRole('button', { name: 'Save application' }).click();
      await planned.locator('.growth-status', { hasText: 'Applied' }).waitFor();
      await chips.getByRole('button', { name: 'Applied (2)' }).click();
      await chips.getByRole('button', { name: 'All (2)' }).click();
      await planned.getByRole('button', { name: 'Actions for Negotiation basics' }).click();
      await learningMenu.getByRole('button', { name: 'Edit entry' }).click();
      const goalPicker = learningMenu.getByLabel('Counts toward goal');
      assert.deepEqual(await goalPicker.locator('option').allTextContents(), ['No goal', 'Lead the platform team'],
        'Abandoned career goals cannot be newly linked');
      await goalPicker.selectOption({ label: 'Lead the platform team' });
      await learningMenu.getByRole('button', { name: 'Save changes' }).click();
      await planned.locator('.career-goal-link-chip', { hasText: 'Lead the platform team' }).waitFor();
      assert.equal(writes.at(-1)[2].career_goal_id, 'lead-goal');
      await page.getByRole('group', { name: 'Reflection layout' }).getByRole('button', { name: 'Grid' }).click();
      assert.equal(await log.locator('ul.growth-log-list').first().getAttribute('data-layout'), 'grid');
      if (shots) await log.screenshot({ path: `${shots}/learning-log-grid-${width}-${scheme}.png` });
      await page.getByRole('group', { name: 'Reflection layout' }).getByRole('button', { name: 'List' }).click();
      if (shots) await log.screenshot({ path: `${shots}/learning-log-${width}-${scheme}.png` });
      await log.getByRole('combobox', { name: 'Type', exact: true }).selectOption('book');
      await log.getByText('No books logged yet.').waitFor();
      await log.getByRole('combobox', { name: 'Type', exact: true }).selectOption('course');
      await log.getByRole('heading', { name: 'Writing for clarity' }).waitFor();
      await noOverflow('The learning log');
      await page.goto(`${origin}/dashboard/personal?section=reflections`);
      await page.getByRole('heading', { name: 'Reflection archive' }).waitFor();
      assert.equal(await page.getByRole('region', { name: 'Learning log' }).count(), 0, 'Reflections keep their focused view');
      await page.close();
    }
    console.log('Prayer requests, sermon notes, testimony sharing, and the learning log work at 320px and desktop widths.');
  } finally { await browser.close(); }
} finally { await new Promise(resolve => server.httpServer.close(resolve)); }

async function expectWrite(writes, expected) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (writes.some(write => JSON.stringify(write) === JSON.stringify(expected))) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(`Expected write ${JSON.stringify(expected)}; saw ${JSON.stringify(writes)}`);
}
