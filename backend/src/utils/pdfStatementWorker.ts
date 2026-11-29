import type { StatementDocument } from './statementPreview';

const { dirname, join, sep }: typeof import('node:path') = require('node:path');
const { parentPort, workerData }: typeof import('node:worker_threads') = require('node:worker_threads');
const { createRequire }: typeof import('node:module') = require('node:module');

const pdfjs: typeof import('pdfjs-dist') = createRequire(__filename)('pdfjs-dist/legacy/build/pdf.mjs');
const pdfAssets = dirname(require.resolve('pdfjs-dist/package.json'));
const columns = ['Date', 'Description', 'Debit', 'Credit'];
const layoutError = 'This PDF does not match a supported statement layout. Use a CSV export or a text PDF with a supported transaction table.';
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

const normalizedLabel = (label: string) => label.toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function oneEditAway(left: string, right: string) {
  if (left.length > right.length) return oneEditAway(right, left);
  if (right.length - left.length > 1) return false;
  let mismatch = 0;
  let j = 0;
  for (let i = 0; i < left.length; i++, j++) {
    if (left[i] === right[j]) continue;
    if (++mismatch > 1) return false;
    if (left.length !== right.length) i--;
  }
  return true;
}

const descriptionLabel = (label: string) =>
  /^(?:transaction )?details$/.test(label) || oneEditAway('description', label.replace(/^transaction /, ''));
const amountLabel = (label: string) => /^(?:transaction )?amount$/.test(label);
const balanceLabel = (label: string) => /^(?:running )?balance$/.test(label);

function isHeader(groups: TextGroup[], fuzzy: boolean) {
  const labels = groups.map(group => fuzzy ? normalizedLabel(group.text) : group.text.toLowerCase());
  return (labels.length === 4 || (labels.length === 5 && /^(running )?balance$/.test(labels[4]))) &&
    /^(transaction )?date$/.test(labels[0]) && (fuzzy ? descriptionLabel(labels[1]) : /^(description|details)$/.test(labels[1])) &&
    labels[2] === 'debit' && labels[3] === 'credit';
}

type PageLines = TextGroup[][];
type Records = StatementDocument['records'];
type Layout = NonNullable<StatementDocument['pdfLayout']>;
const textOf = (groups: TextGroup[]) => groups.map(group => group.text).join(' ').replace(/\s+/g, ' ');
const headerText = (groups: TextGroup[]) => textOf(groups).toLowerCase().replace(/\./g, '');
const sectionedBankHeader = 'eff date syst date description amount';
const sectionedCardHeader = /^(?:trans|transaction) date post(?:ing)? date description amount$/;
const balanceHeader = 'activity date amount balance';
const monthDay = '[A-Za-z]{3,9}\\s+\\d{1,2}';
const datedActivity = new RegExp(`^(${monthDay}) (${monthDay}) (.+)$`);
const startsWithActivityDate = new RegExp(`^${monthDay}\\b`);
const startsWithTwoActivityDates = new RegExp(`^${monthDay} ${monthDay}\\b`);
const statementRange = new RegExp(`(${monthDay}),?\\s+(\\d{4})\\s*[-–—]\\s*(${monthDay}),?\\s+(\\d{4})`, 'g');
const fidelityRange = new RegExp(`^(${monthDay})(?:,?\\s+(\\d{4}))?\\s*[-–—]\\s*(${monthDay}),?\\s+(\\d{4})$`, 'g');
const fidelityHeading = /^(Deposits|Withdrawals)(?: \(continued\))?$/i;
const fidelityReport = /^Investment Report$/i;
const fidelityActivity = /^Activity(?: \(continued\))?$/i;
const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const summaryLine = /^(?:total\b|page \d+\b|continued on page \d+\b|account activity(?: \(continued\))?$|\*\s*\d+\s*\*$)/i;
const transferWarning = 'Possible transfer or repayment. Leave it unselected if you plan to record it as a transfer.';

function matchesLayout(groups: TextGroup[], layout: Layout, fuzzy: boolean) {
  const text = headerText(groups);
  if (layout === 'sectioned-bank-activity' && text === sectionedBankHeader ||
      layout === 'sectioned-card-activity' && sectionedCardHeader.test(text) ||
      layout === 'activity-with-balance' && text === balanceHeader) return true;
  if (!fuzzy || groups.length !== 4) return false;
  const [first, second, third, fourth] = groups.map(group => normalizedLabel(group.text));
  if (layout === 'activity-with-balance') {
    return /^(?:account )?activity$/.test(first) && /^(?:transaction )?date$/.test(second) &&
      amountLabel(third) && balanceLabel(fourth);
  }
  if (!descriptionLabel(third) || !amountLabel(fourth)) return false;
  return layout === 'sectioned-bank-activity'
    ? /^(eff|effective) date$/.test(first) && /^(syst|system) date$/.test(second)
    : /^(trans|transaction) date$/.test(first) && /^(post|posted|posting) date$/.test(second);
}

function monthDate(input: string, year: number) {
  const [name, day] = input.toLowerCase().split(/\s+/);
  const month = months.findIndex(value => name === value || name === value.slice(0, 3) || (value === 'september' && name === 'sept')) + 1;
  if (!month) return null;
  const date = `${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null;
}

function resolveCycle(pages: PageLines[], allowSharedYear = false) {
  const ranges = new Map<string, { first: string; last: string; firstYear: number; lastYear: number }>();
  for (const page of pages) for (const line of page) {
    const text = textOf(line);
    const rangesOnLine = text.matchAll(allowSharedYear ? fidelityRange : statementRange);
    for (const [, start, startYear, end, endYear] of rangesOnLine) {
      const lastYear = Number(endYear);
      const firstYear = startYear ? Number(startYear) : lastYear;
      const first = monthDate(start, firstYear);
      const last = monthDate(end, lastYear);
      if (first && last && first <= last && lastYear - firstYear <= 1) {
        ranges.set(`${first}/${last}`, { first, last, firstYear, lastYear });
      }
    }
  }
  if (ranges.size !== 1) {
    throw new PdfInputError('Could not identify one statement period to resolve the transaction years. Use CSV with full dates instead.');
  }
  const { first, last, firstYear, lastYear } = ranges.values().next().value;
  return (input: string) => {
    const matches = [...new Set([firstYear, lastYear])].map(year => monthDate(input, year))
      .filter(date => date && date >= first && date <= last);
    return matches.length === 1 ? matches[0] : null;
  };
}

function readFidelityCashActivity(pages: PageLines[], rowLimit: number): StatementDocument {
  const error = 'Could not verify Fidelity account cash activity. Use a single-account activity CSV export.';
  const dateInCycle = resolveCycle(pages, true);
  const accounts = new Set<string>();
  const records: Records = [];
  const header = ['date', 'reference', 'transaction description', 'transaction total'];
  const shortDate = /^(\d{1,2})\/(\d{1,2})$/;
  for (const [pageIndex, lines] of pages.entries()) {
    if (!hasFidelityCashActivity(lines)) continue;
    for (const [index, title] of lines.entries()) {
      const section = fidelityHeading.exec(textOf(title));
      if (!section) continue;
      const table = lines[index + 1] ?? [];
      if (![4, 8].includes(table.length) || !table.every((group, i) => normalizedLabel(group.text) === header[i % 4])) {
        throw new PdfInputError(error);
      }
      if (!lines.slice(0, index).some(groups => groups.some(group => fidelityActivity.test(group.text)))) {
        throw new PdfInputError(error);
      }
      const identifiers = lines.slice(0, index).flatMap(groups =>
        [...textOf(groups).matchAll(/\bAccount\s+([A-Z0-9]{3}-[A-Z0-9]{6})\b/gi)].map(match => match[1].toUpperCase()));
      if (!identifiers.length) throw new PdfInputError(error);
      for (const identifier of identifiers) accounts.add(identifier);
      if (accounts.size > 1) throw new PdfInputError('This Fidelity PDF contains cash activity for multiple accounts. Use a single-account activity CSV export.');
      const income = section[1].toLowerCase() === 'deposits';
      const lanes = [table.slice(0, 4), ...(table.length === 8 ? [table.slice(4)] : [])];
      const done = lanes.map(() => false);
      for (const line of lines.slice(index + 2)) {
        if (fidelityHeading.test(textOf(line)) || done.every(Boolean)) break;
        const groupsByLane = lanes.map((lane, i) => line.filter(group =>
          group.x >= lane[0].x - 5 && (i === lanes.length - 1 || group.x < lanes[i + 1][0].x - 5)));
        const rowLike = groupsByLane.some((groups, i) => {
          const first = groups[0];
          const last = groups.at(-1);
          return !done[i] && first && last && aligned(first.x, lanes[i][0].x) &&
            (/^\d{1,2}\//.test(first.text) || /^total\b/i.test(first.text) ||
              (groups.length >= 3 && aligned(last.right, lanes[i][3].right)));
        });
        if (!rowLike) {
          if (groupsByLane.some((groups, i) => !done[i] && groups.some(group => aligned(group.x, lanes[i][2].x)))) {
            throw new PdfInputError(error);
          }
          break;
        }
        for (const [i, groups] of groupsByLane.entries()) {
          if (done[i] || !groups.length) continue;
          if (aligned(groups[0].x, lanes[i][0].x) && /^total\b/i.test(groups[0].text)) {
            done[i] = true;
            continue;
          }
          const dateMatch = shortDate.exec(groups[0].text);
          const month = dateMatch && months[Number(dateMatch[1]) - 1];
          const date = month && dateInCycle(`${month} ${dateMatch[2]}`);
          const lane = lanes[i];
          const description = textOf(groups.slice(1, -1).filter(group => group.x >= lane[2].x - 5 && group.right < lane[3].x - 5));
          const amountGroup = groups.at(-1);
          const amount = amountGroup && amountGroup.x >= lane[3].x - 5 &&
            aligned(amountGroup.right, lane[3].right) && signedDollars(amountGroup.text.replace(/−/g, '-'));
          const valid = date && aligned(groups[0].x, lane[0].x) && description && amount &&
            (income ? amount.sign !== '-' : amount.sign === '-');
          const warning = /transfer|debit american express|electronic remit/i.test(textOf(groups)) ? transferWarning : undefined;
          addActivityRow(records, rowLimit, pageIndex + 1, valid
            ? [date, description, income ? '' : amount.amount, income ? amount.amount : '']
            : ['', '', '', ''], valid ? undefined : 'Could not verify the date, description, or amount of this Fidelity cash entry.', warning);
        }
      }
    }
  }
  if (!records.length) throw new PdfInputError(error);
  return { columns, records, pdfLayout: 'fidelity-cash-activity' };
}

function hasFidelityCashActivity(page: PageLines) {
  return page.some(groups => groups.some(group => fidelityReport.test(group.text))) &&
    page.some(groups => groups.some(group => fidelityActivity.test(group.text))) &&
    page.some(groups => fidelityHeading.test(textOf(groups)));
}

function signedDollars(raw: string) {
  const negative = /^\(.*\)$/.test(raw);
  const text = negative ? raw.slice(1, -1).trim() : raw;
  const match = /^([+-])?\s*\$?\s*((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})$/.exec(text);
  if (!match || (negative && match[1])) return null;
  return { sign: negative ? '-' : match[1], amount: match[2] };
}

function addActivityRow(records: Records, rowLimit: number, page: number, cells: string[], error?: string, warning?: string) {
  if (records.length === rowLimit) throw new PdfInputError(`PDF statements may contain at most ${rowLimit.toLocaleString('en-US')} rows.`);
  records.push({ line: records.length + 2, page, cells, error, warning });
}

function readSectionedActivity(pages: PageLines[], rowLimit: number, card: boolean, fuzzy: boolean): Records {
  const resolveDate = resolveCycle(pages);
  const records: Records = [];
  let section: 'income' | 'expense' | 'payment' | undefined;
  let amountColumn: TextGroup | undefined;
  let continuationPage: number | undefined;
  let previous: Records[number] | undefined;
  let tableSeen = false;
  for (const [index, lines] of pages.entries()) {
    const page = index + 1;
    if (continuationPage !== page && !card) amountColumn = undefined;
    if (card) amountColumn = undefined;
    previous = undefined;
    for (const groups of lines) {
      const text = textOf(groups);
      const heading = text.replace(/^.* #\d{4}:\s*/, '').toLowerCase();
      if (!card && /^(deposits and credits|electronic withdrawals|service charges, fees, and other withdrawals)$/.test(heading)) {
        section = heading === 'deposits and credits' ? 'income' : 'expense';
        previous = undefined;
        continue;
      }
      if (card && /^(payments and credits|payments, credits and adjustments|transactions|purchases|fees|interest charged)$/.test(heading)) {
        section = heading.startsWith('payments') ? 'payment' : 'expense';
        amountColumn = undefined;
        previous = undefined;
        continue;
      }
      if (matchesLayout(groups, card ? 'sectioned-card-activity' : 'sectioned-bank-activity', fuzzy)) {
        amountColumn = groups[groups.length - 1];
        tableSeen = true;
        previous = undefined;
        continue;
      }
      const next = /^continued on page (\d+)$/i.exec(text);
      if (next && amountColumn && !card) continuationPage = Number(next[1]);
      const endsSection = /^total\b|^account summary$/i.test(heading);
      if (!amountColumn || summaryLine.test(text) || endsSection) {
        if (endsSection) section = undefined;
        if (!amountColumn && tableSeen && startsWithTwoActivityDates.test(text)) {
          addActivityRow(records, rowLimit, page, [], 'Could not verify the transaction table on this PDF page.');
        }
        previous = undefined;
        continue;
      }
      const amountGroup = groups[groups.length - 1];
      let amountStart = groups.length - 1;
      if (/^[+-]?\$?$/.test(groups[amountStart - 1]?.text ?? 'no-symbol')) amountStart--;
      const candidate = textOf(groups.slice(0, amountStart));
      const activity = datedActivity.exec(candidate);
      if (!activity) {
        if (startsWithActivityDate.test(text)) {
          addActivityRow(records, rowLimit, page, [], 'Could not read the dates, description and amount on this PDF row.');
        } else if (previous && !previous.error && groups[0].x > lines[0][0].x && groups[0].right < amountColumn.x) {
          previous.error = 'The description may continue on another line. Use CSV for this transaction.';
        }
        previous = undefined;
        continue;
      }
      const date = resolveDate(activity[2]);
      const amount = signedDollars(textOf(groups.slice(amountStart)));
      const onAmountColumn = aligned(amountGroup.right, amountColumn.right) ||
        (amountLabel(normalizedLabel(amountColumn.text)) && aligned(groups[amountStart].x, amountColumn.x));
      const description = activity[3];
      if (!section || !date || !amount || !onAmountColumn) {
        addActivityRow(records, rowLimit, page, [], 'Could not verify the posted date, activity section or amount on this PDF row.');
      } else if (section === 'payment' || (card && amount.sign === '-')) {
        addActivityRow(records, rowLimit, page, [], 'This card payment or credit is not income. Record payments as transfers rather than importing them as income.');
      } else if ((section === 'income' && amount.sign === '-') || (!card && section === 'expense' && amount.sign === '+')) {
        addActivityRow(records, rowLimit, page, [], 'The printed amount sign conflicts with its activity section.');
      } else {
        const warning = /^(?:transfer (?:from|to)|ach withdrawal .*\bpayment\b)/i.test(description) ? transferWarning : undefined;
        addActivityRow(records, rowLimit, page, [date, description, section === 'expense' ? amount.amount : '',
          section === 'income' ? amount.amount : ''], undefined, warning);
      }
      previous = records[records.length - 1];
    }
  }
  return records;
}

function readActivityWithBalance(pages: PageLines[], rowLimit: number, fuzzy: boolean): Records {
  const tables = pages.flatMap((lines, index) => lines.flatMap((groups, row) =>
    matchesLayout(groups, 'activity-with-balance', fuzzy) ? [{ index, row, groups }] : []));
  if (tables.length !== 1 || tables[0].groups.length !== 4) {
    throw new PdfInputError('This PDF contains more than one activity table or an ambiguous layout. Use a single-account CSV export.');
  }
  const [{ index, row, groups: [, dateColumn, amountColumn] }] = tables;
  const records: Records = [];
  for (const groups of pages[index].slice(row + 1)) {
    const [description, date, amountGroup, balance] = groups;
    if (/^(opening|closing) balance$/i.test(description.text)) {
      if (/^closing/i.test(description.text)) break;
      continue;
    }
    if (!datePattern.test(date?.text ?? '')) {
      if (groups.some(group => datePattern.test(group.text))) {
        addActivityRow(records, rowLimit, index + 1, [], 'Could not verify the Date column for this activity row.');
      }
      continue;
    }
    const amount = amountGroup && signedDollars(amountGroup.text);
    if (!amount || !balance || groups.length !== 4 ||
        !aligned(date.x + date.right, dateColumn.x + dateColumn.right) ||
        !(aligned(amountGroup.x, amountColumn.x) || aligned(amountGroup.right, amountColumn.right))) {
      addActivityRow(records, rowLimit, index + 1, [], 'Could not match this activity row to the Date, Amount and Balance columns.');
      continue;
    }
    addActivityRow(records, rowLimit, index + 1, [date.text, description.text, amount.sign === '-' ? amount.amount : '',
      amount.sign === '-' ? '' : amount.amount], undefined, /^transfer\b/i.test(description.text) ? transferWarning : undefined);
  }
  return records;
}

function detectLayout(pages: PageLines[], fuzzy: boolean): Layout | undefined {
  const layouts: Layout[] = ['sectioned-bank-activity', 'sectioned-card-activity', 'activity-with-balance'];
  const lines = pages.flat();
  const detected = layouts.filter(layout => lines.some(groups => matchesLayout(groups, layout, fuzzy)));
  if (detected.length > 1) throw new PdfInputError('This PDF contains different transaction table layouts. Use a single-account CSV export.');
  return detected[0];
}

async function extract({ data, rowLimit, fuzzy }: { data: Uint8Array; rowLimit: number; fuzzy: boolean }): Promise<StatementDocument> {
  const task = pdfjs.getDocument({
    data, stopAtErrors: true, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true,
    standardFontDataUrl: join(pdfAssets, 'standard_fonts') + sep,
    cMapUrl: join(pdfAssets, 'cmaps') + sep,
    wasmUrl: join(pdfAssets, 'wasm') + sep,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 25) throw new PdfInputError('PDF statements may contain at most 25 pages.');
    const pages: PageLines[] = [];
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
      pages.push(groupLines(positioned));
    }
    if (pages.every(page => !page.length)) throw new PdfInputError(scanError);
    if (pages.some(hasFidelityCashActivity)) return readFidelityCashActivity(pages, rowLimit);
    if (pages.some(page => {
      const headings = page.map(headerText);
      return headings.includes('investment report') && headings.some(text => /^portfolio summary(?: \(continued\))?$/.test(text));
    })) {
      throw new PdfInputError('This is a combined investment report. Portfolio totals and holdings are not transactions. Use a single-account activity CSV export.');
    }
    const pdfLayout = detectLayout(pages, fuzzy);
    if (pdfLayout) {
      const records = pdfLayout === 'activity-with-balance' ? readActivityWithBalance(pages, rowLimit, fuzzy)
        : readSectionedActivity(pages, rowLimit, pdfLayout === 'sectioned-card-activity', fuzzy);
      if (!records.length) throw new PdfInputError('No transaction rows could be verified in this PDF. Use CSV instead.');
      return { columns, records, pdfLayout };
    }

    const records: Records = [];
    for (const [index, lines] of pages.entries()) {
      if (!lines.length) throw new PdfInputError(scanError);
      const headerIndex = lines.findIndex(groups => isHeader(groups, fuzzy));
      if (headerIndex === -1) throw new PdfInputError(layoutError);
      let header = lines[headerIndex];
      let previous: StatementDocument['records'][number] | undefined;

      for (const groups of lines.slice(headerIndex + 1)) {
        if (isHeader(groups, fuzzy)) {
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
        const row: Records[number] = { line: records.length + 2, page: index + 1, cells };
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
