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
  assert.equal((await fetch(`${backend}/api/journal/folders`)).status, 401);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 844 }, hasTouch: true });
    page.setDefaultTimeout(7500);
    await page.addInitScript(({ user, token }) => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, user, token, lastActivityAt: Date.now() }, version: 0,
    })), auth);
    await page.goto(`${frontend}/dashboard`);
    await page.getByRole('button', { name: /Sections/ }).click();
    await page.getByRole('link', { name: 'Journal', exact: true }).click();
    await page.getByRole('heading', { name: 'Journal', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Browse folders' }).click();
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByRole('textbox', { name: 'Folder name' }).fill('Personal journal');
    await page.getByRole('button', { name: 'Save folder' }).click();
    await page.getByRole('heading', { name: 'Personal journal', exact: true }).waitFor();
    await page.getByRole('button', { name: 'New entry' }).click();
    let interrupted = false;
    await page.route('**/api/journal/entries/*', async route => {
      if (route.request().method() === 'PUT' && !interrupted) {
        interrupted = true;
        return route.fulfill({ status: 503, json: { error: 'Temporary test outage' } });
      }
      return route.continue();
    });
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Evening reset');
    await page.getByRole('textbox', { name: 'Subtitle', exact: true }).fill('What helped me slow down');
    await page.getByRole('combobox', { name: 'Entry type' }).selectOption('reflection');
    const editor = page.getByRole('textbox', { name: 'Entry body' });
    const waitForEditorFocus = () => editor.and(page.locator(':focus')).waitFor();
    const editWithToolbar = async name => {
      await page.getByRole('button', { name, exact: true }).click();
      await waitForEditorFocus();
    };
    await editor.click();
    await editWithToolbar('Bold');
    await page.keyboard.type('Quiet walk');
    await editor.locator('strong').getByText('Quiet walk', { exact: true }).waitFor();
    await editWithToolbar('Bold');
    await page.keyboard.press('Enter');
    await editWithToolbar('Numbering');
    await page.keyboard.type('Saved ');
    await page.getByRole('combobox', { name: 'Insert symbol' }).selectOption('₵');
    await waitForEditorFocus();
    await page.keyboard.type('10');
    await editor.locator('ol').getByText('Saved ₵10', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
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
    await page.getByRole('alert').getByText(/Could not save your entry/).waitFor();
    assert.match(await editor.innerText(), /Quiet walk/);
    await page.getByRole('button', { name: 'Back to entries' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing' }).click();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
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
    assert.equal(saved.content.content[1].type, 'orderedList');
    assert.match(JSON.stringify(saved.content), /₵10/);
    const savedTable = saved.content.content.find(node => node.type === 'table');
    assert.equal(savedTable.content.length, 3);
    assert.equal(savedTable.content[0].content.length, 4);
    assert.match(JSON.stringify(savedTable), /Minutes meditated/);
    assert.equal((await request(other, `/entries/${randomUUID()}`, 'PUT', { ...saved, revision: 0 })).status, 409);

    const remote = { ...saved, title: 'Edited on another device' };
    const updated = await request(auth, endpoint, 'PUT', remote);
    assert.equal(updated.status, 200);
    assert.equal((await request(auth, endpoint, 'PUT', remote)).status, 200, 'A lost response must not duplicate a write');
    assert.equal((await request(auth, endpoint, 'PUT', { ...remote, content: {
      type: 'doc', content: [{ type: 'image', attrs: { src: 'https://example.test/image' } }],
    } })).status, 400);
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Unsaved local draft');
    await page.getByRole('alert').getByText(/This entry changed/).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Title', exact: true }).inputValue(), 'Unsaved local draft');
    await page.getByRole('button', { name: 'Reload latest entry' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'Edited on another device', exact: true }).waitFor();
    assert.match(await editor.innerText(), /Quiet walk/);
    assert.equal(await table.locator('tr').count(), 3);

    const folderPath = `/folders/${summary.folder_id}`;
    assert.equal((await request(auth, folderPath, 'DELETE')).status, 409, 'A nonempty folder must not delete active entries');
    await page.getByRole('combobox', { name: 'Move to' }).selectOption('');
    await page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'PUT' && response.ok());
    await page.getByRole('status').getByText('Saved', { exact: true }).waitFor();
    assert.equal((await (await request(auth, endpoint)).json()).folder_id, null);
    await page.getByRole('combobox', { name: 'Move to' }).selectOption(summary.folder_id);
    await page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'PUT' && response.ok());
    await page.getByRole('button', { name: 'Send to Trash' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Send to Trash' }).click();
    await page.getByText('Entry moved to Trash.', { exact: true }).waitFor();
    assert.equal((await request(auth, folderPath, 'DELETE')).status, 204);
    await page.getByRole('button', { name: 'Trash', exact: true }).click();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByText('Entry restored.', { exact: true }).waitFor();
    const restored = await (await request(auth, endpoint)).json();
    assert.equal(restored.folder_id, null);
    assert.equal(restored.trashed_at, null);
    assert.equal((await request(auth, `${endpoint}?revision=${restored.revision}`, 'DELETE')).status, 409);
    assert.equal((await request(auth, `${endpoint}/trash`, 'PATCH', { revision: restored.revision, trashed: true })).status, 200);
    await page.getByRole('button', { name: 'All entries', exact: true }).click();
    await page.getByRole('button', { name: 'Trash', exact: true }).click();
    await page.getByRole('button', { name: 'Delete forever', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await page.getByText('Entry permanently deleted.', { exact: true }).waitFor();
    assert.equal((await request(auth, endpoint)).status, 404);
    console.log('Journal verified: responsive editor, formatting, autosave retry, account isolation, conflicts, search, moves, Trash, and deletion.');
  } finally { await browser.close(); }
}
