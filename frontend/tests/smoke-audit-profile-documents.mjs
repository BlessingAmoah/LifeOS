import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { build, preview } from 'vite';
import { jsPDF } from 'jspdf';

const outDir = `.vite-usability-${process.pid}`;
const pdf = new jsPDF();
pdf.setFillColor(250, 20, 20);
pdf.rect(0, 0, 70, 70, 'F');
pdf.addPage();
pdf.setFillColor(20, 20, 250);
pdf.rect(0, 0, 70, 70, 'F');
const pdfBytes = Buffer.from(pdf.output('arraybuffer'));
let server, browser;
try {
  await build({ build: { outDir }, logLevel: 'error' });
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
  browser = await launchSmokeBrowser();
  for (const [width, appearance] of [[320, 'dark'], [390, 'light'], [1280, 'light']]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768 });
    page.setDefaultTimeout(5000);
    await page.addInitScript(mode => {
      localStorage.setItem('lifeos-appearance', mode);
      localStorage.setItem('lifeos-auth', JSON.stringify({
        state: { isAuthenticated: true, token: 'fixture',
          user: { id: sessionStorage.getItem('documents-fixture-account') || 'fixture', is_verified: true },
          lastActivityAt: Date.now() }, version: 0,
      }));
    }, appearance);
    let attempts = 0;
    let documentDeletes = 0;
    let quarterUnavailable = true;
    let completedAudit = false;
    let pillarUnavailable = false;
    let auditRequests = 0;
    let actionWrites = 0;
    let linked = [];
    const auditRows = new Map();
    const customPillars = [];
    const posts = [];
    const documentCreates = [];
    const file = { id: 'remote', file_name: `Outside${'VeryLongFilename'.repeat(10)}.pdf`, created_at: '2026-12-01',
      document_type: 'file', folder_id: 'archive', folder_name: 'Archive' };
    const newer = { id: 'newer', name: 'Outside newer.pdf', document_type: 'file', folder_name: null };
    const rootFile = { ...newer, file_name: newer.name, folder_id: null, created_at: file.created_at };
    const image = { ...file, id: 'image', file_name: 'ID photo.png', folder_id: 'records' };
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 8;
      const context = canvas.getContext('2d');
      context.fillStyle = 'green';
      context.fillRect(0, 0, 8, 8);
      return canvas.toDataURL('image/png').split(',')[1];
    }), 'base64');
    let imageAttempts = 0;
    await page.route('**/fixture-photo.png', route => ++imageAttempts === 1
      ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: 'image/png', body: png }));
    let searchAttempts = 0;
    const searchSorts = [];
    let folderPageAttempts = 0;
    const note = { id: 'note', file_name: 'Local note', document_type: 'text', created_at: file.created_at, folder_id: 'records' };
    const older = { ...note, id: 'older', file_name: 'Older note' };
    let olderAvailable = true;
    await page.route('**/api/**', route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api/, '');
      if (req.method() === 'POST' && ['/documents', '/documents/folders', '/documents/text'].includes(path)) {
        const data = path === '/documents' ? req.postData() : req.postDataJSON();
        documentCreates.push([path, data]);
        return route.fulfill({ status: 201, json: { id: 'created' } });
      }
      if (path === '/documents') {
        assert.equal(url.searchParams.get('page'), 'true');
        if (url.searchParams.get('cursor') === 'fixture-next-page') {
          if (++folderPageAttempts <= 2) return route.fulfill({ status: 503, json: {} });
          return route.fulfill({ json: { rows: [older], next_cursor: null } });
        }
        const inFolder = url.searchParams.get('folder_id') === 'records';
        return route.fulfill({ json: { rows: inFolder ? [note, image, { ...file, id: 'lease', file_name: 'Lease.pdf' }]
          : url.searchParams.get('folder_id') === 'null' ? [note, rootFile] : [],
          next_cursor: inFolder ? 'fixture-next-page' : null } });
      }
      if (path === '/search') {
        searchSorts.push(url.searchParams.get('sort'));
        assert.equal(url.searchParams.get('modules'), 'documents');
        assert.equal(url.searchParams.get('q'), 'outside');
        assert.equal(url.searchParams.get('document_type'), 'file');
        if (url.searchParams.get('offset') === '0') {
          return route.fulfill({ json: { results: { documents: [newer] }, document_next_offset: 10 } });
        }
        assert.equal(url.searchParams.get('offset'), '10');
        if (++searchAttempts <= 2) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: { results: { documents: documentDeletes === 2 ? [] : [{ ...file, name: file.file_name }] },
          document_next_offset: null } });
      }
      if (path === '/documents/remote' && req.method() === 'DELETE') {
        return ++documentDeletes === 1
          ? route.fulfill({ status: 503, json: { error: 'Document could not be deleted. Try again.' } })
          : route.fulfill({ status: 204 });
      }
      if (path === '/documents/folders/missing/path') return route.fulfill({ status: 404, json: {} });
      if (path === '/documents/older' && !olderAvailable) return route.fulfill({ status: 404, json: {} });
      if (['/documents/remote/preview', '/documents/newer/preview'].includes(path)) {
        return route.fulfill({ contentType: 'application/pdf', body: pdfBytes });
      }
      if (path === '/profiles' && req.method() === 'PUT' && !attempts++) return route.fulfill({ status: 503, json: {} });
      if (path === '/stewardship/current-quarter' && quarterUnavailable) return route.fulfill({ status: 503, json: {} });
      if (path.startsWith('/stewardship/audit-pillars/')) {
        const period = path.split('/').slice(-2).join('/');
        if (req.method() === 'POST') {
          assert.equal(period, 'Q4/2026');
          const draft = req.postDataJSON();
          const record = { value: `custom-${customPillars.length + 1}`, label: draft.name, purpose: draft.purpose,
            carry_forward: draft.carryForward, quarter: 'Q4', year: 2026 };
          customPillars.push(record);
          return route.fulfill({ status: 201, json: record });
        }
        return route.fulfill({ json: period === 'Q4/2026' ? customPillars
          : period === 'Q1/2027' ? customPillars.filter(record => record.carry_forward) : [] });
      }
      if (path.startsWith('/stewardship/quarterly-audit/')) {
        auditRequests++;
        if (path === '/stewardship/quarterly-audit/identity/Q3/2026') {
          assert.equal(req.method(), 'GET');
          return route.fulfill({ json: { vision: 'A prior plan', completed_at: '2026-09-20T12:00:00Z' } });
        }
        if (req.method() === 'POST') {
          if (path.endsWith('/complete')) {
            const key = path.slice(0, -'/complete'.length);
            auditRows.set(key, { ...auditRows.get(key), completed_at: '2026-12-10T12:00:00Z' });
            return route.fulfill({ json: {} });
          }
          const draft = req.postDataJSON();
          posts.push(draft);
          const saved = { vision: draft.vision, start_items: draft.startItems, next_commitments: draft.nextCommitments };
          auditRows.set(path, saved);
          return route.fulfill({ json: saved });
        }
        if (completedAudit && path.endsWith('/Q4/2026')) {
          if (pillarUnavailable && path.endsWith('/finance/Q4/2026')) return route.fulfill({ status: 503, json: {} });
          return route.fulfill({ json: { completed_at: '2026-12-10T12:00:00Z' } });
        }
        return route.fulfill({ json: auditRows.get(path) ?? null });
      }
      if (path === '/stewardship/commitment-actions/Q4/2026/identity') {
        actionWrites++;
        const draft = req.postDataJSON();
        assert.equal(draft.commitment, 'Walk each Friday');
        assert.equal(draft.destination, 'habit');
        assert.equal(draft.record_id, 'habit');
        if (actionWrites === 1) return route.fulfill({ status: 503, json: { error: 'Link temporarily unavailable.' } });
        linked = [{ id: 'action', pillar: 'identity', commitment: draft.commitment, destination: draft.destination,
          record_id: 'habit', title: 'Walk each Friday', frequency: 'weekly' }];
        return route.fulfill({ json: { id: 'action' } });
      }
      const fixtures = {
        '/profiles': { fullName: attempts > 1 ? 'Edited' : 'Original', email: 'test@example.test' },
        '/stewardship/current-quarter': { quarter: 'Q4', year: 2026 },
        '/stewardship/commitment-actions/Q4/2026': linked,
        '/stewardship/commitment-actions/options': [{ id: 'habit', title: 'Walk each Friday', detail: 'Weekly' }],
        '/stewardship/commitment-actions/Q3/2026': [{ id: 'previous', pillar: 'health', commitment: 'Book a checkup',
          destination: 'task', record_id: 'task', title: 'Book a checkup', task_period: 'todo', progress: 'Complete' }],
        '/habits': [{ id: 'habit', name: 'Walk each Friday', frequency: 'weekly', recurring: true, calendarDataWithStatus: [] }],
        '/documents/folders': url.searchParams.get('parent_folder_id') === 'null' ? [{ id: 'records', name: 'Records' }] : [],
        '/documents/folders/records/path': [{ id: 'records', name: 'Records', parent_folder_id: null }],
        '/documents/folders/archive/path': [
          { id: 'records', name: 'Records', parent_folder_id: null },
          { id: 'archive', name: 'Archive', parent_folder_id: 'records' },
        ],
        '/documents/note': { ...note, content: `<p>Saved text</p>${documentCreates.find(([path]) => path === '/documents/text')?.[1].content ?? ''}` },
        '/documents/older': { ...older, content: 'Saved content from the second page.' },
        '/documents/remote': file,
        '/documents/remote/access': { previewable: true, access_url: '/fixture.pdf' },
        '/documents/image': image,
        '/documents/image/access': { previewable: true, access_url: '/fixture-photo.png' },
        '/documents/newer': rootFile,
        '/documents/newer/access': { previewable: true, access_url: '/fixture.pdf' },
      };
      return route.fulfill({ json: fixtures[path] ?? [] });
    });
    const open = path => page.goto(`http://127.0.0.1:${server.httpServer.address().port}/dashboard/${path}`);
    const button = name => page.getByRole('button', { name, exact: true });
    const fits = async locator => {
      const box = await locator.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= 845, `${width}: ${locator} ${JSON.stringify(box)}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    await open('profile');
    const name = page.getByLabel('Full name', { exact: true });
    await button('Edit account').waitFor();
    assert.equal(await name.count(), 0);
    assert.equal(await button('Save changes').count(), 0);
    await button('Edit account').click();
    await name.fill('Edited');
    await fits(button('Save changes'));
    await button('Save changes').click();
    await page.getByText(/Could not save your profile/).waitFor();
    assert.equal(await name.inputValue(), 'Edited');
    await button('Save changes').click();
    await page.getByText('Profile updated.').waitFor();
    const profilePicker = page.getByRole('combobox', { name: 'Settings section' });
    const profileLabels = ['Account', 'Contact', 'Picture', 'Workspace', 'Password', 'Data export'];
    if (await profilePicker.isVisible()) {
      assert.deepEqual(await profilePicker.locator('option').allTextContents(), profileLabels);
      await profilePicker.selectOption({ label: 'Data export' });
    } else {
      const settingsNav = page.getByRole('navigation', { name: 'Settings sections' });
      assert.deepEqual(await settingsNav.getByRole('button').allTextContents(), profileLabels);
      await settingsNav.getByRole('button', { name: 'Data export', exact: true }).click();
    }
    await page.getByText('Finance only. Not a full LifeOS backup.', { exact: true }).waitFor();
    await page.getByText(/credentials, and original uploads are not included/).waitFor();
    await page.getByText('What’s included?', { exact: true }).click();
    await page.getByText(/accounts \(including archived\)/i).waitFor();

    await open('quarterly-audit?pillar=identity');
    await page.getByRole('alert').getByText('Could not load the current quarter.').waitFor();
    await page.locator('.audit-header').getByText('Current quarter', { exact: true }).waitFor();
    assert.equal(auditRequests, 0);
    quarterUnavailable = false;
    await button('Retry').click();
    await button('Reflect').waitFor();
    assert.equal(await page.getByRole('region', { name: 'Commitments', exact: true }).count(), 0);
    await page.locator('.audit-summary').getByText('0 of 7 pillars completed').waitFor();
    await fits(button('Save progress'));
    const vision = page.getByLabel('Vision', { exact: true });
    if (width < 768) {
      const field = await vision.boundingBox();
      const bar = await page.locator('.audit-save').boundingBox();
      assert.ok(field && bar && field.y <= 520 && field.y + field.height < bar.y,
        `${width}px: the first editable field should fit above Save; got ${JSON.stringify(field)}`);
      console.log(`Quarterly audit at ${width}px: first editable field starts at y=${Math.round(field.y)}`);
    }
    await vision.fill('Hope');
    if (width < 768) await button('Plan').tap();
    else await button('Plan').click();
    const start = page.getByRole('textbox', { name: 'Start', exact: true });
    await start.fill('Walk');
    const commitment = page.getByRole('textbox', { name: 'Next-quarter commitments' });
    await commitment.fill('Walk each Friday');
    if (width < 768) {
      const picker = page.getByRole('combobox', { name: 'Current pillar' });
      await picker.selectOption('employment');
      await picker.selectOption('identity');
      assert.equal(await start.inputValue(), 'Walk');
    }
    await button('Save progress').click();
    await page.getByText('Progress saved.').waitFor();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].vision, 'Hope');
    assert.deepEqual(posts[0].startItems, ['Walk']);
    if (width < 768) {
      const bar = page.locator('.audit-save');
      const lastField = commitment;
      await lastField.evaluate(field => field.parentElement.scrollIntoView({ block: 'end' }));
      const barBox = await bar.boundingBox();
      const fieldBox = await lastField.boundingBox();
      assert.ok(fieldBox.y >= 0 && fieldBox.y + fieldBox.height < barBox.y, 'Last field should scroll above the save bar');
      assert.ok(await bar.evaluate(element => {
        const editor = element.closest('.audit-editor');
        const padding = parseFloat(getComputedStyle(editor).paddingBlockEnd);
        const base = parseFloat(getComputedStyle(editor).paddingBlockStart);
        return Math.abs(padding - base - element.getBoundingClientRect().height) < 1;
      }), 'Bottom padding should account for the save bar including its feedback');
      const picker = page.getByRole('combobox', { name: 'Current pillar' });
      for (const pillar of ['identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth']) {
        await picker.selectOption(pillar);
        await button('Reflect').click();
        await vision.focus().catch(async error => {
          throw new Error(`Could not focus Vision for ${pillar}: ${await page.locator('.audit-editor').innerText()}`, { cause: error });
        });
        await page.setViewportSize({ width, height: 565 });
        await vision.press('End');
        await page.keyboard.type(' test');
        await page.locator('.audit-save').getByText('What did you hope for this quarter?', { exact: true }).waitFor();
        const save = await button('Save progress').boundingBox();
        assert.ok(save && save.y >= 0 && save.y + save.height <= 565, `Save stays above a phone keyboard for ${pillar} at ${width}px`);
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type(pillar === 'identity' ? 'Hope' : 'Test reflection');
        if (pillar !== 'identity') {
          await button('Save progress').click();
          await page.getByText('Progress saved.').waitFor();
        }
        await page.setViewportSize({ width, height: 844 });
      }
      await picker.selectOption('identity');
      await button('Plan').click();
    }
    await button('Commitments').click();
    const linkedAction = page.getByRole('region', { name: 'Commitments', exact: true });
    await linkedAction.getByRole('heading', { name: 'Walk each Friday' }).waitFor();
    const setUpAction = button('Set up action: Walk each Friday');
    await setUpAction.click();
    const actionDialog = page.getByRole('dialog', { name: 'Set up action' });
    await actionDialog.waitFor();
    await page.keyboard.press('Escape');
    await setUpAction.and(page.locator(':focus')).waitFor();
    await setUpAction.click();
    await page.getByLabel('Destination', { exact: true }).selectOption('habit');
    await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('link');
    const existingHabit = page.getByRole('combobox', { name: 'Existing record' });
    await existingHabit.selectOption('habit');
    await button('Link record').press('Enter');
    await page.getByText('Link temporarily unavailable.', { exact: true }).waitFor();
    assert.equal(await existingHabit.inputValue(), 'habit');
    await button('Retry linking').press('Enter');
    await page.getByRole('link', { name: 'Walk each Friday', exact: true }).waitFor();
    await page.reload();
    await linkedAction.getByRole('link', { name: 'Walk each Friday', exact: true }).waitFor();
    assert.equal(await setUpAction.count(), 0);
    assert.equal(actionWrites, 2);
    await button('Pillar review').click();
    await commitment.fill('Unsaved commitment text');
    await button('Commitments').click();
    await linkedAction.getByRole('link', { name: 'Walk each Friday', exact: true }).click();
    await page.waitForURL(url => url.pathname.endsWith('/planner/habits'));
    await page.getByText('Walk each Friday', { exact: true }).first().waitFor();
    await page.goBack();
    await page.waitForURL(url => url.pathname.endsWith('/quarterly-audit'));
    await linkedAction.waitFor();
    await linkedAction.getByRole('link', { name: 'Walk each Friday', exact: true }).and(page.locator(':focus')).waitFor();
    await button('Pillar review').click();
    assert.equal(await commitment.inputValue(), 'Unsaved commitment text');
    await page.getByRole('heading', { name: 'Identity', level: 2, exact: true }).waitFor();
    await commitment.fill('Walk each Friday');
    await button('Mark pillar complete').click();
    await page.getByText('Pillar marked complete.').waitFor();
    await page.getByText('1 of 7 pillars completed').first().waitFor();
    await button('Commitments').click();
    await button('Previous-quarter progress').click();
    await linkedAction.getByText(/Linked.*Complete/).waitFor();

    await open('quarterly-audit');
    const overview = page.getByRole('region', { name: 'Pillar progress' });
    const nextUp = overview.getByRole('region', { name: 'Next up' });
    await overview.getByRole('heading', { name: 'Identity' }).waitFor();
    assert.equal(await overview.getByRole('listitem').count(), 7);
    const suggestion = nextUp.getByRole('button', { name: width < 768 ? 'Continue Employment' : 'Start Employment' });
    await fits(suggestion);
    await nextUp.getByText(width < 768 ? 'In progress. Continue your saved review.' : 'Not started. Start the next pillar in order.').waitFor();
    await suggestion.press('Enter');
    await page.getByRole('heading', { name: 'Employment', level: 2 }).and(page.locator(':focus')).waitFor();
    await page.getByRole('combobox', { name: 'Current pillar' }).selectOption('finance');
    await vision.fill('Unsaved draft before changing periods');
    await button('Overview').click();
    await nextUp.getByText('Unsaved changes. Pick up your draft.').waitFor();
    await nextUp.getByRole('button', { name: 'Resume Finance' }).click();
    assert.equal(await vision.inputValue(), 'Unsaved draft before changing periods');
    const auditYear = page.getByRole('group', { name: 'Audit period' }).getByLabel('Year', { exact: true });
    await auditYear.selectOption('2025');
    const draftWarning = page.getByRole('alertdialog', { name: 'Unsaved changes' });
    await draftWarning.getByRole('button', { name: 'Keep editing' }).click();
    assert.equal(await vision.inputValue(), 'Unsaved draft before changing periods');
    await auditYear.selectOption('2025');
    await draftWarning.getByRole('button', { name: 'Continue' }).click();
    await page.waitForURL(/year=2025/);
    await auditYear.selectOption('2026');
    await page.getByRole('group', { name: 'Audit period' }).getByLabel('Quarter', { exact: true }).selectOption('Q3');
    await page.getByText(/Q3 2026.*read-only/).waitFor();
    await button('Overview').click();
    assert.equal(await nextUp.count(), 0);
    await button('View Identity').click();
    await button('Reflect').click();
    const historicalVision = page.getByRole('textbox', { name: 'Vision', exact: true });
    assert.equal(await historicalVision.inputValue(), 'A prior plan');
    assert.equal(await historicalVision.isEditable(), false);
    assert.equal(await button('Save progress').count(), 0);

    await open('quarterly-audit');
    await button('Add pillar').click();
    const addDialog = page.getByRole('dialog', { name: 'Add a custom pillar' });
    const pillarName = addDialog.getByRole('textbox', { name: 'Pillar name' });
    await pillarName.fill('finance');
    await addDialog.getByText('A pillar with this name is already in this audit.').waitFor();
    assert.equal(await addDialog.getByRole('button', { name: 'Add pillar' }).isEnabled(), false);
    await pillarName.fill('Travel');
    await addDialog.getByRole('button', { name: 'Add pillar' }).click();
    await page.getByRole('heading', { name: 'Travel', level: 2 }).waitFor();
    await page.getByText('1 of 8 pillars completed').first().waitFor();
    await button('Overview').click();
    await button('Add pillar').click();
    await pillarName.fill('Relationships');
    await addDialog.getByRole('textbox', { name: 'Focus (optional)' }).fill('Help locally');
    await addDialog.getByLabel('Include in').selectOption('future');
    await addDialog.getByRole('button', { name: 'Add pillar' }).click();
    await page.getByRole('heading', { name: 'Relationships', level: 2 }).and(page.locator(':focus')).waitFor();
    await vision.fill('Find a way to serve');
    await button('Go to Plan').click();
    await commitment.fill('Volunteer');
    await button('Mark pillar complete').click();
    await page.getByText('2 of 9 pillars completed').first().waitFor();
    await button('Commitments').click();
    await button('Set up action: Volunteer').waitFor();
    await open('quarterly-audit?auditQuarter=Q1&year=2027');
    await page.getByText(/Q1 2027.*Upcoming audit/).waitFor();
    await page.getByText('0 of 11 pillars completed').first().waitFor();
    await button('View Relationships').waitFor();
    await button('View Hobbies & lifestyle').waitFor();
    await button('View Life systems').waitFor();
    assert.equal(await button('View Relationships & community').count(), 0, 'A carried-forward custom pillar replaces the same built-in pillar');
    assert.equal(await nextUp.count(), 0);
    assert.equal(await button('View Travel').count(), 0);
    assert.equal(await button('Add pillar').count(), 0);
    await button('View Relationships').click();
    const futureVision = page.getByRole('textbox', { name: 'Vision', exact: true });
    assert.equal(await futureVision.inputValue(), '');
    assert.equal(await futureVision.isEditable(), false);
    await open('quarterly-audit?auditQuarter=Q3&year=2026');
    await page.getByText('1 of 7 pillars completed').first().waitFor();
    assert.equal(await button('View Relationships').count(), 0);
    assert.equal(await button('View Hobbies & lifestyle').count(), 0, 'Audits before 2027 keep the original seven pillars');

    completedAudit = pillarUnavailable = true;
    await open('quarterly-audit');
    await page.getByText('Some pillar statuses could not load.').waitFor();
    assert.equal(await nextUp.count(), 0);
    pillarUnavailable = false;
    await button('Retry').click();
    await nextUp.getByRole('heading', { name: 'All pillars complete' }).waitFor();
    assert.equal(await nextUp.getByRole('button').count(), 0);

    await open('documents');
    const recent = page.getByRole('region', { name: 'Continue reading' });
    await recent.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('html').getAttribute('data-appearance'), appearance);
    const root = button('Library root');
    assert.ok((await root.boundingBox()).height >= 44);
    const search = page.getByLabel('Search documents', { exact: true });
    const scope = page.getByLabel('Search scope');
    const type = page.getByLabel('Document type');
    const sort = page.getByLabel('Sort documents');
    for (const control of [search, scope, type, sort]) await fits(control);
    await button('Grid').click();
    await page.reload();
    await button('Grid').and(page.locator('[aria-pressed=true]')).waitFor();
    await button('List').click();
    const folderActions = button('Actions for Records');
    await folderActions.click();
    const actions = page.getByRole('dialog', { name: 'Actions for Records' });
    await actions.getByRole('button', { name: 'Delete folder' }).click();
    const folderDelete = page.getByRole('alertdialog', { name: 'Delete folder "Records"?' });
    const folderHelp = folderDelete.getByRole('button', { name: 'About this action' });
    await folderHelp.click();
    await folderDelete.getByText(/Documents inside, including those in its subfolders, are kept and moved to Library root/).waitFor();
    await folderHelp.click();
    await folderDelete.getByRole('button', { name: 'Cancel' }).click();
    await actions.getByRole('button', { name: 'Delete folder' }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await folderActions.and(page.locator(':focus')).waitFor();
    await folderActions.click();
    await actions.getByRole('button', { name: 'Pin folder' }).click();
    const pinned = page.getByRole('region', { name: 'Pinned folders' });
    const sidebarPin = page.locator('a[href="/dashboard/documents?folder=records"]');
    await sidebarPin.first().waitFor({ state: 'attached' });
    await pinned.getByRole('button', { name: 'Records', exact: true }).click();
    await pinned.getByRole('button', { name: 'Unpin Records' }).click();
    await pinned.waitFor({ state: 'hidden' });
    await sidebarPin.waitFor({ state: 'detached' });
    const lease = button('Lease.pdf');
    await lease.waitFor();
    const segments = await lease.locator('.document-filename > span').evaluateAll(parts =>
      parts.map(part => ({ y: part.getBoundingClientRect().y, truncated: part.scrollWidth > part.clientWidth })));
    assert.equal(segments[0].y, segments[1].y);
    assert.ok(segments.every(part => !part.truncated), `Lease.pdf must stay on one line at ${width}px`);
    const newMenu = page.locator('.documents-new > summary');
    await newMenu.press('Enter');
    await button('New folder').click();
    await page.getByPlaceholder('Folder name').fill('Inside Records');
    await button('Create folder').click();
    await page.getByPlaceholder('Folder name').waitFor({ state: 'hidden' });
    await newMenu.click();
    await button('New text note').click();
    await page.getByPlaceholder('Document title').fill('Note inside Records');
    const noteToolbar = page.getByRole('group', { name: 'Text formatting' });
    const noteBody = page.locator('.rich-text-editor [contenteditable=true]');
    await noteBody.fill([...Array.from({ length: 42 }, (_, index) => `Sample line ${index + 1}`), 'Selected passage'].join('\n'));
    const target = noteBody.getByText('Selected passage', { exact: true });
    await target.evaluate(node => {
      node.closest('[contenteditable]').scrollTop = node.closest('[contenteditable]').scrollHeight;
      const toolbar = document.querySelector('.editor-toolbar');
      const header = document.querySelector('.layout-header');
      window.scrollBy(0, toolbar.getBoundingClientRect().top - header.getBoundingClientRect().bottom + 18);
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.waitForFunction(() => getSelection()?.toString() === 'Selected passage');
    const noteHeader = await page.locator('.layout-header').boundingBox();
    assert.ok(Math.abs((await noteToolbar.boundingBox()).y - noteHeader.y - noteHeader.height) < 2);
    const noteScroll = await page.evaluate(() => window.scrollY);
    const font = noteToolbar.getByTitle('Font family', { exact: true });
    await font.focus();
    await font.selectOption('Georgia');
    await noteBody.locator('font[face="Georgia"]').getByText('Selected passage', { exact: true }).waitFor();
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - noteScroll) < 2);
    await noteBody.evaluate(element => {
      element.focus();
      window.getSelection().selectAllChildren(element);
      window.getSelection().collapseToEnd();
    });
    for (let index = 0; index < 10; index++) {
      await page.keyboard.press('Enter');
      await page.keyboard.insertText(`Section ${index + 1} ${'extra '.repeat(51)}`);
    }
    const notePages = page.getByRole('navigation', { name: 'Writing pages' });
    await notePages.getByText('Page 2 of 2', { exact: true }).waitFor();
    const noteFooter = page.locator('.writing-page-footer-break');
    assert.equal(await noteFooter.textContent(), 'Page 1');
    assert.equal(await page.locator('.writing-page-footer-last').textContent(), 'Page 2');
    const [preceding, footer, following] = await Promise.all([
      noteBody.getByText(/^Section 8 extra/).first().boundingBox(),
      noteFooter.boundingBox(),
      noteBody.getByText(/^Section 9 extra/).first().boundingBox(),
    ]);
    assert.ok(preceding.y + preceding.height <= footer.y && footer.y + footer.height <= following.y + 1,
      'The page number sits in its own footer between paragraphs, not over a word');
    await notePages.getByRole('button', { name: 'Previous' }).click();
    await notePages.getByText('Page 1 of 2', { exact: true }).waitFor();
    await noteBody.locator('font[face="Georgia"]').getByText('Selected passage', { exact: true }).waitFor();
    await noteToolbar.getByRole('button', { name: 'Link', exact: true }).click();
    const noteLink = page.getByRole('dialog', { name: 'Insert a link' });
    await noteLink.getByLabel('Text to display').fill('Trail guide');
    await noteLink.getByLabel('Web address').fill('https://example.com/trail');
    await noteLink.getByRole('button', { name: 'Insert link' }).click();
    assert.equal(await noteBody.getByRole('link', { name: 'Trail guide' }).getAttribute('href'), 'https://example.com/trail');
    await noteToolbar.getByRole('button', { name: 'Picture', exact: true }).click();
    const notePicture = page.getByRole('dialog', { name: 'Insert a picture' });
    await notePicture.getByLabel('Choose an image').setInputFiles({ name: 'trail.png', mimeType: 'image/png', buffer: png });
    await notePicture.getByLabel('Display size').selectOption('large');
    await notePicture.getByLabel('Image description').fill('A trail picture');
    await notePicture.getByRole('button', { name: 'Insert picture' }).click();
    assert.equal(await noteBody.getByRole('img', { name: 'A trail picture' }).getAttribute('data-writing-image'), 'large');
    await noteBody.evaluate((editor, base64) => {
      editor.focus();
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(atob(base64), char => char.charCodeAt(0))], 'shot.png', { type: 'image/png' }));
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, png.toString('base64'));
    assert.equal(await noteBody.getByRole('img', { name: 'Pasted picture' }).getAttribute('data-writing-image'), 'medium',
      'A copied picture pastes straight into a text note');
    await noteBody.evaluate(editor => {
      editor.focus();
      const canvas = document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 100;
      canvas.getContext('2d').fillRect(0, 0, 200, 100);
      const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([bytes], 'wide.png', { type: 'image/png' }));
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    const widePicture = noteBody.getByRole('img', { name: 'Pasted picture' }).last();
    await page.waitForFunction(() => document.querySelectorAll('.editor-content img[alt="Pasted picture"]').length === 2);
    await widePicture.click();
    const pictureTools = page.getByRole('toolbar', { name: 'Picture tools' });
    const toolsBox = await pictureTools.boundingBox();
    assert.ok(toolsBox.x >= 0 && toolsBox.x + toolsBox.width <= width + 1, `Picture tools fit at ${width}px`);
    for (const control of [pictureTools.getByRole('slider', { name: 'Picture width' }), pictureTools.getByRole('button', { name: 'Alt text' }),
      pictureTools.getByRole('button', { name: 'Remove' })]) {
      const box = await control.boundingBox();
      assert.ok(box.x >= toolsBox.x && box.x + box.width <= toolsBox.x + toolsBox.width + 1, `Every picture control is reachable at ${width}px`);
    }
    const pagesBox = await notePages.boundingBox();
    if (width <= 480) assert.ok(toolsBox.y + toolsBox.height <= pagesBox.y + 1, `Picture tools sit above page navigation at ${width}px`);
    await pictureTools.getByRole('button', { name: 'Align picture center' }).click();
    await pictureTools.getByRole('button', { name: 'Crop', exact: true }).click();
    const cropDialog = page.getByRole('dialog', { name: 'Crop picture' });
    await cropDialog.getByRole('button', { name: 'Square', exact: true }).click();
    await cropDialog.getByText('Result: 100 × 100 px').waitFor();
    await cropDialog.getByRole('button', { name: 'Apply crop' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.editor-content img[alt="Pasted picture"]')]
      .some(image => image.naturalWidth === 100 && image.naturalHeight === 100));
    await widePicture.click();
    await pictureTools.getByRole('slider', { name: 'Picture width' }).fill('40');
    assert.equal(await widePicture.getAttribute('data-writing-width'), '40', 'A cropped picture can be made smaller');
    assert.equal((await widePicture.boundingBox()).width, 40);
    const margins = () => widePicture.evaluate(image => {
      const { marginLeft, marginRight } = getComputedStyle(image);
      return [parseFloat(marginLeft), parseFloat(marginRight)];
    });
    const [left, right] = await margins();
    assert.ok(left > 5 && Math.abs(left - right) < 1, `The cropped picture stays centered at ${width}px`);
    await noteToolbar.getByRole('button', { name: 'Align right', exact: true }).click();
    const [rightAlignedGap, rightEdge] = await margins();
    assert.ok(rightAlignedGap > left && rightEdge < 1);
    await pictureTools.getByRole('button', { name: 'Align picture left' }).click();
    assert.deepEqual(await margins(), [0, 0]);
    await noteToolbar.getByRole('button', { name: 'Align center', exact: true }).click();
    await noteBody.getByRole('img', { name: 'Pasted picture' }).first().click();
    await pictureTools.getByRole('button', { name: 'Remove' }).click();
    assert.equal(await noteBody.getByRole('img', { name: 'Pasted picture' }).count(), 1);
    const toolbarBox = await noteToolbar.boundingBox();
    assert.ok(width > 480 || toolbarBox.height <= 64, `The note toolbar stays one row at ${width}px`);
    assert.deepEqual(await noteToolbar.locator('button, select, input').evaluateAll(controls => controls
      .filter(control => { const box = control.getBoundingClientRect(); return box.width && (box.width < 44 || box.height < 44); })
      .map(control => control.title || control.textContent)), [], `Note toolbar controls are 44px targets at ${width}px`);
    const pasteList = (text, html = '') => noteBody.evaluate((editor, [plain, rich]) => {
      editor.focus();
      const selection = window.getSelection();
      selection.selectAllChildren(editor);
      selection.collapseToEnd();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', plain);
      if (rich) clipboardData.setData('text/html', rich);
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, [text, html]);
    await pasteList('• First bullet\n• Second bullet');
    const placeCaret = locator => locator.evaluate(node => {
      node.closest('[contenteditable=true]').focus();
      const selection = window.getSelection();
      selection.selectAllChildren(node);
      selection.collapseToEnd();
    });
    const secondBullet = noteBody.locator('li').getByText('Second bullet', { exact: true });
    await placeCaret(secondBullet);
    await page.keyboard.press('Tab');
    assert.equal(await noteBody.locator('ul ul').getByText('Second bullet').count(), 1,
      'Tab nests a pasted bullet under the preceding item');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await noteBody.locator('ul ul').count(), 0);
    await pasteList('Completed task\nPending task', '<ul><li><input type="checkbox" checked><strong>Completed task</strong></li><li><input type="checkbox">Pending task</li></ul>');
    const completedTask = noteBody.locator('li').filter({ hasText: 'Completed task' });
    assert.equal(await completedTask.getByRole('checkbox').isChecked(), true);
    const marker = await completedTask.getByRole('checkbox').boundingBox();
    const bullet = await secondBullet.boundingBox();
    const taskText = await completedTask.locator('[data-document-task-text]').boundingBox();
    assert.ok(marker.width <= 14 && marker.height <= 14 && Math.abs(taskText.x - bullet.x) <= 1,
      'Document checklist marker is compact and its text aligns with regular bullets');
    assert.equal(await completedTask.locator('[data-document-task-text]').evaluate(node => getComputedStyle(node).textDecorationLine), 'line-through');
    const pendingTask = noteBody.locator('li').filter({ hasText: 'Pending task' });
    await pendingTask.getByRole('checkbox').press('Space');
    assert.equal(await pendingTask.getAttribute('data-checked'), 'true');
    await pasteList('• Checklist to create');
    await placeCaret(noteBody.getByText('Checklist to create', { exact: true }));
    await page.waitForFunction(() => getSelection()?.anchorNode?.textContent === 'Checklist to create'
      || getSelection()?.anchorNode?.parentElement?.textContent === 'Checklist to create');
    await noteToolbar.getByRole('button', { name: 'Checklist', exact: true }).click();
    await noteBody.locator('li').filter({ hasText: 'Checklist to create' }).getByRole('checkbox').waitFor();
    await page.keyboard.press('Enter');
    const nextTask = noteBody.locator('li[data-type=taskItem]').last();
    await page.keyboard.insertText('New checklist line');
    await nextTask.getByText('New checklist line').waitFor();
    assert.equal(await nextTask.getByRole('checkbox').isChecked(), false);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Back to normal text');
    assert.equal(await noteBody.locator(':scope > p').getByText('Back to normal text', { exact: true }).count(), 1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await noteBody.evaluate(node => node === document.activeElement), false);
    await button('Create document').click();
    await page.getByPlaceholder('Document title').waitFor({ state: 'hidden' });
    const [fileChooser] = await Promise.all([page.waitForEvent('filechooser'), button('Upload file').click()]);
    await fileChooser.setFiles({ name: 'Selected.txt', mimeType: 'text/plain', buffer: Buffer.from('fixture') });
    await page.getByText('Uploaded Selected.txt.', { exact: true }).waitFor();
    assert.deepEqual(documentCreates.map(([path]) => path), ['/documents/folders', '/documents/text', '/documents']);
    assert.equal(documentCreates[0][1].parent_folder_id, 'records');
    assert.equal(documentCreates[1][1].folder_id, 'records');
    assert.match(documentCreates[1][1].content, /<font face="Georgia">Selected passage<\/font>/);
    assert.match(documentCreates[1][1].content, /data-checked="true"[^>]*><input[^>]*checked[^>]*><span[^>]*>Pending task/);
    assert.match(documentCreates[1][1].content, /<img[^>]*alt="Pasted picture"[^>]*data-writing-align="center"/);
    assert.match(documentCreates[2][1], /name="folder_id"\r\n\r\nrecords\r\n/);
    assert.equal(await button('Records').getAttribute('aria-current'), 'location');
    await button('Local note').click();
    await page.getByText('Saved text', { exact: true }).waitFor();
    const savedChecklist = page.locator('.document-content li').filter({ hasText: 'Pending task' });
    assert.equal(await savedChecklist.getByRole('checkbox').isChecked(), true);
    assert.equal(await savedChecklist.getByRole('checkbox').isDisabled(), true);
    assert.equal(await savedChecklist.locator('[data-document-task-text]').evaluate(node => getComputedStyle(node).textDecorationLine), 'line-through');
    await page.locator('.document-viewer').getByRole('button', { name: 'Close' }).click();
    await page.locator('.document-card:focus').waitFor();
    const imageButton = button(image.file_name);
    await imageButton.click();
    const imagePreview = page.getByRole('region', { name: 'Image preview' });
    await imagePreview.getByText('Could not preview this image.').waitFor();
    await imagePreview.getByRole('button', { name: 'Retry' }).click();
    const inlineImage = imagePreview.getByRole('img', { name: image.file_name });
    await inlineImage.waitFor();
    assert.equal(await inlineImage.evaluate(element => element.naturalWidth), 8);
    await page.locator('.document-viewer').getByRole('button', { name: 'Close' }).click();
    await imageButton.and(page.locator(':focus')).waitFor();
    const folderMore = button('Load more documents');
    await folderMore.click();
    await page.getByText('Could not load more documents.').waitFor();
    await button('Local note').waitFor();
    await folderMore.click();
    await button('Older note').waitFor();
    assert.equal(await button('Local note').count(), 1);
    await button(older.file_name).click();
    await page.getByText('Saved content from the second page.').waitFor();
    await page.locator('.document-viewer').getByRole('button', { name: 'Close' }).click();
    await recent.waitFor({ state: 'hidden' });
    await page.getByLabel('Year', { exact: true }).selectOption('2026');
    await sort.selectOption('name');
    await search.fill('Outside');
    await type.selectOption('file');
    await scope.selectOption('all');
    await button(newer.name).waitFor();
    const more = button('Load more documents');
    await more.click();
    await page.getByText('Could not load more documents.').waitFor();
    await button(newer.name).waitFor();
    await more.click();
    await more.waitFor({ state: 'hidden' });
    const tile = button(file.file_name);
    await page.getByText(/^File · Archive/).waitFor();
    assert.ok(searchSorts.every(value => value === 'name'));
    const fileActionLabel = `Actions for ${file.file_name}`;
    const fileActions = button(fileActionLabel);
    await fits(tile);
    await fits(fileActions);
    const [fileBox, actionsBox] = await Promise.all([tile.boundingBox(), fileActions.boundingBox()]);
    assert.ok(fileBox.height <= 104, `Long filename previews must stay compact at ${width}px`);
    assert.ok(actionsBox.width >= 44 && actionsBox.height >= 44 && actionsBox.x + actionsBox.width <= width);
    assert.ok(fileBox.x + fileBox.width <= actionsBox.x, 'The long filename must not overlap the actions button');
    assert.equal(await tile.locator('.document-extension').textContent(), '.pdf');
    await fileActions.focus();
    await page.keyboard.press('Shift+Tab');
    await tile.and(page.locator(':focus-visible')).waitFor();
    assert.equal(await tile.locator('.document-filename > span').first().evaluate(element => getComputedStyle(element).whiteSpace), 'normal');
    await tile.press('Enter');
    await page.getByRole('link', { name: /Open preview/ }).waitFor();
    const pdfPreview = page.getByRole('region', { name: 'PDF preview' });
    const verifyPage = async (num, color) => {
      await pdfPreview.getByText(`Page ${num} of 2`).waitFor();
      const canvas = pdfPreview.getByRole('img', { name: `${file.file_name}, page ${num}` });
      await canvas.waitFor();
      const pixel = await canvas.evaluate(element => [...element.getContext('2d').getImageData(25, 25, 1, 1).data]);
      assert.deepEqual(pixel, color);
      assert.ok(await canvas.evaluate(element => element.getBoundingClientRect().width <= innerWidth));
    };
    await verifyPage(1, [250, 20, 20, 255]);
    await pdfPreview.getByRole('button', { name: 'Next page' }).click();
    await verifyPage(2, [20, 20, 250, 255]);
    assert.equal(page.context().pages().length, 1);
    await pdfPreview.getByRole('button', { name: 'Previous page' }).click();
    await verifyPage(1, [250, 20, 20, 255]);
    await page.keyboard.press('Escape');
    await page.locator('.document-card:focus[aria-current=true]').waitFor();
    assert.equal(await search.inputValue(), 'Outside');
    assert.equal(await button('Records').getAttribute('aria-current'), 'location');
    await fits(tile);
    await tile.click();
    await page.getByRole('heading', { name: file.file_name, exact: true }).waitFor();
    await page.goBack();
    await page.locator('.document-card:focus').waitFor();
    assert.equal(await search.inputValue(), 'Outside');
    assert.equal(await scope.inputValue(), 'all');
    assert.equal(await type.inputValue(), 'file');
    await button(newer.name).waitFor();
    await tile.click();
    const viewer = page.getByRole('region', { name: 'Uploaded file' });
    await viewer.getByRole('button', { name: 'Show in folder' }).click();
    await page.waitForURL(url => url.searchParams.get('folder') === 'archive' && !url.searchParams.has('document') && !url.searchParams.has('year'));
    const breadcrumbs = page.getByRole('navigation', { name: 'Folder path' });
    await breadcrumbs.getByRole('button', { name: 'Archive' }).and(page.locator('[aria-current=location]')).waitFor();
    assert.deepEqual(await breadcrumbs.getByRole('button').allTextContents(), ['Library root', 'Records', 'Archive']);
    await page.getByRole('region', { name: 'Located document' }).getByRole('button', { name: file.file_name }).and(page.locator(':focus')).waitFor();
    assert.equal(await scope.inputValue(), 'folder');
    assert.equal(await search.inputValue(), '');
    assert.equal(await type.inputValue(), 'all');
    await tile.click();
    const remove = viewer.getByRole('button', { name: 'Delete', exact: true });
    const confirmation = page.getByRole('alertdialog', { name: `Delete "${file.file_name}"?` });
    if (width < 768) await fileActions.tap();
    else await fileActions.press('Enter');
    const filePanel = page.getByRole('dialog', { name: fileActionLabel });
    await filePanel.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.keyboard.press('Escape');
    await filePanel.getByRole('button', { name: 'Delete', exact: true }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await fileActions.and(page.locator(':focus')).waitFor();
    await remove.click();
    await confirmation.getByRole('button', { name: 'Cancel' }).and(page.locator(':focus')).waitFor();
    await fits(confirmation);
    await page.keyboard.press('Escape');
    await remove.and(page.locator(':focus')).waitFor();
    assert.equal(documentDeletes, 0);
    const confirmDeletion = async () => {
      await remove.click();
      await confirmation.getByRole('button', { name: 'Delete document', exact: true }).click();
    };
    await confirmDeletion();
    await viewer.getByRole('alert').getByText('Document could not be deleted. Try again.').waitFor();
    assert.equal(documentDeletes, 1);
    await confirmDeletion();
    await viewer.waitFor({ state: 'hidden' });
    assert.equal(documentDeletes, 2);
    await search.fill('Outside');
    await type.selectOption('file');
    await scope.selectOption('all');
    const rootTile = button(newer.name);
    await rootTile.click();
    await viewer.getByRole('button', { name: 'Show in folder' }).click();
    await page.waitForURL(url => !url.searchParams.has('folder') && !url.searchParams.has('document'));
    await rootTile.and(page.locator(':focus')).waitFor();
    await open('documents?folder=missing');
    await page.getByText('Folder unavailable.', { exact: true }).waitFor();
    assert.ok(await button('Upload file').isDisabled());
    await root.click();
    await rootTile.waitFor();
    await recent.getByRole('button', { name: `Reopen ${rootFile.file_name}` }).waitFor();
    assert.deepEqual(await recent.locator('strong').allTextContents(), [rootFile.file_name, older.file_name, image.file_name]);
    await recent.getByText('Text note · Records', { exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.reload();
    const reopenOlder = recent.getByRole('button', { name: `Reopen ${older.file_name}` });
    await reopenOlder.press('Enter');
    await page.getByRole('heading', { name: older.file_name, exact: true }).and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Escape');
    await reopenOlder.and(page.locator(':focus')).waitFor();
    assert.deepEqual(await recent.locator('strong').allTextContents(), [older.file_name, rootFile.file_name, image.file_name]);
    await reopenOlder.click();
    await page.locator('.document-viewer').getByRole('button', { name: 'Show in folder' }).click();
    await page.waitForURL(url => url.searchParams.get('folder') === 'records' && !url.searchParams.has('document'));
    await button(older.file_name).and(page.locator(':focus')).waitFor();
    await recent.waitFor({ state: 'hidden' });
    await root.click();
    await search.fill('Outside');
    await recent.waitFor({ state: 'hidden' });
    await search.clear();
    await recent.waitFor();
    olderAvailable = false;
    await page.reload();
    await reopenOlder.click();
    await page.getByText('Could not open this document.', { exact: true }).waitFor();
    await reopenOlder.waitFor({ state: 'detached' });
    await button('Close').click();
    await search.and(page.locator(':focus')).waitFor();
    if (width === 390) {
      await page.evaluate(() => sessionStorage.setItem('documents-fixture-account', 'other-fixture'));
      await open('documents');
      await rootTile.waitFor();
      await recent.waitFor({ state: 'hidden' });
    }
    await page.close();
    console.log(`Passed at ${width}px (${appearance})`);
  }
} finally {
  await browser?.close();
  server?.httpServer.close();
  await rm(outDir, { recursive: true, force: true });
}
