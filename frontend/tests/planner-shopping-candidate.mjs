import assert from 'node:assert/strict';
import { chromium } from 'playwright';

export async function verifyPlannerShopping(frontend, backend, fixture, request, peer) {
  const endpoint = '/planner-shopping';
  const stock = { kind: 'stock', category: 'groceries', name: 'Test oats', availability: 'no', replacement_on: '2027-03-03' };
  const fruit = { ...stock, name: 'Test apples', section: 'Fruit', replacement_on: null };
  const plan = { kind: 'purchase', category: 'technology', name: 'Test monitor', ready: false, wait_days: 30, review_on: '2020-01-21' };
  assert.equal((await fetch(`${backend}/api${endpoint}`)).status, 401);
  assert.equal((await request(endpoint, 'POST', { ...plan, availability: 'yes' })).status, 400);
  assert.equal((await request(endpoint, 'POST', { ...stock, wait_days: 30 })).status, 400);
  assert.equal((await request(endpoint, 'POST', { ...fruit, category: 'health' })).status, 400);
  assert.equal((await request(endpoint, 'POST', { ...plan, category: 'groceries', section: 'Fruit' })).status, 400);
  assert.equal((await request(`${endpoint}/import`, 'POST', { items: [stock, { ...plan, wait_days: 31 }] })).status, 400);
  assert.deepEqual((await request(endpoint)).data, []);
  const login = await fetch(`${backend}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: fixture.email, password: fixture.password }),
  });
  assert.equal(login.status, 200);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 844 }, timezoneId: 'UTC' });
    await page.addInitScript(({ user, token }) => localStorage.setItem('lifeos-auth', JSON.stringify({
      state: { isAuthenticated: true, user, token, lastActivityAt: Date.now() }, version: 0,
    })), await login.json());
    await page.goto(`${frontend}/dashboard/planner`);
    await page.getByRole('link', { name: 'Shopping & Supplies' }).click();
    const shell = page.getByRole('region', { name: 'Shopping & Supplies' });
    const button = name => shell.getByRole('button', { name, exact: true });
    const view = name => shell.getByRole('group', { name: 'Shopping views' }).getByRole('button', { name });
    const importList = async items => {
      await button('Import list').click();
      const dialog = page.getByRole('dialog', { name: 'Import Shopping & Supplies' });
      await dialog.getByLabel('Shopping-list file').setInputFiles({
        name: 'candidate.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ format: 'lifeos-shopping-v1', items })),
      });
      await dialog.getByRole('button', { name: 'Import items' }).click();
      await dialog.waitFor({ state: 'hidden' });
    };
    await importList([stock, fruit, plan]);
    await shell.getByText('3 added; 0 already on your list.').waitFor();
    const availability = shell.getByLabel('Availability for Test oats');
    await availability.selectOption('yes');
    await shell.getByText('Test oats updated.').waitFor();
    await importList([{ ...stock, name: 'test oats', section: 'Fruit' }, plan]);
    await shell.getByText('0 added; 2 already on your list.').waitFor();
    await page.reload();
    await shell.getByText('Replace on Mar 3, 2027').waitFor();
    assert.equal(await availability.inputValue(), 'yes');
    const subgroup = shell.getByLabel('Grocery subgroup', { exact: true });
    await subgroup.waitFor({ state: 'hidden' });
    await shell.getByLabel('Group', { exact: true }).selectOption('groceries');
    await subgroup.selectOption('Uncategorized');
    await shell.getByRole('heading', { name: 'Uncategorized (1)' }).waitFor();
    await button('Actions for Test oats').click();
    await page.getByRole('dialog', { name: 'Actions for Test oats' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const stockEditor = page.getByRole('dialog', { name: 'Edit stock item' });
    await stockEditor.getByLabel('Grocery subgroup', { exact: true }).selectOption('Cereals & Breakfast');
    await stockEditor.getByRole('button', { name: 'Save changes' }).click();
    await stockEditor.waitFor({ state: 'hidden' });
    await shell.getByRole('heading', { name: 'No matching items' }).waitFor();
    await subgroup.selectOption('Cereals & Breakfast');
    await availability.waitFor();
    assert.equal(await availability.inputValue(), 'yes');
    await button('Add stock item').click();
    const addStock = page.getByRole('dialog', { name: 'Add stock item' });
    assert.equal(await addStock.getByLabel('Grocery subgroup', { exact: true }).inputValue(), 'Cereals & Breakfast');
    await addStock.getByRole('button', { name: 'Cancel' }).click();
    await subgroup.selectOption('Fruit');
    await shell.getByLabel('Availability', { exact: true }).selectOption('no');
    await shell.getByRole('heading', { name: 'Fruit (1)' }).waitFor();
    await shell.getByRole('searchbox', { name: 'Search items' }).fill('apples');
    await shell.getByRole('heading', { name: 'Test apples' }).waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await shell.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `Grocery filters overflow at ${width}px`);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await page.reload();
    await shell.getByRole('heading', { name: 'Groceries / Cereals & Breakfast (1)' }).waitFor();
    assert.equal(await availability.inputValue(), 'yes');
    await view('Out of stock').click();
    await availability.waitFor({ state: 'hidden' });
    const { id: stockId } = (await request(endpoint)).data.find(item => item.name === stock.name);
    await view('Restock mode').click();
    const restock = button('Mark Test apples restocked');
    const undo = button('Undo restock for Test apples');
    await restock.waitFor();
    assert.equal(await button('Mark Test oats restocked').count(), 0);
    assert.equal(await shell.getByText('Test monitor', { exact: true }).count(), 0);
    await view('All stock items').click();
    await availability.selectOption('no');
    await shell.getByText('Test oats updated.').waitFor();
    await view('Restock mode').click();
    const failRestock = route => route.fulfill({ status: 503, body: '' });
    await page.route('**/planner-shopping/*/availability', failRestock, { times: 1 });
    await restock.click();
    await shell.getByText('Could not save your shopping list. Try again.').waitFor();
    assert.equal(await undo.count(), 0);
    await restock.press('Enter');
    await undo.and(page.locator(':focus')).waitFor();
    await shell.getByRole('heading', { name: 'Restocked this trip' }).waitFor();
    await shell.getByLabel('Group', { exact: true }).selectOption('groceries');
    await subgroup.selectOption('Fruit');
    await button('Grid').click();
    await undo.waitFor();
    assert.equal(await subgroup.inputValue(), 'Fruit');
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await shell.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `Restock grid overflows at ${width}px`);
    }
    await undo.press('Enter');
    await restock.and(page.locator(':focus')).waitFor();
    await button('List').click();
    await restock.click();
    await undo.waitFor();
    await button('Finish trip').click();
    const finish = page.getByRole('dialog', { name: 'Finish this restock trip?' });
    await finish.getByText(/1 marked in stock\. 1 still out of stock\./).waitFor();
    await finish.getByRole('button', { name: 'Keep shopping' }).click();
    await undo.waitFor();
    await button('Finish trip').click();
    const restockCount = shell.getByText('0 to restock · 0 restocked this trip', { exact: true });
    await finish.getByRole('button', { name: 'Finish trip' }).click();
    await restockCount.and(page.locator(':focus')).waitFor();
    assert.equal(await undo.count(), 0);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.reload();
    assert.equal(await shell.getByLabel('Availability for Test apples').inputValue(), 'yes');
    await view('Restock mode').click();
    await button('Mark Test oats restocked').waitFor();
    assert.equal(await restock.count(), 0);
    await button('Purchase plans').click();
    assert.equal(await shell.getByRole('combobox', { name: 'Availability' }).count(), 0);
    assert.equal(await subgroup.count(), 0);
    assert.equal(await view('Restock mode').count(), 0);
    await view('Review due').click();
    await shell.getByText('Ready to buy: No').waitFor();
    const { id } = (await request(endpoint)).data.find(item => item.kind === 'purchase');
    assert.deepEqual((await peer(endpoint)).data, []);
    assert.equal((await peer(`${endpoint}/${id}`, 'PUT', plan)).status, 404);
    assert.equal((await peer(`${endpoint}/${id}/purchase`, 'PATCH', { purchased_on: '2027-01-01' })).status, 404);
    assert.equal((await peer(`${endpoint}/${stockId}/availability`, 'PATCH', { availability: 'no' })).status, 404);
    assert.equal((await peer(`${endpoint}/${id}`, 'DELETE')).status, 404);
    await button('Mark Test monitor purchased').click();
    await button('Mark Test monitor purchased').waitFor({ state: 'hidden' });
    await view('All purchase plans').click();
    assert.equal(await shell.getByText('Test monitor', { exact: true }).count(), 0);
    await view('Purchased').click();
    await button('Move Test monitor back to plans').click();
    await button('Move Test monitor back to plans').waitFor({ state: 'hidden' });
    await view('Review due').click();
    await button('Actions for Test monitor').click();
    await page.getByRole('dialog', { name: 'Actions for Test monitor' }).getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Edit planned purchase' });
    const wait = editor.getByLabel('Wait period');
    const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
    for (const days of [60, 90, 30, 60]) await wait.selectOption(String(days));
    await editor.getByRole('button', { name: 'Save changes' }).click();
    await editor.waitFor({ state: 'hidden' });
    await view('Waiting').click();
    await shell.getByText(/Wait 60 days/).waitFor();
    const stored = (await request(endpoint)).data.find(item => item.id === id);
    assert.equal(stored.review_on, new Date(Date.parse(today) + 60 * 86400000).toISOString().slice(0, 10));
    assert.equal(stored.ready, false);
    await button('Grid').click();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await shell.evaluate(node => node.scrollWidth <= node.clientWidth + 1), `Shopping overflows at ${width}px`);
    }
    await button('Actions for Test monitor').click();
    await page.getByRole('dialog', { name: 'Actions for Test monitor' }).getByRole('button', { name: 'Remove', exact: true }).click();
    const remove = page.getByRole('dialog', { name: 'Remove item?' });
    await remove.getByRole('button', { name: 'Remove item', exact: true }).click();
    await remove.waitFor({ state: 'hidden' });
    assert.deepEqual((await request(endpoint)).data.map(item => item.name).sort(), [fruit.name, stock.name].sort());
    console.log('Verified Shopping & Supplies import, owner isolation, stock updates, restock trips, wait dates, purchase history, and responsive layout.');
  } finally { await browser.close(); }
}
