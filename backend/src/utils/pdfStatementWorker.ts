import type { StatementDocument } from './statementPreview';

const { dirname, join, sep }: typeof import('node:path') = require('node:path');
const { parentPort, workerData }: typeof import('node:worker_threads') = require('node:worker_threads');
const { createRequire }: typeof import('node:module') = require('node:module');

const pdfjs: typeof import('pdfjs-dist') = createRequire(__filename)('pdfjs-dist/legacy/build/pdf.mjs');
const pdfAssets = dirname(require.resolve('pdfjs-dist/package.json'));
const columns = ['Date', 'Description', 'Debit', 'Credit'];
const layoutError = 'This PDF does not have a supported Date, Description, Debit and Credit table on every page. Use CSV instead.';
const scanError = 'No selectable text was found on a PDF page. Use a bank-downloaded text PDF or CSV instead.';
const datePattern = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})$/;
const ledgerLabel = /^(?:(?:opening|closing|beginning|ending|previous) balance|balance (?:brought|carried) forward|totals?|total (?:debits|credits|debits and credits))$/i;
const aligned = (a: number, b: number) => Math.abs(a - b) <= 10;

type TextGroup = { text: string; x: number; right: number };
type PositionedText = TextGroup & { y: number };
class PdfInputError extends Error {}

function groupLines(items: PositionedText[]): TextGroup[][] {
  const lines: { y: number; items: TextGroup[] }[] = [];
  for (const item of items.sort((a, b) => b.y - a.y)) {
    const last = lines[lines.length - 1];
    if (last && last.y - item.y <= 2) last.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines.map(({ items }) => {
    const groups: TextGroup[] = [];
    for (const { text, x, right } of items.sort((a, b) => a.x - b.x)) {
      const last = groups[groups.length - 1];
      if (last && x - last.right < 10) {
        last.text += ` ${text}`;
        last.right = Math.max(last.right, right);
      } else groups.push({ text, x, right });
    }
    return groups;
  });
}

function isHeader(groups: TextGroup[]) {
  const labels = groups.map(group => group.text.toLowerCase());
  return (labels.length === 4 || (labels.length === 5 && /^(running )?balance$/.test(labels[4]))) &&
    /^(transaction )?date$/.test(labels[0]) && /^(description|details)$/.test(labels[1]) &&
    labels[2] === 'debit' && labels[3] === 'credit';
}

async function extract({ data, rowLimit }: { data: Uint8Array; rowLimit: number }): Promise<StatementDocument> {
  const task = pdfjs.getDocument({
    data, stopAtErrors: true, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true,
    standardFontDataUrl: join(pdfAssets, 'standard_fonts') + sep,
    cMapUrl: join(pdfAssets, 'cmaps') + sep,
    wasmUrl: join(pdfAssets, 'wasm') + sep,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 25) throw new PdfInputError('PDF statements may contain at most 25 pages.');
    const records: StatementDocument['records'] = [];
    let remainingItems = 25000;
    let remainingText = 250000;

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      if (page.rotate !== 0) throw new PdfInputError(layoutError);
      const content = await page.getTextContent();
      remainingItems -= content.items.length;
      if (remainingItems < 0) throw new PdfInputError('This PDF contains too much text to preview. Use CSV instead.');
      const positioned: PositionedText[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        remainingText -= item.str.length;
        if (remainingText < 0) throw new PdfInputError('This PDF contains too much text to preview. Use CSV instead.');
        const text = item.str.trim();
        if (!text) continue;
        const [, b, c, , x, y] = item.transform;
        if (Math.abs(b) > 0.1 || Math.abs(c) > 0.1) continue;
        positioned.push({ text, x, y, right: x + item.width });
      }
      page.cleanup();
      if (!positioned.length) throw new PdfInputError(scanError);
      const lines = groupLines(positioned);
      const headerIndex = lines.findIndex(isHeader);
      if (headerIndex === -1) throw new PdfInputError(layoutError);
      let header = lines[headerIndex];
      let previous: StatementDocument['records'][number] | undefined;

      for (const groups of lines.slice(headerIndex + 1)) {
        if (isHeader(groups)) {
          header = groups;
          previous = undefined;
          continue;
        }
        if (groups.some(group => ledgerLabel.test(group.text)) ||
            /^page \d+(?: (?:of |\/ ?)\d+)?$/i.test(groups.map(group => group.text).join(' '))) {
          previous = undefined;
          continue;
        }
        if (records.length === rowLimit) throw new PdfInputError(`PDF statements may contain at most ${rowLimit.toLocaleString('en-US')} rows.`);

        const [date, ...details] = groups;
        const cells = ['', '', '', ''];
        const inDescription = (group: TextGroup) => group.x >= header[1].x - 10 && group.right < header[2].x - 10;
        const row: StatementDocument['records'][number] = { line: records.length + 2, page: pageNumber, cells };
        if (!aligned(date.x, header[0].x) || !datePattern.test(date.text)) {
          row.error = 'Could not identify a complete transaction row.';
          if (previous && !previous.error && inDescription(date)) {
            previous.error = 'The description may continue on another line. Use CSV for this transaction.';
          }
          previous = undefined;
        } else {
          cells[0] = date.text;
          const used = new Set<number>();
          for (const group of details) {
            if (inDescription(group)) {
              cells[1] = [cells[1], group.text].filter(Boolean).join(' ');
              continue;
            }
            const matches = header.flatMap((column, index) =>
              index >= 2 && (aligned(group.x, column.x) || aligned(group.right, column.right)) ? [index] : []);
            if (matches.length !== 1 || used.has(matches[0])) {
              row.error = 'Could not reliably match all values to their PDF columns.';
              continue;
            }
            used.add(matches[0]);
            if (matches[0] < cells.length) cells[matches[0]] = group.text;
          }
          previous = row;
        }
        records.push(row);
      }
    }
    if (!records.length) throw new PdfInputError('No transaction rows were found in this PDF.');
    return { columns, records };
  } finally {
    await task.destroy();
  }
}

const port = parentPort;
if (!port) throw new Error('PDF extraction requires a worker.');
void extract(workerData).then(
  document => port.postMessage({ document }),
  (error: unknown) => {
    if (error instanceof PdfInputError) port.postMessage({ error: error.message });
    else if (error instanceof pdfjs.PasswordException) port.postMessage({ error: 'This PDF is password-protected. Use an unlocked PDF or CSV.' });
    else if (error instanceof pdfjs.InvalidPDFException ||
             (error instanceof Error && ['FormatError', 'UnknownErrorException'].includes(error.name))) {
      port.postMessage({ error: 'Could not read this PDF. Download a new copy from your bank or use CSV.' });
    } else {
      throw error;
    }
  },
);
