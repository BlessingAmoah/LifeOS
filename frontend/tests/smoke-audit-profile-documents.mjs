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
        state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', is_verified: true },
          lastActivityAt: Date.now() }, version: 0,
      }));
    }, appearance);
    let attempts = 0;
    let documentDeletes = 0;
    let quarterUnavailable = true;
    let auditRequests = 0;
    let actionWrites = 0;
    let linked = [];
    const auditRows = new Map();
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
    const note = { id: 'note', file_name: 'Local note', document_type: 'text', created_at: file.created_at };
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
          return route.fulfill({ json: { rows: [{ ...note, id: 'older', file_name: 'Older note' }], next_cursor: null } });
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
      if (['/documents/remote/preview', '/documents/newer/preview'].includes(path)) {
        return route.fulfill({ contentType: 'application/pdf', body: pdfBytes });
      }
      if (path === '/profiles' && req.method() === 'PUT' && !attempts++) return route.fulfill({ status: 503, json: {} });
      if (path === '/stewardship/current-quarter' && quarterUnavailable) return route.fulfill({ status: 503, json: {} });
      if (path.startsWith('/stewardship/quarterly-audit/')) {
        auditRequests++;
        if (req.method() === 'POST') {
          const draft = req.postDataJSON();
          posts.push(draft);
          const saved = { vision: draft.vision, start_items: draft.startItems, next_commitments: draft.nextCommitments };
          auditRows.set(path, saved);
          return route.fulfill({ json: saved });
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
        '/documents/note': { ...note, content: 'Saved text' },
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
    const name = page.getByLabel('Full Name', { exact: true });
    await name.waitFor();
    assert.equal(await button('Save Changes').count(), 0);
    await name.fill('Edited');
    await page.getByText('Changed: Full name').waitFor();
    await fits(button('Save Changes'));
    await button('Save Changes').click();
    await page.getByText(/Could not save your profile/).waitFor();
    assert.equal(await name.inputValue(), 'Edited');
    await button('Save Changes').click();
    await page.getByText('Profile updated.').waitFor();
    const profilePicker = page.getByRole('combobox', { name: 'Profile settings' });
    const profileLabels = ['Account', 'Contact', 'Picture', 'Password', 'Data export'];
    if (await profilePicker.isVisible()) {
      assert.deepEqual(await profilePicker.locator('option').allTextContents(), profileLabels);
      await profilePicker.selectOption({ label: 'Data export' });
    } else {
      const settingsNav = page.getByRole('navigation', { name: 'Profile settings' });
      assert.deepEqual(await settingsNav.getByRole('button').allTextContents(), profileLabels);
      await settingsNav.getByRole('button', { name: 'Data export', exact: true }).click();
    }
    await page.getByText('Not a full LifeOS backup.', { exact: true }).waitFor();
    await page.getByText(/credentials, and original uploads are not included/).waitFor();

    await open('quarterly-audit?pillar=identity');
    await page.getByRole('alert').getByText('Could not load the current quarter.').waitFor();
    await page.locator('.audit-header').getByText('Current quarter', { exact: true }).waitFor();
    assert.equal(auditRequests, 0);
    quarterUnavailable = false;
    await button('Retry').click();
    await button('Reflect').waitFor();
    assert.equal(await page.getByText(/^Saved next steps/).count(), 0);
    await page.locator('.audit-summary').getByText('0 of 7 pillars completed').waitFor();
    await fits(button('Save progress'));
    const vision = page.getByLabel('Vision', { exact: true });
    if (width < 768) {
      const field = await vision.boundingBox();
      const bar = await page.locator('.audit-save').boundingBox();
      assert.ok(field && bar && field.y <= 470 && field.y + field.height < bar.y,
        `${width}px: the first field should be above y=470 and clear of Save; got ${JSON.stringify(field)}`);
      console.log(`Quarterly Audit at ${width}px: first editable field starts at y=${Math.round(field.y)}`);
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
    const savedSteps = page.getByText('Saved next steps (1)', { exact: true });
    await savedSteps.waitFor();
    assert.ok(await savedSteps.evaluate(summary =>
      !!(document.querySelector('.audit-editor')?.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING)),
    'Saved steps should not push the active editor down');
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
    await button('Set up action').click();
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
    const linkedAction = page.getByRole('region', { name: 'Commitment actions' });
    await linkedAction.getByRole('link', { name: 'Walk each Friday', exact: true }).waitFor();
    assert.equal(await linkedAction.getByRole('button', { name: 'Set up action' }).count(), 0);
    assert.equal(actionWrites, 2);
    await commitment.fill('Unsaved commitment text');
    await linkedAction.getByRole('link', { name: 'Walk each Friday', exact: true }).click();
    await page.waitForURL(url => url.pathname.endsWith('/planner/habits'));
    await page.getByText('Walk each Friday', { exact: true }).first().waitFor();
    await page.goBack();
    await page.waitForURL(url => url.pathname.endsWith('/quarterly-audit'));
    await linkedAction.waitFor();
    assert.equal(await commitment.inputValue(), 'Unsaved commitment text');
    await linkedAction.getByRole('link', { name: 'Walk each Friday', exact: true }).and(page.locator(':focus')).waitFor();
    await page.getByRole('heading', { name: 'Identity', level: 2, exact: true }).waitFor();
    await commitment.fill('Walk each Friday');
    const previous = page.getByText('Previous quarter’s commitments and progress', { exact: true });
    await previous.click();
    await previous.locator('..').getByText(/Complete/).waitFor();

    await open('documents');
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
    await page.getByRole('alertdialog', { name: 'Delete folder "Records"?' }).getByRole('button', { name: 'Cancel' }).click();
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
    await button('Create Folder').click();
    await page.getByPlaceholder('Folder name').waitFor({ state: 'hidden' });
    await newMenu.click();
    await button('New text note').click();
    await page.getByPlaceholder('Document title').fill('Note inside Records');
    await button('Create Document').click();
    await page.getByPlaceholder('Document title').waitFor({ state: 'hidden' });
    const [fileChooser] = await Promise.all([page.waitForEvent('filechooser'), button('Upload file').click()]);
    await fileChooser.setFiles({ name: 'Selected.txt', mimeType: 'text/plain', buffer: Buffer.from('fixture') });
    await page.getByText('Uploaded Selected.txt.', { exact: true }).waitFor();
    assert.deepEqual(documentCreates.map(([path]) => path), ['/documents/folders', '/documents/text', '/documents']);
    assert.equal(documentCreates[0][1].parent_folder_id, 'records');
    assert.equal(documentCreates[1][1].folder_id, 'records');
    assert.match(documentCreates[2][1], /name="folder_id"\r\n\r\nrecords\r\n/);
    assert.equal(await button('Records').getAttribute('aria-current'), 'location');
    await button('Local note').click();
    await page.getByText('Saved text').waitFor();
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
    await page.close();
    console.log(`Passed at ${width}px (${appearance})`);
  }
} finally {
  await browser?.close();
  server?.httpServer.close();
  await rm(outDir, { recursive: true, force: true });
}
