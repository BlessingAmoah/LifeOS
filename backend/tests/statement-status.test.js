const test = require('node:test');
const assert = require('node:assert/strict');
require('tsx/cjs');
const { readStatement, normalizeStatement } = require('../src/utils/statementPreview');

const mapping = { date: 0, description: 1, dateFormat: 'YYYY-MM-DD', mode: 'signed', amount: 2, negative: 'expense' };
test('statement excludes pending and reversed copies without dropping identical posted purchases', () => {
  const csv = ['Date,Description,Amount,Transaction_Status',
    ...[' Pending ', 'REVERSED', 'Posted', 'Posted'].map(status => `2026-12-01,Cafe,-5.00,${status}`)];
  const result = normalizeStatement(readStatement(Buffer.from(csv.join('\n'))), mapping, 'USD');
  assert.deepEqual(result.rows.filter(row => row.transaction).map(row => row.line), [4, 5]);
  assert.match(result.rows[0].issues[0], /Pending/);
  assert.match(result.rows[1].issues[0], /Reversed/);
});

test('separate reversal credits are reviewable rather than excluded or silently cancelled', () => {
  const csv = `Date,Description,Amount,Type
2026-12-01,Cafe,5.00,Reversal
2026-12-02,Debit reversal,6.00,Credit
2026-12-03,Pending Books,-3.00,Purchase`;
  const { rows } = normalizeStatement(readStatement(Buffer.from(csv)), mapping, 'USD');
  assert.deepEqual(rows.map(row => row.reversalCredit), [true, true, undefined]);
  assert.deepEqual(rows.map(row => row.transaction.type), ['income', 'income', 'expense']);
});
