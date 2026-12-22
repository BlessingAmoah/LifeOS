import type { StatementDocument } from './statementPreview';
import { statementAccountSuffix } from './statementPreview';
import { extractPayroll, type Paystub } from './paystub';
import { isCalendarDate } from './financeValidation';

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

function groupLines(items: PositionedText[], payroll = false): TextGroup[][] {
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
      if (last && x - last.right < 10 && !(payroll && /^(?:(?:this )?period|year[- ]to[- ]date)$/i.test(text))) {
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
      const verifiedTable = (table: TextGroup[]) => [4, 8].includes(table.length) && table.every((group, i) => {
        const label = normalizedLabel(group.text);
        return label === header[i % 4] || (i % 4 === 2 && label === 'description') || (i % 4 === 3 && label === 'amount');
      });
      const offset = verifiedTable(lines[index + 1] ?? []) ? 1 :
        lines[index + 1]?.length === 1 && !fidelityHeading.test(textOf(lines[index + 1])) &&
        verifiedTable(lines[index + 2] ?? []) ? 2 : 0;
      if (!offset) {
        throw new PdfInputError('Could not verify the Fidelity cash table column headings.');
      }
      const table = lines[index + offset];
      if (!lines.slice(0, index).some(groups => groups.some(group => fidelityActivity.test(group.text)))) {
        throw new PdfInputError('Could not verify a Fidelity Activity heading before the cash table.');
      }
      const identifiers = lines.slice(0, index).flatMap(groups =>
        [...textOf(groups).matchAll(/\bAccount\s+#?\s*([A-Z0-9]{3}-[A-Z0-9]{6})\b/gi)].map(match => match[1].toUpperCase()));
      if (!identifiers.length) throw new PdfInputError('Could not verify an account heading before the Fidelity cash table.');
      for (const identifier of identifiers) accounts.add(identifier);
      if (accounts.size > 1) throw new PdfInputError('This Fidelity PDF contains cash activity for multiple accounts. Use a single-account activity CSV export.');
      const income = section[1].toLowerCase() === 'deposits';
      const lanes = [table.slice(0, 4), ...(table.length === 8 ? [table.slice(4)] : [])];
      const done = lanes.map(() => false);
      const previous: (Records[number] | undefined)[] = lanes.map(() => undefined);
      for (const line of lines.slice(index + offset + 1)) {
        if (fidelityHeading.test(textOf(line)) || done.every(Boolean)) break;
        const groupsByLane = lanes.map((lane, i) => line.filter(group =>
          group.x >= lane[0].x - 5 && (i === lanes.length - 1 || group.x < lanes[i + 1][0].x - 5)));
        let continued = false;
        groupsByLane.forEach((groups, i) => {
          const row = previous[i];
          const fragment = groups[0];
          if (!row || row.error || done[i] || groups.length !== 1 || !aligned(fragment.x, lanes[i][2].x) ||
            fragment.right >= lanes[i][3].x - 5 || row.cells[1].length + fragment.text.length > 255) return;
          row.cells[1] += ` ${fragment.text}`;
          if (/transfer|debit american express|electronic remit/i.test(fragment.text)) row.warning = transferWarning;
          groupsByLane[i] = [];
          continued = true;
        });
        const rowLike = groupsByLane.some((groups, i) => {
          const first = groups[0];
          const last = groups.at(-1);
          return !done[i] && first && last && aligned(first.x, lanes[i][0].x) &&
            (/^\d{1,2}\//.test(first.text) || /^total\b/i.test(first.text) ||
              (groups.length >= 3 && aligned(last.right, lanes[i][3].right)));
        });
        if (!rowLike) {
          if (continued) continue;
          groupsByLane.forEach((groups, i) => {
            const row = previous[i];
            if (row && !done[i] && groups.some(group => aligned(group.x, lanes[i][2].x))) {
              row.error = 'Could not verify a continuation row in the Fidelity cash table.';
            }
          });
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
          previous[i] = records[records.length - 1];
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

const isRunningLedger = (groups: TextGroup[]) => groups.length === 4 && headerText(groups) === 'date description amount balance';
const onePayHeader = 'trade date settle date currency activity type symbol / description quantity price amount';
const onePayBankHeader = 'date description transaction type amount';
const toIsoDate = (text: string) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
};

function readOnePayActivity(pages: PageLines[], rowLimit: number): Records {
  const records: Records = [];
  for (const [index, lines] of pages.entries()) {
    const section = lines.findIndex(groups => /^activity$/i.test(textOf(groups)));
    if (section < 0) continue;
    const header = lines.slice(section + 1).findIndex(groups => headerText(groups) === onePayHeader);
    if (header !== 0) throw new PdfInputError('Could not verify the OnePay ACTIVITY table header.');
    const amountColumn = lines[section + 1].at(-1)!;
    for (const groups of lines.slice(section + 2)) {
      const text = textOf(groups);
      if (/^(?:sweep activity|bank balance allocation|page \d+ of \d+)$/i.test(text)) break;
      if (!/^\d{1,2}\/\d{1,2}\/\d{4}\b/.test(text)) continue;
      const [trade, settle, currency, code, description] = groups;
      const amountGroup = groups.at(-1)!;
      const amount = signedDollars(amountGroup.text);
      const date = toIsoDate(trade.text);
      if (groups.length < 6 || !isCalendarDate(date) || !isCalendarDate(toIsoDate(settle.text)) || currency.text !== 'USD' ||
          !/^[A-Z]{2,8}$/.test(code.text) || !amount || !aligned(amountGroup.right, amountColumn.right)) {
        addActivityRow(records, rowLimit, index + 1, [], 'Could not verify this OnePay activity row.');
        continue;
      }
      addActivityRow(records, rowLimit, index + 1, []);
      records[records.length - 1].previewActivity = {
        date, description: description.text, code: code.text, amount: `${amount.sign === '-' ? '-' : ''}${amount.amount.replace(/,/g, '')}`,
      };
    }
  }
  if (!records.length) throw new PdfInputError('No OnePay activity rows could be read from this PDF.');
  return records;
}

function readOnePayBankActivity(pages: PageLines[], rowLimit: number): StatementDocument {
  const resolveDate = resolveCycle(pages);
  const records: Records = [];
  for (const [index, lines] of pages.entries()) {
    const header = lines.findIndex(groups => headerText(groups) === onePayBankHeader);
    if (header < 1) continue;
    const account = /^(?:primary checking|primary savings|pay autosave)\s+x(\d{4})$/i.exec(textOf(lines[header - 1]));
    if (!account) continue;
    const [dateColumn, descriptionColumn, typeColumn, amountColumn] = lines[header];
    let pending: ReturnType<typeof signedDollars>;
    const add = (cells: string[], error?: string, warning?: string) => {
      addActivityRow(records, rowLimit, index + 1, cells, error, warning);
      const record = records[records.length - 1];
      record.accountSuffix = account[1];
      return record;
    };
    for (const groups of lines.slice(header + 1)) {
      const text = textOf(groups);
      if (/^(?:one finance, inc\b|transaction history\b|ending balance\b)/i.test(text)) break;
      const [dateGroup, description, type, inline] = groups;
      const last = groups[groups.length - 1];
      const amountOnLine = aligned(last.right, amountColumn.right) && signedDollars(last.text.replace(/−/g, '-'));
      if (groups.length === 1 && amountOnLine) {
        if (pending) add([], 'Could not pair a OnePay amount with its transaction.');
        pending = amountOnLine;
        continue;
      }
      if (!startsWithActivityDate.test(text)) continue;
      const date = resolveDate(dateGroup.text);
      const amount = inline ? amountOnLine : pending;
      const ambiguous = inline && pending;
      pending = null;
      if (ambiguous || !date || !description || !type || groups.length < 3 || groups.length > 4 || !amount ||
          !aligned(dateGroup.x, dateColumn.x) || !aligned(description.x, descriptionColumn.x) || !aligned(type.x, typeColumn.x)) {
        add([], 'Could not verify the date, description or amount on this OnePay bank row.');
        continue;
      }
      const typeLabel = type.text.toLowerCase();
      const internal = /\b(?:transfer|autosave)\b/i.test(description.text);
      if (!internal && (typeLabel === 'ach' || (typeLabel === 'interest posting' && amount.sign !== '-'))) {
        add([date, description.text, amount.sign === '-' ? amount.amount : '', amount.sign === '-' ? '' : amount.amount],
          undefined, typeLabel === 'ach' ? 'Review this ACH before importing. If it moved money between your accounts, record it as a transfer instead.' : undefined);
      } else {
        add([]).previewActivity = {
          date, description: description.text, code: type.text, amount: `${amount.sign === '-' ? '-' : ''}${amount.amount.replace(/,/g, '')}`,
        };
      }
    }
    if (pending) add([], 'Could not pair a OnePay amount with its transaction.');
  }
  if (!records.length) throw new PdfInputError('No verified OnePay checking or savings activity tables were found.');
  return { columns, records, pdfLayout: 'combined-activity' };
}

function readRunningLedger(pages: PageLines[], rowLimit: number, singleAccount = false): Records {
  const records: Records = [];
  let previousBalance: bigint | undefined;
  let opened = false;
  let closed = false;
  let columns: TextGroup[] | undefined;
  const minor = (value: NonNullable<ReturnType<typeof signedDollars>>) =>
    BigInt(value.amount.replace(/[,.]/g, '')) * (value.sign === '-' ? -1n : 1n);
  for (const [index, lines] of pages.entries()) {
    const header = lines.findIndex(isRunningLedger);
    if (header < 0 && (!singleAccount || !columns || closed)) continue;
    if (singleAccount && (closed || lines.slice(header + 1).some(isRunningLedger))) {
      throw new PdfInputError('This PDF contains more than one activity table. Use Combined statement or upload statements separately.');
    }
    if (header >= 0) columns = lines[header];
    if (!columns) continue;
    const [dateColumn, descriptionColumn, amountColumn, balanceColumn] = columns;
    const onColumn = (group: TextGroup, column: TextGroup) =>
      aligned(group.right, column.right) || aligned(group.x, column.x);
    for (const groups of lines.slice(header + 1)) {
      const text = textOf(groups);
      const label = datePattern.test(groups[0].text) ? groups[1]?.text ?? '' : groups[0].text;
      if (/^(?:closing|ending) balance$/i.test(label)) {
        closed = true;
        const closingGroup = groups[groups.length - 1];
        const closing = onColumn(closingGroup, balanceColumn) && signedDollars(closingGroup.text);
        if (singleAccount && (!closing || previousBalance === undefined || minor(closing) !== previousBalance)) {
          throw new PdfInputError('The closing balance does not reconcile with the last running balance. Check for missing activity or use CSV.');
        }
        break;
      }
      if (/^(?:opening|beginning) balance$/i.test(label)) {
        if (singleAccount && (opened || records.length > 0)) {
          throw new PdfInputError('This PDF contains more than one opening balance. Use Combined statement or upload statements separately.');
        }
        opened = true;
        const openingGroup = groups[groups.length - 1];
        const opening = onColumn(openingGroup, balanceColumn) && signedDollars(openingGroup.text);
        if (opening) previousBalance = minor(opening);
        continue;
      }
      if (/^(?:interest|account summary)$/i.test(text)) break;
      if (isRunningLedger(groups)) break;
      const [date, description, amountGroup, balanceGroup] = groups;
      const dateMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date.text);
      if (!dateMatch) continue;
      const amount = amountGroup && signedDollars(amountGroup.text.replace(/−/g, '-'));
      const balance = balanceGroup && onColumn(balanceGroup, balanceColumn) && signedDollars(balanceGroup.text.replace(/−/g, '-'));
      const delta = balance && previousBalance !== undefined ? minor(balance) - previousBalance : undefined;
      const amountMinor = amount && minor(amount);
      previousBalance = balance ? minor(balance) : undefined;
      if (groups.length !== 4 || !aligned(date.x, dateColumn.x) || !aligned(description.x, descriptionColumn.x) ||
        !onColumn(amountGroup, amountColumn) || !balance ||
        !amountMinor || (delta === undefined ? !amount.sign : delta !== amountMinor && (amount.sign || delta !== -amountMinor))) {
        addActivityRow(records, rowLimit, index + 1, [], 'Could not verify the amount and running balance on this PDF row.');
        continue;
      }
      const dateOnly = toIsoDate(date.text);
      const expense = (delta ?? amountMinor) < 0n;
      const warning = /^(?:ach (?:online )?)?transfer\b/i.test(description.text) ? transferWarning : undefined;
      addActivityRow(records, rowLimit, index + 1, [dateOnly, description.text, expense ? amount.amount : '', expense ? '' : amount.amount],
        undefined, warning);
    }
  }
  if (singleAccount && records.length && !closed) {
    throw new PdfInputError('Could not verify the closing balance. Upload the full statement or use CSV.');
  }
  return records;
}

function readCombinedPdf(pages: PageLines[], rowLimit: number, fuzzy: boolean): StatementDocument {
  const groups = new Map<string, { pages: PageLines[]; numbers: number[]; suffix?: string }>();
  const fullAccounts = new Map<string, Set<string>>();
  const records: Records = [];
  const accountMarker = /\b(?:account(?:\s+(?:number|no\.?|ending in))?|card ending in)\s*[:#]?\s*([xX*•#-]*\s*(?:[A-Z\d]{3}-[A-Z\d]{6}|\d{4,}))(?![\w-])/gi;
  for (const [index, page] of pages.entries()) {
    const fidelity = hasFidelityCashActivity(page);
    if (!fidelity && !page.some(line => isRunningLedger(line) || (['sectioned-bank-activity', 'sectioned-card-activity', 'activity-with-balance'] as const)
      .some(layout => matchesLayout(line, layout, fuzzy)))) continue;
    const labels = page.map(textOf);
    const identifiers = new Set(labels.flatMap(line => [...line.matchAll(accountMarker)].map(match => match[1].replace(/[\s-]/g, '').toUpperCase())));
    const cycles = new Set(labels.flatMap(line => [...line.matchAll(fidelity ? fidelityRange : statementRange)].map(match => match[0].toLowerCase())));
    const identifier = identifiers.size === 1 ? [...identifiers][0] : undefined;
    const suffix = identifier && statementAccountSuffix(identifier);
    if (!suffix || cycles.size !== 1) {
      addActivityRow(records, rowLimit, index + 1, ['', '', '', ''], 'Could not verify the account ending or statement period on this PDF page.');
      continue;
    }
    if (identifier && /^(?:\d{5,}|[A-Z]\d{5,}|[A-Z\d]{3}\d{6})$/.test(identifier)) {
      const matches = fullAccounts.get(suffix) ?? new Set<string>();
      matches.add(identifier);
      fullAccounts.set(suffix, matches);
    }
    const key = `${fidelity}:${identifier}:${[...cycles][0]}`;
    const group = groups.get(key) ?? { pages: [], numbers: [], suffix };
    group.pages.push(page);
    group.numbers.push(index + 1);
    groups.set(key, group);
  }
  for (const { pages: partition, numbers, suffix } of groups.values()) {
    if (suffix && (fullAccounts.get(suffix)?.size ?? 0) > 1) {
      addActivityRow(records, rowLimit, numbers[0], [], 'Different accounts in this PDF share the same ending.');
      continue;
    }
    let rows: Records;
    try {
      if (partition.some(hasFidelityCashActivity)) rows = readFidelityCashActivity(partition, rowLimit).records;
      else if (partition.some(page => page.some(isRunningLedger))) rows = readRunningLedger(partition, rowLimit);
      else {
        const layout = detectLayout(partition, fuzzy);
        rows = layout === 'activity-with-balance' ? readActivityWithBalance(partition, rowLimit, fuzzy)
          : readSectionedActivity(partition, rowLimit, layout === 'sectioned-card-activity', fuzzy);
        if (layout === 'activity-with-balance') for (const row of rows) {
          const parts = row.cells[0]?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
          if (parts) row.cells[0] = `${parts[3]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
        }
      }
    } catch (error) {
      if (!(error instanceof PdfInputError)) throw error;
      addActivityRow(records, rowLimit, numbers[0], ['', '', '', ''], error.message);
      continue;
    }
    for (const row of rows) {
      const page = numbers[(row.page ?? 1) - 1];
      addActivityRow(records, rowLimit, page, row.cells, row.error, row.warning);
      records[records.length - 1].accountSuffix = suffix;
    }
  }
  if (!records.length) throw new PdfInputError('No supported cash transaction tables were found. Use CSV for holdings, trades, or unsupported PDF layouts.');
  records.sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.line - b.line)
    .forEach((row, i) => { row.line = i + 2; });
  return { columns, records, pdfLayout: 'combined-activity' };
}

async function extract({ data, rowLimit, fuzzy, combined, payroll }: {
  data: Uint8Array; rowLimit: number; fuzzy: boolean; combined: boolean; payroll?: boolean;
}): Promise<StatementDocument | Paystub> {
  const task = pdfjs.getDocument({
    data, stopAtErrors: true, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true,
    standardFontDataUrl: join(pdfAssets, 'standard_fonts') + sep,
    cMapUrl: join(pdfAssets, 'cmaps') + sep,
    wasmUrl: join(pdfAssets, 'wasm') + sep,
  });
  try {
    const pdf = await task.promise;
    const pageLimit = payroll ? 4 : combined ? 160 : 25;
    if (pdf.numPages > pageLimit) {
      if (!combined && !payroll) {
        throw new PdfInputError('Single-account import supports up to 25 PDF pages. For a longer supported PDF, select Combined statement to match account endings, or upload the original statements separately.');
      }
      throw new PdfInputError(`This mode supports up to ${pageLimit} PDF pages. Upload the original statements separately or use CSV.`);
    }
    const pages: PageLines[] = [];
    let remainingItems = combined ? 100000 : 25000;
    let remainingText = combined ? 1000000 : 250000;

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
        if (!text || (payroll && /^_{3,}$/.test(text))) continue;
        const [, b, c, , x, y] = item.transform;
        if (Math.abs(b) > 0.1 || Math.abs(c) > 0.1) continue;
        positioned.push({ text, x, y, right: x + item.width });
      }
      page.cleanup();
      pages.push(groupLines(positioned, payroll));
    }
    if (pages.every(page => !page.length)) throw new PdfInputError(scanError);
    if (payroll) {
      const result = extractPayroll(pages);
      if ('error' in result) throw new PdfInputError(result.error);
      return result;
    }
    const hasRunningLedger = pages.some(page => page.some(isRunningLedger));
    const hasFidelity = pages.some(hasFidelityCashActivity);
    const hasOnePay = pages.some(page => page.some(groups => /\bDriveWealth\b/i.test(textOf(groups)))) &&
      pages.some(page => page.some(groups => headerText(groups) === onePayHeader));
    const hasOnePayBank = pages.some(page => page.some(groups => /^one finance, inc\b/i.test(textOf(groups)))) &&
      pages.some(page => page.some(groups => headerText(groups) === onePayBankHeader));
    if (hasOnePay) {
      if (combined || hasFidelity || hasRunningLedger || hasOnePayBank) {
        throw new PdfInputError('Preview the OnePay investment statement separately in Single account mode.');
      }
      return { columns, records: readOnePayActivity(pages, rowLimit), pdfLayout: 'onepay-activity' };
    }
    if (hasOnePayBank) {
      if (!combined || hasFidelity || hasRunningLedger || detectLayout(pages, fuzzy)) {
        throw new PdfInputError('Use Combined statement for the standalone OnePay checking and savings PDF so activity is matched by account ending.');
      }
      return readOnePayBankActivity(pages, rowLimit);
    }
    if (combined) return readCombinedPdf(pages, rowLimit, fuzzy);
    if (hasFidelity && hasRunningLedger) {
      throw new PdfInputError('This PDF contains different transaction table layouts. Use Combined statement or upload statements separately.');
    }
    if (hasFidelity) return readFidelityCashActivity(pages, rowLimit);
    if (pages.some(page => {
      const headings = page.map(headerText);
      return headings.includes('investment report') && headings.some(text => /^portfolio summary(?: \(continued\))?$/.test(text));
    })) {
      throw new PdfInputError('This is a combined investment report. Portfolio totals and holdings are not transactions. Use a single-account activity CSV export.');
    }
    const pdfLayout = detectLayout(pages, fuzzy);
    if (hasRunningLedger) {
      if (pdfLayout || pages.some(page => page.some(line => isHeader(line, fuzzy)))) {
        throw new PdfInputError('This PDF contains different transaction table layouts. Use Combined statement or upload statements separately.');
      }
      const records = readRunningLedger(pages, rowLimit, true);
      if (!records.length) throw new PdfInputError('No transaction rows were found in this PDF.');
      return { columns, records, pdfLayout: 'running-balance-activity' };
    }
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
