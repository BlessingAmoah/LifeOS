const assert = require('node:assert/strict');
const { test } = require('node:test');
const { gmailHtmlText, inspectGmailDraft } = require('../dist/utils/gmailDrafts.js');

test('HTML receipts preserve table totals and inline text without including link targets or hidden markup', () => {
  const text = gmailHtmlText(`<html><head><title>Total: USD 999.00</title></head><body>
    <p>Shop &amp; Co <a href="https://example.test/private">view order</a></p>
    <style>body { color: red }</style><script>Total: USD 888.00</script>
    <template><p>Total: USD 777.00</p></template>
    <table><tr><td>Subtotal</td><td>USD 1,200.00</td></tr>
    <tr><th>Total paid:</th><td><strong>USD&nbsp;1,234.56</strong></td></tr></table></body></html>`);
  assert.equal(text, 'Shop & Co view order\nSubtotal USD 1,200.00\nTotal paid: USD 1,234.56');
  const result = inspectGmailDraft('Receipt from Shop & Co', text);
  assert.equal(result.amount, '1234.56');
  assert.equal(result.currency, 'USD');
  assert.equal(gmailHtmlText('x'.repeat(48_001)), '');
});
