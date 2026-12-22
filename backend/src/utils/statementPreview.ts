import { isCalendarDate } from './financeValidation';

export class StatementPreviewError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export const statementFileLimit = 1024 * 1024;
export const statementRowLimit = 2000;
const columnLimit = 64;

interface PreviewActivity {
  date: string;
  description: string;
  amount: string;
  code: string;
}

interface StatementRecord {
  line: number;
  page?: number;
  cells: string[];
  error?: string;
  warning?: string;
  accountSuffix?: string;
  previewActivity?: PreviewActivity;
}

export interface StatementDocument {
  columns: string[];
  records: StatementRecord[];
  pdfLayout?: 'sectioned-bank-activity' | 'sectioned-card-activity' | 'activity-with-balance' | 'running-balance-activity' | 'fidelity-cash-activity' | 'combined-activity' | 'onepay-activity';
}

export function statementAccountSuffix(value: string) {
  const identifier = value.trim().replace(/[\s-]/g, '');
  return /^(?:(?:[xX*•#]+|[A-Z])?\d{4,}|[A-Z\d]{3}\d{6})$/i.test(identifier) ? identifier.slice(-4) : undefined;
}

export function combinedAccountColumn(names: string[]) {
  const columns = names.flatMap((column, i) =>
    /^(?:account(?: (?:number|no|last 4|last four|suffix))?|card (?:number|ending)|last (?:4|four))$/i.test(column.replace(/[_-]/g, ' ').trim()) ? [i] : []);
  if (columns.length !== 1) throw new StatementPreviewError('Combined CSVs need exactly one account number or account suffix column.');
  return columns[0];
}

export function combinedStatementSuffixes(statement: StatementDocument) {
  if (statement.pdfLayout === 'combined-activity') return statement.records.map(row => row.accountSuffix);
  const column = combinedAccountColumn(statement.columns);
  const ids = statement.records.map(row => row.error ? '' : (row.cells[column] ?? '').trim().replace(/[\s-]/g, ''));
  const distinct = new Map<string, Set<string>>();
  for (const id of ids) {
    const suffix = statementAccountSuffix(id);
    if (!suffix || !/^(?:\d{5,}|[A-Z]\d{5,}|[A-Z\d]{3}\d{6})$/i.test(id)) continue;
    const matches = distinct.get(suffix) ?? new Set<string>();
    matches.add(id);
    distinct.set(suffix, matches);
  }
  return ids.map(id => {
    const suffix = statementAccountSuffix(id);
    return suffix && (distinct.get(suffix)?.size ?? 0) <= 1 ? suffix : undefined;
  });
}

export function readStatement(buffer: Buffer): StatementDocument {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/\r\n?/g, '\n');
  } catch {
    throw new StatementPreviewError('Save the statement as a UTF-8 CSV and try again.');
  }
  if (text.includes('\0')) throw new StatementPreviewError('The file is not a plain-text CSV.');

  const records: StatementRecord[] = [];
  let line = 1;
  let recordLine = 1;
  let cells: string[] = [];
  let cell = '';
  let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start';
  let error: string | undefined;
  const endCell = () => {
    if (cells.length === columnLimit) throw new StatementPreviewError(`CSV files may contain at most ${columnLimit} columns.`);
    cells.push(cell);
    cell = '';
    state = 'start';
  };
  const endRecord = () => {
    endCell();
    records.push({ line: recordLine, cells, error });
    if (records.length > statementRowLimit + 1) throw new StatementPreviewError(`CSV files may contain at most ${statementRowLimit} data rows.`);
    cells = [];
    error = undefined;
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === 'quoted') {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') state = 'closed';
      else { cell += char; if (char === '\n') line++; }
    } else if (char === '\n') {
      endRecord();
      recordLine = ++line;
    } else if (char === ',') {
      endCell();
    } else if (char === '"' && state === 'start') {
      state = 'quoted';
    } else {
      if (char === '"' || state === 'closed') error = 'Malformed CSV quoting.';
      cell += char;
      state = 'plain';
    }
  }
  if (state === 'quoted') error = 'Unclosed quoted field.';
  if (cells.length || cell || state !== 'start') endRecord();

  const [header, ...recordsToReview] = records;
  if (!header || header.error || !header.cells.some(value => value.trim())) {
    throw new StatementPreviewError('The first line must contain valid CSV column headers.');
  }
  const columns = header.cells.map(cell => cell.trim());
  return { columns, records: recordsToReview };
}

const dateFormats = ['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY'] as const;
type DateFormat = typeof dateFormats[number];
type Mapping = {
  date: number;
  description: number;
  category?: number;
  dateFormat: DateFormat;
} & ({ mode: 'signed'; amount: number; negative: 'expense' | 'income' } |
  { mode: 'split'; debit: number; credit: number });

export function readStatementMapping(json: string, count: number, pdf: boolean, detectedDateFormat?: DateFormat): Mapping {
  let data: unknown;
  try { data = JSON.parse(json); }
  catch { throw new StatementPreviewError('Choose valid statement preview options.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new StatementPreviewError('Choose valid statement preview options.');
  }
  const fields: Record<string, unknown> = { ...data };
  const column = (key: string) => {
    const value = fields[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= count) {
      throw new StatementPreviewError(`Choose a valid ${key} column.`);
    }
    return value;
  };
  const dateFormat = detectedDateFormat ?? dateFormats.find(format => format === fields.dateFormat);
  if (!dateFormat) throw new StatementPreviewError('Choose the date format used in the statement.');
  if (pdf) return { date: 0, description: 1, dateFormat, mode: 'split', debit: 2, credit: 3 };
  const common = { date: column('date'), description: column('description'), dateFormat,
    category: fields.category === undefined ? undefined : column('category') };
  const positions = [common.date, common.description, common.category].filter(value => value !== undefined);
  const ensureDistinct = (...amountColumns: number[]) => {
    const selected = [...positions, ...amountColumns];
    if (new Set(selected).size !== selected.length) throw new StatementPreviewError('Map each field to a different CSV column.');
  };
  if (fields.mode === 'signed' && (fields.negative === 'income' || fields.negative === 'expense')) {
    const amount = column('amount');
    ensureDistinct(amount);
    return { ...common, mode: 'signed', amount, negative: fields.negative };
  }
  if (fields.mode === 'split') {
    const debit = column('debit');
    const credit = column('credit');
    ensureDistinct(debit, credit);
    return { ...common, mode: 'split', debit, credit };
  }
  throw new StatementPreviewError('Choose how the statement represents income and expenses.');
}

function statementDate(input: string, format: DateFormat) {
  const date = input.trim();
  if (format === 'YYYY-MM-DD') return isCalendarDate(date) ? date : null;
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  if (!parts) return null;
  const [, first, second, year] = parts;
  const [month, day] = format === 'MM/DD/YYYY' ? [first, second] : [second, first];
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isCalendarDate(iso) ? iso : null;
}

const accountSymbols: Record<string, string[]> = {
  USD: ['$'], GHS: ['GH₵', '₵'], CAD: ['CA$'], AUD: ['A$'], NZD: ['NZ$'],
  EUR: ['€'], GBP: ['£'], JPY: ['¥'],
};

function statementAmount(input: string, currency: string) {
  let value = input.trim();
  let negative = value.startsWith('(') && value.endsWith(')');
  if (negative) value = value.slice(1, -1).trim();
  if (!negative && /^[+-]/.test(value)) {
    negative = value[0] === '-';
    value = value.slice(1).trimStart();
  }
  const prefix = [currency, ...(accountSymbols[currency] ?? [])].find(marker => value.startsWith(marker));
  if (prefix) value = value.slice(prefix.length).trimStart();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(/,/g, '').split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  if (digits.length > 10) return null;
  return { amount: `${digits}.${fraction.padEnd(2, '0')}`, negative };
}

interface NormalizedStatementRow {
  reversalCredit?: boolean;
  line: number;
  page?: number;
  issues: string[];
  warning?: string;
  previewActivity?: PreviewActivity;
  transaction?: { date: string; description: string; category: string | null; amount: string; type: 'income' | 'expense' };
}

export function normalizeStatement({ records, columns }: StatementDocument, mapping: Mapping, currency: string) {
  const statusFields = columns.flatMap((name, index) =>
    /^(?:(?:transaction|posting|payment)[ _-]*)?status$/i.test(name.trim()) ? [index] : []);
  const typeFields = columns.flatMap((name, index) =>
    /^(?:transaction[ _-]*)?type$/i.test(name.trim()) ? [index] : []);
  const rows = records.map<NormalizedStatementRow>(({ cells, line, page, error, warning, previewActivity }) => {
    const source = { line, ...(page === undefined ? {} : { page }), ...(warning ? { warning } : {}) };
    const issues: string[] = [];
    if (previewActivity) return { ...source, issues, previewActivity };
    if (error) issues.push(error);
    else if (!cells.some(cell => cell.trim())) issues.push('Blank row.');
    else if (cells.length !== columns.length) issues.push('Column count does not match the header.');
    if (issues.length) return { ...source, issues };

    const statuses = statusFields.map(index => cells[index].trim().toLowerCase());
    if (statuses.includes('pending')) return { ...source, issues: ['Pending: wait for the posted transaction.'] };
    if (statuses.includes('reversed')) return { ...source, issues: ['Reversed: the bank cancelled this transaction.'] };

    const date = statementDate(cells[mapping.date], mapping.dateFormat);
    const description = cells[mapping.description].trim();
    const category = mapping.category === undefined ? null : cells[mapping.category].trim() || null;
    if (!date) issues.push(`Date does not match ${mapping.dateFormat} or is not a calendar date.`);
    if (!description) issues.push('Description is missing.');
    if (category && category.length > 100) issues.push('Category must be at most 100 characters.');

    let amount: string | undefined;
    let type: 'income' | 'expense' | undefined;
    if (mapping.mode === 'signed') {
      const signed = statementAmount(cells[mapping.amount], currency);
      if (!signed || signed.amount === '0.00') issues.push('Enter a non-zero amount in the account currency, with up to 2 decimal places.');
      else {
        amount = signed.amount;
        type = signed.negative ? mapping.negative : mapping.negative === 'expense' ? 'income' : 'expense';
      }
    } else {
      const debit = statementAmount(cells[mapping.debit].trim() || '0', currency);
      const credit = statementAmount(cells[mapping.credit].trim() || '0', currency);
      if (!debit || !credit || debit.negative || credit.negative || (debit.amount === '0.00') === (credit.amount === '0.00')) {
        issues.push('Enter one positive debit or credit in the account currency; leave the other blank or zero.');
      } else {
        type = debit.amount === '0.00' ? 'income' : 'expense';
        amount = type === 'income' ? credit.amount : debit.amount;
      }
    }
    if (issues.length || !date || !amount || !type) return { ...source, issues };
    if (type === 'income' && [description, ...statuses, ...typeFields.map(index => cells[index])]
      .some(value => /\b(?:reversal|reversed)\b/i.test(value))) {
      return { ...source, transaction: { date, description, category, amount, type }, issues, reversalCredit: true };
    }
    return { ...source, transaction: { date, description, category, amount, type }, issues };
  });
  const valid = rows.filter(row => row.transaction).length;
  const previewOnly = rows.filter(row => row.previewActivity).length;
  return { rows, total: rows.length, valid, rejected: rows.length - valid - previewOnly, ...(previewOnly ? { previewOnly } : {}) };
}
