import assert from 'node:assert/strict';
import { launchSmokeBrowser } from './browser-diagnostics.mjs';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const browser = await launchSmokeBrowser();
  try {
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768 });
      page.setDefaultTimeout(5000);
      const noOverflow = async () => assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `Public page must fit at ${width}px: ${page.url()}`);

      await page.goto(`${origin}/faq`);
      const search = page.getByRole('searchbox', { name: 'Search FAQ' });
      await search.waitFor();
      await noOverflow();
      const answer = page.getByText('The ZIP contains selected Finance records', { exact: false });
      await answer.waitFor({ state: 'hidden' });
      await search.fill('FEATURES  original uploaded files');
      await page.getByRole('status').getByText('1 answer found.', { exact: true }).waitFor();
      assert.equal(await page.getByText('How do I create an account?', { exact: true }).count(), 0);
      const question = page.getByText('Can I export my data?', { exact: true });
      if (width < 768) await question.tap();
      else await question.press('Enter');
      await answer.waitFor();
      await question.press('Space');
      await answer.waitFor({ state: 'hidden' });
      await search.fill('not-a-lifeos-topic');
      await page.getByRole('status').getByText(/No answers found/).waitFor();
      await search.clear();
      await page.getByText('How do I create an account?', { exact: true }).waitFor();
      const backup = page.locator('summary').filter({ hasText: 'How often is data backed up?' });
      await backup.press('Enter');
      await page.getByRole('link', { name: 'Read the data retention policy' }).click();
      await page.getByRole('heading', { name: '7. Data Retention' }).and(page.locator(':focus')).waitFor();
      await page.getByRole('link', { name: 'Back to the FAQ question' }).click();
      await backup.and(page.locator(':focus')).waitFor();
      assert.ok(await backup.evaluate(node => node.parentElement.open && node.getBoundingClientRect().top >= 0));
      await page.getByRole('link', { name: 'Contact us', exact: true }).first().click();

      const contact = page.getByRole('navigation', { name: 'Contact options' });
      const email = contact.getByRole('link', { name: 'Email support' });
      await email.waitFor();
      const emailBox = await email.boundingBox();
      assert.ok(emailBox.height >= 44 && emailBox.y + emailBox.height < 500);
      assert.match(await email.getAttribute('href'), /^mailto:/);
      assert.match(await contact.getByRole('link', { name: 'Report a security concern' }).getAttribute('href'), /\?subject=SECURITY$/);
      await contact.getByRole('link', { name: 'Account and data requests' }).press('Enter');
      await page.waitForURL('**/contact#account-support');
      await page.getByRole('heading', { name: /Account Support/ }).and(page.locator(':focus')).waitFor();
      await noOverflow();
      if (width === 320) {
        await page.addStyleTag({ content: '.contact-email a { letter-spacing: 1px; }' });
        const address = page.locator('.contact-email a');
        assert.ok(await address.evaluate(link => {
          const { left, right } = link.parentElement.getBoundingClientRect();
          return Array.from(link.getClientRects()).every(rect => rect.left >= left && rect.right <= right);
        }), 'The email address must wrap inside its card with wider font metrics');
        await noOverflow();
      }

      for (const [path, title, sectionLink] of [
        ['privacy-policy', 'Privacy Policy', '7. Data Retention'],
        ['terms-of-service', 'Terms of Service', '9. Termination'],
      ]) {
        await page.goto(`${origin}/${path}`);
        await page.getByRole('heading', { name: title, exact: true }).waitFor();
        const contents = page.getByRole('navigation', { name: 'On this page' });
        const links = contents.getByRole('link');
        const sectionHeadings = page.getByRole('heading', { level: 2 });
        await contents.waitFor();
        assert.deepEqual(await links.evaluateAll(nodes => nodes.map(node => node.hash.slice(1))),
          await sectionHeadings.evaluateAll(nodes => nodes.map(node => node.id)));
        assert.ok(await sectionHeadings.last().isVisible(), 'The full legal text should remain available without expanding sections');
        const jump = contents.getByRole('link', { name: sectionLink, exact: true });
        const hash = new URL(await jump.getAttribute('href'), page.url()).hash;
        await jump.press('Enter');
        await page.waitForURL(`**/${path}${hash}`);
        const heading = page.getByRole('heading', { name: sectionLink, exact: true });
        await heading.and(page.locator(':focus')).waitFor();
        const box = await heading.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= 844,
          `${path} at ${width}px: the jumped-to heading must be in view; got ${JSON.stringify(box)}`);
        await page.getByRole('link', { name: `Back to contents from ${sectionLink}`, exact: true }).press('Enter');
        await page.waitForURL(`**/${path}#contents-${hash.slice(1)}`);
        await jump.and(page.locator(':focus')).waitFor();
        if (width === 1280) {
          await page.goBack();
          await page.waitForURL(`**/${path}${hash}`);
          await heading.and(page.locator(':focus')).waitFor();
          await page.goForward();
          await jump.and(page.locator(':focus')).waitFor();
        }
        await noOverflow();
      }

      await page.close();
      console.log(`Public pages verified at ${width}px`);
    }
  } finally {
    await browser.close();
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
