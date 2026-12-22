import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await chromium.launch();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const page = await browser.newPage({ timezoneId: 'UTC' });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-21T12:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
        lastActivityAt: Date.now() },
      version: 0,
    })));
    const failures = new Set(['/document-checklist', '/case-notes']);
    const overdue = { id: 'overdue', title: 'Send paperwork', deadline_calendar_date: '2026-12-20', completed: false };
    const upcoming = { id: 'future', title: 'Renew paperwork', deadline_calendar_date: '2026-12-24', completed: false };
    let deadlines = [];
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
      if (failures.has(path)) {
        await route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } });
        return;
      }
      const fixtures = {
        '/profiles': {},
        '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
        '/document-checklist': [{ id: 'doc', document_name: 'Synthetic checklist record', status: 'submitted' }],
        '/case-notes': [],
        '/deadlines-reminders': deadlines,
        '/status-timeline': [{ id: 'status', case_type: 'Example', current_status: 'Active',
          start_date: '2026-01-01', end_date: '2026-12-24' }],
      };
      await route.fulfill({ json: fixtures[path] ?? [] });
    });

    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    const checklist = page.locator('.dashboard-section').filter({ has: page.getByRole('heading', { name: 'Document Checklist' }) });
    const notes = page.locator('.dashboard-section').filter({ has: page.getByRole('heading', { name: 'Case Details' }) });
    await checklist.getByText('Could not load the document checklist.').waitFor();
    await notes.getByText('Could not load case notes.').waitFor();
    await page.getByText('Example status expires', { exact: true }).waitFor();
    assert.equal(await page.getByText(/No documents in checklist yet|No case notes yet/).count(), 0);

    const checklistRetry = checklist.getByRole('button', { name: 'Retry', exact: true });
    const notesRetry = notes.getByRole('button', { name: 'Retry', exact: true });
    await checklistRetry.waitFor();
    await notesRetry.waitFor();
    failures.clear();
    await checklistRetry.click();
    await notesRetry.click();
    await checklist.getByText('1 of 1 complete', { exact: true }).waitFor();
    await notes.getByRole('button', { name: 'View case details' }).click();
    const caseDetails = page.getByRole('dialog', { name: 'Immigration case details' });
    await caseDetails.getByText('No case notes yet for this view.', { exact: true }).waitFor();
    await caseDetails.getByRole('button', { name: 'Close details' }).click();

    failures.add('/document-checklist');
    await page.getByRole('button', { name: 'Status Timeline', exact: true }).click();
    await page.getByRole('button', { name: 'Document Checklist', exact: true }).click();
    await page.getByText(/Could not load the document checklist\. Last checked/).waitFor();
    await page.getByRole('heading', { name: 'Synthetic checklist record' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Add checklist item' }).count(), 0);
    failures.clear();

    const pillar = page.locator('.pillar-tile').filter({ has: page.getByRole('heading', { name: 'Immigration', exact: true }) });
    for (const data of [[overdue], [upcoming, overdue]]) {
      deadlines = data;
      await page.goto(`${origin}/dashboard`);
      await pillar.getByText('Manual deadline overdue').waitFor();
      assert.match(await pillar.getAttribute('href'), /deadline=overdue$/);
    }
    await pillar.click();
    await page.locator('[data-highlighted="true"]').getByRole('heading', { name: overdue.title }).waitFor();

    deadlines = [{ ...overdue, completed: true }];
    failures.add('/deadlines-reminders');
    await page.goto(`${origin}/dashboard`);
    await pillar.getByText('Manual deadlines unavailable').waitFor();
    failures.clear();
    await page.getByRole('button', { name: 'Retry deadlines' }).click();
    await pillar.getByText('No open manual deadlines').waitFor();
    assert.equal(await pillar.getByText('All clear').count(), 0);
    console.log('Immigration reminder smoke passed: partial failure, retry, stale records, expiration, overdue priority and record link.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
