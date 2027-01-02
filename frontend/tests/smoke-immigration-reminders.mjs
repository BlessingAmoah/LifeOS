import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';
import { jsPDF } from 'jspdf';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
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
    const failures = new Set(['/document-checklist', '/case-notes', '/status-timeline']);
    const overdue = { id: 'overdue', title: 'Send paperwork', deadline_calendar_date: '2026-12-20', completed: false };
    const upcoming = { id: 'future', title: 'Renew paperwork', deadline_calendar_date: '2026-12-24', completed: false };
    let deadlines = [];
    let deleteAttempts = 0;
    let attachmentWrites = 0;
    let uploadedDocuments = [];
    let caseNotes = [];
    let noteSaveAttempts = 0;
    let noteDeletes = 0;
    let milestones = [];
    let milestoneCompletions = 0;
    let milestoneDeletes = 0;
    const pdf = new jsPDF();
    pdf.text('Private case preview fixture', 20, 20);
    const pdfBytes = Buffer.from(pdf.output('arraybuffer'));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=', 'base64');
    let checklist = [{ id: 'doc', document_name: 'Synthetic checklist record', status: 'submitted' }];
    let statuses = [
      { id: 'status', case_type: 'Example', current_status: 'Active', start_date: '2026-01-01', end_date: '2026-12-24' },
      { id: 'pending', case_type: 'Example renewal', current_status: 'Pending', start_date: '2026-12-20', end_date: null },
    ];
    let payments = [];
    let schedules = [];
    let receiptDrafts = [];
    let appointments = [];
    let appointmentSaveAttempts = 0;
    let appointmentDeleteAttempts = 0;
    let statusSaveAttempts = 0;
    const caseSteps = [];
    let createdCaseSteps = 0;
    let pathSteps = [];
    const pathRequests = [];
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api/, '');
      if (path.startsWith('/immigration-paths/') && request.method() !== 'GET') {
        const body = request.method() === 'DELETE' ? undefined : request.postDataJSON();
        pathRequests.push({ method: request.method(), path, body });
        if (path === '/immigration-paths/cases/status' && request.method() === 'POST') {
          const created = body.steps.map((step, position) => {
            const deadline_id = step.due_date ? `path-deadline-${step.step_key}` : null;
            if (deadline_id) deadlines.push({ id: deadline_id, title: step.title, deadline_type: body.label,
              deadline_date: step.due_date, deadline_calendar_date: step.due_date, completed: false, is_critical: step.critical });
            return { id: `path-${step.step_key}`, case_id: 'status', path_key: body.path, path_label: body.label,
              step_key: step.step_key, position, title: step.title, documents_needed: step.documents_needed,
              follow_up: step.follow_up, critical: step.critical, status: 'open', completed_date: null, deadline_id, due_date: step.due_date };
          });
          pathSteps.push(...created);
          return route.fulfill({ status: 201, json: { steps: created } });
        }
        const addTo = path.match(/^\/immigration-paths\/cases\/status\/paths\/([a-z0-9_]+)\/steps$/);
        if (addTo && request.method() === 'POST') {
          const siblings = pathSteps.filter(item => item.path_key === addTo[1]);
          const id = `path-added-${pathSteps.length}`;
          const deadline_id = body.due_date ? `${id}-deadline` : null;
          if (deadline_id) deadlines.push({ id: deadline_id, title: body.title, deadline_type: siblings[0].path_label,
            deadline_date: body.due_date, deadline_calendar_date: body.due_date, completed: false, is_critical: false });
          const added = { ...siblings[0], id, step_key: id.replace(/-/g, '_'), position: siblings.length, title: body.title,
            documents_needed: null, follow_up: null, critical: false, status: 'open', completed_date: null, deadline_id, due_date: body.due_date };
          pathSteps.push(added);
          return route.fulfill({ status: 201, json: added });
        }
        const step = pathSteps.find(item => `/immigration-paths/steps/${item.id}` === path);
        if (!step) return route.fulfill({ status: 404, json: { error: 'Path step not found' } });
        const dropDeadline = () => {
          deadlines = deadlines.filter(deadline => deadline.id !== step.deadline_id);
          Object.assign(step, { deadline_id: null, due_date: null });
        };
        if (request.method() === 'DELETE') {
          dropDeadline();
          pathSteps = pathSteps.filter(item => item !== step);
          return route.fulfill({ status: 204 });
        }
        Object.assign(step, body, body.status && { completed_date: body.completed_date ?? null });
        if (step.status === 'skipped' || body.due_date === null) dropDeadline();
        const deadline = deadlines.find(item => item.id === step.deadline_id);
        if (deadline) Object.assign(deadline, { title: step.title, deadline_date: step.due_date,
          deadline_calendar_date: step.due_date, completed: step.status === 'completed' });
        return route.fulfill({ json: step });
      }
      if (path === '/visa-milestones' && request.method() === 'POST') {
        const data = request.postDataJSON();
        assert.equal(data.milestone_date, '2026-12-21');
        assert.equal(data.next_steps, 'Check the sample receipt.');
        const saved = { ...data, id: 'new-milestone' };
        milestones.unshift(saved);
        return route.fulfill({ status: 201, json: saved });
      }
      if (path === '/visa-milestones/new-milestone' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        if (data.status === 'completed') {
          assert.deepEqual(data, { status: 'completed' });
          if (++milestoneCompletions === 1) return route.fulfill({ status: 503, json: { error: 'Could not complete the milestone.' } });
        } else {
          assert.equal(data.status, 'cancelled');
          assert.equal(data.milestone_date, '2026-12-21');
        }
        Object.assign(milestones[0], data);
        return route.fulfill({ json: milestones[0] });
      }
      if (path === '/visa-milestones/new-milestone' && request.method() === 'DELETE') {
        milestoneDeletes++;
        milestones = milestones.filter(item => item.id !== 'new-milestone');
        return route.fulfill({ json: { message: 'Milestone deleted successfully' } });
      }
      if (path === '/case-notes' && request.method() === 'POST') {
        const data = request.postDataJSON();
        assert.equal(data.note_date, '2026-12-21');
        assert.deepEqual(data.tags, ['Draft', 'Renewal']);
        if (++noteSaveAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Could not save this note.' } });
        const saved = { ...data, id: 'new-note' };
        caseNotes.unshift(saved);
        return route.fulfill({ status: 201, json: saved });
      }
      if (path === '/case-notes/new-note' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        assert.deepEqual(data.tags, []);
        Object.assign(caseNotes[0], data);
        return route.fulfill({ json: caseNotes[0] });
      }
      if (path === '/case-notes/new-note' && request.method() === 'DELETE') {
        noteDeletes++;
        caseNotes = caseNotes.filter(note => note.id !== 'new-note');
        return route.fulfill({ json: { message: 'Case note deleted successfully' } });
      }
      if (path === '/uploaded-documents/private-pdf/access' || path === '/documents/shared-pdf/access') {
        return route.fulfill({ json: { access_url: `${origin}/fixture.pdf`, previewable: true, file_name: 'fixture.pdf' } });
      }
      if (path === '/uploaded-documents/private-pdf/preview' || path === '/documents/shared-pdf/preview') {
        return route.fulfill({ contentType: 'application/pdf', body: pdfBytes });
      }
      if (path === '/uploaded-documents/private-image/access') {
        return route.fulfill({ json: { access_url: `${origin}/fixture.png`, previewable: true, file_name: 'fixture.png' } });
      }
      if (path === '/immigration-appointments' && request.method() === 'POST') {
        const { case_id, ...data } = request.postDataJSON();
        if (!case_id) {
          assert.equal(data.appointment_time, '15:45');
          assert.equal(data.time_zone, 'America/New_York');
          if (++appointmentSaveAttempts === 1) return route.fulfill({ status: 503, json: {} });
          const saved = { ...data, id: 'notice-review' };
          appointments.push(saved);
          return route.fulfill({ status: 201, json: saved });
        }
        assert.equal(case_id, 'pending');
        const id = 'case-appointment';
        appointments.push({ id, ...data });
        caseSteps.push({ case_id, kind: 'appointment', record_id: id });
        createdCaseSteps++;
        return route.fulfill({ status: 201, json: { id, ...data } });
      }
      if (path === '/immigration-appointments/notice-review' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        assert.equal(data.status, 'completed');
        assert.equal(data.time_zone, 'America/New_York');
        const saved = appointments.find(item => item.id === 'notice-review');
        Object.assign(saved, data);
        return route.fulfill({ json: saved });
      }
      if (path === '/immigration-appointments/notice-review' && request.method() === 'DELETE') {
        if (++appointmentDeleteAttempts === 1) return route.fulfill({ status: 503, json: {} });
        appointments = appointments.filter(item => item.id !== 'notice-review');
        return route.fulfill({ status: 204 });
      }
      if (path.includes('/case-steps/') && request.method() === 'PUT') {
        const [, , case_id, , kind, record_id] = path.split('/');
        const index = caseSteps.findIndex(step => step.case_id === case_id && step.kind === kind && step.record_id === record_id);
        if (request.postDataJSON().linked && index < 0) caseSteps.push({ case_id, kind, record_id });
        else if (!request.postDataJSON().linked && index >= 0) caseSteps.splice(index, 1);
        return route.fulfill({ status: 204 });
      }
      if (path === '/status-timeline' && request.method() === 'POST') {
        const data = request.postDataJSON();
        assert.equal(data.current_status, 'Biometrics scheduled');
        assert.ok(!('custom_status' in data));
        const saved = { ...data, id: 'biometrics', end_date: null };
        statuses.push(saved);
        return route.fulfill({ status: 201, json: saved });
      }
      if (path === '/status-timeline/pending' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        assert.equal(data.current_status, 'Pending attorney review');
        assert.ok(!('custom_status' in data));
        statuses[1] = { ...statuses[1], ...data };
        return route.fulfill({ json: statuses[1] });
      }
      if (path === '/status-timeline/status' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        assert.equal(data.end_date, '2027-01-19');
        if (++statusSaveAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Could not save this status.' } });
        const saved = statuses.find(record => record.id === 'status');
        Object.assign(saved, data);
        return route.fulfill({ json: saved });
      }
      if (path === '/status-timeline/historic' && request.method() === 'DELETE') {
        statuses = statuses.filter(record => record.id !== 'historic');
        return route.fulfill({ status: 204 });
      }
      if (path.endsWith('/attachment') && request.method() === 'PUT') {
        attachmentWrites++;
        return route.fulfill({ json: checklist[0] });
      }
      if (path === '/document-checklist/doc' && request.method() === 'PUT') {
        assert.equal(request.postDataJSON().expiry_date, '2026-12-30');
        checklist[0] = { ...checklist[0], ...request.postDataJSON() };
        uploadedDocuments[0].expiry_date = checklist[0].expiry_date;
        return route.fulfill({ json: checklist[0] });
      }
      if (path === '/deadlines-reminders/overdue' && route.request().method() === 'DELETE') {
        if (++deleteAttempts === 1) return route.fulfill({ status: 503, json: { error: 'Could not remove this deadline.' } });
        deadlines = deadlines.filter(deadline => deadline.id !== overdue.id);
        return route.fulfill({ status: 204 });
      }
      if (path === '/deadlines-reminders' && request.method() === 'POST') {
        const data = request.postDataJSON();
        assert.equal(data.deadline_date, '2026-12-21');
        const saved = { ...data, id: 'new-manual', completed: false };
        deadlines.push(saved);
        return route.fulfill({ status: 201, json: saved });
      }
      if (path === '/deadlines-reminders/new-manual' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        assert.ok([true, false].includes(data.completed));
        assert.deepEqual(data, data.completed ? { completed: true, completed_date: '2026-12-21' } : { completed: false, completed_date: null });
        const saved = deadlines.find(deadline => deadline.id === 'new-manual');
        Object.assign(saved, data);
        return route.fulfill({ json: saved });
      }
      if (failures.has(path)) {
        await route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } });
        return;
      }
      const fixtures = {
        '/profiles': {},
        '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
        '/document-checklist': checklist,
        '/documents/linkable-files': [{ id: 'shared', file_name: 'shared-passport.pdf', folder_name: 'Case files' }],
        '/case-notes': caseNotes,
        '/visa-milestones': milestones,
        '/deadlines-reminders': deadlines,
        '/financial-accounts/payment-reminders': payments,
        '/finance-receipts/schedules': schedules,
        '/finance-receipts': receiptDrafts,
        '/financial-dashboard': {
          period: { start_date: '2026-12-01', end_date: '2026-12-31', month: 12, year: 2026 },
          ...(schedules.length && { overview: { income: 100, expenses: 157.60, savings: 0, net_cash_flow: -57.60,
            income_count: 1, expense_count: 1 } }),
        },
        '/immigration-appointments': appointments,
        '/uploaded-documents': uploadedDocuments,
        '/status-timeline': statuses,
        '/status-timeline/case-steps': caseSteps,
        '/immigration-paths/steps': pathSteps,
        '/planner-tasks': [{ id: 'today-task', title: 'Today’s unique task', completed_at: null }],
        '/planner-tasks/calendar': [{ id: 'today-task', title: 'Today’s unique task', starts_on: '2026-12-21', period: 'daily' }],
      };
      await route.fulfill({ json: fixtures[path] ?? [] });
    });
    await page.route('**/fixture.png', route => route.fulfill({ contentType: 'image/png', body: png }));

    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    const selectMoreView = async name => {
      const views = page.getByRole('navigation', { name: 'Immigration views' });
      await views.locator('summary').click();
      await views.getByRole('button', { name, exact: true }).click();
    };
    const summary = page.getByRole('region', { name: 'Cases and status' });
    const currentStatus = summary.getByRole('article', { name: 'Example', exact: true });
    const pendingCases = summary.getByRole('article', { name: 'Example renewal', exact: true });
    // Path and step panels open from each case card's actions icon rather than separate buttons.
    const caseAction = (card, name, action) => ({
      trigger: card.getByRole('button', { name: `Actions for ${name}`, exact: true }),
      waitFor(options) { return this.trigger.waitFor(options); },
      async click() {
        await this.trigger.click();
        await page.getByRole('dialog', { name: `Actions for ${name}`, exact: true }).getByRole('button', { name: action, exact: true }).click();
      },
    });
    const manageActive = caseAction(currentStatus, 'Example', 'Manage steps');
    const managePending = caseAction(pendingCases, 'Example renewal', 'Manage steps');
    const activeSteps = page.getByRole('dialog', { name: 'Steps for Example', exact: true });
    const pendingSteps = page.getByRole('dialog', { name: 'Steps for Example renewal', exact: true });
    const documentsCard = page.getByRole('region', { name: 'Document checklist' });
    const notesButton = page.getByRole('button', { name: 'Recent case notes', exact: true });
    const caseDetails = page.getByRole('dialog', { name: 'Recent case notes' });
    await documentsCard.getByText('Could not load the document checklist.').waitFor();
    await summary.getByText('Could not load active statuses and pending cases.').waitFor();
    await summary.getByRole('button', { name: 'Pending cases', exact: true }).click();
    assert.equal(await summary.getByText('No pending cases recorded.', { exact: true }).count(), 0);
    await summary.getByRole('button', { name: 'All open cases' }).click();
    const nextUp = page.getByRole('region', { name: 'Needs attention' });
    await nextUp.getByText('Could not load checklist expirations.').waitFor();
    await nextUp.getByText('Could not load status expirations.').waitFor();
    assert.equal(await nextUp.getByText('No upcoming appointments, deadlines or expirations.').count(), 0);
    assert.equal(await page.getByText(/No documents in checklist yet|No case notes yet/).count(), 0);

    await selectMoreView('Status timeline');
    await page.getByText('Could not load status history.').waitFor();
    assert.equal(await page.getByText('No status timeline entries yet', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Add status', exact: true }).count(), 0);
    const statusRetry = page.getByRole('button', { name: 'Retry', exact: true });
    await statusRetry.waitFor();
    failures.delete('/status-timeline');
    await statusRetry.click();
    const statusRecords = page.getByRole('region', { name: 'Status records', exact: true });
    const statusCurrent = page.getByRole('region', { name: 'Current status', exact: true });
    const statusPending = page.getByRole('region', { name: 'Pending cases', exact: true });
    const statusRecord = statusRecords.getByRole('heading', { name: 'Example', exact: true });
    await statusRecord.waitFor();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.getByText('Example status expires', { exact: true }).waitFor();

    const checklistRetry = documentsCard.getByRole('button', { name: 'Retry', exact: true });
    await checklistRetry.waitFor();
    await notesButton.click();
    await caseDetails.getByText('Could not load case notes.').waitFor();
    const notesRetry = caseDetails.getByRole('button', { name: 'Retry', exact: true });
    await notesRetry.waitFor();
    failures.clear();
    await notesRetry.click();
    await caseDetails.getByText('No case notes yet for this view.', { exact: true }).waitFor();
    await caseDetails.getByRole('button', { name: 'Close', exact: true }).click();
    await checklistRetry.click();
    await documentsCard.getByRole('progressbar', { name: '0 of 1 files attached' }).waitFor();
    await documentsCard.getByText('1 submitted · 0 approved', { exact: true }).waitFor();

    failures.add('/document-checklist');
    await selectMoreView('Status timeline');
    await selectMoreView('Documents');
    await page.getByText(/Could not load the document checklist\. Last checked/).waitFor();
    await page.getByRole('heading', { name: 'Synthetic checklist record' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Add checklist item' }).count(), 0);
    failures.clear();
    await page.getByRole('button', { name: 'Attach file', exact: true }).click();
    const attach = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Attach to Synthetic checklist record' }) });
    await attach.getByLabel('File', { exact: true }).selectOption('shared');
    const confirm = attach.getByRole('button', { name: 'Confirm attachment' });
    assert.ok(await confirm.isDisabled());
    await attach.getByRole('region', { name: 'Attachment confirmation' }).getByText('shared-passport.pdf').waitFor();
    await attach.getByText('No linked case', { exact: true }).waitFor();
    await attach.getByText(/original stays in its folder/).waitFor();
    await attach.getByRole('checkbox').check();
    assert.ok(await confirm.isEnabled());
    await attach.getByLabel('File source').selectOption('private');
    assert.ok(await confirm.isDisabled());
    await page.keyboard.press('Escape');
    await attach.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Attach file', exact: true }).and(page.locator(':focus')).waitFor();
    assert.equal(attachmentWrites, 0);
    await page.getByRole('button', { name: 'Attach file', exact: true }).click();
    await attach.getByLabel('File', { exact: true }).selectOption('shared');
    await attach.getByRole('checkbox').check();
    await page.goBack();
    await page.goForward();
    assert.equal(await attach.count(), 0);
    await page.getByRole('button', { name: 'Attach file', exact: true }).click();
    assert.equal(await attach.getByLabel('File', { exact: true }).inputValue(), '');
    assert.ok(await confirm.isDisabled());
    await attach.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(attachmentWrites, 0);
    failures.add('/status-timeline');
    await selectMoreView('Status timeline');
    const staleStatus = page.getByText(/Could not load status history\..*Showing previously loaded records\./);
    await staleStatus.waitFor();
    assert.ok(await statusRecord.isVisible());
    failures.delete('/status-timeline');
    await statusRetry.click();
    await staleStatus.waitFor({ state: 'hidden' });

    const pillar = page.locator('.pillar-tile').filter({ has: page.getByRole('heading', { name: 'Immigration', exact: true }) });
    deadlines = [upcoming, overdue];
    const activeCase = statuses[0];
    statuses = [
      { ...activeCase, id: 'later', case_type: 'Later active case', end_date: '2026-12-29' },
      activeCase,
      { ...activeCase, id: 'expired', case_type: 'Expired case', end_date: '2026-12-20' },
      { ...statuses[1], end_date: '2026-12-22' },
    ];
    await page.goto(`${origin}/dashboard`);
    await page.getByText('No other items due today.').waitFor();
    const attention = page.getByRole('region', { name: 'Needs attention' });
    assert.equal(await attention.getByRole('listitem').filter({ hasText: /Send paperwork|Renew paperwork/ }).count(), 0);
    assert.equal(await attention.getByText(/Send paperwork/).count(), 0);
    assert.equal((await attention.locator('.dashboard-all-clear > span').innerText()).trim(), 'Next: Renew paperwork · in 3 days');
    await pillar.getByText('Renew paperwork · In 3 days').waitFor();
    assert.doesNotMatch(await page.innerText('main'), /Example status expires|Later active case|Expired case|Example renewal/);
    await pillar.getByRole('link', { name: 'View deadlines' }).click();
    await page.waitForURL('**/dashboard/immigration?view=deadlines');
    await page.goto(`${origin}/dashboard/immigration`);
    await page.getByText('Example status expires', { exact: true }).waitFor();
    statuses = [activeCase, { ...statuses[3], end_date: null }];
    activeCase.end_date = '2026-12-24';
    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    await summary.getByRole('button', { name: 'Pending cases', exact: true }).click();
    await managePending.waitFor();
    assert.equal(await currentStatus.count(), 0);
    await managePending.click();
    await pendingSteps.getByRole('button', { name: 'Add case step' }).click();
    const createStep = page.getByRole('dialog', { name: 'New step for Example renewal' });
    await createStep.getByLabel('Title').fill('Open case appointment');
    await createStep.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(createdCaseSteps, 0);
    await pendingSteps.getByRole('button', { name: 'Add case step' }).click();
    await createStep.getByLabel('Title').fill('Open case appointment');
    await createStep.getByLabel('Appointment date').fill('2026-12-28');
    assert.equal(await createStep.locator('form').evaluate(form => form.checkValidity()), true);
    await createStep.getByRole('button', { name: 'Save and link to case' }).click();
    await pendingSteps.getByRole('link', { name: 'Open case appointment' }).waitFor();
    await page.keyboard.press('Escape');
    await managePending.trigger.and(page.locator(':focus')).waitFor();
    await pendingCases.getByText(/^Next appointment:/).getByRole('link', { name: 'Open case appointment' }).waitFor();
    assert.equal(createdCaseSteps, 1);
    await managePending.click();
    await pendingSteps.getByLabel('Existing step').selectOption('deadline:future');
    await pendingSteps.getByRole('button', { name: 'Link to this case' }).click();
    await pendingSteps.getByText('Step linked to this case.').waitFor();
    await page.keyboard.press('Escape');
    await summary.getByRole('button', { name: 'Active status', exact: true }).click();
    assert.equal(await pendingCases.count(), 0);
    await manageActive.click();
    await activeSteps.getByLabel('Existing step').selectOption('deadline:future');
    await activeSteps.getByRole('button', { name: 'Link to this case' }).click();
    await activeSteps.getByRole('list', { name: `Other cases linked to ${upcoming.title}` }).getByRole('link', { name: 'Example renewal' }).waitFor();
    await page.keyboard.press('Escape');
    await currentStatus.getByText(/^Next deadline:/).getByRole('link', { name: upcoming.title }).click();
    const sharedDeadline = page.locator('.deadline-card[data-highlighted="true"]');
    await sharedDeadline.getByRole('heading', { name: upcoming.title }).waitFor();
    // Mark complete lives in the card's ⋯ menu.
    await sharedDeadline.getByRole('button', { name: `Actions for ${upcoming.title}` }).click();
    await page.getByRole('dialog', { name: `Actions for ${upcoming.title}` }).getByRole('button', { name: 'Mark complete' }).click();
    const sharedWarning = page.getByRole('alertdialog', { name: `Continue with ${upcoming.title}?` });
    await sharedWarning.getByText(/Changes affect these cases: .*Example renewal/).waitFor();
    await sharedWarning.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(upcoming.completed, false);
    await sharedDeadline.getByRole('button', { name: `Actions for ${upcoming.title}` }).click();
    await page.getByRole('dialog', { name: `Actions for ${upcoming.title}` }).getByRole('button', { name: 'Edit' }).click();
    await sharedWarning.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'Edit deadline' }).waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    await manageActive.click();
    const unlink = activeSteps.getByRole('button', { name: `Unlink ${upcoming.title} from Example` });
    await unlink.click();
    const unlinkConfirmation = page.getByRole('alertdialog', { name: `Unlink ${upcoming.title}?` });
    await unlinkConfirmation.getByRole('button', { name: 'Cancel' }).click();
    await unlink.and(page.locator(':focus')).waitFor();
    await unlink.click();
    await unlinkConfirmation.getByRole('button', { name: 'Unlink', exact: true }).click();
    await activeSteps.getByText('Step unlinked from this case only.').waitFor();
    await activeSteps.getByRole('heading', { name: 'Linked steps' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await currentStatus.getByText('No open steps linked to this case.').waitFor();
    await pendingCases.getByText(/^Next deadline:/).getByRole('link', { name: upcoming.title }).waitFor();
    await nextUp.getByRole('link', { name: upcoming.title, exact: true }).waitFor();
    const missing = { id: 'focus-passport', document_name: 'Passport copy for case focus', status: 'missing' };
    const fulfilled = { id: 'focus-completed', document_name: 'Evidence already submitted', status: 'submitted' };
    const unlinked = { id: 'unlinked-focus', title: 'Unlinked case reminder', deadline_calendar_date: '2026-12-27', completed: false };
    checklist.push(missing, fulfilled);
    deadlines.push(unlinked);
    const originalFocusLinks = caseSteps.length;
    caseSteps.push(
      { case_id: 'pending', kind: 'deadline', record_id: overdue.id },
      { case_id: 'pending', kind: 'document', record_id: missing.id },
      { case_id: 'status', kind: 'document', record_id: missing.id },
      { case_id: 'pending', kind: 'document', record_id: fulfilled.id },
    );
    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    const caseFocus = page.getByRole('region', { name: 'Case focus', exact: true });
    const casePicker = caseFocus.getByLabel('Selected case');
    const caseLayout = caseFocus.getByRole('group', { name: 'Case layout' });
    const caseGrid = caseFocus.locator('.immigration-case-focus-cards');
    const nextCaseDeadline = caseFocus.getByRole('region', { name: 'Next deadline' });
    const nextCaseAppointment = caseFocus.getByRole('region', { name: 'Next appointment' });
    await casePicker.selectOption('pending');
    await nextCaseDeadline.getByRole('link', { name: upcoming.title }).waitFor();
    await nextCaseDeadline.getByRole('link', { name: overdue.title }).waitFor();
    await nextCaseAppointment.getByRole('link', { name: 'Open case appointment' }).waitFor();
    const missingCard = caseFocus.getByRole('region', { name: 'Missing documents (1)' });
    await missingCard.getByRole('link', { name: missing.document_name }).waitFor();
    await missingCard.getByText(/Shared with another case/).waitFor();
    assert.equal(await caseGrid.getByRole('link', { name: fulfilled.document_name }).count(), 0);
    assert.equal(await caseGrid.getByRole('link', { name: unlinked.title }).count(), 0);
    const unlinkedPanel = page.locator('details').filter({ hasText: /^Unlinked items/ });
    await unlinkedPanel.locator('summary').click();
    await unlinkedPanel.getByRole('link', { name: unlinked.title }).waitFor();
    await caseFocus.getByText('All linked steps (5)', { exact: true }).press('Enter');
    await caseFocus.getByRole('link', { name: fulfilled.document_name }).waitFor();
    await caseLayout.getByRole('button', { name: 'List', exact: true }).press('Enter');
    assert.equal(await casePicker.inputValue(), 'pending');
    await caseFocus.getByRole('link', { name: fulfilled.document_name }).waitFor();
    await page.reload();
    await caseLayout.getByRole('button', { name: 'List', exact: true, pressed: true }).waitFor();
    assert.equal(await casePicker.inputValue(), 'pending');
    await caseLayout.getByRole('button', { name: 'Grid', exact: true }).click();
    const focusViewport = page.viewportSize();
    for (const [width, columns] of [[390, 1], [1280, 3]]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await caseGrid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.setViewportSize(focusViewport);
    await nextCaseDeadline.getByRole('link', { name: upcoming.title }).click();
    await page.locator('.deadline-card[data-highlighted="true"]').getByRole('heading', { name: upcoming.title }).waitFor();
    await page.goBack();
    await nextCaseDeadline.getByRole('link', { name: upcoming.title }).waitFor();
    assert.equal(await casePicker.inputValue(), 'pending');
    await casePicker.selectOption('status');
    await nextCaseAppointment.getByText('No upcoming appointment linked to this case.').waitFor();
    assert.equal(await nextCaseDeadline.getByRole('link', { name: upcoming.title }).count(), 0);
    await missingCard.getByRole('link', { name: missing.document_name }).waitFor();
    caseSteps.splice(originalFocusLinks);
    checklist = checklist.filter(item => item !== missing && item !== fulfilled);
    deadlines = deadlines.filter(item => item !== unlinked);
    const fixtureStepCount = caseSteps.length;
    caseSteps.push({ case_id: 'status', kind: 'appointment', record_id: 'case-appointment' });
    for (const case_id of ['status', 'pending']) caseSteps.push({ case_id, kind: 'document', record_id: 'doc' });
    await page.goto(`${origin}/dashboard/immigration?view=appointments`);
    const sharedAppointment = page.getByRole('article', { name: 'Open case appointment' });
    await sharedAppointment.getByText('Shared step', { exact: true }).waitFor();
    await sharedAppointment.getByRole('button', { name: 'Details: Open case appointment' }).click();
    await page.getByRole('dialog', { name: 'Open case appointment' }).getByRole('button', { name: 'Edit appointment' }).click();
    await page.getByRole('alertdialog', { name: 'Continue with Open case appointment?' }).getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.getByRole('heading', { name: 'Edit appointment' }).count(), 0);
    await page.goto(`${origin}/dashboard/immigration?view=documents`);
    await page.getByRole('button', { name: `Actions for ${checklist[0].document_name}` }).click();
    await page.getByRole('dialog', { name: `Actions for ${checklist[0].document_name}` }).getByRole('button', { name: 'Edit' }).click();
    const documentWarning = page.getByRole('alertdialog', { name: `Continue with ${checklist[0].document_name}?` });
    await documentWarning.getByText('This is one shared step. Changes affect these cases: Example; Example renewal.').waitFor();
    await documentWarning.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Attach file', exact: true }).click();
    await attach.getByLabel('File', { exact: true }).selectOption('shared');
    const affectedCases = attach.getByRole('region', { name: 'Attachment confirmation' }).getByRole('listitem');
    assert.deepEqual(await affectedCases.allTextContents(), ['Example renewal', 'Example']);
    await attach.getByRole('checkbox').check();
    caseSteps.pop();
    await confirm.click();
    await attach.getByRole('region', { name: 'Attachment confirmation' }).waitFor({ state: 'hidden' });
    assert.equal(await attach.getByLabel('File', { exact: true }).inputValue(), '');
    assert.ok(await confirm.isDisabled());
    await attach.getByLabel('File', { exact: true }).selectOption('shared');
    await attach.getByRole('region', { name: 'Attachment confirmation' }).getByText('Example', { exact: true }).waitFor();
    assert.equal(await attach.getByText('Example renewal', { exact: true }).count(), 0);
    await attach.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(attachmentWrites, 0);
    caseSteps.length = fixtureStepCount;
    const previousDeadline = { ...overdue, id: 'previous', title: 'Paid filing fee', completed: true, completed_date: '2025-11-30' };
    deadlines.push(previousDeadline);
    await page.goto(`${origin}/dashboard/immigration?view=deadlines`);
    const selected = page.getByRole('region', { name: /^Overdue/ }).locator('.deadline-card').filter({ hasText: overdue.title });
    await selected.getByRole('heading', { name: overdue.title }).waitFor();
    const upcomingGroup = page.getByRole('region', { name: 'Upcoming deadlines' });
    const queue = page.getByRole('region', { name: 'Deadline queue' });
    const deadlinesHelp = queue.getByRole('button', { name: 'About automatic expirations' });
    await upcomingGroup.getByText('Example status expires', { exact: true }).waitFor();
    assert.equal(await queue.getByRole('tooltip').count(), 0);
    await deadlinesHelp.focus();
    await queue.getByRole('tooltip').getByText(/within 60 calendar days, including today/).waitFor();
    await deadlinesHelp.press('Escape');
    await queue.getByRole('tooltip').waitFor({ state: 'hidden' });
    const layout = queue.getByRole('group', { name: 'Deadline layout' });
    const grid = layout.getByRole('button', { name: 'Grid' });
    const source = queue.getByRole('combobox', { name: 'Source' });
    const priority = queue.getByRole('combobox', { name: 'Priority' });
    await source.selectOption('status');
    await priority.selectOption('critical');
    await grid.click();
    assert.equal(await source.inputValue(), 'status');
    assert.equal(await priority.inputValue(), 'critical');
    await queue.getByText('1 deadline shown').waitFor();
    assert.match(await queue.getByRole('link', { name: 'View source status' }).getAttribute('href'), /view=status&status=status$/);
    const originalViewport = page.viewportSize();
    for (const appearance of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.appearance = value; }, appearance);
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        assert.equal(await queue.locator('.deadlines-list').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length > 1), width === 1280);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    if (originalViewport) await page.setViewportSize(originalViewport);
    await queue.getByLabel('Search deadlines').fill('no matching item');
    await queue.getByText('No deadlines match these filters.').waitFor();
    await queue.getByRole('button', { name: 'Clear filters' }).click();
    const shortcuts = queue.getByRole('group', { name: 'Deadline shortcuts' });
    await shortcuts.getByRole('button', { name: 'Completed (1)' }).click();
    await queue.getByRole('heading', { name: previousDeadline.title }).waitFor();
    assert.equal(await upcomingGroup.count(), 0);
    await page.goto(`${origin}/dashboard/immigration?view=deadlines&deadline=previous&year=2026`);
    await queue.locator('.deadline-card[data-highlighted=true]:focus').getByRole('heading', { name: previousDeadline.title }).waitFor();
    await grid.and(page.locator('[aria-pressed=true]')).waitFor();
    await page.goto(`${origin}/dashboard/immigration?view=deadlines`);
    await queue.getByRole('button', { name: 'List', exact: true }).click();
    assert.ok(await selected.getByRole('heading', { name: overdue.title }).isVisible());
    const actions = selected.getByRole('button', { name: `Actions for ${overdue.title}`, exact: true });
    const remove = page.getByRole('dialog', { name: `Actions for ${overdue.title}` }).getByRole('button', { name: 'Delete', exact: true });
    const confirmation = page.getByRole('alertdialog', { name: 'Delete deadline "Send paperwork"?' });
    await actions.click();
    await remove.click();
    await confirmation.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await remove.and(page.locator(':focus')).waitFor();
    assert.equal(deleteAttempts, 0);
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (attempt === 2) await actions.click();
      await remove.click();
      await confirmation.getByRole('button', { name: 'Delete deadline' }).click();
      if (attempt === 1) await page.getByRole('alert').getByText('Could not remove this deadline.').waitFor();
      else await page.getByRole('status').getByText('Deadline deleted.').waitFor();
      assert.equal(deleteAttempts, attempt);
    }
    await selected.waitFor({ state: 'detached' });
    assert.equal(await page.getByText('Could not remove this deadline.').count(), 0);

    await page.getByRole('button', { name: 'Add deadline', exact: true }).click();
    const form = page.locator('.immigration-form');
    await form.getByLabel('Deadline type *', { exact: true }).fill('Filing');
    await form.getByLabel('Deadline date *', { exact: true }).fill('2026-12-21');
    await form.getByLabel('Title *', { exact: true }).fill('File evidence packet');
    await form.getByRole('button', { name: 'Add deadline', exact: true }).click();
    const manual = queue.locator('.deadline-card').filter({ hasText: 'File evidence packet' });
    // A manual deadline is labelled by its type, not "Manual deadline".
    await manual.getByText(/^Filing · /).waitFor();
    assert.equal(await manual.getByRole('button', { name: 'Mark complete' }).count(), 0, 'Mark complete is behind the ⋯ menu');
    const manualActions = page.getByRole('dialog', { name: 'Actions for File evidence packet' });
    await manual.getByRole('button', { name: 'Actions for File evidence packet' }).click();
    await manualActions.getByRole('button', { name: 'Mark complete' }).click();
    await page.getByText('Deadline completed. Find it under Completed.', { exact: true }).waitFor();
    await queue.getByRole('heading', { name: 'Deadline queue' }).and(page.locator(':focus')).waitFor();
    await shortcuts.getByRole('button', { name: 'Completed (2)' }).click();
    await manual.getByText('Completed Dec 21, 2026').waitFor();
    await manual.getByRole('button', { name: 'Actions for File evidence packet' }).click();
    const reopen = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/deadlines-reminders/new-manual'));
    await manualActions.getByRole('button', { name: 'Mark not done' }).click();
    assert.deepEqual((await reopen).postDataJSON(), { completed: false, completed_date: null });
    await page.getByText('Deadline marked not done.', { exact: true }).waitFor();

    deadlines = [{ ...overdue, completed: true }];
    statuses[0].end_date = '2026-12-21';
    failures.add('/deadlines-reminders');
    await page.goto(`${origin}/dashboard`);
    const expirations = page.getByRole('region', { name: 'Needs attention' });
    const statusExpiration = expirations.getByRole('link', { name: 'Example status expires', exact: true });
    await statusExpiration.waitFor();
    await page.getByText('Could not load deadlines.', { exact: false }).waitFor();
    assert.equal(await pillar.locator('time').count(), 0);
    assert.equal(await page.getByText('Example status expires', { exact: true }).count(), 1);
    failures.clear();
    await page.getByRole('button', { name: 'Retry deadlines' }).click();
    await page.getByText('Could not load deadlines.', { exact: false }).waitFor({ state: 'hidden' });
    await statusExpiration.waitFor();
    assert.equal(await pillar.getByText('All clear').count(), 0);
    uploadedDocuments = [{ id: 'card', file_name: 'Residence card', uploaded_date: '2024-01-03', expiry_date: '2026-12-21T00:00:00.000Z' }];
    await page.reload();
    const cardExpiration = expirations.getByRole('link', { name: 'Residence card expires', exact: true });
    await cardExpiration.waitFor();
    assert.match(await cardExpiration.getAttribute('href'), /view=uploads&upload=card$/);
    await cardExpiration.click();
    await page.locator('.upload-card[data-highlighted="true"]:focus').getByRole('button', { name: 'Preview file: Residence card' }).waitFor();
    await page.getByText('Expires: Dec 21, 2026', { exact: true }).waitFor();

    uploadedDocuments = [
      { ...uploadedDocuments[0], expiry_date: '2027-02-19T00:00:00.000Z' },
      { ...uploadedDocuments[0], id: 'outside', file_name: 'Outside window card', expiry_date: '2027-02-20' },
    ];
    await page.goto(`${origin}/dashboard`);
    await statusExpiration.waitFor();
    assert.match(await statusExpiration.getAttribute('href'), /view=status&status=status$/);
    assert.equal(await cardExpiration.count(), 0);
    assert.equal(await page.getByText('Outside window card expires', { exact: true }).count(), 0);
    assert.equal(await expirations.getByRole('link', { name: 'Today’s unique task' }).count(), 0);
    await page.goto(`${origin}/dashboard/immigration?view=deadlines`);
    const upcomingDeadlines = page.getByRole('region', { name: 'Upcoming deadlines' });
    await upcomingDeadlines.getByRole('heading', { name: 'Residence card expires' }).waitFor();
    assert.equal(await upcomingDeadlines.getByText('Outside window card expires', { exact: true }).count(), 0);

    const midnight = await browser.newPage({ timezoneId: 'America/Los_Angeles' });
    await midnight.clock.install({ time: new Date('2026-12-22T07:59:50Z') });
    await midnight.addInitScript(() => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true }, lastActivityAt: Date.now() },
      version: 0,
    })));
    const boundaryCases = [
      { ...activeCase, id: 'yesterday', case_type: 'Yesterday fixture', end_date: '2026-12-20' },
      { ...activeCase, id: 'today', case_type: 'Today fixture', end_date: '2026-12-21' },
      { ...activeCase, id: 'tomorrow', case_type: 'Tomorrow fixture', end_date: '2026-12-22' },
      { ...activeCase, id: 'day60', case_type: 'Day sixty fixture', end_date: '2027-02-19' },
    ];
    await midnight.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: path === '/api/status-timeline' ? boundaryCases : path === '/api/profiles' ? {} : [] });
    });
    await midnight.goto(`${origin}/dashboard`);
    const todayExpiry = midnight.getByRole('link', { name: 'Today fixture status expires', exact: true });
    const tomorrowExpiry = midnight.getByRole('link', { name: 'Tomorrow fixture status expires', exact: true });
    await todayExpiry.waitFor();
    assert.equal(await todayExpiry.count(), 1);
    assert.equal(await tomorrowExpiry.count(), 0);
    assert.equal(await midnight.getByText(/Yesterday fixture status expires|Day sixty fixture status expires/).count(), 0);
    await midnight.clock.fastForward(15_000);
    await tomorrowExpiry.waitFor();
    assert.equal(await tomorrowExpiry.count(), 1);
    assert.equal(await todayExpiry.count(), 0);
    await midnight.goto(`${origin}/dashboard/immigration?view=deadlines`);
    const window = midnight.getByRole('region', { name: 'Upcoming deadlines' });
    await window.getByText('Tomorrow fixture status expires', { exact: true }).waitFor();
    await window.getByText('Day sixty fixture status expires', { exact: true }).waitFor();
    assert.equal(await window.getByText(/Yesterday fixture status expires|Today fixture status expires/).count(), 0);
    await midnight.close();

    payments = ['rent', 'rent-two'].map(id => ({ id, name: 'Rent', payment_due_date: '2026-12-21',
      account_type: 'checking', currency: 'USD', minimum_payment: null }));
    statuses[0].end_date = '2026-12-24';
    appointments = [{ id: 'visit', title: 'Biometrics', appointment_date: '2026-12-21',
      appointment_time: '10:00:00', time_zone: 'America/Los_Angeles', status: 'scheduled' }];
    failures.add('/document-checklist');
    await page.goto(`${origin}/dashboard`);
    const rent = expirations.locator('[href="/dashboard/finance?reminder=rent"]');
    const visit = expirations.getByRole('link', { name: 'Biometrics' });
    const retryChecklist = expirations.getByRole('button', { name: 'Retry document checklist' });
    await retryChecklist.waitFor();
    await expirations.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Biometrics' }) }).getByText(/10:00 AM PT/).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Biometrics', exact: true }).count(), 1);
    assert.equal(await expirations.getByRole('link', { name: 'Rent', exact: true }).count(), 2);
    assert.match(await visit.getAttribute('href'), /view=appointments&appointment=visit$/);
    assert.match(await rent.getAttribute('href'), /\/dashboard\/finance\?reminder=rent$/);
    await expirations.getByRole('listitem').filter({ has: page.locator('[href="/dashboard/finance?reminder=rent"]') })
      .getByText('Today', { exact: true }).waitFor();
    failures.clear();
    await retryChecklist.click();
    await retryChecklist.waitFor({ state: 'hidden' });
    appointments.push(
      { id: 'later-visit', title: 'Collect forms', appointment_date: '2026-12-21', appointment_time: null,
        time_zone: null, location: 'Sample consular office', status: 'scheduled' },
      { id: 'past-visit', title: 'Earlier office visit', appointment_date: '2025-11-25', status: 'cancelled' },
    );
    await visit.click();
    const agenda = page.getByRole('region', { name: 'Appointment agenda' });
    const appointmentPeriod = agenda.getByRole('group', { name: 'Appointment period' });
    const spotlight = page.getByRole('region', { name: 'Biometrics' });
    await spotlight.getByText(/10:00 AM PT/).waitFor();
    await agenda.locator('.appointment-card[data-highlighted=true]:focus').getByRole('heading', { name: 'Biometrics' }).waitFor();
    const appointmentSearch = agenda.getByLabel('Search appointments', { exact: true });
    await appointmentSearch.fill('consular');
    await agenda.getByText('Time not recorded', { exact: true }).waitFor();
    assert.equal(await agenda.getByRole('article').count(), 1);
    await agenda.getByRole('button', { name: 'Clear filters' }).click();
    const appointmentGrid = agenda.getByRole('button', { name: 'Grid', exact: true });
    await appointmentGrid.click();
    const appointmentViewport = page.viewportSize();
    for (const appearance of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.appearance = value; }, appearance);
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        assert.equal(await agenda.locator('.deadlines-list').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length > 1), width === 1280);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    if (appointmentViewport) await page.setViewportSize(appointmentViewport);
    await page.goto(`${origin}/dashboard/immigration?view=appointments&year=2026&appointment=past-visit`);
    await agenda.getByRole('article', { name: 'Earlier office visit' }).and(page.locator(':focus')).waitFor();
    await appointmentGrid.and(page.locator('[aria-pressed=true]')).waitFor();
    await agenda.getByRole('combobox', { name: 'History status' }).selectOption('completed');
    await agenda.getByText('No appointments match these filters.').waitFor();
    await agenda.getByRole('combobox', { name: 'History status' }).selectOption('cancelled');
    await agenda.getByRole('article', { name: 'Earlier office visit' }).waitFor();
    await page.getByRole('button', { name: 'Add appointment' }).click();
    const appointmentEditor = page.getByRole('dialog', { name: 'New appointment' });
    const title = appointmentEditor.getByLabel('Title', { exact: true });
    await title.and(page.locator(':focus')).waitFor();
    await title.fill('Notice review');
    await appointmentEditor.getByLabel('Date', { exact: true }).fill('2026-12-22');
    const zone = appointmentEditor.getByLabel('Time zone (optional)', { exact: true });
    assert.ok(await zone.isDisabled());
    await appointmentEditor.getByLabel('Time (optional)', { exact: true }).fill('15:45');
    await zone.fill('America/New_York');
    const saveAppointment = page.getByRole('button', { name: 'Save appointment', exact: true });
    await saveAppointment.click();
    await appointmentEditor.getByRole('alert').getByText(/Could not save the appointment/).waitFor();
    assert.equal(await zone.inputValue(), 'America/New_York');
    await saveAppointment.click();
    const created = agenda.getByRole('article', { name: 'Notice review' });
    await created.and(page.locator(':focus')).waitFor();
    await created.getByText('3:45 PM ET', { exact: true }).waitFor();
    const createdTrigger = created.getByRole('button', { name: 'Details: Notice review' });
    await createdTrigger.click();
    const createdDetails = page.getByRole('dialog', { name: 'Notice review' });
    await createdDetails.getByRole('button', { name: 'Edit appointment' }).click();
    await page.getByRole('dialog', { name: 'Edit appointment' }).getByRole('combobox', { name: 'Status', exact: true }).selectOption('completed');
    await saveAppointment.click();
    await appointmentPeriod.getByRole('button', { name: 'History (2)' }).and(page.locator('[aria-pressed=true]')).waitFor();
    await createdTrigger.click();
    const deleteAppointment = createdDetails.getByRole('button', { name: 'Delete appointment' });
    await deleteAppointment.click();
    const deleteConfirm = page.getByRole('alertdialog', { name: 'Delete "Notice review"?' });
    await deleteConfirm.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(appointmentDeleteAttempts, 0);
    await deleteAppointment.click();
    await deleteConfirm.getByRole('button', { name: 'Delete appointment' }).click();
    await createdDetails.getByRole('alert').getByText(/Could not delete the appointment/).waitFor();
    await deleteAppointment.click();
    await deleteConfirm.getByRole('button', { name: 'Delete appointment' }).click();
    await created.waitFor({ state: 'detached' });
    await page.getByText('Appointment deleted.', { exact: true }).waitFor();
    await page.goto(`${origin}/dashboard`);
    await rent.click();
    await page.waitForURL('**/dashboard/finance?reminder=rent');
    await page.getByRole('region', { name: 'Upcoming payments' }).locator('[data-highlighted="true"]:focus')
      .getByText('Rent', { exact: true }).waitFor();
    const schedule = (id, label, due_on, kind = 'bill', completed_at = null) => ({
      id, label, due_on, kind, completed_at, frequency: 'once', amount: '55.00', currency: 'USD',
    });
    schedules = [
      schedule('late', 'Overdue electricity', '2026-12-20'),
      schedule('today', 'Internet bill today', '2026-12-21'),
      schedule('transfer', 'Transfer in fourteen days', '2027-01-04', 'scheduled_transfer'),
      schedule('far', 'Outside the reminder window', '2027-01-05'),
      schedule('done', 'Already paid today', '2026-12-21', 'bill', '2026-12-21T11:00:00Z'),
    ];
    receiptDrafts = [{ id: 'draft', merchant: 'Pending bill today', receipt_date: '2026-12-21', amount: '55.00', review_kind: 'bill' }];
    payments = [
      { id: 'card-later', name: 'Card payment in ten days', account_type: 'credit_card', payment_due_date: '2026-12-31',
        currency: 'USD', minimum_payment: '25.00', payment_reminder_amount: null, payment_repeats_monthly: false },
      { id: 'savings-later', name: 'Savings contribution next year', account_type: 'savings', payment_due_date: '2027-01-01',
        currency: 'USD', minimum_payment: null, contribution_amount: '50.00', contribution_frequency: 'monthly' },
    ];
    appointments = [];
    await page.goto(`${origin}/dashboard`);
    const billToday = expirations.getByRole('link', { name: 'Internet bill today' });
    await billToday.waitFor();
    assert.equal(await expirations.getByRole('link', { name: /Overdue electricity|fourteen days|Outside the reminder window|Already paid today|Pending bill today|Card payment in ten days|Savings contribution next year/ }).count(), 0);
    await billToday.click();
    await page.waitForURL('**/dashboard/finance?view=bills&schedule=today');
    const bills = page.getByRole('region', { name: 'Confirmed bills' });
    await bills.locator('[data-highlighted="true"]:focus').getByText('Internet bill today', { exact: true }).waitFor();
    await bills.locator('[data-highlighted="true"]').getByRole('button', { name: 'Mark paid' }).waitFor();

    await page.goto(`${origin}/dashboard/finance`);
    const reminders = page.getByRole('region', { name: 'Upcoming & overdue' });
    await reminders.getByRole('region', { name: 'Needs attention' }).getByText('Overdue electricity').waitFor();
    const soon = reminders.getByRole('region', { name: 'Next 14 days' });
    await soon.getByText('Transfer in fourteen days').waitFor();
    await soon.getByText('Savings contribution next year').waitFor();
    await soon.getByRole('link', { name: /Open Card payment in ten days/ }).click();
    await page.waitForURL('**/dashboard/finance?reminder=card-later');
    await page.getByRole('region', { name: 'Upcoming payments' }).locator('[data-highlighted="true"]:focus')
      .getByText('Card payment in ten days', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Back to upcoming reminders' }).click();
    await reminders.getByRole('heading', { name: 'Upcoming & overdue' }).and(page.locator(':focus')).waitFor();
    assert.equal(await reminders.getByText(/Outside the reminder window|Already paid today|Pending bill today/).count(), 0);
    await page.getByRole('region', { name: 'Needs review' }).getByRole('button', { name: '1 receipt to review' }).waitFor();
    await reminders.getByLabel('Reminder type').selectOption('transfer');
    assert.equal(await reminders.getByText('Internet bill today').count(), 0);
    await reminders.getByRole('button', { name: 'Grid', exact: true }).click();
    await page.reload();
    await reminders.getByRole('button', { name: 'Grid', exact: true }).and(page.locator('[aria-pressed=true]')).waitFor();
    const viewport = page.viewportSize();
    const income = page.getByRole('region', { name: 'How income was used' });
    await income.getByText('Over income by 57.6%').waitFor();
    const cards = soon.getByRole('listitem');
    await cards.nth(2).waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    const [incomeBox, recentBox, reminderBox, firstCard, secondCard] = await Promise.all([
      income.boundingBox(), page.getByRole('region', { name: 'Recent transactions' }).boundingBox(),
      reminders.boundingBox(), cards.first().boundingBox(), cards.nth(1).boundingBox(),
    ]);
    assert.ok(reminderBox.y >= recentBox.y + recentBox.height && reminderBox.width > recentBox.width);
    assert.ok(Math.abs(reminderBox.width - incomeBox.width) < 32, 'Reminders and income should each use the full overview width');
    assert.ok(secondCard.x >= firstCard.x + firstCard.width && secondCard.y === firstCard.y,
      'Reminder Grid should show cards side by side on desktop');
    await page.setViewportSize({ width: 390, height: 844 });
    const [mobileFirst, mobileSecond] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
    assert.ok(mobileSecond.y >= mobileFirst.y + mobileFirst.height);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize(viewport);
    await soon.getByRole('link', { name: /Open Transfer in fourteen days/ }).click();
    await page.waitForURL('**/dashboard/finance?view=scheduled-payments&schedule=transfer');
    await page.getByRole('region', { name: 'Confirmed scheduled payments and transfers' })
      .locator('[data-highlighted="true"]:focus').getByText('Transfer in fourteen days', { exact: true }).waitFor();
    payments = [];
    schedules = [];
    receiptDrafts = [];

    checklist = [{ ...checklist[0], document_name: 'Residence card', uploaded_document_id: 'card', expiry_date: '2026-12-21' }];
    uploadedDocuments = [{ ...uploadedDocuments[0], expiry_date: '2026-12-21', linked_checklist_id: 'doc' }];
    await page.goto(`${origin}/dashboard`);
    const renewal = expirations.getByRole('link', { name: 'Residence card expires' });
    const renewalRow = expirations.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Residence card expires' }) });
    const assertRenewal = async date => {
      await renewalRow.locator(`time[datetime="${date}"]`).waitFor();
      assert.match(await renewal.getAttribute('href'), /view=documents&checklistItem=doc$/);
      assert.equal(await page.getByRole('link', { name: 'Residence card expires', exact: true }).count(), 1);
    };
    await assertRenewal('2026-12-21');
    await renewal.click();
    await page.getByRole('button', { name: 'Actions for Residence card', exact: true }).click();
    await page.getByRole('dialog', { name: 'Actions for Residence card' }).getByRole('button', { name: 'Edit or renew' }).click();
    await page.getByLabel('Expiry date', { exact: true }).fill('2026-12-30');
    await page.getByRole('button', { name: 'Update document', exact: true }).click();
    await page.getByText('Expires: Dec 30, 2026', { exact: true }).waitFor();
    await page.goBack();
    await page.getByText('No other items due today.').waitFor();
    assert.equal(await renewal.count(), 0);
    await page.reload();
    await page.getByText('No other items due today.').waitFor();
    await page.goto(`${origin}/dashboard/immigration?view=deadlines`);
    const renewedDeadline = upcomingDeadlines.getByRole('heading', { name: 'Residence card expires' });
    await renewedDeadline.waitFor();
    await renewedDeadline.locator('../..').locator('time[datetime="2026-12-30"]').waitFor();
    checklist = [{ id: 'doc', document_name: 'Synthetic checklist record', status: 'submitted' }];
    uploadedDocuments = [];
    deadlines = [overdue, { ...upcoming, deadline_calendar_date: '2026-12-23', is_critical: true }];
    for (const appearance of ['light', 'dark']) for (const width of [320, 390, 1280]) {
      await page.evaluate(mode => localStorage.setItem('lifeos-appearance', mode), appearance);
      await page.setViewportSize({ width, height: 740 });
      await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
      const overdueLink = nextUp.getByRole('link', { name: overdue.title, exact: true });
      const criticalLink = nextUp.getByRole('link', { name: upcoming.title, exact: true });
      await documentsCard.getByRole('progressbar', { name: '0 of 1 files attached' }).waitFor();
      await nextUp.getByRole('region', { name: 'Overdue (1)' }).getByRole('link', { name: overdue.title }).waitFor();
      await nextUp.getByRole('region', { name: 'Coming up' }).getByRole('link', { name: upcoming.title }).waitFor();
      const eventLabel = (link, label) => nextUp.getByRole('listitem').filter({ has: link }).getByText(label, { exact: true });
      await eventLabel(page.getByRole('link', { name: overdue.title, exact: true }), 'Overdue').waitFor();
      await eventLabel(page.getByRole('link', { name: upcoming.title, exact: true }), 'Critical').waitFor();
      const [overdueBox, criticalBox, summaryBox] = await Promise.all([
        overdueLink.boundingBox(), criticalLink.boundingBox(), summary.boundingBox(),
      ]);
      assert.ok(overdueBox && criticalBox && summaryBox);
      assert.ok(overdueBox.y <= criticalBox.y && criticalBox.y + criticalBox.height < Math.min(740, summaryBox.y),
        `Overdue and critical reminders must be visible ahead of the summary at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `Immigration Overview must fit at ${width}px`);
      const [attentionBox, documentsBox] = await Promise.all([nextUp.boundingBox(), documentsCard.boundingBox()]);
      assert.ok(attentionBox && documentsBox);
      if (width === 1280) {
        assert.equal(attentionBox.y, documentsBox.y);
        assert.ok(attentionBox.x + attentionBox.width < documentsBox.x);
      } else {
        assert.ok(attentionBox.y + attentionBox.height < documentsBox.y && documentsBox.y + documentsBox.height < summaryBox.y);
      }
    }

    for (const title of ['Example', 'Example renewal']) {
      await summary.getByRole('link', { name: title, exact: true }).click();
      await page.locator('.status-card[data-highlighted="true"]:focus').getByRole('heading', { name: title, exact: true }).waitFor();
      await page.goBack();
    }
    await currentStatus.getByRole('button', { name: 'Actions for Example', exact: true }).click();
    await page.getByRole('button', { name: 'Edit case', exact: true }).click();
    const caseStatus = page.getByLabel('Case status');
    assert.equal(await caseStatus.inputValue(), 'Active');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.goBack();
    await documentsCard.getByRole('link', { name: 'Open document tracker', exact: true }).click();
    await page.getByRole('heading', { name: 'Synthetic checklist record' }).waitFor();
    await page.setViewportSize({ width: 320, height: 740 });
    await selectMoreView('Status timeline');
    await page.getByRole('button', { name: 'Add status', exact: true }).click();
    await page.getByRole('dialog', { name: 'Add status' }).getByLabel('Case type').fill('Biometrics fixture');
    await caseStatus.selectOption('Biometrics scheduled');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByRole('button', { name: 'Save status' }).click();
    await statusPending.getByRole('heading', { name: 'Biometrics fixture' }).waitFor();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await summary.getByRole('link', { name: 'Biometrics fixture' }).waitFor();
    await pendingCases.getByRole('button', { name: 'Actions for Example renewal' }).click();
    await page.getByRole('button', { name: 'Edit case', exact: true }).click();
    await page.getByRole('dialog', { name: 'Edit Example renewal' }).waitFor();
    assert.equal(await page.getByLabel('Case type').inputValue(), 'Example renewal');
    assert.equal(await caseStatus.inputValue(), 'Pending');
    await caseStatus.selectOption({ label: 'Other (enter status)' });
    const customStatus = page.getByLabel('Custom status');
    await customStatus.fill('Pending attorney review');
    await page.getByRole('button', { name: 'Save status' }).click();
    await statusPending.getByText('Status: Pending attorney review', { exact: true }).waitFor();
    const pendingActionsButton = statusPending.getByRole('button', { name: 'Actions for Example renewal', exact: true });
    await pendingActionsButton.click();
    await page.getByRole('dialog', { name: 'Actions for Example renewal' }).getByRole('button', { name: 'Edit status' }).click();
    assert.equal(await customStatus.inputValue(), 'Pending attorney review');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await pendingActionsButton.and(page.locator(':focus')).waitFor();

    statuses.push({ id: 'historic', case_type: 'Previous status', current_status: 'Expired',
      start_date: '2024-01-01', end_date: '2024-07-01', notes: 'Previous private timeline notes.' });
    await page.goto(`${origin}/dashboard/immigration?view=status`);
    const historyYear = statusRecords.getByLabel('History year');
    const searchStatus = statusRecords.getByRole('searchbox', { name: 'Search records' });
    await historyYear.selectOption('2024');
    await statusCurrent.getByRole('heading', { name: 'Example', exact: true }).waitFor();
    await statusPending.getByRole('heading', { name: 'Example renewal', exact: true }).waitFor();
    await statusRecords.getByRole('button', { name: 'History', exact: true }).click();
    await statusRecords.getByRole('heading', { name: 'Previous status' }).waitFor();
    assert.equal(await statusRecord.count(), 0);
    await searchStatus.fill('not found');
    await statusRecords.getByText('No records match these filters.').waitFor();
    await searchStatus.fill('expired');
    await statusRecords.getByRole('heading', { name: 'Previous status' }).waitFor();
    await statusRecords.getByRole('button', { name: 'Grid', exact: true }).click();
    assert.equal(await searchStatus.inputValue(), 'expired');
    assert.equal(await historyYear.inputValue(), '2024');
    await historyYear.selectOption('2026');
    await statusRecords.getByText('No records match these filters.').waitFor();
    await page.goto(`${origin}/dashboard/immigration?view=status&status=historic`);
    const historic = page.locator('.status-card[data-highlighted="true"]:focus');
    await historic.getByRole('heading', { name: 'Previous status' }).waitFor();
    assert.equal(await statusRecords.getByRole('button', { name: 'Grid', exact: true }).getAttribute('aria-pressed'), 'true');
    for (const appearance of ['light', 'dark']) {
      await page.evaluate(mode => localStorage.setItem('lifeos-appearance', mode), appearance);
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 740 });
        await page.reload();
        const rows = statusRecords.locator('.status-timeline-list .status-card');
        await rows.first().waitFor();
        const [first, second] = await Promise.all([rows.nth(0).boundingBox(), rows.nth(1).boundingBox()]);
        assert.ok(first && second);
        assert.ok(width === 1280 ? first.y === second.y && first.x < second.x : first.x === second.x && first.y < second.y);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      }
    }
    await statusRecords.getByRole('button', { name: 'List', exact: true }).click();
    const historicDetails = statusRecords.getByRole('button', { name: 'Details: Previous status' });
    await historicDetails.click();
    const historicDialog = page.getByRole('dialog', { name: 'Previous status' });
    await historicDialog.getByText('Previous private timeline notes.').waitFor();
    await page.keyboard.press('Escape');
    const historicActions = statusRecords.getByRole('button', { name: 'Actions for Previous status', exact: true });
    const historicMenu = page.getByRole('dialog', { name: 'Actions for Previous status' });
    await historicActions.click();
    await historicMenu.getByRole('button', { name: 'Delete', exact: true }).click();
    const deleteStatus = page.getByRole('alertdialog', { name: 'Delete status entry "Previous status"?' });
    await deleteStatus.getByRole('button', { name: 'Cancel' }).click();
    await historicMenu.getByRole('button', { name: 'Delete', exact: true }).click();
    await deleteStatus.getByRole('button', { name: 'Delete status entry' }).click();
    await statusRecords.getByText('This status record is no longer available.').waitFor();

    const expiryEditor = statusCurrent.getByRole('button', { name: 'Actions for Example', exact: true });
    await expiryEditor.click();
    await page.getByRole('dialog', { name: 'Actions for Example', exact: true }).getByRole('button', { name: 'Edit expiry date', exact: true }).click();
    const expiryDialog = page.getByRole('dialog', { name: 'Edit Example', exact: true });
    const expiryInput = expiryDialog.getByLabel('End date');
    await expiryInput.and(page.locator(':focus')).waitFor();
    await expiryInput.fill('2025-01-01');
    await expiryDialog.getByRole('button', { name: 'Save status' }).click();
    await expiryDialog.getByText('End date must be on or after the start date.').waitFor();
    assert.equal(statusSaveAttempts, 0);
    await expiryInput.fill('2027-01-19');
    await expiryDialog.getByRole('button', { name: 'Save status' }).click();
    await expiryDialog.getByText('Could not save this status.').waitFor();
    assert.equal(await expiryInput.inputValue(), '2027-01-19');
    await expiryDialog.getByRole('button', { name: 'Save status' }).click();
    await statusCurrent.getByText('Valid through Jan 19, 2027').waitFor();
    await expiryEditor.and(page.locator(':focus')).waitFor();
    await historyYear.selectOption('');
    statuses = [];
    deadlines = [];
    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    await nextUp.getByText('No upcoming appointments, deadlines or expirations.').waitFor();
    deadlines = [overdue, upcoming, ...[1, 2, 3].map(index => ({
      ...overdue, id: `overdue-${index}`, title: `Older deadline ${index}`, deadline_calendar_date: `2026-12-1${index}`,
    }))];
    await page.reload();
    await nextUp.getByRole('heading', { name: 'Overdue (4)' }).waitFor();
    assert.equal(await nextUp.getByRole('region', { name: 'Overdue (4)' }).getByRole('link').count(), 4);
    await nextUp.getByRole('link', { name: 'See all overdue deadlines' }).click();
    await page.getByRole('button', { name: 'Overdue (4)', exact: true, pressed: true }).waitFor();
    await page.getByRole('heading', { name: overdue.title, exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: upcoming.title, exact: true }).count(), 0);

    checklist = [
      { id: 'pdf-item', document_name: 'Case evidence', uploaded_document_id: 'private-pdf', status: 'missing' },
      { id: 'shared-item', document_name: 'Shared evidence', document_id: 'shared-pdf', attachment_name: 'Shared fixture.pdf', status: 'submitted' },
      { id: 'missing-item', document_name: 'Signed form', status: 'missing' },
    ];
    uploadedDocuments = [
      { id: 'private-pdf', document_type: 'Evidence', file_name: 'Private fixture.pdf', linked_checklist_id: 'pdf-item', uploaded_date: '2026-12-20' },
      { id: 'private-image', document_type: 'Photo', file_name: 'fixture.png', uploaded_date: '2026-12-20' },
    ];
    await page.goto(`${origin}/dashboard/immigration?view=documents`);
    await page.getByRole('progressbar', { name: '2 of 3 files attached.' }).waitFor();
    const trackerLayout = page.getByRole('group', { name: 'Document layout' });
    await trackerLayout.getByRole('button', { name: 'Grid' }).click();
    await page.getByRole('group', { name: 'Checklist shortcuts' }).getByRole('button', { name: '1 Need a file' }).click();
    await page.getByRole('heading', { name: 'Signed form' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Case evidence' }).count(), 0);
    await page.getByLabel('Show checklist items').selectOption('all');
    const trackerSearch = page.getByRole('searchbox', { name: 'Search documents' });
    await trackerSearch.fill('shared fixture');
    await page.getByRole('heading', { name: 'Shared evidence' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Case evidence' }).count(), 0);
    await trackerSearch.clear();
    for (const name of ['Private fixture.pdf', 'Shared fixture.pdf']) {
      const trigger = page.getByRole('button', { name: `Preview file: ${name}` });
      await trigger.click();
      const file = page.getByRole('dialog', { name, exact: true });
      const canvas = file.getByRole('img', { name: 'fixture.pdf, page 1' });
      await canvas.waitFor();
      assert.ok(await canvas.evaluate(element => element.width > 0 && element.height > 0));
      await file.getByRole('link', { name: 'Open preview (new tab)' }).waitFor();
      await page.keyboard.press('Escape');
      await trigger.and(page.locator(':focus')).waitFor();
    }
    await page.getByRole('button', { name: 'Private files', exact: true }).click();
    await page.getByRole('heading', { name: 'Unlinked private case files' }).waitFor();
    assert.equal(await page.getByText('Private fixture.pdf', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Preview file: fixture.png' }).click();
    await page.getByRole('dialog', { name: 'fixture.png' }).getByRole('img', { name: 'fixture.png' }).waitFor();
    await page.keyboard.press('Escape');
    await page.reload();
    assert.equal(await trackerLayout.getByRole('button', { name: 'Grid' }).getAttribute('aria-pressed'), 'true');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    caseNotes = [
      { id: 'call', title: 'Counsel call', note_date: '2026-12-18T00:00:00Z', note_type: 'Legal advice',
        tags: ['Renewal'], content: 'Reviewed the draft index.\n\nFollow up next week.' },
      { id: 'notice', title: null, note_date: '2025-11-02', note_type: 'Case update',
        tags: ['Notices'], content: 'Receipt arrived.' },
    ];
    await page.goto(`${origin}/dashboard/immigration?view=notes`);
    const archive = page.getByRole('region', { name: 'Note archive' });
    const gridNotes = archive.getByRole('button', { name: 'Grid', exact: true });
    const noteSearch = archive.getByRole('searchbox', { name: 'Search notes' });
    const readCall = archive.getByRole('button', { name: 'Read note: Counsel call' });
    await gridNotes.click();
    await page.reload();
    await archive.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await archive.getByLabel('Year', { exact: true }).selectOption('2025');
    await archive.getByRole('heading', { name: 'Untitled note' }).waitFor();
    await archive.getByLabel('Note type', { exact: true }).selectOption('Legal advice');
    await archive.getByRole('heading', { name: 'No matching notes' }).waitFor();
    await archive.getByRole('button', { name: 'Clear filters' }).click();
    await archive.getByLabel('Tag', { exact: true }).selectOption('Renewal');
    await noteSearch.fill('draft index');
    await archive.getByText('1 of 2 notes').waitFor();
    await readCall.click();
    const callDialog = page.getByRole('dialog', { name: 'Counsel call' });
    const unsaved = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await callDialog.getByText('Follow up next week.', { exact: false }).waitFor();
    assert.equal(await callDialog.locator('time').getAttribute('datetime'), '2026-12-18');
    await callDialog.getByRole('button', { name: 'Edit note' }).click();
    await page.getByRole('dialog', { name: 'Edit case note' }).getByLabel('Title', { exact: true }).fill('Discard this title');
    await page.getByRole('dialog', { name: 'Edit case note' }).getByRole('button', { name: 'Cancel' }).click();
    await unsaved.getByRole('button', { name: 'Discard changes' }).click();
    await callDialog.getByRole('button', { name: 'Edit note' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await readCall.and(page.locator(':focus')).waitFor();
    await archive.getByRole('button', { name: 'Clear filters' }).click();
    const addNote = page.getByRole('button', { name: 'Add note', exact: true });
    await addNote.click();
    const newNote = page.getByRole('dialog', { name: 'Add case note' });
    await newNote.getByLabel('Title', { exact: true }).fill('Case follow-up');
    await page.keyboard.press('Escape');
    await unsaved.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await newNote.getByLabel('Title', { exact: true }).inputValue(), 'Case follow-up');
    await page.evaluate(() => history.back());
    await unsaved.getByRole('button', { name: 'Keep editing' }).click();
    await newNote.getByLabel('Content *', { exact: true }).fill('   ');
    await newNote.getByRole('button', { name: 'Save note' }).click();
    await newNote.getByText('Enter some note content.').waitFor();
    assert.equal(noteSaveAttempts, 0);
    await newNote.getByLabel('Content *', { exact: true }).fill('A private fictional case note.');
    await newNote.getByLabel('Tags (comma-separated)').fill('Draft, Renewal, Draft');
    await newNote.getByRole('button', { name: 'Save note' }).click();
    await newNote.getByText('Could not save this note.').waitFor();
    assert.equal(await newNote.getByLabel('Title', { exact: true }).inputValue(), 'Case follow-up');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await newNote.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), `Note editor overflows at ${width}px`);
    }
    await newNote.getByRole('button', { name: 'Save note' }).click();
    const savedNote = page.getByRole('dialog', { name: 'Case follow-up' });
    await savedNote.getByRole('button', { name: 'Edit note' }).click();
    const editNote = page.getByRole('dialog', { name: 'Edit case note' });
    await editNote.getByLabel('Tags (comma-separated)').clear();
    await editNote.getByRole('button', { name: 'Save note' }).click();
    await editNote.waitFor({ state: 'hidden' });
    assert.equal(await savedNote.getByRole('list', { name: 'Tags' }).count(), 0);
    const confirmDelete = page.getByRole('alertdialog', { name: 'Delete case note?' });
    await savedNote.getByRole('button', { name: 'Delete note' }).click();
    await confirmDelete.getByRole('button', { name: 'Keep note' }).click();
    assert.equal(noteDeletes, 0);
    await savedNote.getByRole('button', { name: 'Delete note' }).click();
    await confirmDelete.getByRole('button', { name: 'Delete note' }).click();
    await archive.getByText('2 of 2 notes').waitFor();
    assert.equal(noteDeletes, 1);

    milestones = [
      { id: 'later', title: 'Send the packet', milestone_type: 'Filing', status: 'pending', milestone_date: '2027-01-03T00:00:00Z' },
      { id: 'today', title: 'Review evidence', milestone_type: 'Preparation', status: 'pending', milestone_date: '2026-12-21',
        next_steps: 'Check the latest index.' },
      { id: 'past', title: 'Confirm an earlier call', milestone_type: 'Call', status: 'pending', milestone_date: '2026-12-20' },
      { id: 'done', title: 'Earlier filing', milestone_type: 'Filing', status: 'completed', milestone_date: '2025-12-10' },
      { id: 'cancelled', title: 'Old date', milestone_type: 'Appointment', status: 'cancelled', milestone_date: '2026-12-17' },
    ];
    await page.goto(`${origin}/dashboard/immigration?view=milestones&year=2025`);
    const tracker = page.getByRole('region', { name: 'Milestone tracker' });
    await tracker.getByRole('button', { name: 'History (2)', exact: true, pressed: true }).waitFor();
    await tracker.getByRole('heading', { name: 'Earlier filing' }).waitFor();
    await tracker.getByLabel('History status', { exact: true }).selectOption('cancelled');
    await tracker.getByRole('heading', { name: 'No matching milestones' }).waitFor();
    await tracker.getByRole('button', { name: 'Open (3)', exact: true }).click();
    await page.getByRole('region', { name: 'Next planned milestone' }).getByText('Review evidence', { exact: true }).waitFor();
    await tracker.getByRole('region', { name: 'Past date, still pending (1)' }).getByRole('heading', { name: 'Confirm an earlier call' }).waitFor();
    const milestoneSearch = tracker.getByRole('searchbox', { name: 'Search milestones' });
    await milestoneSearch.fill('latest index');
    await tracker.getByText('1 of 3 open milestones').waitFor();
    await tracker.getByRole('button', { name: 'Clear filters' }).click();
    await tracker.getByLabel('Milestone type', { exact: true }).selectOption('Filing');
    await tracker.getByRole('heading', { name: 'Send the packet' }).waitFor();
    assert.equal(await tracker.getByRole('heading', { name: 'Confirm an earlier call' }).count(), 0);
    await tracker.getByRole('group', { name: 'Milestone layout' }).getByRole('button', { name: 'Grid' }).click();
    await page.reload();
    await tracker.getByRole('button', { name: 'Grid', exact: true, pressed: true }).waitFor();
    await tracker.getByRole('button', { name: 'Open (3)', exact: true }).click();
    await page.getByRole('button', { name: 'Add milestone', exact: true }).click();
    const newMilestone = page.getByRole('dialog', { name: 'Add milestone' });
    await newMilestone.getByLabel('Title *', { exact: true }).fill('Sample follow-up');
    await page.keyboard.press('Escape');
    await unsaved.getByRole('button', { name: 'Keep editing' }).click();
    await newMilestone.getByLabel('Milestone type *', { exact: true }).fill('Notice');
    await newMilestone.getByLabel('Next step', { exact: true }).fill('Check the sample receipt.');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await newMilestone.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), `Milestone editor overflows at ${width}px`);
    }
    await newMilestone.getByRole('button', { name: 'Save milestone' }).click();
    const milestoneDetail = page.getByRole('dialog', { name: 'Sample follow-up' });
    await milestoneDetail.getByText('Check the sample receipt.').waitFor();
    await milestoneDetail.getByRole('button', { name: 'Mark complete' }).click();
    await milestoneDetail.getByText('Could not complete the milestone.').waitFor();
    await milestoneDetail.getByRole('button', { name: 'Mark complete' }).click();
    await milestoneDetail.getByText('Completed', { exact: true }).waitFor();
    assert.equal(await milestoneDetail.locator('time').getAttribute('datetime'), '2026-12-21');
    await milestoneDetail.getByRole('button', { name: 'Close milestone' }).click();
    await tracker.getByRole('button', { name: 'History (3)', exact: true, pressed: true }).waitFor();
    const milestoneRow = tracker.getByRole('button', { name: 'View milestone: Sample follow-up' });
    await milestoneRow.and(page.locator(':focus')).waitFor();
    assert.equal(await tracker.getByLabel('History year', { exact: true }).inputValue(), '');
    await milestoneRow.click();
    await milestoneDetail.getByRole('button', { name: 'Edit milestone' }).click();
    const editMilestone = page.getByRole('dialog', { name: 'Edit milestone' });
    await editMilestone.getByLabel('Status', { exact: true }).selectOption('cancelled');
    await editMilestone.getByRole('button', { name: 'Save milestone' }).click();
    await milestoneDetail.getByText('Cancelled', { exact: true }).waitFor();
    const deleteMilestone = page.getByRole('alertdialog', { name: 'Delete milestone?' });
    await milestoneDetail.getByRole('button', { name: 'Delete milestone' }).click();
    await deleteMilestone.getByRole('button', { name: 'Keep milestone' }).click();
    assert.equal(milestoneDeletes, 0);
    await milestoneDetail.getByRole('button', { name: 'Delete milestone' }).click();
    await deleteMilestone.getByRole('button', { name: 'Delete milestone' }).click();
    await tracker.getByText('2 of 2 history milestones').waitFor();
    assert.equal(milestoneDeletes, 1);

    statuses = [
      { id: 'status', case_type: 'Example', current_status: 'Active', start_date: '2026-01-01', end_date: '2027-06-30' },
      { id: 'pending', case_type: 'Example renewal', current_status: 'Pending', start_date: '2026-12-20', end_date: null },
    ];
    deadlines = [];
    pathSteps = [];
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    const exampleCase = summary.getByRole('article', { name: 'Example', exact: true });
    await summary.getByRole('article', { name: 'Example renewal', exact: true })
      .getByRole('button', { name: 'Actions for Example renewal', exact: true }).waitFor();
    assert.equal(await summary.locator('.immigration-path-trigger').count(), 0, 'Cases without a path show no path summary');
    // Adding a case is available from the Overview, not only from the Status timeline.
    await summary.getByRole('button', { name: 'Add case', exact: true }).click();
    const addCase = page.getByRole('dialog', { name: 'Add status', exact: true });
    await addCase.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('view'), 'status');
    await page.keyboard.press('Escape');
    await addCase.waitFor({ state: 'hidden' });
    await page.goto(`${origin}/dashboard/immigration?view=dashboard`);
    await caseAction(exampleCase, 'Example', 'Start a path').click();
    const paths = page.getByRole('dialog', { name: 'Paths for Example', exact: true });
    const disclaimer = () => paths.locator('.immigration-path-note [role="tooltip"]').textContent();
    // A case type no template fits opens on Custom path and points to a general adviser, not a DSO.
    await paths.getByRole('button', { name: 'Custom path', exact: true, pressed: true }).waitFor();
    assert.equal(await paths.getByRole('button', { name: /^Suggested/ }).count(), 0);
    assert.equal(await disclaimer(),
      'Planning template, not legal advice — confirm with an official government source or a licensed immigration adviser.');
    await paths.getByRole('button', { name: 'All templates', exact: true }).click();
    assert.deepEqual(await paths.getByRole('list', { name: 'All templates' }).locator('li > div > strong').allTextContents(),
      ['STEM OPT extension', 'H-1B', 'Green card']);
    for (const option of ['H-1B', 'Green card']) {
      await paths.getByRole('button', { name: `Use ${option} template`, exact: true }).click();
      assert.equal(await disclaimer(), "Planning template, not legal advice — confirm with your employer's immigration attorney.");
    }
    await paths.getByRole('button', { name: 'Use H-1B template', exact: true }).click();
    assert.match(await paths.getByRole('list', { name: 'H-1B steps to add', includeHidden: true }).textContent(),
      /Employer submits H-1B cap registration/);
    await paths.getByRole('button', { name: 'Use STEM OPT extension template', exact: true }).click();
    assert.equal(await disclaimer(), 'Planning template, not legal advice — confirm with your DSO.');
    await paths.getByLabel('Current OPT end date (optional)', { exact: true }).fill('2027-03-31');
    await paths.getByLabel('I-765 filing date (optional)', { exact: true }).fill('2027-01-15');
    await paths.getByLabel('STEM OPT start date (optional)', { exact: true }).fill('2027-04-01');
    const stemPreview = paths.getByRole('list', { name: 'STEM OPT extension steps to add', includeHidden: true });
    assert.equal(await stemPreview.locator('li').count(), 6);
    assert.deepEqual(await stemPreview.locator('time').evaluateAll(times => times.map(time => time.getAttribute('datetime'))),
      ['2027-03-31', '2027-02-14', '2028-04-01', '2029-04-01']);
    assert.ok(await paths.evaluate(panel => panel.scrollWidth <= panel.clientWidth), 'Path panel overflows at 320px');
    await paths.getByRole('button', { name: 'Start STEM OPT extension path', exact: true }).click();
    await paths.getByRole('status').getByText('STEM OPT extension path added to Example. Dated steps are in the deadline queue.').waitFor();
    assert.deepEqual(pathRequests, [{ method: 'POST', path: '/immigration-paths/cases/status', body: {
      path: 'stem_opt', label: 'STEM OPT extension', steps: [
        { step_key: 'dso_recommendation', title: 'Request DSO recommendation and new I-20 for STEM OPT', due_date: null,
          documents_needed: 'Completed Form I-983; employer E-Verify information; copy of current EAD',
          follow_up: 'Ask your DSO how soon after the SEVIS recommendation you need to file Form I-765.', critical: false },
        { step_key: 'signed_i983', title: 'Complete and sign Form I-983 training plan with your employer', due_date: null,
          documents_needed: 'Form I-983 signed by you and your employer',
          follow_up: 'Keep a copy of the signed plan. Your DSO reviews it before recommending STEM OPT.', critical: false },
        { step_key: 'file_i765', title: 'File Form I-765 for the STEM OPT extension', due_date: '2027-03-31',
          documents_needed: 'STEM OPT I-20 with DSO recommendation; copy of current EAD; passport; I-94; copy of STEM degree; passport-style photos',
          follow_up: 'You can file up to 90 days before your current OPT end date. USCIS should receive it before that date.', critical: true },
        { step_key: 'receipt_notice', title: 'Save the I-797C receipt notice and check the 180-day automatic extension', due_date: '2027-02-14',
          documents_needed: 'I-797C receipt notice; current or expired EAD',
          follow_up: 'If filed on time, the receipt notice may extend work authorization up to 180 days while the application is pending. Confirm with your DSO.',
          critical: false },
        { step_key: 'evaluation_12_month', title: 'Submit 12-month I-983 self-evaluation to your DSO', due_date: '2028-04-01',
          documents_needed: 'I-983 evaluation section signed by you and your employer',
          follow_up: 'Confirm the exact due date and submission method with your DSO.', critical: false },
        { step_key: 'evaluation_final', title: 'Submit final I-983 evaluation to your DSO', due_date: '2029-04-01',
          documents_needed: 'Final I-983 evaluation signed by you and your employer',
          follow_up: 'Also due if you leave the employer early. Confirm the exact date with your DSO.', critical: false },
      ],
    } }]);
    await paths.getByRole('heading', { name: 'Add another path', exact: true }).waitFor();
    await paths.getByRole('button', { name: 'All templates', exact: true }).click();
    assert.equal(await paths.getByRole('button', { name: 'Use STEM OPT extension template' }).count(), 0,
      'A started template cannot be started again');
    assert.equal(pathSteps.length, 6);
    assert.equal(deadlines.length, 4);

    // The checklist opens in the panel; the next step is outlined in place with the only "Mark done".
    const stemPath = paths.getByRole('region', { name: 'STEM OPT extension path', exact: true });
    const stemSteps = stemPath.getByRole('list', { name: 'STEM OPT extension steps', exact: true });
    const i765 = stemSteps.getByRole('listitem').filter({ hasText: 'File Form I-765 for the STEM OPT extension' });
    const pathStatus = paths.getByRole('status');
    const stepAction = async (title, action) => {
      await stemSteps.getByRole('button', { name: `Actions for ${title}`, exact: true }).click();
      await page.getByRole('dialog', { name: `Actions for ${title}`, exact: true }).getByRole('button', { name: action, exact: true }).click();
    };
    await stemPath.getByText('0 of 6 steps', { exact: true }).waitFor();
    await stemPath.getByText('Checklist (6 steps)', { exact: true }).waitFor();
    assert.equal(await stemSteps.isVisible(), true, 'The checklist starts open');
    const nextStep = stemSteps.locator('li[data-next]');
    assert.equal(await nextStep.count(), 1);
    await nextStep.getByText('Next', { exact: true }).waitFor();
    await nextStep.getByRole('button', { name: 'Mark done: Request DSO recommendation and new I-20 for STEM OPT', exact: true }).waitFor();
    assert.equal(await nextStep.locator('.immigration-form-number').first().evaluate(node => getComputedStyle(node).whiteSpace), 'nowrap',
      'Form numbers never break at the hyphen');
    await i765.getByText(/Due Mar 31, 2027 · Filing window opens Dec 31, 2026 · In deadline queue/).waitFor();
    await i765.getByText('Critical', { exact: false }).waitFor();
    assert.equal(await stemSteps.getByRole('listitem').count(), 6);
    assert.equal(await stemPath.getByRole('button', { name: /^Mark done/ }).count(), 1, 'Only the next step has a visible Mark done button');
    pathRequests.length = 0;
    await stemPath.getByRole('button', { name: 'Mark done: Request DSO recommendation and new I-20 for STEM OPT', exact: true }).click();
    await pathStatus.getByText('Step completed.').waitFor();
    await stemSteps.getByText(/Completed Dec 21, 2026/).waitFor();
    await stemPath.getByText('1 of 6 steps', { exact: true }).waitFor();
    await stemPath.getByRole('button', { name: 'Mark done: Complete and sign Form I-983 training plan with your employer', exact: true })
      .and(page.locator(':focus')).waitFor();
    await stepAction('Save the I-797C receipt notice and check the 180-day automatic extension', 'Edit step');
    const editStep = page.getByRole('form', { name: 'Edit step 4' });
    await editStep.getByLabel('Step title', { exact: true }).fill('Save the I-797C receipt notice');
    await editStep.getByLabel('Due date (optional)', { exact: true }).fill('2027-02-20');
    await editStep.getByLabel('Follow-up note', { exact: true }).fill('Ask the DSO about the automatic extension.');
    assert.ok(await editStep.evaluate(form => form.scrollWidth <= form.clientWidth), 'Path step editor overflows at 320px');
    await editStep.getByRole('button', { name: 'Save step', exact: true }).click();
    await pathStatus.getByText('Step saved.').waitFor();
    await stemSteps.getByRole('button', { name: 'Actions for Save the I-797C receipt notice', exact: true }).and(page.locator(':focus')).waitFor();
    await stemSteps.getByRole('listitem').filter({ hasText: 'Save the I-797C receipt notice' }).getByText(/Due Feb 20, 2027/).waitFor();
    await stepAction('Submit final I-983 evaluation to your DSO', 'Skip step');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Skip step', exact: true }).click();
    await pathStatus.getByText('Step skipped.').waitFor();
    await stemSteps.getByRole('button', { name: 'Actions for Submit final I-983 evaluation to your DSO', exact: true }).click();
    await page.getByRole('button', { name: 'Restore step', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await stepAction('Submit 12-month I-983 self-evaluation to your DSO', 'Delete step');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete step', exact: true }).click();
    await pathStatus.getByText('Step deleted. Its reminder was removed from the deadline queue.').waitFor();
    assert.equal(await stemSteps.getByRole('listitem').count(), 5);
    assert.deepEqual(pathRequests, [
      { method: 'PUT', path: '/immigration-paths/steps/path-dso_recommendation', body: { status: 'completed', completed_date: '2026-12-21' } },
      { method: 'PUT', path: '/immigration-paths/steps/path-receipt_notice', body: {
        title: 'Save the I-797C receipt notice', due_date: '2027-02-20',
        documents_needed: 'I-797C receipt notice; current or expired EAD', follow_up: 'Ask the DSO about the automatic extension.' } },
      { method: 'PUT', path: '/immigration-paths/steps/path-evaluation_final', body: { status: 'skipped' } },
      { method: 'DELETE', path: '/immigration-paths/steps/path-evaluation_12_month', body: undefined },
    ]);
    assert.deepEqual(deadlines.map(deadline => [deadline.title, deadline.deadline_calendar_date]), [
      ['File Form I-765 for the STEM OPT extension', '2027-03-31'], ['Save the I-797C receipt notice', '2027-02-20'],
    ]);
    await stepAction('File Form I-765 for the STEM OPT extension', 'Mark done');
    await pathStatus.getByText('Step completed.').waitFor();
    await i765.getByText(/Due Mar 31, 2027 · Filing window opens Dec 31, 2026$/).waitFor();
    assert.equal(await i765.getByText(/In deadline queue/).count(), 0, 'Completed steps are not described as in the deadline queue');
    await stepAction('File Form I-765 for the STEM OPT extension', 'Reopen step');
    await pathStatus.getByText('Step reopened.').waitFor();
    await i765.getByText(/· In deadline queue$/).waitFor();
    await stemPath.getByText('1 of 5 steps · 1 skipped', { exact: true }).waitFor();

    // Steps can be added to a started path.
    pathRequests.length = 0;
    await stemPath.getByRole('button', { name: 'Add step to STEM OPT extension path', exact: true }).click();
    const addStep = stemPath.getByRole('form', { name: 'Add step to STEM OPT extension' });
    await addStep.getByLabel('Step title', { exact: true }).fill('Book travel signature appointment');
    await addStep.getByLabel('Due date (optional)', { exact: true }).fill('2027-03-10');
    await addStep.getByRole('button', { name: 'Add step', exact: true }).click();
    await pathStatus.getByText('Step added. It is in the deadline queue.').waitFor();
    await stemSteps.getByRole('listitem').filter({ hasText: 'Book travel signature appointment' }).getByText(/Due Mar 10, 2027/).waitFor();
    await stemPath.getByText('1 of 6 steps · 1 skipped', { exact: true }).waitFor();
    assert.deepEqual(pathRequests, [{ method: 'POST', path: '/immigration-paths/cases/status/paths/stem_opt/steps',
      body: { title: 'Book travel signature appointment', due_date: '2027-03-10' } }]);

    // A custom path with your own steps.
    pathRequests.length = 0;
    await paths.getByRole('button', { name: 'Custom path', exact: true }).click();
    const custom = paths.getByRole('form', { name: 'Custom path' });
    await custom.getByLabel('Path name', { exact: true }).fill('Visitor visa');
    await custom.getByLabel('Step 1 title', { exact: true }).fill('Gather passport and bank statements');
    await custom.getByRole('button', { name: '+ Add step', exact: true }).click();
    await custom.getByLabel('Step 2 title', { exact: true }).fill('Submit biometrics');
    await custom.getByLabel('Step 2 due date (optional)', { exact: true }).fill('2027-03-03');
    assert.ok(await paths.evaluate(panel => panel.scrollWidth <= panel.clientWidth), 'Custom path form overflows at 320px');
    await custom.getByRole('button', { name: 'Start path', exact: true }).click();
    await pathStatus.getByText('Visitor visa path added to Example. Dated steps are in the deadline queue.').waitFor();
    assert.deepEqual(pathRequests, [{ method: 'POST', path: '/immigration-paths/cases/status', body: {
      path: 'custom_visitor_visa', label: 'Visitor visa', steps: [
        { step_key: 'step_1', title: 'Gather passport and bank statements', due_date: null, documents_needed: null, follow_up: null, critical: false },
        { step_key: 'step_2', title: 'Submit biometrics', due_date: '2027-03-03', documents_needed: null, follow_up: null, critical: false },
      ] } }]);
    await paths.getByRole('region', { name: 'Visitor visa path', exact: true }).getByText('0 of 2 steps', { exact: true }).waitFor();
    assert.equal(await disclaimer(), 'Planning template, not legal advice — confirm with your DSO or an official government source or a licensed immigration adviser.');
    await page.keyboard.press('Escape');
    await paths.waitFor({ state: 'hidden' });
    await exampleCase.getByRole('button', { name: 'Actions for Example', exact: true }).and(page.locator(':focus')).waitFor();

    // The case card stays compact: no checklist, just progress and the next step.
    const cardPaths = exampleCase.getByRole('group', { name: 'Paths for Example: 1 of 8 steps', exact: true });
    await cardPaths.getByText('2 paths', { exact: true }).waitFor();
    await cardPaths.getByText('Next: Complete and sign Form I-983 training plan with your employer', { exact: true }).waitFor();
    assert.equal(await exampleCase.locator('.immigration-path-steps:not(dialog .immigration-path-steps)').count(), 0, 'The case card does not show the checklist');
    await exampleCase.getByRole('button', { name: 'Actions for Example', exact: true }).click();
    await page.getByRole('dialog', { name: 'Actions for Example', exact: true }).getByRole('button', { name: 'Manage paths', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Case card overflows the page at 320px');
    await page.getByRole('list', { name: 'Path progress' }).getByText('STEM OPT extension path · 1 of 6 steps · 1 skipped', { exact: true }).waitFor();
    await page.goto(`${origin}/dashboard/immigration?view=deadlines`);
    await page.getByRole('heading', { name: 'File Form I-765 for the STEM OPT extension', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Save the I-797C receipt notice', exact: true }).waitFor();
    console.log('Immigration smoke passed: responsive documents, case notes and milestones, safe edits and deletes, case links, path checklists, and reminder priority.');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
