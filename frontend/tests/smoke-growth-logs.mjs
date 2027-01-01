import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const width of [320, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'UTC', hasTouch: width < 768 });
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
      ];
      const learning = [{ id: 'planned-lesson', entry_type: 'lesson', title: 'Negotiation basics', source: '', status: 'planned',
        progress: '', key_lesson: '', application: '', applied_on: null }];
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
        if (path === '/learning-log' && method === 'POST') {
          const saved = { id: `learning-${learning.length}`, ...body };
          learning.unshift(saved);
          return route.fulfill({ status: 201, json: saved });
        }
        const fixtures = { '/profiles': {}, '/prayer-requests': prayers, '/learning-log': learning,
          '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 } };
        return route.fulfill({ json: fixtures[path] ?? [] });
      });
      const noOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${label} should not overflow at ${width}px`);

      await page.goto(`${origin}/dashboard/christian-life`);
      const prayer = page.getByRole('region', { name: 'Prayer' });
      const filter = name => prayer.getByRole('group', { name: 'Show prayer requests' }).getByRole('button', { name });
      await filter('Praying (1)').waitFor();
      assert.equal(await filter('Praying (1)').getAttribute('aria-pressed'), 'true');
      await prayer.getByText('Praying · since Nov 2, 2026').waitFor();
      await filter('Answered (1)').click();
      await prayer.getByText('Answered · Jun 1, 2026').waitFor();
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
      const added = prayer.getByRole('listitem').filter({ hasText: 'Wisdom for the move' });
      await added.getByRole('button', { name: 'Mark answered' }).click();
      const answer = added.getByRole('form', { name: 'Answer for Wisdom for the move' });
      assert.equal(await answer.getByLabel('Answered on').inputValue(), '2026-12-21');
      await answer.getByLabel('How it was answered').fill('We found a home near church.');
      await answer.getByRole('button', { name: 'Mark answered' }).click();
      await added.getByText('Answered · Dec 21, 2026').waitFor();
      await filter('Answered (2)').waitFor();
      await noOverflow('Prayer cards');
      await added.getByRole('button', { name: 'Share as testimony' }).click();
      const grace = page.getByRole('dialog', { name: 'New grace entry' });
      assert.equal(await grace.getByLabel('Title').inputValue(), 'Answered prayer: Wisdom for the move');
      assert.equal(await grace.getByLabel('Pillar').inputValue(), 'christian_life');
      assert.equal(await grace.getByLabel('Short reflection').inputValue(), 'We found a home near church.');
      await grace.getByRole('button', { name: 'Save entry' }).click();
      await page.waitForFunction(() => !document.querySelector('[role="dialog"] form.grace-form'));
      await expectWrite(writes, ['PUT', '/prayer-requests/added/testimony', { testimony_entry_id: 77 }]);

      await page.goto(`${origin}/dashboard/personal?section=books`);
      const log = page.getByRole('region', { name: 'Learning log' });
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
      await log.getByText('Applied · Dec 21, 2026:').waitFor();
      assert.deepEqual(writes.at(-1)[2], { entry_type: 'course', title: 'Writing for clarity', source: '', status: 'in_progress',
        progress: 'Module 4 of 9', key_lesson: '', application: 'Rewrote the weekly update.', applied_on: '2026-12-21' });
      await log.getByText('In progress · Module 4 of 9').waitFor();
      const planned = log.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Negotiation basics' }) });
      await planned.getByText('Planned', { exact: true }).waitFor();
      assert.equal(await planned.getByText('Not applied yet').count(), 0, 'Planned entries do not show an application status');
      await log.getByLabel('Show').selectOption('book');
      await log.getByText('No books logged yet.').waitFor();
      await log.getByLabel('Show').selectOption('course');
      await log.getByRole('heading', { name: 'Writing for clarity' }).waitFor();
      await noOverflow('The learning log');
      await page.goto(`${origin}/dashboard/personal?section=reflections`);
      await page.getByRole('heading', { name: 'Reflection archive' }).waitFor();
      assert.equal(await page.getByRole('region', { name: 'Learning log' }).count(), 0, 'Reflections keep their focused view');
      await page.close();
    }
    console.log('Prayer requests, testimony sharing, and the learning log work at 320px and desktop widths.');
  } finally { await browser.close(); }
} finally { await new Promise(resolve => server.httpServer.close(resolve)); }

async function expectWrite(writes, expected) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (writes.some(write => JSON.stringify(write) === JSON.stringify(expected))) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail(`Expected write ${JSON.stringify(expected)}; saw ${JSON.stringify(writes)}`);
}
