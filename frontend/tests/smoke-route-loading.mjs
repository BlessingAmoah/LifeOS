import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const diagnostics = [];
  const browser = await launchSmokeBrowser(undefined, message => {
    diagnostics.push(message);
    console.error(message);
  });
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const samples = { cold: [], warm: [] };
    for (let i = 0; i < 5; i++) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(5000);
      await page.addInitScript(() => {
        localStorage.setItem('lifeos-auth', JSON.stringify({
          state: { isAuthenticated: true, token: 'fixture', user: { id: 'fixture', email: 'fixture@example.test' },
            lastActivityAt: Date.now() },
          version: 0,
        }));
      });
      const requests = [];
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        requests.push(path);
        return route.fulfill({ json: path === '/api/profiles' ? {}
          : path === '/api/net-worth/live' ? { currencies: [] }
          : path === '/api/transactions' ? { rows: [], total: 0, categories: [] } : [] });
      });
      for (const [phase, navigate] of [['cold', () => page.goto(`${origin}/dashboard`)],
        ['warm', () => page.reload()]]) {
        requests.length = 0;
        await navigate();
        await page.getByRole('button', { name: /New journal entry/ }).waitFor();
        const usefulMs = await page.evaluate(() => Math.round(performance.now()));
        await page.waitForLoadState('networkidle');
        samples[phase].push({ ...(await page.evaluate(() => {
          const assets = performance.getEntriesByType('resource').filter(entry => new URL(entry.name).pathname.startsWith('/assets/'));
          return {
            assetBytes: assets.reduce((total, entry) => total + entry.encodedBodySize, 0),
            transferredBytes: assets.reduce((total, entry) => total + entry.transferSize, 0),
            deferredChunkLoaded: assets.some(entry => /\/(Financial|Documents|Immigration|GlobalSearch|WorkspaceCaptureDialog|SectionFinder|FavoriteSettings|DashboardModuleSettings|DashboardGrace)-.*\.(js|css)$/.test(entry.name)),
          };
        })), todayMs: usefulMs, requests: requests.length });
      }
      if (i === 0) {
        await page.getByRole('button', { name: 'Global search' }).click();
        await page.getByRole('dialog', { name: 'Global search' }).waitFor();
        assert.ok(await page.evaluate(() => performance.getEntriesByType('resource').some(entry =>
          /\/GlobalSearch-.*\.js$/.test(new URL(entry.name).pathname))));
        await page.keyboard.press('Escape');
        await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'More' }).click();
        await page.getByRole('dialog', { name: 'More sections' }).getByRole('link', { name: 'Documents' }).click();
        await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
        await page.goBack();
        await page.getByRole('region', { name: 'Today', exact: true }).waitFor();
      } else if (i === 1) {
        const documentChunk = /\/assets\/Documents-.*\.js$/;
        await page.route(documentChunk, route => route.abort());
        await page.goto(`${origin}/dashboard/documents`);
        await page.getByRole('alert').filter({ hasText: 'This section couldn’t load.' }).waitFor();
        await page.getByRole('navigation', { name: 'Mobile navigation' }).waitFor();
        await page.unroute(documentChunk);
        await page.getByRole('button', { name: 'Retry' }).click();
        await page.getByRole('heading', { name: 'Documents', exact: true }).waitFor();
        assert.ok(diagnostics.some(message => message.startsWith('[browser exception] /dashboard/documents: TypeError (could not load a route bundle)')));
      }
      await page.close();
    }

    const median = (rows, key) => rows.map(row => row[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
    for (const [phase, rows] of Object.entries(samples)) {
      console.log(`${phase}: median first action ${median(rows, 'todayMs')} ms; API requests ${median(rows, 'requests')}; asset bodies ${median(rows, 'assetBytes')} bytes; transferred ${median(rows, 'transferredBytes')} bytes`);
    }
    assert.ok(samples.cold.every(row => row.assetBytes < 190_000 && !row.deferredChunkLoaded),
      'Dashboard must keep secondary routes, dialogs and offscreen Grace entries deferred and stay under 190 KB of encoded initial asset bodies');
    assert.ok(samples.cold.every(row => row.requests < 20), 'Below-the-fold summaries must not delay the initial Dashboard');
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
