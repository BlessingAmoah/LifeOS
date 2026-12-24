import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:4173');
const samples = Number(process.argv[3] ?? 5);
assert.ok(Number.isInteger(samples) && samples >= 5 && samples <= 20, 'Use 5 to 20 samples per profile');
const p75 = rows => [...rows].sort((a, b) => a - b)[Math.ceil(rows.length * .75) - 1];
const profiles = [
  { name: 'LTE', latency: 70, downloadThroughput: 4_000_000 / 8, uploadThroughput: 1_000_000 / 8 },
  { name: 'Constrained 4G', latency: 150, downloadThroughput: 1_500_000 / 8, uploadThroughput: 750_000 / 8 },
];

const browser = await chromium.launch();
let bundle;
try {
  for (const { name, ...network } of profiles) {
    const readings = [];
    for (let sample = 0; sample < samples; sample++) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      try {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        await cdp.send('Network.emulateNetworkConditions', { offline: false, ...network });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.addInitScript(() => {
          const vitals = { lcp: 0, cls: 0, interaction: 0, interactions: 0 };
          window.lifeosVitals = vitals;
          let first = 0;
          let last = 0;
          let windowScore = 0;
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) vitals.lcp = entry.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              if (entry.hadRecentInput) continue;
              if (!last || entry.startTime - last > 1000 || entry.startTime - first > 5000) {
                first = entry.startTime;
                windowScore = 0;
              }
              last = entry.startTime;
              windowScore += entry.value;
              vitals.cls = Math.max(vitals.cls, windowScore);
            }
          }).observe({ type: 'layout-shift', buffered: true });
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              if (!entry.interactionId) continue;
              vitals.interactions++;
              vitals.interaction = Math.max(vitals.interaction, entry.duration);
            }
          }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
        });
        const response = await page.goto(new URL('/login', origin).href, { waitUntil: 'load' });
        assert.equal(response?.status(), 200);
        const entry = await page.locator('script[type="module"][src]').first().getAttribute('src');
        assert.ok(entry, 'The sign-in page must include a production entry bundle');
        bundle ??= entry;
        assert.equal(entry, bundle, 'The deployed bundle changed during sampling; rerun after rollout');
        const recover = page.getByRole('button', { name: 'Forgot password?' });
        await recover.waitFor();
        await page.waitForFunction(() => window.lifeosVitals.lcp > 0);
        await recover.tap();
        await page.getByRole('dialog').waitFor();
        const reading = await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return window.lifeosVitals;
        });
        readings.push(reading);
      } finally {
        await page.close();
      }
    }
    const lcp = Math.round(p75(readings.map(row => row.lcp)));
    const cls = Number(p75(readings.map(row => row.cls)).toFixed(4));
    const interaction = p75(readings.map(row => row.interaction));
    console.log(JSON.stringify({ profile: name, samples, route: '/login', bundle, lcpMs: lcp, cls,
      interactionMs: interaction || '<16 (Event Timing threshold)',
      withinTargets: lcp <= 2500 && cls <= .1 && interaction <= 200 }));
  }
} finally {
  await browser.close();
}
