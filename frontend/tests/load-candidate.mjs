import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { jsPDF } from 'jspdf';

export async function verifyLoadCandidate({ db, origin, apiPid, passwordHash, password, today }) {
  const email = 'load-fixture@example.test';
  const { rows: [{ id: user }] } = await db.query(
    'INSERT INTO users (email, password_hash, is_verified) VALUES ($1, $2, true) RETURNING id', [email, passwordHash]);
  const { rows: [{ id: account }] } = await db.query(
    "INSERT INTO financial_accounts (user_id, name, account_type, currency) VALUES ($1, 'Load account', 'checking', 'USD') RETURNING id", [user]);
  const { rows: habits } = await db.query(`INSERT INTO habits (user_id, name, frequency, recurring)
    SELECT $1, 'Load habit ' || i, 'daily', true FROM generate_series(1, 8) AS i RETURNING id`, [user]);
  await db.query(`INSERT INTO transactions (user_id, financial_account_id, type, amount, currency, category, description, transaction_date)
    SELECT $1, $2, 'expense', 1, 'USD', 'Miscellaneous', 'Historical transaction ' || i, DATE '2009-01-01' + i
    FROM generate_series(1, 6000) AS i`, [user, account]);
  await db.query(`INSERT INTO finance_receipt_drafts (user_id, merchant, fingerprint, currency, amount, receipt_date)
    SELECT $1, 'Load merchant ' || i, lpad(i::text, 64, '0'), 'USD', 1, DATE '2024-01-01' + i
    FROM generate_series(1, 1500) AS i`, [user]);
  await db.query(`INSERT INTO documents (user_id, file_name, blob_url, document_type, content, created_at)
    SELECT $1, 'Load document ' || i, 'text://load-fixture', 'text', repeat(md5(i::text), 512),
      TIMESTAMP '2024-01-01' + i * INTERVAL '1 hour' FROM generate_series(1, 600) AS i`, [user]);

  const signin = await fetch(`${origin}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  assert.equal(signin.status, 200);
  const { token } = await signin.json();
  const request = (path, options = {}) => fetch(`${origin}/api${path}`, {
    ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers }, signal: AbortSignal.timeout(30_000),
  });
  const pdf = new jsPDF({ unit: 'pt', format: 'letter', putOnlyUsedFonts: true });
  for (let page = 0; page < 12; page++) {
    if (page) pdf.addPage();
    for (const [x, label] of [[48, 'Date'], [145, 'Description'], [335, 'Debit'], [410, 'Credit'], [510, 'Balance']]) pdf.text(label, x, 75);
    for (let line = 0; line < 15; line++) {
      const y = 100 + line * 20;
      pdf.text('05/11/2026', 48, y);
      pdf.text(`Load statement ${page}-${line}`, 145, y);
      pdf.text('1.00', 335, y);
      pdf.text(`${1000 - page * 15 - line}.00`, 510, y);
    }
  }
  const pdfBody = () => {
    const form = new FormData();
    form.set('account_id', account);
    form.set('file', new Blob([pdf.output('arraybuffer')], { type: 'application/pdf' }), 'statement.pdf');
    form.set('mapping', JSON.stringify({ dateFormat: 'DD/MM/YYYY' }));
    return form;
  };
  const csvBody = () => {
    const csv = ['Date,Description,Amount', ...Array.from({ length: 1000 }, (_, i) => `${today},Load import ${i},-1.00`)];
    const form = new FormData();
    form.set('account_id', account);
    form.set('file', new Blob([csv.join('\n')], { type: 'text/csv' }), 'load.csv');
    form.set('mapping', JSON.stringify({ date: 0, description: 1, amount: 2, dateFormat: 'YYYY-MM-DD',
      mode: 'signed', negative: 'expense' }));
    form.set('selected_lines', JSON.stringify(csv.slice(1).map((_, i) => i + 2)));
    return form;
  };
  const sample = async (label, path, options, expected = 200) => {
    const started = performance.now();
    const response = await request(path, options);
    const text = await response.text();
    assert.equal(response.status, expected, `${label}: ${text.slice(0, 350)}`);
    return { label, ms: Math.round(performance.now() - started), bytes: Buffer.byteLength(text), data: text ? JSON.parse(text) : null };
  };
  const rss = () => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(apiPid)], { encoding: 'utf8' }).trim());
  const legacy = await sample('legacy-document-list', '/documents');
  const baselineRss = rss();
  let peakRss = baselineRss;
  const interval = setInterval(() => { peakRss = Math.max(peakRss, rss()); }, 60);
  let samples;
  try {
    samples = await Promise.all([
      sample('transactions', '/transactions?limit=50'),
      sample('finance-export', '/finance-export'),
      sample('pdf-preview', '/transactions-import/account-preview', { method: 'POST', body: pdfBody() }),
      sample('receipt-list', '/finance-receipts'),
      sample('document-page', '/documents?page=true'),
      sample('csv-import', '/transactions-import/account-import', { method: 'POST', body: csvBody() }, 201),
      ...habits.map(({ id }) => sample('habit-check-in', `/habits/${id}/logs`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completed_on: today, status: 'completed' }) }, 201)),
    ]);
    peakRss = Math.max(peakRss, rss());
  } finally { clearInterval(interval); }
  const page = samples.find(item => item.label === 'document-page');
  assert.equal(page.data.rows.length, 24);
  assert.equal(typeof page.data.next_cursor, 'string');
  assert.ok(page.data.rows.every(row => !('content' in row) && !('blob_url' in row)));
  assert.ok(page.bytes * 100 < legacy.bytes);
  await db.query(`INSERT INTO documents (user_id, file_name, blob_url, document_type, content)
    VALUES ($1, 'Concurrent document', 'text://load-fixture', 'text', 'Inserted while browsing')`, [user]);
  const next = await sample('next-document-page', `/documents?page=true&cursor=${encodeURIComponent(page.data.next_cursor)}`);
  assert.equal(next.data.rows[0].file_name, 'Load document 576');
  assert.ok(next.data.rows.every(row => !page.data.rows.some(first => first.id === row.id)));
  const filtered = await sample('document-list-filter', '/documents?page=true&q=Load%20document%20100&document_type=text&year=2024');
  assert.deepEqual(filtered.data.rows.map(row => row.file_name), ['Load document 100']);
  assert.equal(samples.find(item => item.label === 'csv-import').data.imported, 1000);
  const pdfPreview = samples.find(item => item.label === 'pdf-preview').data;
  assert.equal(pdfPreview.rows.length, 180);
  assert.equal(pdfPreview.valid, 180);
  assert.ok(pdfPreview.rows.some(row => row.page === 12 && row.transaction?.description?.includes('Load statement 11-14')));
  assert.equal(samples.find(item => item.label === 'receipt-list').data.length, 1500);
  assert.ok(samples.find(item => item.label === 'finance-export').data.datasets.transactions.length >= 6000);
  const dbMs = {};
  for (const [label, sql] of Object.entries({
    history: 'SELECT id, description FROM transactions WHERE user_id = $1 ORDER BY transaction_date DESC, id DESC LIMIT 50',
    receipts: 'SELECT id, merchant, amount FROM finance_receipt_drafts WHERE user_id = $1 ORDER BY created_at DESC, id',
    documentLegacy: 'SELECT * FROM documents WHERE user_id = $1 AND folder_id IS NULL ORDER BY created_at DESC, id DESC',
    documentPage: `SELECT id, file_name, document_type, folder_id, created_at,
      to_char(COALESCE(created_at, TIMESTAMP '0001-01-01'), 'YYYY-MM-DD HH24:MI:SS.US')
      FROM documents WHERE user_id = $1 AND folder_id IS NULL
      ORDER BY COALESCE(created_at, TIMESTAMP '0001-01-01') DESC, id DESC LIMIT 25`,
  })) {
    const { rows } = await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, [user]);
    dbMs[label] = rows[0]['QUERY PLAN'][0]['Execution Time'];
  }
  console.log('Disposable concurrent load:', JSON.stringify({
    timings: [legacy, ...samples].map(({ label, ms, bytes }) => ({ label, ms, bytes })),
    dbMs, baselineRssKiB: baselineRss, peakRssKiB: peakRss,
  }));
}
