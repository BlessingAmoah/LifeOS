import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

export async function verifyJournalCandidate(frontend, backend, fixture, otherEmail) {
  const login = async email => {
    const response = await fetch(`${backend}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: fixture.password }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const auth = await login(fixture.email);
  const other = await login(otherEmail);
  const request = (session, path, method = 'GET', body) => fetch(`${backend}/api/journal${path}`, {
    method, headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const workspaceRequest = (session, path, method = 'GET', body) => fetch(`${backend}/api${path}`, {
    method, headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const rootResponse = await workspaceRequest(auth, '/documents/folders', 'POST', { name: 'Path fixture root' });
  assert.equal(rootResponse.status, 201);
  const root = await rootResponse.json();
  const childResponse = await workspaceRequest(auth, '/documents/folders', 'POST', {
    name: 'Path fixture child', parent_folder_id: root.id,
  });
  assert.equal(childResponse.status, 201);
  const child = await childResponse.json();
  const folderPathResponse = await workspaceRequest(auth, `/documents/folders/${child.id}/path`);
  assert.equal(folderPathResponse.status, 200);
  assert.deepEqual((await folderPathResponse.json()).map(folder => folder.id), [root.id, child.id]);
  assert.equal((await workspaceRequest(other, `/documents/folders/${child.id}/path`)).status, 404);
  assert.equal((await fetch(`${backend}/api/journal/folders`)).status, 401);
  const upload = randomUUID();
  const rich = `<p><strong>${'Text worth preserving. '.repeat(9000)}</strong></p>`;
  const serialized = JSON.stringify(rich);
  const slices = Array.from({ length: Math.ceil(serialized.length / 24000) }, (_, index) => serialized.slice(index * 24000, (index + 1) * 24000));
  const textDraft = { writing_upload: { id: upload, parts: slices.length }, file_name: 'Long text note', folder_id: child.id, content_format: 'rich' };
  const send = (session, index, data) => workspaceRequest(session, `/writing-uploads/${upload}/${index}`, 'PUT', { data });
  assert.equal((await send(auth, 0, slices[0])).status, 204);
  assert.equal((await send(auth, 0, slices[0])).status, 204);
  assert.equal((await send(auth, 0, 'different')).status, 409);
  assert.equal((await workspaceRequest(auth, '/documents/text', 'POST', textDraft)).status, 422);
  assert.equal((await send(other, 0, 'independent')).status, 204);
  for (let index = 1; index < slices.length; index++) assert.equal((await send(auth, index, slices[index])).status, 204);
  assert.equal((await workspaceRequest(other, '/documents/text', 'POST', { ...textDraft, folder_id: undefined })).status, 422);
  for (let retry = 0; retry < 2; retry++) {
    const saved = await workspaceRequest(auth, '/documents/text', 'POST', textDraft);
    assert.equal(saved.status, 201);
    const record = await saved.json();
    assert.equal(record.id, upload);
    assert.equal(record.content, rich);
  }
  assert.equal((await workspaceRequest(auth, `/documents/text/${upload}`, 'PUT', { content: 'Short revision' })).status, 200);
  const updatedText = await workspaceRequest(auth, `/documents/text/${upload}`, 'PUT', textDraft);
  assert.equal(updatedText.status, 200);
  assert.equal((await updatedText.json()).folder_id, child.id);
  const openedText = await (await workspaceRequest(auth, `/documents/${upload}`)).json();
  assert.equal(openedText.content, rich);
  assert.equal((await workspaceRequest(other, `/documents/text/${upload}`, 'PUT', { content: 'cannot edit' })).status, 404);
  assert.equal((await workspaceRequest(auth, `/writing-uploads/${upload}`, 'DELETE')).status, 204);
  for (const name of ['Archive', 'Daily notes', 'Gratitude', 'Meditation', 'Work and personal plans for the next year']) {
    assert.equal((await request(auth, '/folders', 'POST', { name })).status, 201);
  }
  for (const title of ['Morning check-in', 'Weekly notes']) {
    assert.equal((await request(auth, `/entries/${randomUUID()}`, 'PUT', {
      revision: 0, title, subtitle: '', kind: 'note', folder_id: null,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })).status, 201);
  }
  const searchJourney = session => workspaceRequest(session, '/search?q=Morning%20check-in&modules=journals');
  const searchResult = await searchJourney(auth);
  assert.equal(searchResult.status, 200);
  const [searchHit] = (await searchResult.json()).results.journals;
  assert.equal(searchHit.title, 'Morning check-in');
  assert.deepEqual((await (await searchJourney(other)).json()).results.journals, []);
  assert.equal((await request(auth, `/entries/${searchHit.id}/trash`, 'PATCH', { revision: 1, trashed: true })).status, 200);
  assert.deepEqual((await (await searchJourney(auth)).json()).results.journals, []);
  assert.equal((await request(auth, `/entries/${searchHit.id}/trash`, 'PATCH', { revision: 2, trashed: false })).status, 200);
  const browser = await chromium.launch();
  try {
    const empty = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await empty.addInitScript(({ user, token }) => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, user, token, lastActivityAt: Date.now() }, version: 0,
    })), other);
    const writeFirst = empty.getByRole('button', { name: 'Write your first entry' });
    await empty.goto(`${frontend}/dashboard/journal`);
    await writeFirst.waitFor();
    await empty.getByRole('searchbox', { name: 'Search entries' }).fill('not an entry');
    await empty.getByRole('button', { name: 'Search', exact: true }).click();
    await empty.getByText('No matching entries.').waitFor();
    assert.equal(await writeFirst.count(), 0);
    const peerFolder = await (await request(other, '/folders', 'POST', { name: 'Peer journal folder' })).json();
    assert.equal((await request(other, `/entries/${randomUUID()}`, 'PUT', {
      revision: 0, title: 'Only in a folder', subtitle: '', kind: 'note', folder_id: peerFolder.id,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })).status, 201);
    const all = empty.waitForResponse(response => response.url().endsWith('/journal/entries/search') &&
      response.request().postDataJSON()?.view === 'all');
    await empty.reload();
    assert.equal((await (await all).json()).entries[0].title, 'Only in a folder');
    const peerEntries = empty.getByRole('region', { name: 'Recent entries', exact: true });
    await peerEntries.getByRole('button', { name: /^Only in a folder/ }).waitFor();
    assert.equal(await writeFirst.count(), 0);
    for (let index = 1; index <= 12; index += 1) {
      assert.equal((await request(other, '/folders', 'POST', { name: `Sample ${String(index).padStart(2, '0')}` })).status, 201);
    }
    for (const name of ['First extra entry', 'Second extra entry', 'Third extra entry']) {
      assert.equal((await request(other, `/entries/${randomUUID()}`, 'PUT', {
        revision: 0, title: name, subtitle: '', kind: 'note', folder_id: null,
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
      })).status, 201);
    }
    await empty.reload();
    await peerEntries.getByText('3 entries', { exact: true }).waitFor();
    assert.equal(await peerEntries.getByRole('button', { name: /^Only in a folder/ }).count(), 0);
    await peerEntries.getByRole('button', { name: 'Show all entries' }).click();
    const peerAllEntries = empty.getByRole('region', { name: 'All entries', exact: true });
    await peerAllEntries.getByRole('button', { name: /^Only in a folder/ }).waitFor();
    const peerFolders = empty.getByRole('region', { name: 'Folders', exact: true });
    const peerGrid = peerFolders.getByRole('button', { name: 'Grid', exact: true });
    const peerNext = peerFolders.getByRole('button', { name: 'Next folders' });
    const peerPrevious = peerFolders.getByRole('button', { name: 'Previous folders' });
    await peerFolders.getByText('Showing 1–6 of 14', { exact: true }).waitFor();
    assert.equal(await peerFolders.getByRole('listitem').count(), 6);
    assert.ok(await peerPrevious.isDisabled());
    await peerNext.click();
    await peerFolders.getByText('Showing 7–12 of 14').waitFor();
    await peerGrid.press('Enter');
    await peerFolders.getByText('Showing 7–12 of 14').waitFor();
    await peerNext.click();
    await peerFolders.getByText('Showing 13–14 of 14').waitFor();
    assert.ok(await peerNext.isDisabled());
    const laterFolder = peerFolders.getByRole('link', { name: 'Sample 12', exact: true });
    await laterFolder.click();
    await empty.getByRole('link', { name: 'Back to folders', exact: true }).click();
    await laterFolder.and(empty.locator(':focus')).waitFor();
    await peerAllEntries.getByRole('button', { name: /^Only in a folder/ }).waitFor();
    await peerPrevious.click();
    await peerFolders.getByText('Showing 7–12 of 14').waitFor();
    await empty.reload();
    await peerFolders.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    assert.equal((await request(other, `/entries/${randomUUID()}`, 'PUT', {
      revision: 0, title: 'Folder reflection', subtitle: '', kind: 'reflection', folder_id: peerFolder.id,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A quiet moment.' }] }] },
    })).status, 201);
    await peerFolders.getByRole('link', { name: 'Peer journal folder', exact: true }).click();
    const folderEntries = empty.getByRole('region', { name: 'Contents', exact: true });
    const folderLayout = folderEntries.getByRole('group', { name: 'Contents layout' });
    await folderLayout.getByRole('button', { name: 'List', pressed: true }).waitFor();
    const first = folderEntries.getByRole('button', { name: /^Folder reflection/ });
    const second = folderEntries.getByRole('button', { name: /^Only in a folder/ });
    await first.waitFor();
    for (const width of [320, 390, 1280]) {
      await empty.setViewportSize({ width, height: 844 });
      assert.ok((await second.boundingBox()).y > (await first.boundingBox()).y, 'Folder entries default to list rows');
      await folderLayout.getByRole('button', { name: 'Grid', exact: true }).press('Enter');
      if (width === 1280) {
        const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
        assert.ok(b.x > a.x && b.y === a.y, 'Folder grid shows entries side by side');
      }
      assert.equal(await empty.evaluate(() => document.documentElement.scrollWidth), width);
      if (width !== 1280) await folderLayout.getByRole('button', { name: 'List', exact: true }).click();
    }
    await empty.reload();
    await folderLayout.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    const folderSearch = empty.getByRole('searchbox', { name: 'Search this folder', exact: true });
    await folderSearch.fill('First extra entry');
    await folderSearch.press('Enter');
    await empty.getByText('No matching items.', { exact: true }).waitFor();
    await folderSearch.fill('quiet moment');
    await folderSearch.press('Enter');
    const folderResults = empty.getByRole('region', { name: 'Search results', exact: true });
    const found = folderResults.getByRole('button', { name: /^Folder reflection/ });
    await found.waitFor();
    await empty.getByText('Filters', { exact: true }).click();
    await empty.getByRole('button', { name: 'File', exact: true }).click();
    await empty.getByText('No matching items.', { exact: true }).waitFor();
    await empty.getByRole('button', { name: 'Clear search', exact: true }).click();
    await folderSearch.and(empty.locator(':focus')).waitFor();
    await second.waitFor();
    await folderLayout.getByRole('button', { name: 'List', exact: true }).click();
    await empty.getByRole('link', { name: 'Back to folders', exact: true }).click();
    await peerFolders.getByRole('button', { name: 'Grid', pressed: true }).waitFor();
    for (let i = 0; i < 49; i += 1) {
      assert.equal((await request(other, `/entries/${randomUUID()}`, 'PUT', {
        revision: 0, title: `Folder entry ${i + 1}`, subtitle: '', kind: 'note', folder_id: peerFolder.id,
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
      })).status, 201);
    }
    await peerFolders.getByRole('link', { name: 'Peer journal folder', exact: true }).click();
    await empty.reload();
    await folderEntries.getByText('Page 1 · 50 items', { exact: true }).waitFor();
    await folderEntries.getByRole('button', { name: 'Next page' }).click();
    await folderEntries.getByRole('heading', { name: 'Contents' }).and(empty.locator(':focus')).waitFor();
    await folderEntries.getByText('Page 2 · 1 item', { exact: true }).waitFor();
    await second.waitFor();
    assert.ok(await folderEntries.getByRole('button', { name: 'Next page' }).isDisabled());
    await folderEntries.getByRole('button', { name: 'Previous page' }).click();
    await first.waitFor();
    await empty.close();

    const page = await browser.newPage({ viewport: { width: 320, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(7500);
    await page.addInitScript(({ user, token }) => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, user, token, lastActivityAt: Date.now() }, version: 0,
    })), auth);
    await page.goto(`${frontend}/dashboard`);
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'Journal', exact: true }).click();
    await page.getByRole('heading', { name: 'Journal', exact: true }).waitFor();
    const folders = page.getByRole('list', { name: 'Personal folders' });
    const archive = folders.getByRole('link', { name: 'Archive', exact: true });
    const daily = folders.getByRole('link', { name: 'Daily notes', exact: true });
    const title = name => page.getByRole('heading', { name, level: 1, exact: true });
    const search = page.getByLabel('Search entries', { exact: true });
    const trashSearch = page.getByRole('searchbox', { name: 'Search trash', exact: true });
    const backToFolders = page.getByRole('link', { name: 'Back to folders', exact: true });
    const newMenu = page.locator('.journal-browser > .journal-heading summary').getByText(/^New(?: entry(?: here)?)?$/);
    const openTrash = async () => {
      if (await title('Journal').isVisible()) await page.getByRole('link', { name: 'Trash', exact: true }).click();
      else {
        await newMenu.click();
        await page.getByRole('button', { name: 'Trash', exact: true }).click();
      }
      await title('Trash').waitFor();
      await trashSearch.waitFor();
      assert.equal(await folders.count(), 0, 'Trash must not show the folder grid');
      assert.equal(await newMenu.count(), 0, 'Trash must not show entry creation controls');
    };
    await archive.waitFor();
    await page.getByRole('link', { name: 'Unfiled', exact: true }).waitFor();
    await page.getByRole('button', { name: /^Morning check-in/ }).waitFor();
    assert.equal(await folders.locator('.journal-folder-tile').count(), 6);
    const lastFolder = folders.getByRole('link', { name: 'Work and personal plans for the next year', exact: true });
    await lastFolder.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Next folders' }).count(), 0);
    const listLayout = page.getByRole('button', { name: 'List', exact: true, pressed: true });
    await listLayout.waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const [a, b, entryPanel, folderPanel] = await Promise.all([
        archive.locator('..').boundingBox(), daily.locator('..').boundingBox(),
        page.getByRole('region', { name: 'Recent entries', exact: true }).boundingBox(),
        page.getByRole('region', { name: 'Folders', exact: true }).boundingBox(),
      ]);
      assert.ok(b.y > a.y && b.x === a.x, 'List view has full-width folder rows');
      assert.ok(width === 1280 ? folderPanel.x >= entryPanel.x + entryPanel.width : folderPanel.y >= entryPanel.y + entryPanel.height,
        `${width}px: folders belong beside entries on desktop and below entries on mobile`);
      await page.getByRole('button', { name: 'Grid', exact: true }).click();
      assert.equal((await archive.boundingBox()).y, (await daily.boundingBox()).y, 'Grid view puts folders side by side');
      await page.getByRole('button', { name: 'List', exact: true }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await lastFolder.click();
    await title('Work and personal plans for the next year').waitFor();
    await backToFolders.click();
    await lastFolder.and(page.locator(':focus')).waitFor();
    await archive.click();
    await title('Archive').and(page.locator(':focus')).waitFor();
    const archiveUrl = page.url();
    assert.match(archiveUrl, /\/dashboard\/journal\?view=.+$/);
    await page.getByText('This folder is empty.', { exact: true }).waitFor();
    await page.goBack();
    await archive.and(page.locator(':focus')).waitFor();
    await page.goForward();
    await title('Archive').waitFor();
    await page.reload();
    await title('Archive').waitFor();
    assert.equal(page.url(), archiveUrl);
    const archiveId = new URL(archiveUrl).searchParams.get('view');
    const archiveChildren = `/folders/${archiveId}/subfolders`;
    assert.equal((await request(other, archiveChildren, 'POST', { name: 'Not my subfolder' })).status, 404);
    assert.equal((await request(auth, '/folders/unfiled/subfolders', 'POST', { name: 'Invalid parent' })).status, 400);
    await page.getByRole('button', { name: 'New subfolder', exact: true }).click();
    const newSubfolder = page.getByRole('dialog', { name: 'New subfolder', exact: true });
    await newSubfolder.getByText('Journal / Archive', { exact: true }).waitFor();
    const childName = 'Nested reflections';
    await newSubfolder.getByRole('textbox', { name: 'Folder name' }).fill(childName);
    await newSubfolder.getByRole('button', { name: 'Create folder', exact: true }).click();
    const contents = page.getByRole('region', { name: 'Contents', exact: true });
    const contentsList = contents.getByRole('list', { name: 'Folder contents', exact: true });
    const childLink = contentsList.getByRole('link', { name: childName, exact: true });
    await childLink.and(page.locator(':focus')).waitFor();
    const childId = new URL(await childLink.getAttribute('href'), frontend).searchParams.get('view');
    assert.equal((await request(auth, archiveChildren, 'POST', { name: childName.toUpperCase() })).status, 409);
    assert.equal((await request(auth, `/folders/${archiveId}`, 'DELETE')).status, 409);
    const grandchild = await request(auth, `/folders/${childId}/subfolders`, 'POST', { name: childName });
    assert.equal(grandchild.status, 201, 'The same name may be reused at another level');
    assert.equal((await grandchild.json()).parent_id, childId);
    assert.equal((await request(auth, `/entries/${randomUUID()}`, 'PUT', {
      revision: 0, title: 'Child-only journal entry', subtitle: '', kind: 'note', folder_id: childId,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })).status, 201);
    await childLink.click();
    await page.reload();
    await title(childName).waitFor();
    const crumbs = page.getByRole('navigation', { name: 'Folder path', exact: true });
    const childEntry = contentsList.getByRole('button', { name: /^Child-only journal entry/ });
    await childEntry.waitFor();
    await childLink.waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Subfolders', exact: true }).count(), 0);
    assert.equal(await crumbs.getByText(childName, { exact: true }).count(), 0, 'The current folder name appears only in the page heading');
    await contents.getByText('2 items', { exact: true }).waitFor();
    const contentsLayout = contents.getByRole('group', { name: 'Contents layout' });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok((await childEntry.boundingBox()).y > (await childLink.boundingBox()).y, 'Folders appear first in the contents list');
      await contentsLayout.getByRole('button', { name: 'Grid', exact: true }).click();
      if (width === 1280) {
        const [nested, entry] = await Promise.all([childLink.boundingBox(), childEntry.boundingBox()]);
        assert.ok(entry.x >= nested.x + nested.width && entry.y === nested.y, 'Folders and entries share one grid');
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await contentsLayout.getByRole('button', { name: 'List', exact: true }).click();
    }
    const mixedSearch = page.getByRole('searchbox', { name: 'Search this folder' });
    await mixedSearch.fill('nested reflections');
    await mixedSearch.press('Enter');
    const mixedResults = page.getByRole('region', { name: 'Search results', exact: true });
    await mixedResults.getByRole('link', { name: childName, exact: true }).waitFor();
    await mixedResults.getByText('1 item', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await childEntry.waitFor();
    await crumbs.getByRole('link', { name: 'Archive', exact: true }).click();
    await childLink.and(page.locator(':focus')).waitFor();
    await contents.getByText('1 item', { exact: true }).waitFor();
    await backToFolders.click();
    assert.equal(await folders.getByRole('link', { name: childName, exact: true }).count(), 0, 'Only top-level folders appear at the root');
    await openTrash();
    await page.getByText('Trash is empty.', { exact: true }).waitFor();
    await backToFolders.click();
    await title('Journal').waitFor();
    await page.goto(`${frontend}/dashboard/journal?view=all`);
    await page.waitForURL(`${frontend}/dashboard/journal`);
    const unfiledLink = folders.getByRole('link', { name: 'Unfiled', exact: true });
    const showUnfiled = page.getByRole('button', { name: 'Show unfiled', exact: true });
    await folders.getByLabel('Options for Unfiled', { exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Hide unfiled', exact: true }).click();
    await page.getByRole('heading', { name: 'Folders', exact: true }).and(page.locator(':focus')).waitFor();
    await page.reload();
    await archive.waitFor();
    assert.equal(await unfiledLink.count(), 0, 'Unfiled stays hidden after reload');
    await page.getByRole('button', { name: /^Morning check-in/ }).waitFor();
    await showUnfiled.click();
    await unfiledLink.click();
    await title('Unfiled').waitFor();
    await page.getByRole('button', { name: /^Morning check-in/ }).waitFor();
    await page.locator('summary').getByText('Folder options', { exact: true }).click();
    await page.getByRole('button', { name: 'Hide unfiled', exact: true }).click();
    await title('Journal').and(page.locator(':focus')).waitFor();
    assert.equal(await unfiledLink.count(), 0);
    await showUnfiled.click();
    await unfiledLink.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    const fileButtons = [/^Morning check-in/, /^Weekly notes/].map(name => page.getByRole('button', { name }));
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      for (const item of fileButtons) await item.getByText(/^File · /).waitFor();
      const boxes = await Promise.all(fileButtons.map(item => item.locator('..').boundingBox()));
      const [a, b] = boxes.sort((left, right) => left.y - right.y);
      assert.ok(b.y >= a.y + a.height && b.x === a.x && b.width === a.width && b.y + b.height <= 844,
        `${width}px: recent entries should use uniform vertical rows on the first screen`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    const startWriting = page.getByRole('region', { name: 'Start writing' });
    const blankFile = startWriting.getByRole('button', { name: /^Blank file/ });
    assert.equal(await newMenu.count(), 0);
    await blankFile.press('Enter');
    const editorDetails = page.getByRole('complementary', { name: 'Entry details', exact: true });
    const fileType = page.getByRole('combobox', { name: 'Entry type' });
    await fileType.getByRole('option', { name: 'File', exact: true }).waitFor({ state: 'attached' });
    assert.equal(await fileType.inputValue(), 'note');
    await page.getByRole('button', { name: 'Back to folders', exact: true }).click();
    await blankFile.and(page.locator(':focus')).waitFor();
    await page.getByRole('button', { name: 'New folder', exact: true }).click();
    await page.getByRole('textbox', { name: 'Folder name' }).fill('Personal journal');
    await page.getByRole('button', { name: 'Save folder' }).click();
    await page.getByRole('heading', { name: 'Personal journal', exact: true }).waitFor();
    assert.equal(await folders.count(), 0);
    await page.locator('summary').getByText('Folder options', { exact: true }).click();
    await page.getByRole('button', { name: 'Rename folder' }).click();
    await page.getByRole('textbox', { name: 'Folder name' }).fill('Personal reflections');
    await page.getByRole('button', { name: 'Save folder' }).click();
    await page.getByRole('heading', { name: 'Personal reflections', exact: true }).waitFor();
    await startWriting.waitFor({ state: 'hidden' });
    await newMenu.press('Enter');
    const newFile = page.getByRole('button', { name: 'File', exact: true });
    await newFile.focus();
    await page.keyboard.press('Escape');
    await newFile.waitFor({ state: 'hidden' });
    await newMenu.and(page.locator(':focus')).waitFor();
    await newMenu.click();
    await title('Personal reflections').tap();
    await newFile.waitFor({ state: 'hidden' });
    await newMenu.click();
    const createChoices = page.locator('.journal-heading .journal-dropdown-content').getByRole('button');
    assert.deepEqual(await createChoices.allTextContents(), ['Diary', 'File', 'Reflection', 'Meditation', 'Trash']);
    await createChoices.getByText('Reflection', { exact: true }).click();
    let interrupted = false;
    let outage = false;
    let failedSaves = 0;
    await page.route('**/api/journal/entries/*', async route => {
      if (route.request().method() === 'PUT' && (!interrupted || outage)) {
        interrupted = true;
        failedSaves++;
        return route.fulfill({ status: 503, json: { error: 'Temporary test outage' } });
      }
      return route.continue();
    });
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Evening reset');
    await editorDetails.getByRole('textbox', { name: 'Subtitle', exact: true }).fill('What helped me slow down');
    assert.equal(await fileType.inputValue(), 'reflection');
    const shortcutHelp = page.getByRole('button', { name: 'Journal keyboard shortcuts' });
    await shortcutHelp.press('Enter');
    await page.getByRole('dialog', { name: 'Journal keyboard shortcuts' }).getByText(/Press Escape/).waitFor();
    await page.keyboard.press('Escape');
    await shortcutHelp.and(page.locator(':focus')).waitFor();
    await page.getByText('Folder: Personal reflections', { exact: true }).waitFor();
    const editor = page.getByRole('textbox', { name: 'Entry body' });
    const toolbar = page.getByRole('group', { name: 'Text formatting' });
    const writing = page.getByRole('region', { name: 'Writing canvas', exact: true });
    const formatButtons = ['Bold', 'Italic', 'Strikethrough', 'Bullets', 'Numbering', 'Checklist', 'Indent list item',
      'Outdent list item', 'Undo', 'Redo', 'Insert table'];
    for (const [width, height] of [[320, 667], [390, 844], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      for (const name of formatButtons) await toolbar.getByRole('button', { name, exact: true }).waitFor();
      for (const name of ['Heading style', 'Font family', 'Insert symbol']) await toolbar.getByRole('combobox', { name }).waitFor();
      await toolbar.getByText('Colors', { exact: true }).waitFor();
      const firstLine = await editor.locator('p').first().boundingBox();
      const formatting = await toolbar.boundingBox();
      const details = await editorDetails.boundingBox();
      const canvas = await writing.boundingBox();
      assert.ok(firstLine && firstLine.y + firstLine.height < height - (width < 769 ? 64 : 0),
        `A writing line must be visible at ${width}×${height}: ${JSON.stringify(firstLine)}`);
      assert.ok(formatting.y + formatting.height < firstLine.y, 'All formatting controls belong above the writing area');
      assert.ok(width === 1280 ? details.x >= canvas.x + canvas.width && details.y === canvas.y
        : details.y >= canvas.y + canvas.height, 'Details sit alongside the canvas on desktop and below it on mobile');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await page.getByRole('button', { name: 'Focus mode' }).click();
    await editorDetails.waitFor({ state: 'hidden' });
    await toolbar.getByRole('button', { name: 'Insert table' }).waitFor();
    await page.keyboard.press('Escape');
    await editorDetails.waitFor();
    await page.setViewportSize({ width: 320, height: 844 });
    const waitForTitle = title => page.waitForFunction(expected =>
      document.querySelector('.journal-editor-metadata input')?.value === expected, title);
    const waitForEditorFocus = () => editor.and(page.locator(':focus')).waitFor();
    const editWithToolbar = async name => {
      await page.getByRole('button', { name, exact: true }).click();
      // Touch-enabled macOS Chromium can receive both immediate focus and Tiptap's next-frame focus.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
      await waitForEditorFocus();
    };
    await editor.click();
    await editWithToolbar('Bold');
    await page.keyboard.type('Quiet walk');
    await editor.locator('strong').getByText('Quiet walk', { exact: true }).waitFor();
    await writing.getByText('2 words', { exact: true }).waitFor();
    await editWithToolbar('Bold');
    await page.keyboard.press('Tab');
    await waitForEditorFocus();
    assert.equal(await editor.locator('p').first().textContent(), '\tQuiet walk');
    await page.keyboard.press('Shift+Tab');
    await waitForEditorFocus();
    assert.equal(await editor.locator('p').first().textContent(), 'Quiet walk');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    await toolbar.locator(':focus').waitFor();
    await editor.locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await editWithToolbar('Numbering');
    await page.keyboard.type('Saved ');
    await page.getByRole('combobox', { name: 'Insert symbol' }).selectOption('₵');
    await waitForEditorFocus();
    await page.keyboard.type('10');
    await editor.locator('ol').getByText('Saved ₵10', { exact: true }).waitFor();
    await page.keyboard.press('Tab');
    await waitForEditorFocus();
    assert.equal(await editor.locator('ol ol').count(), 0);
    await page.keyboard.press('Enter');
    await page.keyboard.type('A detail');
    await page.keyboard.press('Tab');
    await editor.locator('ol ol > li').getByText('A detail', { exact: true }).waitFor();
    await editWithToolbar('Outdent list item');
    await editor.locator('ol > li').filter({ hasText: /^A detail$/ }).waitFor();
    await editWithToolbar('Indent list item');
    await editor.locator('ol ol > li').getByText('A detail', { exact: true }).waitFor();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await editor.locator('ol ol').count(), 0);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await editor.evaluate(node => {
      const data = new DataTransfer();
      data.setData('text/plain', '3. First pasted point\r\n\t- Indented detail\r\n4. Next pasted point');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    const pasted = editor.locator('ol[start="3"]');
    await pasted.locator('ul > li').getByText('Indented detail', { exact: true }).waitFor();
    assert.equal(await pasted.locator(':scope > li').count(), 2);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    const pastedHeadings = ['Imported main', 'Imported subhead 1', 'Imported subhead 2',
      'Imported subhead 3', 'Imported subhead 4', 'Imported subhead 5'];
    await editor.evaluate((node, headings) => {
      const data = new DataTransfer();
      data.setData('text/plain', `${headings.join('\n')}\n1. Main item\n\t- Nested rich detail\nSelected paragraph`);
      data.setData('text/html', headings.map((text, index) => `<h${index + 1}>${text}</h${index + 1}>`).join('')
        + '<ol><li>Main item<ul><li><strong>Nested rich detail</strong></li></ul></li></ol><p>Selected paragraph</p>');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, pastedHeadings);
    for (const [index, name] of pastedHeadings.entries()) {
      await editor.getByRole('heading', { name, level: index + 1, exact: true }).waitFor();
    }
    await editor.locator('ol ul strong').getByText('Nested rich detail', { exact: true }).waitFor();
    const sizes = await editor.locator('h1, h2, h3, h4, h5, h6').evaluateAll(nodes =>
      nodes.map(node => parseFloat(getComputedStyle(node).fontSize)));
    assert.ok(sizes.every((size, index) => index === 0 || size < sizes[index - 1]), 'Each heading level has a distinct size');
    await editor.getByText('Selected paragraph', { exact: true }).evaluate(node => {
      node.scrollIntoView({ block: 'center' });
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await page.waitForFunction(() => getSelection()?.toString() === 'Selected paragraph');
    const header = await page.locator('.layout-header').boundingBox();
    const pinned = await toolbar.boundingBox();
    assert.ok(await page.evaluate(() => window.scrollY > 0));
    assert.ok(Math.abs(pinned.y - (header.y + header.height)) < 2, 'Formatting stays below the dashboard header');
    const style = page.getByRole('combobox', { name: 'Heading style' });
    const selectedScroll = await page.evaluate(() => window.scrollY);
    await style.focus();
    await style.selectOption({ label: 'Subheading 5' });
    await editor.getByRole('heading', { name: 'Selected paragraph', level: 6 }).waitFor();
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - selectedScroll) < 2,
      'Formatting selected text should not scroll back to the toolbar’s original position');
    await style.selectOption({ label: 'Main heading' });
    await editor.getByRole('heading', { name: 'Selected paragraph', level: 1 }).waitFor();
    await style.selectOption({ label: 'Paragraph' });
    await editor.locator('p').getByText('Selected paragraph', { exact: true }).waitFor();
    await waitForEditorFocus();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await editWithToolbar('Insert table');
    const table = editor.locator('table');
    await table.locator('th').first().click();
    await waitForEditorFocus();
    await page.keyboard.type('Minutes meditated');
    await editWithToolbar('Add row');
    assert.equal(await table.locator('tr').count(), 4);
    for (let column = 0; column < 3; column++) {
      await editWithToolbar('Add column');
    }
    assert.equal(await table.locator('tr').first().locator('th').count(), 5);
    assert.ok(await table.locator('..').evaluate(wrapper => wrapper.scrollWidth > wrapper.clientWidth),
      'A wide table should scroll inside the editor at 320px');
    await table.locator('td').last().click();
    await editWithToolbar('Delete row');
    await table.locator('td').last().click();
    await editWithToolbar('Delete column');
    assert.equal(await table.locator('tr').count(), 3);
    const text = editor.locator('strong').getByText('Quiet walk', { exact: true });
    const defaultInk = await text.evaluate(element => getComputedStyle(element).color);
    const defaultPaper = await editor.evaluate(element => getComputedStyle(element).backgroundColor);
    await text.click({ position: { x: 1, y: 5 } });
    for (const _ of 'Quiet walk') await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await page.evaluate(() => getSelection().toString()), 'Quiet walk');
    const colors = toolbar.getByText('Colors', { exact: true });
    await colors.click();
    const textColor = toolbar.getByRole('combobox', { name: 'Text color', exact: true });
    const palette = await textColor.locator('optgroup').evaluateAll(groups => groups.map(group => [group.label, group.children.length]));
    assert.deepEqual(palette, [['Warm', 10], ['Cool', 10], ['Neutral', 4]]);
    await textColor.selectOption({ label: 'Navy' });
    await waitForEditorFocus();
    const ink = editor.locator('[data-journal-ink="navy"]');
    assert.equal(await ink.textContent(), 'Quiet walk');
    assert.notEqual(await ink.evaluate(element => getComputedStyle(element).color), defaultInk);
    await colors.click();
    await page.getByRole('combobox', { name: 'Text highlight', exact: true }).selectOption({ label: 'Peach' });
    await waitForEditorFocus();
    assert.equal(await editor.locator('mark[data-journal-highlight="peach"]').first().textContent({ timeout: 3000 }), 'Quiet walk');
    const fontFamily = toolbar.getByRole('combobox', { name: 'Font family' });
    await fontFamily.selectOption({ label: 'Times New Roman' });
    await editor.locator('[data-journal-font="times"]').getByText('Quiet walk', { exact: true }).waitFor();
    await fontFamily.selectOption({ label: 'Default font' });
    assert.equal(await editor.locator('[data-journal-font]').count(), 0);
    await fontFamily.selectOption({ label: 'Georgia' });
    assert.match(await editor.locator('[data-journal-font="georgia"]').evaluate(node => getComputedStyle(node).fontFamily), /Georgia/);
    await colors.click();
    await page.getByRole('combobox', { name: 'Page background', exact: true }).selectOption({ label: 'Mint' });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.journal-body').getAttribute('data-journal-paper'), 'mint');
    const paper = await editor.evaluate(element => getComputedStyle(element).backgroundColor);
    assert.notEqual(paper, defaultPaper);
    assert.notEqual(await editor.locator('mark').evaluate(element => getComputedStyle(element).backgroundColor), paper);
    const themed = await editor.evaluate(element => {
      const body = element.closest('.journal-body');
      const palette = scheme => {
        body.style.colorScheme = scheme;
        return [
          getComputedStyle(element.querySelector('[data-journal-ink]')).color,
          getComputedStyle(element.querySelector('mark')).backgroundColor,
          getComputedStyle(element).backgroundColor,
        ];
      };
      try { return [palette('light'), palette('dark')]; }
      finally { body.style.removeProperty('color-scheme'); }
    });
    assert.ok(themed[0].every((value, index) => value !== themed[1][index]), 'Ink, highlight, and paper adapt to the theme');
    const strikeTarget = editor.getByRole('heading', { name: 'Imported main', exact: true });
    await strikeTarget.click();
    await strikeTarget.evaluate(node => {
      window.getSelection().setBaseAndExtent(node.firstChild, 0, node.firstChild, 'Imported'.length);
    });
    await page.waitForFunction(() => getSelection()?.toString() === 'Imported');
    const strike = page.getByRole('button', { name: 'Strikethrough' });
    await editWithToolbar('Strikethrough');
    assert.equal(await strikeTarget.locator('s').textContent(), 'Imported');
    assert.equal(await strike.getAttribute('aria-pressed'), 'true');
    await editWithToolbar('Strikethrough');
    assert.equal(await strikeTarget.locator('s').count(), 0);
    await editWithToolbar('Align center');
    assert.equal(await strikeTarget.evaluate(node => getComputedStyle(node).textAlign), 'center');
    assert.equal(await page.getByRole('button', { name: 'Align center' }).getAttribute('aria-pressed'), 'true');
    outage = true;
    const failedBefore = failedSaves;
    await editWithToolbar('Strikethrough');
    const saveStatus = page.locator('.journal-save-status');
    await saveStatus.getByRole('status').getByText('Not saved', { exact: true }).waitFor();
    await saveStatus.getByRole('button', { name: 'About saving' }).waitFor();
    assert.equal(await page.getByRole('alert').getByText(/Could not save your entry/).count(), 0, 'Network failures retry quietly');
    for (let waited = 0; failedSaves < failedBefore + 2; waited += 250) {
      // The first retry waits 5 s, then re-uploads this large entry in parts before its PUT.
      assert.ok(waited < 20000, `Autosave retries a network failure without typing (${failedSaves - failedBefore} failed saves)`);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.match(await editor.innerText(), /Quiet walk/);
    await page.getByRole('button', { name: 'Back to entries' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing' }).click();
    outage = false;
    await saveStatus.getByRole('button', { name: 'Retry saving now' }).click();
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }

    const listed = await request(auth, '/entries/search', 'POST', { q: 'quiet walk', kind: 'reflection' });
    assert.equal(listed.headers.get('cache-control'), 'no-store');
    const { entries: [summary] } = await listed.json();
    assert.equal(summary.title, 'Evening reset');
    assert.equal(summary.content, undefined);
    assert.deepEqual((await (await request(other, '/entries/search', 'POST', { q: 'quiet walk' })).json()).entries, []);
    assert.equal((await request(other, `/entries/${summary.id}`)).status, 404);
    const endpoint = `/entries/${summary.id}`;
    const saved = await (await request(auth, endpoint)).json();
    assert.equal(saved.content.content[0].content[0].marks[0].type, 'bold');
    assert.deepEqual(saved.content.content[0].content[0].marks.slice(1), [
      { type: 'ink', attrs: { color: 'navy' } }, { type: 'highlight', attrs: { color: 'peach' } },
      { type: 'fontFamily', attrs: { font: 'georgia' } },
    ]);
    assert.equal(saved.content.attrs.paper, 'mint');
    assert.equal(saved.content.content[1].type, 'orderedList');
    assert.deepEqual(saved.content.content.filter(node => node.type === 'heading').map(node => node.attrs.level), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(saved.content.content.find(node => node.type === 'heading').attrs, { level: 1, textAlign: 'center' });
    assert.doesNotMatch(JSON.stringify(saved.content), /textAlign":null/, 'Left alignment is the default and is not stored');
    assert.deepEqual(saved.content.content.find(node => node.type === 'heading').content, [
      { type: 'text', text: 'Imported', marks: [{ type: 'strike' }] }, { type: 'text', text: ' main' },
    ]);
    assert.match(JSON.stringify(saved.content), /₵10/);
    const savedTable = saved.content.content.find(node => node.type === 'table');
    assert.equal(savedTable.content.length, 3);
    assert.equal(savedTable.content[0].content.length, 4);
    assert.match(JSON.stringify(savedTable), /Minutes meditated/);
    const related = { ...saved.content, attrs: { paper: 'green', related: 'health' } };
    const relatedEntry = `/entries/${randomUUID()}`;
    const withRelated = await request(auth, relatedEntry, 'PUT', { ...saved, title: 'Linked module fixture', folder_id: null,
      revision: 0, content: related });
    assert.equal(withRelated.status, 201);
    assert.deepEqual((await (await request(auth, relatedEntry)).json()).content.attrs, related.attrs);
    assert.equal((await request(auth, relatedEntry, 'PUT', { ...saved, folder_id: null, revision: 1,
      content: { ...related, attrs: { related: 'https://example.test/' } } })).status, 400);
    assert.equal((await request(other, `/entries/${randomUUID()}`, 'PUT', { ...saved, revision: 0 })).status, 409);
    const invalidPaper = { ...saved.content, attrs: { paper: '#fff' } };
    assert.equal((await request(auth, endpoint, 'PUT', { ...saved, content: invalidPaper })).status, 400);
    const invalidMark = structuredClone(saved.content);
    invalidMark.content[0].content[0].marks[1].attrs.color = '#fff';
    assert.equal((await request(auth, endpoint, 'PUT', { ...saved, content: invalidMark })).status, 400);
    invalidMark.content[0].content[0].marks[1].attrs.color = 'navy';
    invalidMark.content[0].content[0].marks.at(-1).attrs.font = 'unknown';
    assert.equal((await request(auth, endpoint, 'PUT', { ...saved, content: invalidMark })).status, 400);
    const invalidAlign = structuredClone(saved.content);
    invalidAlign.content.find(node => node.type === 'heading').attrs.textAlign = 'justify';
    assert.equal((await request(auth, endpoint, 'PUT', { ...saved, content: invalidAlign })).status, 400);
    const rightAligned = { type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: 'right' }, content: [{ type: 'text', text: 'Signed' }] }] };
    assert.equal((await request(auth, `/entries/${randomUUID()}`, 'PUT', { ...saved, title: 'Aligned fixture', folder_id: null,
      revision: 0, content: rightAligned })).status, 201);
    assert.equal((await request(auth, `/entries/${randomUUID()}`, 'PUT', { ...saved, title: 'Aligned fixture', folder_id: null,
      revision: 0, content: { type: 'doc', content: [{ type: 'paragraph', attrs: { textAlign: null } }] } })).status, 400);

    const remote = { ...saved, title: 'Edited on another device', content: structuredClone(saved.content) };
    remote.content.content[0].content[0].marks.find(mark => mark.type === 'ink').attrs.color = 'red';
    const updated = await request(auth, endpoint, 'PUT', remote);
    assert.equal(updated.status, 200);
    assert.equal((await request(auth, endpoint, 'PUT', remote)).status, 200, 'A lost response must not duplicate a write');
    assert.equal((await request(auth, endpoint, 'PUT', { ...remote, content: {
      type: 'doc', content: [{ type: 'image', attrs: { src: 'https://example.test/image' } }],
    } })).status, 400);
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Unsaved local draft');
    await page.getByRole('alert').getByText(/This entry changed/).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(), 'Unsaved local draft');
    await page.setViewportSize({ width: 320, height: 844 });
    await page.getByRole('button', { name: 'Compare versions' }).click();
    const versions = page.getByRole('dialog', { name: 'Compare Journal versions' });
    const localVersion = versions.getByRole('region', { name: 'Your unsaved draft' });
    const savedVersion = versions.getByRole('region', { name: 'Latest saved version' });
    await localVersion.getByText('Unsaved local draft', { exact: true }).waitFor();
    await savedVersion.getByText(remote.title, { exact: true }).waitFor();
    await versions.getByText('Differences: Title, Formatted content.').waitFor();
    for (const version of [localVersion, savedVersion]) await version.getByText('Folder: Personal reflections').waitFor();
    await localVersion.locator('[data-journal-ink="navy"]').waitFor();
    await savedVersion.locator('[data-journal-ink="red"]').waitFor();
    const mobileBox = await savedVersion.boundingBox();
    assert.ok(mobileBox.x >= 0 && mobileBox.width + mobileBox.x <= 320);
    assert.ok(mobileBox.y > (await localVersion.boundingBox()).y, 'Versions stack on phones');
    await page.setViewportSize({ width: 1280, height: 844 });
    const [draftBox, savedBox] = await Promise.all([localVersion.boundingBox(), savedVersion.boundingBox()]);
    assert.ok(savedBox.x > draftBox.x && savedBox.y === draftBox.y, 'Versions sit side by side on desktop');
    await page.setViewportSize({ width: 320, height: 844 });
    await versions.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(), 'Unsaved local draft');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy draft text' }).click();
    await page.getByText('Draft text copied.').waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^Unsaved local draft/);
    assert.match(copied, /Quiet walk/);
    assert.equal((await (await request(auth, endpoint)).json()).title, remote.title);
    await page.getByRole('button', { name: 'Reload latest entry' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Continue' }).click();
    await waitForTitle('Edited on another device');
    assert.match(await editor.innerText(), /Quiet walk/);
    assert.equal(await table.locator('tr').count(), 3);
    await editor.locator('[data-journal-ink="red"]').waitFor();
    await editor.locator('[data-journal-font="georgia"]').getByText('Quiet walk', { exact: true }).waitFor();
    await editor.locator('[data-journal-highlight="peach"]').waitFor();
    assert.equal(await strikeTarget.locator('s').textContent(), 'Imported');
    assert.equal(await page.locator('.journal-body').getAttribute('data-journal-paper'), 'mint');

    const folderPath = `/folders/${summary.folder_id}`;
    assert.equal((await request(auth, folderPath, 'DELETE')).status, 409, 'A nonempty folder must not delete active entries');
    const editorOptions = page.getByLabel('Entry options', { exact: true });
    const move = async (menu, target) => {
      await menu.click();
      await page.getByRole('button', { name: 'Move to folder', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Move entry', exact: true });
      await dialog.getByRole('combobox', { name: 'Move to', exact: true }).selectOption(target);
      await dialog.getByRole('button', { name: 'Move entry', exact: true }).click();
    };
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'PUT' && response.ok()),
      move(editorOptions, ''),
    ]);
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    const unfiled = await (await request(auth, endpoint)).json();
    assert.equal(unfiled.folder_id, null);
    assert.equal((await request(other, `${endpoint}/folder`, 'PATCH', { revision: unfiled.revision, folder_id: null })).status, 409);
    assert.equal((await request(auth, `${endpoint}/folder`, 'PATCH', { revision: unfiled.revision - 1, folder_id: null })).status, 409);
    await page.getByRole('button', { name: 'Back to entries' }).click();
    await backToFolders.click();
    await title('Journal').waitFor();
    const cardOptions = page.getByLabel('Options for entry Edited on another device', { exact: true });
    await move(cardOptions, summary.folder_id);
    await page.getByText('Entry moved.', { exact: true }).waitFor();
    const moved = await (await request(auth, endpoint)).json();
    assert.equal(moved.folder_id, summary.folder_id);
    assert.deepEqual(moved.content, unfiled.content);
    await cardOptions.waitFor();
    await page.getByRole('button', { name: 'Next folders', exact: true }).click();
    await folders.getByRole('link', { name: 'Unfiled', exact: true }).click();
    await title('Unfiled').waitFor();
    await cardOptions.waitFor({ state: 'hidden' });
    await backToFolders.click();
    await page.getByRole('button', { name: 'Previous folders', exact: true }).click();
    await folders.getByRole('link', { name: 'Personal reflections', exact: true }).click();
    await cardOptions.click();
    await page.getByRole('button', { name: 'Edit entry', exact: true }).click();
    await waitForTitle('Edited on another device');
    await editorOptions.click();
    await page.getByRole('button', { name: 'Send to trash' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Send to trash' }).click();
    await page.getByText('Entry moved to Trash.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Undo move to Trash' }).click();
    await page.getByText('Entry restored.', { exact: true }).waitFor();
    const undone = await (await request(auth, endpoint)).json();
    assert.equal(undone.trashed_at, null);
    assert.equal(undone.folder_id, summary.folder_id);
    assert.equal((await request(auth, `${endpoint}/trash`, 'PATCH', { revision: undone.revision, trashed: true })).status, 200);
    assert.equal((await request(auth, folderPath, 'DELETE')).status, 204);
    await openTrash();
    const trashedTitle = 'Edited on another device';
    const viewTrashed = page.getByRole('button', { name: `View ${trashedTitle}`, exact: true });
    const trashRow = page.getByRole('listitem').filter({ has: viewTrashed });
    const trashKind = page.getByRole('combobox', { name: 'Entry type' });
    await trashRow.getByText(/Restores to Unfiled/).waitFor();
    assert.ok(await trashRow.locator('time[datetime]').count());
    await trashKind.selectOption('note');
    await page.getByText('No matching entries in Trash.', { exact: true }).waitFor();
    await trashKind.selectOption('reflection');
    await trashSearch.fill('Quiet walk');
    await trashSearch.press('Enter');
    await viewTrashed.click();
    await waitForTitle(trashedTitle);
    assert.equal(await page.getByRole('textbox', { name: 'Entry body' }).getAttribute('contenteditable'), 'false',
      'Trashed entry is read-only');
    await page.getByRole('button', { name: 'Back to entries' }).click();
    await viewTrashed.and(page.locator(':focus')).waitFor();
    assert.equal(await trashSearch.inputValue(), 'Quiet walk');
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await page.getByLabel(`Options for deleted entry ${trashedTitle}`, { exact: true }).click();
    await page.getByRole('button', { name: `Restore ${trashedTitle}`, exact: true }).click();
    await page.getByText('Entry restored.', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Deleted entries' }).and(page.locator(':focus')).waitFor();
    const restored = await (await request(auth, endpoint)).json();
    assert.equal(restored.folder_id, null);
    assert.equal(restored.trashed_at, null);
    await backToFolders.click();
    await title('Journal').waitFor();
    const filters = page.locator('.journal-search summary');
    await filters.click();
    await page.getByRole('button', { name: 'Reflection', exact: true }).click();
    assert.equal(await filters.textContent(), 'Filters (1)');
    await search.fill('Quiet walk');
    await search.press('Enter');
    const result = page.getByRole('button', { name: /^Edited on another device/ });
    await result.click();
    await waitForTitle('Edited on another device');
    await page.getByRole('button', { name: 'Back to folders' }).click();
    await result.and(page.locator(':focus')).waitFor();
    assert.equal(await filters.textContent(), 'Filters (1)');
    assert.equal(await search.inputValue(), 'Quiet walk');
    assert.equal((await request(auth, `${endpoint}?revision=${restored.revision}`, 'DELETE')).status, 409);
    assert.equal((await request(auth, `${endpoint}/trash`, 'PATCH', { revision: restored.revision, trashed: true })).status, 200);
    await openTrash();
    const trashOptions = page.getByLabel(`Options for deleted entry ${trashedTitle}`, { exact: true });
    const deleteForever = page.getByRole('button', { name: `Delete forever: ${trashedTitle}`, exact: true });
    await trashOptions.click();
    await deleteForever.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await trashOptions.and(page.locator(':focus')).waitFor();
    await trashOptions.click();
    await deleteForever.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await page.getByText('Entry permanently deleted.', { exact: true }).waitFor();
    assert.equal((await request(auth, endpoint)).status, 404);
    const profile = '/profiles';
    const savedStatement = await workspaceRequest(auth, profile, 'PUT', {
      identity_statement: 'Example identity statement', identity_statement_notes: 'First line\nSecond line',
    });
    assert.equal(savedStatement.status, 200);
    assert.equal((await (await workspaceRequest(auth, profile)).json()).identityStatementNotes, 'First line\nSecond line');
    assert.notEqual((await (await workspaceRequest(other, profile)).json()).identityStatementNotes, 'First line\nSecond line');
    const updatedStatement = await workspaceRequest(auth, profile, 'PUT', { identity_statement: 'Edited main statement' });
    assert.equal((await updatedStatement.json()).identityStatementNotes, 'First line\nSecond line');
    const deletedStatement = await workspaceRequest(auth, profile, 'PUT', { identity_statement: '' });
    assert.equal((await deletedStatement.json()).identityStatementNotes, null);
    const reviewUrl = (period, date) => `${frontend}/dashboard/planner?view=review&period=${period}&date=${date}`;
    const reviewBody = page.getByRole('textbox', { name: 'Entry body' });
    const savedReviews = [];
    const reviewFolderName = 'Reflection & Review';
    const foldersFor = async session => (await (await request(session, '/folders')).json())
      .filter(folder => folder.name === reviewFolderName);
    assert.deepEqual(await foldersFor(auth), []);
    let reviewFolderId;
    for (const [period, date, heading] of [
      ['daily', '2026-01-15', 'Daily reflection'],
      ['weekly', '2026-01-15', 'Core reflection'],
      ['monthly', '2026-01-15', 'Decision review'],
      ['quarterly', '2026-02-15', 'Pillar-by-pillar audit'],
      ['yearly', '2026-02-15', 'Habit & systems review'],
      ['monthly', '2026-02-15', 'Decision review'],
    ]) {
      await page.goto(reviewUrl(period, date));
      const guideButton = page.getByRole('button', { name: `How to do the ${period} review` });
      await guideButton.click();
      const guide = page.getByRole('dialog', { name: /guide$/ });
      await guide.getByText('What to write', { exact: true }).waitFor();
      await guide.getByText(heading === 'Pillar-by-pillar audit' ? 'Quarterly data snapshot' : heading, { exact: true }).waitFor();
      if (period === 'monthly') await guide.getByText(/A 3 is a solid baseline/).waitFor();
      await page.keyboard.press('Escape');
      await guide.waitFor({ state: 'hidden' });
      await guideButton.and(page.locator(':focus')).waitFor();
      await page.getByRole('button', { name: 'Open review write-up' }).click();
      await reviewBody.locator('h2').filter({ hasText: heading }).waitFor();
      await page.getByText(`Folder: ${reviewFolderName}`, { exact: true }).waitFor();
      if (!reviewFolderId) assert.deepEqual(await foldersFor(auth), []);
      assert.equal(await reviewBody.getByText(/A 3 is a solid baseline|Record evidence from work|In 1–3 lines/).count(), 0);
      const marked = period === 'daily' || period === 'weekly';
      if (period !== 'yearly') {
        assert.deepEqual(await reviewBody.getByRole('columnheader').allTextContents(),
          ['Life area', marked ? 'Mark' : 'Score (1–5)']);
        assert.equal(await reviewBody.getByRole('combobox').count(), 8);
      } else assert.equal(await reviewBody.getByRole('table').count(), 0);
      if (period === 'daily') {
        const prompt = reviewBody.getByRole('button', { name: 'Writing prompt: Daily reflection' });
        await prompt.press('Enter');
        await page.getByRole('dialog', { name: 'Daily reflection' }).getByText(/In 1–3 lines/).waitFor();
        await page.keyboard.press('Escape');
        await prompt.and(page.locator(':focus')).waitFor();
      }
      const completedOn = period === 'daily' ? '2026-01-16' : date;
      const done = reviewBody.getByLabel('Done on date:', { exact: true });
      await done.fill(completedOn);
      const link = page.getByRole('link', { name: 'Open this write-up in Journal' });
      await link.waitFor();
      if (period === 'daily') {
        const mark = reviewBody.getByRole('combobox', { name: 'Spiritual Life mark' });
        assert.deepEqual(await mark.locator('option').evaluateAll(options => options.map(option => option.value)), ['', '⚠️', '✔️', '❌']);
        await mark.selectOption('✔️');
        await page.getByText('Saved', { exact: true }).waitFor();
      }
      if (period === 'monthly') {
        const score = reviewBody.getByRole('combobox', { name: 'Spiritual Life score' });
        assert.deepEqual(await score.locator('option').evaluateAll(options => options.map(option => option.value)), ['', '1', '2', '3', '4', '5']);
        await score.focus();
        await score.selectOption('4');
        await score.and(page.locator(':focus')).waitFor();
        await page.getByText('Saved', { exact: true }).waitFor();
      }
      const id = new URL(await link.getAttribute('href'), frontend).searchParams.get('entry');
      const stored = await (await request(auth, `/entries/${id}`)).json();
      reviewFolderId ??= stored.folder_id;
      assert.ok(reviewFolderId);
      assert.equal(stored.folder_id, reviewFolderId);
      assert.match(JSON.stringify(stored.content), new RegExp(`Done on date: ${completedOn}`));
      if (period === 'daily') assert.match(JSON.stringify(stored.content), /✔️/u);
      assert.equal(stored.revision, period === 'monthly' || period === 'daily' ? 2 : 1);
      savedReviews.push({ period, date, id, title: stored.title });
    }
    assert.equal(new Set(savedReviews.map(row => row.id)).size, 6);
    assert.deepEqual(await foldersFor(auth), [{ id: reviewFolderId, name: reviewFolderName, parent_id: null }]);
    const filed = await request(auth, '/entries/search', 'POST', { view: reviewFolderId });
    assert.deepEqual(new Set((await filed.json()).entries.map(row => row.id)), new Set(savedReviews.map(row => row.id)));
    for (const period of new Set(savedReviews.map(row => row.period))) {
      const history = await request(auth, `/review-history?period=${period}`);
      assert.equal(history.status, 200);
      assert.deepEqual((await history.json()).rows.map(row => row.id),
        savedReviews.filter(row => row.period === period).reverse().map(row => row.id));
    }
    assert.deepEqual((await (await request(other, '/review-history?period=monthly')).json()).rows, []);
    assert.deepEqual(await foldersFor(other), []);
    assert.equal((await request(auth, '/review-history?period=unsupported')).status, 400);
    const january = savedReviews.find(row => row.period === 'monthly');
    await page.reload();
    await page.getByText('Review records for this cadence').click();
    await page.getByRole('link', { name: january.title }).click();
    await reviewBody.getByLabel('Done on date:', { exact: true }).waitFor();
    assert.equal(await reviewBody.getByLabel('Done on date:', { exact: true }).inputValue(), '2026-01-15');
    assert.equal(await reviewBody.getByRole('combobox', { name: 'Spiritual Life score' }).inputValue(), '4');
    const tableWidth = await reviewBody.locator('.tableWrapper').evaluate(el => [el.clientWidth, el.scrollWidth]);
    assert.ok(tableWidth[0] <= 320);
    await page.getByRole('link', { name: 'Open this write-up in Journal' }).click();
    await reviewBody.getByLabel('Done on date:', { exact: true }).waitFor();
    assert.equal(await reviewBody.getByLabel('Done on date:', { exact: true }).inputValue(), '2026-01-15');
    await page.getByRole('button', { name: 'How to do the monthly review' }).click();
    const monthlyGuide = page.getByRole('dialog', { name: 'Monthly Life Performance Review guide' });
    await monthlyGuide.getByText(/A 3 is a solid baseline/).waitFor();
    await monthlyGuide.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('January review updated in Journal');
    await page.getByText('Saved', { exact: true }).waitFor();
    await page.goBack();
    await page.getByRole('textbox', { name: 'Title', exact: true }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(), 'January review updated in Journal');
    const reviewEndpoint = `/entries/${january.id}`;
    const legacy = await (await request(auth, reviewEndpoint)).json();
    const legacyTable = legacy.content.content.find(node => node.type === 'table');
    legacyTable.content.forEach((row, index) => row.content.push({
      type: index === 0 ? 'tableHeader' : 'tableCell', content: [{
        type: 'paragraph', ...(index < 2 && { content: [{
          type: 'text', text: index === 0 ? 'Evidence / notes' : 'Existing formatted note',
          ...(index === 1 && { marks: [{ type: 'bold' }] }),
        }] }),
      }],
    }));
    const injected = await request(auth, reviewEndpoint, 'PUT', legacy);
    assert.equal(injected.status, 200);
    const legacyRevision = (await injected.json()).revision;
    await page.reload();
    const oldNotes = reviewBody.getByRole('heading', { name: 'Earlier scorecard notes', exact: true });
    await oldNotes.waitFor();
    await reviewBody.locator('strong').getByText('Existing formatted note', { exact: true }).waitFor();
    assert.deepEqual(await reviewBody.getByRole('table').first().getByRole('columnheader').allTextContents(),
      ['Life area', 'Score (1–5)']);
    assert.equal((await (await request(auth, reviewEndpoint)).json()).revision, legacyRevision);
    await reviewBody.getByRole('combobox', { name: 'Spiritual Life score' }).selectOption('5');
    await page.getByText('Saved', { exact: true }).waitFor();
    const beforeMove = await (await request(auth, reviewEndpoint)).json();
    assert.equal(beforeMove.revision, legacyRevision + 1);
    assert.match(JSON.stringify(beforeMove.content), /Earlier scorecard notes.*Existing formatted note/);
    const movedReview = await request(auth, `${reviewEndpoint}/folder`, 'PATCH', { revision: beforeMove.revision, folder_id: null });
    assert.equal(movedReview.status, 200);
    const { revision } = await movedReview.json();
    const edited = await request(auth, reviewEndpoint, 'PUT', { ...beforeMove, revision, folder_id: null, title: 'Moved review' });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).folder_id, null);
    const dailyEndpoint = `/entries/${savedReviews[0].id}`;
    const original = await (await request(auth, dailyEndpoint)).json();
    const peerReviewFolder = await (await request(other, '/folders', 'POST', { name: reviewFolderName })).json();
    const { content: originalContent, ...reviewMetadata } = original;
    const reviewContent = { ...originalContent, content: [...originalContent.content,
      ...Array.from({ length: 2600 }, () => ({ type: 'paragraph', content: [
        { type: 'text', text: 'These formatted review notes remain in the same document.', marks: [{ type: 'bold' }] },
      ] }))] };
    const reviewUpload = randomUUID();
    const reviewJson = JSON.stringify(reviewContent);
    const reviewParts = Math.ceil(reviewJson.length / 24000);
    for (let index = 0; index < reviewParts; index++) {
      assert.equal((await workspaceRequest(other, `/writing-uploads/${reviewUpload}/${index}`, 'PUT', {
        data: reviewJson.slice(index * 24000, (index + 1) * 24000),
      })).status, 204);
    }
    const creation = { ...reviewMetadata, revision: 0, folder_id: null, writing_upload: { id: reviewUpload, parts: reviewParts } };
    const saves = await Promise.all([1, 2].map(() => request(other, dailyEndpoint, 'PUT', creation)));
    assert.deepEqual(saves.map(saved => saved.status).sort(), [200, 201]);
    for (const saved of saves) assert.equal((await saved.json()).folder_id, peerReviewFolder.id);
    assert.deepEqual((await (await request(other, dailyEndpoint)).json()).content, reviewContent);
    assert.notEqual(peerReviewFolder.id, reviewFolderId);
    assert.deepEqual(await foldersFor(other), [peerReviewFolder]);

    await page.goto(`${frontend}/dashboard/journal`);
    await page.getByRole('button', { name: /^Blank file/ }).click();
    const writingPages = page.getByRole('navigation', { name: 'Writing pages' });
    const firstPage = 'word '.repeat(500);
    await editor.fill(firstPage);
    await writingPages.getByText('Page 1 of 1', { exact: true }).waitFor();
    await page.keyboard.insertText('next');
    await writingPages.getByText('Page 2 of 2', { exact: true }).waitFor();
    const footerRail = page.locator('.writing-page-footer-rail');
    assert.equal(await footerRail.textContent(), 'Page 1');
    const [bodyBox, footerBox] = await Promise.all([editor.boundingBox(), footerRail.boundingBox()]);
    assert.ok(bodyBox.x + bodyBox.width <= footerBox.x + 1, 'A single long paragraph keeps the number outside its text');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await writingPages.getByText('Page 1 of 1', { exact: true }).waitFor();
    const longBody = 'This paragraph captures a longer Journal reflection. '.repeat(3600).trim();
    const longSave = page.waitForResponse(response => response.request().method() === 'PUT' &&
      /\/api\/journal\/entries\/[\da-f-]+$/.test(response.url()) && response.request().postDataJSON()?.writing_upload);
    await editor.fill(longBody);
    const longResponse = await longSave;
    assert.equal(longResponse.status(), 201);
    const { id: longId } = await longResponse.json();
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    await page.goto(`${frontend}/dashboard/journal?entry=${longId}`);
    await editor.getByText(/^This paragraph captures a longer Journal reflection/).waitFor();
    assert.equal(await editor.textContent(), longBody);
    await writingPages.getByText('Page 1 of 51', { exact: true }).waitFor();
    await writingPages.getByRole('textbox', { name: 'Page number' }).fill('51');
    await writingPages.getByRole('button', { name: 'Go to page' }).click();
    await writingPages.getByText('Page 51 of 51', { exact: true }).waitFor();
    assert.ok(await editor.evaluate(element => element.contains(window.getSelection().focusNode)));

    await page.goto(`${frontend}/dashboard/journal`);
    await page.getByRole('button', { name: /^Blank file/ }).click();
    await editor.fill('Writing tools fixture');
    await editor.evaluate(node => getSelection().selectAllChildren(node.querySelector('p')));
    await page.waitForFunction(() => getSelection()?.toString() === 'Writing tools fixture');
    await toolbar.getByRole('combobox', { name: 'Font size' }).selectOption('18');
    await editor.locator('[data-writing-points="18"]').waitFor();
    await toolbar.getByRole('button', { name: 'Link', exact: true }).click();
    const linkDialog = page.getByRole('dialog', { name: 'Insert a link' });
    assert.equal(await linkDialog.getByLabel('Text to display').inputValue(), 'Writing tools fixture');
    await linkDialog.getByLabel('Web address').fill('https://example.com/notes');
    await linkDialog.getByRole('button', { name: 'Insert link' }).click();
    const insertedLink = editor.getByRole('link', { name: 'Writing tools fixture' });
    assert.equal(await insertedLink.getAttribute('href'), 'https://example.com/notes');
    await toolbar.getByRole('button', { name: 'Draw', exact: true }).click();
    const sketch = page.getByRole('dialog', { name: 'Draw a sketch' });
    const drawing = await sketch.locator('canvas').boundingBox();
    await page.mouse.click(drawing.x + drawing.width / 2, drawing.y + drawing.height / 2);
    await sketch.getByLabel('Transparent background').check();
    await sketch.getByLabel('Crop').selectOption('square');
    await sketch.getByLabel('Display size').selectOption('small');
    await sketch.getByLabel('Image description').fill('A transparent sketch');
    await sketch.getByRole('button', { name: 'Insert sketch' }).click();
    const insertedImage = editor.getByRole('img', { name: 'A transparent sketch' });
    await insertedImage.waitFor();
    await insertedLink.waitFor();
    assert.equal(await insertedImage.getAttribute('data-writing-image'), 'small');
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    const { entries: [writingToolsEntry] } = await (await request(auth, '/entries/search', 'POST', { q: 'A transparent sketch' })).json();
    await page.goto(`${frontend}/dashboard/journal?entry=${writingToolsEntry.id}`);
    await insertedLink.waitFor();
    await editor.locator('[data-writing-points="18"]').waitFor();
    const imagePixels = await insertedImage.evaluate(async image => {
      await image.decode();
      const output = document.createElement('canvas');
      output.width = image.naturalWidth;
      output.height = image.naturalHeight;
      const context = output.getContext('2d');
      context.drawImage(image, 0, 0);
      return { width: output.width, height: output.height, corner: context.getImageData(0, 0, 1, 1).data[3] };
    });
    assert.equal(imagePixels.width, imagePixels.height);
    assert.equal(imagePixels.corner, 0);
    await insertedImage.click();
    const pictureTools = page.getByRole('toolbar', { name: 'Picture tools' });
    await toolbar.getByRole('button', { name: 'Align center', exact: true }).click();
    assert.equal(await pictureTools.getByRole('button', { name: 'Align picture center' }).getAttribute('aria-pressed'), 'true');
    assert.equal(await insertedLink.locator('..').evaluate(node => getComputedStyle(node).textAlign), 'start',
      'Aligning a selected picture does not change the surrounding text');
    await pictureTools.getByRole('button', { name: 'Crop', exact: true }).click();
    const cropDialog = page.getByRole('dialog', { name: 'Crop picture' });
    const cropArea = cropDialog.getByRole('group', { name: /^Crop area/ });
    await cropArea.focus();
    for (let step = 0; step < 10; step++) await page.keyboard.press('Shift+ArrowUp');
    await cropDialog.getByText(`Result: ${imagePixels.width} × ${Math.round(imagePixels.height * .8)} px`).waitFor();
    await cropDialog.getByRole('button', { name: 'Apply crop' }).click();
    await page.waitForFunction(height => document.querySelector('[aria-label="Entry body"] img[data-writing-image]')?.naturalHeight === height,
      Math.round(imagePixels.height * .8));
    await insertedImage.click();
    await pictureTools.getByRole('slider', { name: 'Picture width' }).fill('100');
    assert.equal((await insertedImage.boundingBox()).width, 100, 'A cropped drawing can be made smaller than its size limit');
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    const croppedEntry = await (await request(auth, `/entries/${writingToolsEntry.id}`)).json();
    const croppedPicture = croppedEntry.content.content.find(node => node.type === 'writingImage').attrs;
    assert.deepEqual({ ...croppedPicture, src: undefined },
      { src: undefined, alt: 'A transparent sketch', size: 'small', width: 100, textAlign: 'center' });
    assert.equal((await request(auth, `/entries/${writingToolsEntry.id}`, 'PUT', { ...croppedEntry,
      content: { ...croppedEntry.content, content: croppedEntry.content.content.map(node => node.type === 'writingImage'
        ? { ...node, attrs: { ...node.attrs, width: 8 } } : node) } })).status, 400, 'Picture widths stay within 16–1200px');
    assert.equal((await request(auth, `/entries/${writingToolsEntry.id}`, 'PUT', { ...croppedEntry,
      content: { ...croppedEntry.content, content: croppedEntry.content.content.map(node => node.type === 'writingImage'
        ? { ...node, attrs: { ...node.attrs, textAlign: 'justify' } } : node) } })).status, 400);
    await page.reload();
    assert.equal(await insertedImage.evaluate(image => [image.naturalHeight, image.style.width]).then(String),
      `${Math.round(imagePixels.height * .8)},100px`);
    assert.ok(await insertedImage.evaluate(image => {
      const { marginLeft, marginRight } = getComputedStyle(image);
      return parseFloat(marginLeft) > 5 && Math.abs(parseFloat(marginLeft) - parseFloat(marginRight)) < 1;
    }), 'The saved picture is centered after reload');

    await page.goto(`${frontend}/dashboard/journal`);
    await page.getByRole('button', { name: /^Blank file/ }).click();
    await editor.fill('Checklist toolbar task');
    await toolbar.getByRole('button', { name: 'Checklist', exact: true }).click();
    const toolbarTask = editor.locator('li[data-type=taskItem]').filter({ hasText: 'Checklist toolbar task' });
    await toolbarTask.getByRole('checkbox').check();
    assert.equal(await toolbarTask.locator('p').evaluate(node => getComputedStyle(node).textDecorationLine), 'line-through');
    await page.keyboard.press('End');
    await editor.evaluate(node => {
      node.focus();
      const selection = getSelection();
      selection.selectAllChildren(node);
      selection.collapseToEnd();
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '- [x] Checklist pasted complete\n- [ ] Checklist pasted pending');
      node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    const pastedTask = editor.locator('li[data-type=taskItem]').filter({ hasText: 'Checklist pasted complete' });
    assert.equal(await pastedTask.getByRole('checkbox').isChecked(), true);
    const pendingTask = editor.locator('li[data-type=taskItem]').filter({ hasText: 'Checklist pasted pending' });
    const marker = await pastedTask.getByRole('checkbox').boundingBox();
    const pendingBox = await pendingTask.boundingBox();
    const pendingText = await pendingTask.locator('p').boundingBox();
    assert.ok(marker.width <= 14 && marker.height <= 14 && pendingBox.height <= pendingText.height + 1,
      'Journal checklist markers are compact without adding height beyond the item text');
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    const { entries: [checklistEntry] } = await (await request(auth, '/entries/search', 'POST', { q: 'Checklist pasted complete' })).json();
    await page.goto(`${frontend}/dashboard/journal?entry=${checklistEntry.id}`);
    await pastedTask.getByRole('checkbox').waitFor();
    assert.equal(await pastedTask.getByRole('checkbox').isChecked(), true);
    assert.equal(await pendingTask.getByRole('checkbox').isChecked(), false);

    console.log('Planner write-ups verified: separate persisted records for all five cadences, history, scores, and edits shared with Journal.');
    console.log('Journal verified: responsive editor, formatting, long-entry autosave, retry, account isolation, conflicts, search, moves, Trash, and deletion.');
  } finally { await browser.close(); }
}
