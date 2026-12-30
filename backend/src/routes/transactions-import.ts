import express, { type RequestHandler } from 'express';
import multer from 'multer';
import csv from 'csv-parser';
import { Readable } from 'stream';
import { createHash, randomUUID } from 'node:crypto';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import {
  combinedAccountColumn, combinedStatementSuffixes, normalizeStatement, readStatement, readStatementMapping, statementFileLimit, statementRowLimit,
  type StatementDocument, StatementPreviewError,
} from '../utils/statementPreview';
import { readPdfPaystub, readPdfStatement } from '../utils/pdfStatement';
import { candidateLimit, fuzzyStatementRows, maxDescriptionLength } from '../utils/statementSimilarity';
import { isCalendarDate, isDecimalAmount } from '../utils/financeValidation';
import { suggestStatementCategory } from '../utils/statementCategories';
import { loadTransactionCategoryMatcher } from '../utils/transactionCategoryMatching';
import { findStatementTransferMatches, isExplicitStatementTransfer } from '../utils/statementTransfers';
import type { Paystub } from '../utils/paystub';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const statementUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: statementFileLimit, files: 1, fields: 6, fieldSize: statementFileLimit },
}).single('file');

const uploadStatement: RequestHandler = (req, res, next) => {
  statementUpload(req, res, error => {
    if (error instanceof multer.MulterError) {
      res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
        error: error.code === 'LIMIT_FILE_SIZE' ? 'Statement files must be 1 MiB or smaller.' : 'Upload one CSV or PDF with valid preview options.',
      });
    } else if (error) {
      next(error);
    } else {
      next();
    }
  });
};

type StatementAccount = { id: string; name: string; currency: string };
type StoredStatementAccount = StatementAccount & { account_type: string; account_suffix?: string };
const statementAccountSql = `SELECT id, name, currency, account_type FROM financial_accounts WHERE id = $1 AND user_id = $2 AND NOT is_archived`;
const suffixAccountsSql = `SELECT id, name, currency, account_type, account_suffix FROM financial_accounts
  WHERE user_id = $1 AND NOT is_archived AND account_suffix IS NOT NULL ORDER BY id`;
const batchAccountSql = `jsonb_build_object('id', a.id, 'name', a.name, 'currency', b.currency) AS account`;
const batchAccountJoin = `FROM statement_import_batches b JOIN financial_accounts a ON a.id=b.account_id AND a.user_id=b.user_id`;
const historyPageSize = 20;
const fuzzyOption = () => body('fuzzy').optional().isString().bail().isIn(['true']);
const combinedOption = () => body('combined').optional().isIn(['true']);
const supportsReconciliation = (type: string) => ['checking', 'savings', 'cash'].includes(type);
const fileHash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
const headerSignature = (columns: string[]) => createHash('sha256').update(JSON.stringify(columns)).digest('hex');
const templateFields = 'id, name, header_signature, mapping';
const templatePath = '/accounts/:accountId/csv-templates';
const isPdf = (file: Express.Multer.File) =>
  /\.pdf$/i.test(file.originalname) || file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
const validateStatementCurrency = (statement: StatementDocument, currency: string) => {
  if (statement.pdfLayout && currency !== 'USD') {
    throw new StatementPreviewError('This PDF layout uses USD. Choose a USD destination account; amounts are not converted.');
  }
};
function routeCombinedStatement(statement: StatementDocument, accounts: StoredStatementAccount[]) {
  const suffixes = combinedStatementSuffixes(statement);
  const destinations = new Map<string, StoredStatementAccount | null>();
  for (const account of accounts) {
    if (!account.account_suffix) continue;
    destinations.set(account.account_suffix, destinations.has(account.account_suffix) ? null : account);
  }
  const assigned = new Map<string, StatementDocument['records']>();
  const unmatched: { line: number; page?: number; suffix?: string; reason: string }[] = [];
  for (const [index, record] of statement.records.entries()) {
    const suffix = suffixes[index];
    const account = suffix && destinations.get(suffix);
    if (!account || (statement.pdfLayout && account.currency !== 'USD')) {
      unmatched.push({ line: record.line, page: record.page, suffix, reason: record.error ??
        (account ? 'PDF amounts require a USD destination account.' : !suffix ? 'No verified account ending.' :
          destinations.has(suffix) ? 'More than one active account has this ending.' : 'No active account has this ending.') });
      continue;
    }
    const records = assigned.get(account.id) ?? [];
    records.push(record);
    assigned.set(account.id, records);
  }
  return { assigned, unmatched };
}
const parseMappedStatement = (statement: StatementDocument, mapping: string, currency: string, pdf: boolean, combined = false, pdfCategories = true) => {
  if (mapping.length > 2048) throw new StatementPreviewError('Choose valid statement preview options.');
  validateStatementCurrency(statement, currency);
  const dateFormat = !statement.pdfLayout ? undefined : statement.pdfLayout === 'activity-with-balance' ? 'MM/DD/YYYY' : 'YYYY-MM-DD';
  const fields = readStatementMapping(mapping, statement.columns.length, pdf, dateFormat);
  if (combined && !pdf && Object.values(fields).includes(combinedAccountColumn(statement.columns))) {
    throw new StatementPreviewError('The account number column can only be used to route combined transactions.');
  }
  const result = normalizeStatement(statement, fields, currency);
  for (const row of result.rows) {
    const transaction = row.transaction;
    if (!transaction) continue;
    const { description, type } = transaction;
    if (isExplicitStatementTransfer(description) ||
      /^(?:ach deposit from one finance\b|ach withdrawal .*\b(?:payment|moneyline|affirm\.com)\b)/i.test(description)) {
      row.warning ??= 'Possible transfer or repayment. Leave it unselected if you plan to record it separately.';
    }
    if (pdf && pdfCategories && !row.warning && !transaction.category) {
      transaction.category = suggestStatementCategory(description, type);
    }
  }
  const bankIds = new Map<number, string>();
  if (!pdf) {
    const indices = statement.columns.flatMap((name, index) =>
      /^(?:fitid|(?:bank[ _-]*)?transaction[ _-]*id)$/i.test(name.trim()) ? [index] : []);
    if (indices.length > 1) throw new StatementPreviewError('Keep only one FITID or Transaction ID column.');
    if (indices.length) {
      for (const record of statement.records) {
        const value = record.cells[indices[0]]?.trim();
        if (value) bankIds.set(record.line, createHash('sha256').update(value).digest('hex'));
      }
    }
  }
  return { result, bankIds };
};

async function bankMatches(bankIds: Map<number, string>, accountId: string, userId: string | undefined) {
  type Saved = { hash: string; id: string; amount: string; date: string; type: string; currency: string; description: string | null };
  const matches = new Map<string, Omit<Saved, 'hash'>>();
  if (!bankIds.size) return matches;
  const { rows } = await pool.query<Saved>(`
    SELECT b.bank_id_hash AS hash, t.id, t.amount::text AS amount, t.type, t.currency, t.description,
           to_char(t.transaction_date, 'YYYY-MM-DD') AS date
      FROM statement_bank_ids b JOIN transactions t ON t.id=b.transaction_id AND t.user_id=b.user_id
     WHERE b.user_id=$1 AND b.account_id=$2 AND b.bank_id_hash=ANY($3::char(64)[])`,
  [userId, accountId, [...bankIds.values()]]);
  for (const { hash, ...saved } of rows) matches.set(hash, saved);
  return matches;
}

function categoryOverrides(input: unknown, selected: Set<number>) {
  const overrides = new Map<number, string>();
  if (input === undefined) return overrides;
  const error = () => new StatementPreviewError('Category edits must be for selected rows and contain at most 100 characters.');
  let entries: unknown;
  try { entries = typeof input === 'string' ? JSON.parse(input) : null; }
  catch { throw error(); }
  if (!Array.isArray(entries) || entries.length > selected.size) throw error();
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) throw error();
    const [line, value] = entry;
    if (!Number.isSafeInteger(line) || !selected.has(line) || overrides.has(line) ||
        typeof value !== 'string' || value.length > 100 || value.includes('\0')) throw error();
    overrides.set(line, value.trim());
  }
  return overrides;
}
const approvedRows = (input: unknown) => {
  let lines: unknown;
  try { lines = typeof input === 'string' ? JSON.parse(input) : null; }
  catch { throw new StatementPreviewError('Choose valid rows to import.'); }
  if (!Array.isArray(lines) || !lines.length || lines.length > statementRowLimit ||
      lines.some(line => !Number.isSafeInteger(line) || line < 2) ||
      new Set(lines).size !== lines.length) throw new StatementPreviewError('Choose one or more valid rows to import.');
  return new Set<number>(lines);
};

async function findSimilarRows(result: ReturnType<typeof normalizeStatement>, account: StatementAccount, userId: string | undefined, fuzzy: boolean) {
  type Saved = { id: string; date: string; amount: string; type: string; description: string };
  const savedMatches = new Map<number, Saved>();
  const candidates = result.rows.flatMap(row => row.transaction ? [{ line: row.line, ...row.transaction }] : []);
  if (!candidates.length) return { exact: new Set<number>(), descriptions: new Set<number>(), savedMatches };
  const inputs = [userId, account.id, JSON.stringify(candidates)];
  const exactQuery = pool.query<Omit<Saved, 'id'> & { line: number; id: string | null }>(`
    WITH inputs AS (
      SELECT *, count(*) OVER (PARTITION BY date, amount, description, type) AS repeats
      FROM jsonb_to_recordset($3::jsonb) AS mapped(line integer, date date, amount numeric, description text, type text)
    )
    SELECT i.line, saved.id, i.date::text, i.amount::text, i.type, i.description
    FROM inputs i LEFT JOIN LATERAL (
      SELECT t.id FROM transactions t WHERE t.user_id=$1 AND t.financial_account_id=$2
        AND t.transaction_date=i.date AND t.amount=i.amount AND t.description=i.description AND t.type=i.type
      ORDER BY t.id LIMIT 1
    ) saved ON true WHERE i.repeats > 1 OR saved.id IS NOT NULL`, inputs);
  const descriptionQuery = fuzzy ? pool.query<Saved>(`
    SELECT i.date::text AS date, i.amount::text AS amount, i.type, matches.description, matches.id
    FROM (SELECT DISTINCT date, amount, type FROM jsonb_to_recordset($3::jsonb) AS mapped(date date, amount numeric, type text)) i
    CROSS JOIN LATERAL (
      SELECT t.description, t.id FROM transactions t
      WHERE t.user_id=$1 AND t.financial_account_id=$2 AND t.transaction_date=i.date
        AND t.amount=i.amount AND t.type=i.type AND char_length(t.description) BETWEEN 6 AND $4
      ORDER BY t.id LIMIT $5
    ) matches`, [...inputs, maxDescriptionLength, candidateLimit]) : null;
  const [exact, descriptions] = await Promise.all([exactQuery, descriptionQuery]);
  const fuzzyRows = descriptions ? fuzzyStatementRows(candidates, descriptions.rows, savedMatches) : new Set<number>();
  for (const { line, id, ...match } of exact.rows) if (id) savedMatches.set(line, { id, ...match });
  return {
    exact: new Set(exact.rows.map(row => row.line)),
    descriptions: fuzzyRows,
    savedMatches,
  };
}

router.post('/account-preview', authenticate, uploadStatement,
  body('account_id').optional().isString().bail().isUUID(), fuzzyOption(), combinedOption(), async (req: AuthRequest, res) => {
  const { account_id: accountId, mapping, fuzzy, combined } = req.body ?? {};
  if (!validationResult(req).isEmpty() || !req.file ||
      (!accountId && (combined !== 'true' || mapping !== undefined)) ||
      (mapping !== undefined && typeof mapping !== 'string')) {
    return res.status(400).json({ error: 'Select a destination account and upload one CSV or PDF.' });
  }
  try {
    const { rows } = combined === 'true'
      ? await pool.query<StoredStatementAccount>(suffixAccountsSql, [req.userId])
      : await pool.query<StoredStatementAccount>(statementAccountSql, [accountId, req.userId]);
    const destination = rows.find(row => row.id === accountId);
    if (combined !== 'true' && !destination) return res.status(404).json({ error: 'Active destination account not found.' });
    const pdf = isPdf(req.file);
    let statement = pdf ? await readPdfStatement(req.file.buffer, fuzzy === 'true', combined === 'true') : readStatement(req.file.buffer);
    if (!statement.records.length) throw new StatementPreviewError('The CSV has headers but no data rows.');
    if (combined === 'true') {
      const { assigned, unmatched } = routeCombinedStatement(statement, rows);
      if (!accountId) return res.json({
        columns: statement.columns, ...(pdf ? { format: 'pdf', pdfLayout: statement.pdfLayout } : {}),
        matches: rows.flatMap(({ id, name, currency, account_suffix }) => {
          const records = assigned.get(id);
          return records ? [{ id, name, currency, suffix: account_suffix, count: records.length }] : [];
        }),
        unmatched,
      });
      const records = assigned.get(accountId);
      if (!records?.length) throw new StatementPreviewError('No rows uniquely match this destination account.');
      statement = { ...statement, records };
    }
    if (!destination) return res.status(404).json({ error: 'Active destination account not found.' });
    const { id, name, currency } = destination;
    const account = { id, name, currency };
    if (mapping === undefined) {
      validateStatementCurrency(statement, account.currency);
      if (pdf) return res.json({ account, columns: statement.columns, format: 'pdf', pdfLayout: statement.pdfLayout });
      const { rows: templates } = await pool.query(`SELECT ${templateFields} FROM statement_csv_templates
        WHERE user_id = $1 AND account_id = $2 ORDER BY lower(name), id`, [req.userId, account.id]);
      return res.json({ account, columns: statement.columns, header_signature: headerSignature(statement.columns), templates });
    }
    const { result, bankIds } = parseMappedStatement(statement, mapping, account.currency, pdf, combined === 'true', false);
    const missingCategory = (category: string | null) => !category?.trim() || /^uncategorized$/i.test(category.trim());
    const transferCandidates = result.rows.flatMap(({ line, transaction }) =>
      transaction && isExplicitStatementTransfer(transaction.description)
        ? [{ line, date: transaction.date, type: transaction.type, amount: transaction.amount }] : []);
    const [similar, existing, transferMatches, saved, matchCategory] = await Promise.all([
      findSimilarRows(result, account, req.userId, fuzzy === 'true'),
      pool.query<{ id: string }>(`SELECT id FROM statement_import_batches
        WHERE user_id=$1 AND account_id=$2 AND file_sha256=$3`, [req.userId, account.id, fileHash(req.file.buffer)]),
      findStatementTransferMatches(req.userId, account, transferCandidates),
      bankMatches(bankIds, account.id, req.userId),
      result.rows.some(row => row.transaction && missingCategory(row.transaction.category))
        ? loadTransactionCategoryMatcher(pool, req.userId, account.currency) : undefined,
    ]);
    const firstLine = new Map<string, number>();
    const repeated = new Set<string>();
    let blocked = 0;
    for (const row of result.rows) {
      const hash = bankIds.get(row.line);
      if (!row.transaction || !hash) continue;
      if (saved.has(hash)) blocked++;
      if (firstLine.has(hash)) repeated.add(hash);
      else firstLine.set(hash, row.line);
    }
    res.json({ account, ...result, valid: result.valid - blocked, blocked, existingBatchId: existing.rows[0]?.id ?? null,
      rows: result.rows.map(row => {
        const hash = row.transaction && bankIds.get(row.line);
        const bankMatch = hash && saved.get(hash);
        if (bankMatch) return { ...row, bankMatch, similar: true };
        const transaction = row.transaction;
        const categoryMatch = transaction && missingCategory(transaction.category) && matchCategory
          ? matchCategory({ description: transaction.description, kind: transaction.type, currency: account.currency, account_id: account.id })
          : undefined;
        if (transaction && categoryMatch) {
          if ('suggestion' in categoryMatch) transaction.category = categoryMatch.suggestion.category;
          else if (pdf && !row.warning && !transaction.category && categoryMatch.reason === 'no_match') {
            transaction.category = suggestStatementCategory(transaction.description, transaction.type);
          }
        }
        const repeatedIdLine = hash && repeated.has(hash) ? firstLine.get(hash) : undefined;
        const exact = similar.exact.has(row.line);
        const near = similar.descriptions.has(row.line);
        const transferMatch = transferMatches.get(row.line);
        const savedMatch = similar.savedMatches.get(row.line);
        return { ...row, repeatedIdLine, similar: exact || near || !!repeatedIdLine, ...(!exact && near ? { similarDescription: true } : {}),
          ...(savedMatch && { savedMatch }),
          ...(categoryMatch && ('suggestion' in categoryMatch || categoryMatch.reason === 'conflicting_history') && { categoryMatch }),
          ...(transferMatch ? { transferMatch } : {}) };
      }) });
  } catch (error) {
    if (error instanceof StatementPreviewError) return res.status(error.status).json({ error: error.message });
    console.error('Statement preview failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not preview the statement.' });
  }
});

const saveCsvTemplate: RequestHandler = async (request, res) => {
  const req: AuthRequest = request;
  const { accountId, templateId } = req.params;
  const { name, mapping } = req.body ?? {};
  if (!validationResult(req).isEmpty() || !req.file || isPdf(req.file) ||
      typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 100 || name.includes('\0') ||
      typeof mapping !== 'string' || mapping.length > 2048) {
    res.status(400).json({ error: 'Choose a name up to 100 characters and provide a mapped CSV statement.' });
    return;
  }
  try {
    const { rows: [account] } = await pool.query<StatementAccount>(statementAccountSql, [accountId, req.userId]);
    if (!account) {
      res.status(404).json({ error: 'Active destination account not found.' });
      return;
    }
    const statement = readStatement(req.file.buffer);
    if (statement.columns.some(column => !column) || new Set(statement.columns).size !== statement.columns.length) {
      throw new StatementPreviewError('To save a template, CSV column headers must be nonempty and unique.');
    }
    const parsedMapping = readStatementMapping(mapping, statement.columns.length, false);
    if (!normalizeStatement(statement, parsedMapping, account.currency).valid) {
      throw new StatementPreviewError('Preview at least one valid CSV row before saving a template.');
    }
    const values = [req.userId, accountId, name.trim(), headerSignature(statement.columns), parsedMapping];
    const { rows: [template] } = templateId
      ? await pool.query(`UPDATE statement_csv_templates t SET name = $3, header_signature = $4, mapping = $5
          WHERE t.user_id = $1 AND t.account_id = $2 AND t.id = $6 AND EXISTS (
            SELECT 1 FROM financial_accounts a WHERE a.id = t.account_id AND a.user_id = t.user_id AND NOT a.is_archived
          )
          RETURNING ${templateFields}`, [...values, templateId])
      : await pool.query(`INSERT INTO statement_csv_templates (user_id, account_id, currency, name, header_signature, mapping)
          SELECT user_id, id, currency, $3, $4, $5 FROM financial_accounts WHERE user_id = $1 AND id = $2 AND NOT is_archived
          RETURNING ${templateFields}`, values);
    if (!template) {
      res.status(404).json({ error: 'CSV template or active account not found.' });
      return;
    }
    res.status(templateId ? 200 : 201).json(template);
  } catch (error) {
    if (error instanceof StatementPreviewError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
      res.status(409).json({ error: 'This account already has a CSV template with that name.' });
      return;
    }
    console.error('Save statement CSV template failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not save the CSV template.' });
  }
};

router.post(templatePath, authenticate, uploadStatement, param('accountId').isUUID(), saveCsvTemplate);
router.put(`${templatePath}/:templateId`, authenticate, uploadStatement,
  param('accountId').isUUID(), param('templateId').isUUID(), saveCsvTemplate);
router.delete(`${templatePath}/:templateId`, authenticate,
  param('accountId').isUUID(), param('templateId').isUUID(), async (req: AuthRequest, res) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid CSV template.' });
    try {
      const deleted = await pool.query(`DELETE FROM statement_csv_templates WHERE user_id = $1 AND account_id = $2 AND id = $3`,
        [req.userId, req.params.accountId, req.params.templateId]);
      if (!deleted.rowCount) return res.status(404).json({ error: 'CSV template not found.' });
      res.sendStatus(204);
    } catch (error) {
      console.error('Delete statement CSV template failed:', error instanceof Error ? error.name : 'Unknown error');
      res.status(500).json({ error: 'Could not delete the CSV template.' });
    }
  });

router.post('/account-import', authenticate, uploadStatement,
  body('account_id').isString().bail().isUUID(), fuzzyOption(), combinedOption(), async (req: AuthRequest, res) => {
  const { account_id: accountId, mapping, selected_lines: selectedLines, category_overrides, fuzzy, combined } = req.body ?? {};
  if (!validationResult(req).isEmpty() || !req.file || typeof mapping !== 'string') {
    return res.status(400).json({ error: 'Select an account and preview the statement before importing.' });
  }
  try {
    const selected = approvedRows(selectedLines);
    const categories = categoryOverrides(category_overrides, selected);
    const pdf = isPdf(req.file);
    if (pdf && !(await pool.query(statementAccountSql, [accountId, req.userId])).rows.length) {
      return res.status(404).json({ error: 'Active destination account not found.' });
    }
    const document = pdf ? await readPdfStatement(req.file.buffer, fuzzy === 'true', combined === 'true') : readStatement(req.file.buffer);
    const digest = fileHash(req.file.buffer);
    const client = await pool.connect();
    let discardConnection = false;
    try {
      await client.query('BEGIN');
      const { rows: accounts } = combined === 'true'
        ? await client.query<StoredStatementAccount>(`${suffixAccountsSql} FOR SHARE`, [req.userId])
        : await client.query<StoredStatementAccount>(`${statementAccountSql} FOR SHARE`, [accountId, req.userId]);
      const storedAccount = accounts.find(row => row.id === accountId);
      if (!storedAccount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Active destination account not found.' });
      }
      const { account_type, id: destinationId, name, currency } = storedAccount;
      const account = { id: destinationId, name, currency };
      const routed = combined === 'true' ? routeCombinedStatement(document, accounts).assigned.get(accountId) : document.records;
      if (!routed?.length) throw new StatementPreviewError('No rows uniquely match this destination account.');
      const { result, bankIds } = parseMappedStatement({ ...document, records: routed }, mapping, account.currency, pdf, combined === 'true');
      const toSave = result.rows.flatMap(({ line, transaction }) =>
        transaction && selected.has(line) ? [{
          id: randomUUID(), line, ...transaction,
          category: categories.has(line) ? categories.get(line) || null : transaction.category,
        }] : []);
      if (toSave.length !== selected.size) throw new StatementPreviewError('Only valid rows from this statement may be selected.');
      const rows = result.rows.map(({ line, page, issues, previewActivity }) => {
        const source = page === undefined ? { line } : { line, page };
        return selected.has(line) ? { ...source, status: 'imported', reasons: [] }
          : issues.length ? { ...source, status: 'rejected', reasons: issues }
            : { ...source, status: 'skipped', reasons: [previewActivity ? 'Preview-only activity.' : 'Not selected.'] };
      });
      const report = { total: result.total, imported: toSave.length, rejected: result.rejected,
        skipped: result.total - result.rejected - toSave.length, rows };
      const batch = await client.query<{ id: string; created_at: string }>(`
        INSERT INTO statement_import_batches (user_id, account_id, currency, file_sha256, report)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (user_id, account_id, file_sha256) DO NOTHING RETURNING id, created_at`,
      [req.userId, account.id, account.currency, digest, report]);
      if (!batch.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This file was already imported into this account. No rows were added.' });
      }
      const { id, created_at } = batch.rows[0];
      await client.query(`
        INSERT INTO transactions (id, user_id, type, amount, category, description, transaction_date,
          currency, financial_account_id, statement_import_batch_id, statement_row_line)
        SELECT r.id,$1,r.type,r.amount,COALESCE(r.category,'Uncategorized'),r.description,r.date,$2,$3,$4,r.line
        FROM jsonb_to_recordset($5::jsonb) AS r(id uuid, line integer, type text, amount numeric,
          category text, description text, date date)`, [req.userId, account.currency, account.id, id, JSON.stringify(toSave)]);
      const keys = toSave.flatMap(row => {
        const hash = bankIds.get(row.line);
        return hash ? [{ hash, id: row.id }] : [];
      });
      if (keys.length) {
        const inserted = await client.query(`
          INSERT INTO statement_bank_ids (user_id, account_id, currency, bank_id_hash, transaction_id)
          SELECT $1,$2,$3,r.hash,r.id FROM jsonb_to_recordset($4::jsonb) AS r(hash text, id uuid)
          ORDER BY r.hash ON CONFLICT (user_id, account_id, bank_id_hash) DO NOTHING`,
        [req.userId, account.id, account.currency, JSON.stringify(keys)]);
        if (inserted.rowCount !== keys.length) {
          throw new StatementPreviewError('A bank transaction ID is repeated or already saved. No rows were imported. Preview again and select only new rows.', 409);
        }
      }
      await client.query('COMMIT');
      res.status(201).json({ id, created_at, undone_at: null, account, reconciliation_supported: supportsReconciliation(account_type), ...report });
    } catch (error) {
      try { await client.query('ROLLBACK'); }
      catch (rollbackError) {
        discardConnection = true;
        console.error('Statement import rollback failed:', rollbackError instanceof Error ? rollbackError.name : 'Unknown error');
        throw error;
      }
      throw error;
    } finally {
      client.release(discardConnection);
    }
  } catch (error) {
    if (error instanceof StatementPreviewError) return res.status(error.status).json({ error: error.message });
    console.error('Statement import failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not import the statement. Check the preview before retrying.' });
  }
});

const paystubLimit = 50;
const paystubMatch = `t.type = 'income' AND t.currency = 'USD'
 AND t.amount = (d.deposit->>'amount')::numeric
 AND t.transaction_date BETWEEN p.pay_date - 3 AND p.pay_date + 3
 AND (a.account_suffix IS NULL OR a.account_suffix = d.deposit->>'suffix')`;
const payrollAccountMatch = `NOT a.is_archived AND a.currency = 'USD'
 AND a.account_type IN ('checking', 'savings') AND a.account_suffix = d.deposit->>'suffix'`;

const autoMatchPaystub = (source: 'saved' | 'target') => `
  account_matches AS (
    SELECT p.id AS paystub_id, d.ordinal, a.id AS account_id,
      count(*) OVER (PARTITION BY p.id, d.ordinal) AS account_count
    FROM ${source} p
    CROSS JOIN LATERAL jsonb_array_elements(p.summary->'deposits') WITH ORDINALITY AS d(deposit, ordinal)
    JOIN financial_accounts a ON a.user_id = p.user_id AND ${payrollAccountMatch}
  ),
  matches AS (
    SELECT p.id AS paystub_id, d.ordinal - 1 AS deposit_index, t.id AS transaction_id,
      count(*) OVER (PARTITION BY p.id, d.ordinal) AS deposit_matches,
      count(*) OVER (PARTITION BY t.id) AS transaction_matches
    FROM ${source} p
    CROSS JOIN LATERAL jsonb_array_elements(p.summary->'deposits') WITH ORDINALITY AS d(deposit, ordinal)
    JOIN account_matches m ON m.paystub_id = p.id AND m.ordinal = d.ordinal AND m.account_count = 1
    JOIN financial_accounts a ON a.id = m.account_id
    JOIN transactions t ON t.user_id = p.user_id AND t.financial_account_id = m.account_id AND ${paystubMatch}
  ),
  linked AS (
    INSERT INTO paystub_deposit_links (paystub_id, deposit_index, transaction_id)
    SELECT paystub_id, deposit_index, transaction_id FROM matches
    WHERE deposit_matches = 1 AND transaction_matches = 1
    ORDER BY transaction_id
    ON CONFLICT DO NOTHING
    RETURNING 1
  )`;

router.get('/paystubs/:id/deposits', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a saved paystub.' });
  try {
    const result = await pool.query(`
      SELECT COALESCE(json_agg(json_build_object(
        'index', d.ordinal - 1, 'linked_id', l.transaction_id, 'candidates', candidates.items,
        'account_match_count', accounts.match_count, 'matched_account', accounts.matched_account
      ) ORDER BY d.ordinal) FILTER (WHERE d.ordinal IS NOT NULL), '[]'::json) AS deposits
      FROM paystub_imports p
      LEFT JOIN LATERAL jsonb_array_elements(p.summary->'deposits') WITH ORDINALITY AS d(deposit, ordinal) ON TRUE
      LEFT JOIN paystub_deposit_links l ON l.paystub_id = p.id AND l.deposit_index = d.ordinal - 1
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS match_count,
          CASE WHEN count(*) = 1 THEN min(a.name) END AS matched_account
        FROM financial_accounts a WHERE a.user_id = p.user_id AND ${payrollAccountMatch}
      ) accounts ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(json_agg(m ORDER BY m.linked DESC, m.date DESC, m.id), '[]'::json) AS items
        FROM (
          SELECT t.id, to_char(t.transaction_date, 'YYYY-MM-DD') AS date, t.description, a.name AS account_name,
            (t.id IS NOT DISTINCT FROM l.transaction_id) AS linked
          FROM transactions t LEFT JOIN financial_accounts a ON a.id = t.financial_account_id AND a.user_id = p.user_id
          WHERE t.user_id = p.user_id AND (t.id = l.transaction_id OR (
            ${paystubMatch} AND NOT EXISTS (SELECT 1 FROM paystub_deposit_links taken WHERE taken.transaction_id = t.id)
          ))
          ORDER BY linked DESC, t.transaction_date DESC, t.id LIMIT 15
        ) m
      ) candidates ON TRUE
      WHERE p.id = $1 AND p.user_id = $2 GROUP BY p.id`, [req.params.id, req.userId]);
    if (!result.rows.length) return res.status(404).json({ error: 'Saved paystub not found.' });
    res.json(result.rows[0].deposits);
  } catch (error) {
    console.error('Paystub deposit matches failed:', error);
    res.status(500).json({ error: 'Could not load matching deposits.' });
  }
});

router.post('/paystubs/:id/deposits', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a saved paystub.' });
  try {
    const { rows: [result] } = await pool.query<{ auto_linked_deposits: number }>(`
      WITH target AS (
        SELECT id, user_id, pay_date, summary FROM paystub_imports WHERE id = $1 AND user_id = $2
      ), ${autoMatchPaystub('target')}
      SELECT (SELECT count(*)::int FROM linked) AS auto_linked_deposits FROM target`, [req.params.id, req.userId]);
    if (!result) return res.status(404).json({ error: 'Saved paystub not found.' });
    return res.json(result);
  } catch (error) {
    console.error('Automatic paystub matching failed:', error instanceof Error ? error.name : 'Unknown error');
    return res.status(500).json({ error: 'Could not check for matching deposits.' });
  }
});

router.put('/paystubs/:id/deposits/:index', authenticate,
  param('id').isUUID(), param('index').isInt({ min: 0, max: 10000 }),
  body('transaction_id').custom(value => value === null || typeof value === 'string').bail()
    .if((value: unknown) => value !== null).isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid paystub deposit and transaction.' });
  const { id, index } = req.params;
  const transactionId: string | null = req.body.transaction_id;
  try {
    if (transactionId === null) {
      const { rowCount } = await pool.query(`DELETE FROM paystub_deposit_links l USING paystub_imports p
        WHERE l.paystub_id = p.id AND p.id = $1 AND p.user_id = $2 AND l.deposit_index = $3`, [id, req.userId, index]);
      if (!rowCount) return res.status(404).json({ error: 'Linked deposit not found.' });
    } else {
      const { rowCount } = await pool.query(`INSERT INTO paystub_deposit_links (paystub_id, deposit_index, transaction_id)
        SELECT p.id, $3::int, t.id FROM paystub_imports p
        CROSS JOIN LATERAL (SELECT p.summary->'deposits'->$3::int AS deposit) d
        JOIN transactions t ON t.id = $4 AND t.user_id = p.user_id
        LEFT JOIN financial_accounts a ON a.id = t.financial_account_id AND a.user_id = p.user_id
        WHERE p.id = $1 AND p.user_id = $2 AND ${paystubMatch}
        ON CONFLICT (paystub_id, deposit_index) DO UPDATE SET transaction_id = EXCLUDED.transaction_id`,
      [id, req.userId, index, transactionId]);
      if (!rowCount) return res.status(400).json({ error: 'This transaction does not match the saved deposit.' });
    }
    res.sendStatus(204);
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
      return res.status(409).json({ error: 'That transaction is already linked to a paystub deposit.' });
    }
    console.error('Save paystub deposit link failed:', error);
    res.status(500).json({ error: 'Could not save the paystub deposit link.' });
  }
});

router.get('/paystubs/years', authenticate, async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query<{ year: number }>(
      `SELECT DISTINCT EXTRACT(YEAR FROM pay_date)::int AS year FROM paystub_imports WHERE user_id = $1 ORDER BY year DESC`,
      [req.userId]);
    res.json(rows.map(({ year }) => year));
  } catch (error) {
    console.error('Payroll years failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not load payroll years.' });
  }
});

router.get('/paystubs', authenticate, query('year').optional().isInt({ min: 1900, max: 9998 }), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid payroll year.' });
  try {
    const year = req.query.year === undefined ? null : Number(req.query.year);
    const { rows } = await pool.query<{ id: string; summary: Paystub; linked_deposits: number; matched_accounts: number }>(
      `SELECT p.id, p.summary,
        (SELECT count(*)::int FROM paystub_deposit_links l WHERE l.paystub_id = p.id) AS linked_deposits,
        (SELECT count(*)::int
          FROM jsonb_array_elements(p.summary->'deposits') d(deposit)
          WHERE (SELECT count(*) FROM financial_accounts a WHERE a.user_id = p.user_id AND ${payrollAccountMatch}) = 1
        ) AS matched_accounts
        FROM paystub_imports p WHERE p.user_id=$1
        AND ($3::int IS NULL OR (p.pay_date >= make_date($3, 1, 1) AND p.pay_date < make_date($3 + 1, 1, 1)))
        ORDER BY p.pay_date DESC, p.id LIMIT $2`, [req.userId, year === null ? paystubLimit : null, year]);
    res.json(rows.map(({ id, summary, linked_deposits, matched_accounts }) => ({ id, ...summary, linked_deposits, matched_accounts })));
  } catch (error) {
    console.error('Paystub history failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not load saved paystubs.' });
  }
});

const paystubDetailPatch = (period: '' | "->'ytd'") => {
  const saved = `paystub_imports.summary${period}`;
  const incoming = `EXCLUDED.summary${period}`;
  return ['items', 'deductions'].map(key => {
    const list = `COALESCE(${saved}->'${key}', '[]'::jsonb)`;
    return `COALESCE((
      SELECT jsonb_build_object('${key}', ${list} || jsonb_agg(entry ORDER BY position))
      FROM jsonb_array_elements(${incoming}->'${key}') WITH ORDINALITY AS detail(entry, position)
      WHERE NOT (${list} @> jsonb_build_array(entry - 'amount'))
      HAVING count(*) > 0
    ), '{}'::jsonb)`;
  }).join(' || ');
};
const currentPaystubPatch = paystubDetailPatch('');
const ytdPaystubPatch = paystubDetailPatch("->'ytd'");

for (const stage of ['preview', 'import'] as const) {
  router.post(`/paystubs/${stage}`, authenticate, uploadStatement, async (req: AuthRequest, res) => {
    if (!req.file || !isPdf(req.file)) return res.status(400).json({ error: 'Choose one text-based PDF paystub.' });
    try {
      const summary = await readPdfPaystub(req.file.buffer);
      if (stage === 'preview') {
        const { rows: deposit_accounts } = await pool.query(`
          SELECT count(a.id)::int AS account_match_count,
            CASE WHEN count(a.id) = 1 THEN min(a.name) END AS matched_account
          FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS d(deposit, ordinal)
          LEFT JOIN financial_accounts a ON a.user_id = $1 AND ${payrollAccountMatch}
          GROUP BY d.ordinal ORDER BY d.ordinal`, [req.userId, JSON.stringify(summary.deposits)]);
        return res.json({ ...summary, deposit_accounts });
      }
      const hash = fileHash(req.file.buffer);
      const { rows: [saved] } = await pool.query<{ id: string; summary: Paystub; auto_linked_deposits: number }>(`
        WITH saved AS (
          INSERT INTO paystub_imports (user_id, file_sha256, pay_date, summary) VALUES ($1,$2,$3,$4)
        ON CONFLICT (user_id, file_sha256) DO UPDATE
          SET summary = paystub_imports.summary
            || CASE WHEN NOT (paystub_imports.summary ? 'ytd') THEN jsonb_build_object('ytd', EXCLUDED.summary->'ytd')
                    ELSE jsonb_build_object('ytd', (paystub_imports.summary->'ytd') || ${ytdPaystubPatch}) END
            || ${currentPaystubPatch}
          WHERE NOT (paystub_imports.summary ? 'ytd')
            OR (${currentPaystubPatch}) <> '{}'::jsonb OR (${ytdPaystubPatch}) <> '{}'::jsonb
          RETURNING id, user_id, pay_date, summary
        ), ${autoMatchPaystub('saved')}
        SELECT id, summary, (SELECT count(*)::int FROM linked) AS auto_linked_deposits FROM saved`,
      [req.userId, hash, summary.pay_date, summary]);
      if (!saved) {
        const { rows: [existing] } = await pool.query<{ id: string; summary: Paystub }>(
          'SELECT id, summary FROM paystub_imports WHERE user_id = $1 AND file_sha256 = $2', [req.userId, hash]);
        if (!existing) return res.status(409).json({ error: 'The saved paystub changed. Preview the PDF again.' });
        return res.json({ id: existing.id, ...existing.summary, auto_linked_deposits: 0 });
      }
      return res.status(201).json({ id: saved.id, ...saved.summary, auto_linked_deposits: saved.auto_linked_deposits });
    } catch (error) {
      if (error instanceof StatementPreviewError) return res.status(error.status).json({ error: error.message });
      console.error('Paystub processing failed:', error instanceof Error ? error.name : 'Unknown error');
      return res.status(500).json({ error: 'Could not process the paystub.' });
    }
  });
}

router.get('/batches', authenticate, query('page').optional().isString().bail().isInt({ min: 1, max: 1000000 }), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid import history page.' });
  const page = Number(req.query.page ?? 1);
  try {
    const { rows } = await pool.query(`
      SELECT b.id, b.created_at, b.undone_at, ${batchAccountSql},
        (b.report->>'imported')::int AS imported, (b.report->>'skipped')::int AS skipped,
        (b.report->>'rejected')::int AS rejected,
        CASE WHEN (b.report->'rows'->0) ? 'page' THEN 'PDF' ELSE 'CSV' END AS format
      ${batchAccountJoin}
      WHERE b.user_id=$1 ORDER BY b.created_at DESC, b.id DESC LIMIT $2 OFFSET $3`,
    [req.userId, historyPageSize + 1, (page - 1) * historyPageSize]);
    res.json({ batches: rows.slice(0, historyPageSize), hasMore: rows.length > historyPageSize });
  } catch (error) {
    console.error('Statement import history failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not load import history.' });
  }
});

router.get('/batches/:id', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid import report ID.' });
  try {
    const { rows: [batch] } = await pool.query(`
      SELECT b.id, b.created_at, b.undone_at, b.report, a.account_type, ${batchAccountSql}
      ${batchAccountJoin}
      WHERE b.id=$1 AND b.user_id=$2`, [req.params.id, req.userId]);
    if (!batch) return res.status(404).json({ error: 'Import report not found.' });
    const { report, account_type, ...metadata } = batch;
    res.json({ ...metadata, reconciliation_supported: supportsReconciliation(account_type), ...report });
  } catch (error) {
    console.error('Statement report failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not load the import report.' });
  }
});

type ReconciliationTotals = {
  account_type: string;
  currency: string;
  opening_as_of: string;
  opening_balance: string | null;
  closing_balance: string | null;
  money_in: string;
  money_out: string;
  transaction_count: number;
  expected_closing: string | null;
  difference: string | null;
};

router.post('/batches/:id/reconciliation', authenticate, param('id').isUUID(),
  body('start_date').custom(isCalendarDate),
  body('end_date').custom(isCalendarDate),
  body('opening_balance').optional().custom(isDecimalAmount),
  body('closing_balance').optional().custom(isDecimalAmount),
  async (req: AuthRequest, res) => {
    const { start_date: start, end_date: end, opening_balance: opening, closing_balance: closing } = req.body ?? {};
    if (!validationResult(req).isEmpty() || start <= '0001-01-01' || start > end) {
      return res.status(400).json({ error: 'Choose a valid statement date range and enter balances as decimal amounts with at most two decimal places.' });
    }
    try {
      const { rows: [totals] } = await pool.query<ReconciliationTotals>(`
        WITH context AS (
          SELECT b.user_id, b.account_id, b.currency, a.account_type
          ${batchAccountJoin}
          WHERE b.user_id=$1 AND b.id=$2
        ), totals AS (
          SELECT c.account_type, c.currency,
            COALESCE($5::numeric(18,2), (
              SELECT balance FROM financial_account_balances
              WHERE account_id=c.account_id AND balance_as_of=$3::date-1 ORDER BY id DESC LIMIT 1
            )) AS opening_balance,
            COALESCE($6::numeric(18,2), (
              SELECT balance FROM financial_account_balances
              WHERE account_id=c.account_id AND balance_as_of=$4::date ORDER BY id DESC LIMIT 1
            )) AS closing_balance,
            activity.*
          FROM context c CROSS JOIN LATERAL (
            SELECT COUNT(*)::int AS transaction_count,
              COALESCE(SUM(CASE WHEN t.refund_of_id IS NOT NULL THEN -t.amount ELSE t.amount END)
                FILTER (WHERE t.type='income' OR t.refund_of_id IS NOT NULL OR t.destination_account_id=c.account_id), 0.00) AS money_in,
              COALESCE(SUM(t.amount) FILTER (WHERE t.type IN ('expense', 'transfer') AND t.refund_of_id IS NULL
                AND t.financial_account_id=c.account_id), 0.00) AS money_out
            FROM transactions t
            WHERE t.user_id=c.user_id AND t.currency=c.currency AND t.transaction_date BETWEEN $3::date AND $4::date
              AND (t.financial_account_id=c.account_id OR t.destination_account_id=c.account_id)
          ) activity
        ), closing AS (
          SELECT *, opening_balance+money_in-money_out AS expected_closing FROM totals
        )
        SELECT *, TO_CHAR($3::date-1, 'YYYY-MM-DD') AS opening_as_of, closing_balance-expected_closing AS difference
        FROM closing`,
      [req.userId, req.params.id, start, end, opening ?? null, closing ?? null]);
      if (!totals) return res.status(404).json({ error: 'Import report not found.' });
      if (!supportsReconciliation(totals.account_type)) {
        return res.status(422).json({ error: 'Balance checks are available for checking, savings, and cash accounts only.' });
      }
      const { account_type, ...result } = totals;
      res.json({
        ...result, start_date: start, end_date: end,
        opening_source: result.opening_balance === null ? null : opening === undefined ? 'recorded' : 'entered',
        closing_source: result.closing_balance === null ? null : closing === undefined ? 'recorded' : 'entered',
      });
    } catch (error) {
      console.error('Statement balance check failed:', error instanceof Error ? error.name : 'Unknown error');
      res.status(500).json({ error: 'Could not check the statement balances.' });
    }
  });

type UndoBlocker = { id?: string; line?: number; page?: number; description?: string | null;
  reasons: ('edited' | 'receipt' | 'refund' | 'paystub' | 'habit' | 'missing')[] };

class StatementUndoBlocked extends StatementPreviewError {
  constructor(message: string, readonly blockers: UndoBlocker[], readonly missing: number) {
    super(message, 409);
  }
}

router.post('/batches/:id/undo', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid import report ID.' });
  const keys = [req.userId, req.params.id];
  try {
    const client = await pool.connect();
    let discardConnection = false;
    try {
      await client.query('BEGIN');
      const { rows: [batch] } = await client.query<{ undone_at: string | null; imported: number;
        report: { rows?: { line: number; page?: number; status: string }[] } }>(`
        SELECT undone_at, report, (report->>'imported')::int AS imported FROM statement_import_batches
        WHERE user_id=$1 AND id=$2 FOR UPDATE`, keys);
      if (!batch) throw new StatementPreviewError('Import report not found.', 404);
      if (batch.undone_at) throw new StatementPreviewError('This import was already undone.', 409);

      await client.query(`SELECT id FROM transactions WHERE user_id=$1 AND statement_import_batch_id=$2
        ORDER BY id FOR UPDATE`, keys);
      // Check links after locking so a concurrent link cannot be missed while waiting on a row.
      const { rows } = await client.query<{ id: string; line: number | null; description: string | null; changed: boolean;
        receipt: boolean; refund: boolean; paystub: boolean; habit: boolean }>(`
        SELECT t.id, t.statement_row_line AS line, t.description,
          (t.updated_at IS DISTINCT FROM b.created_at OR t.created_at IS DISTINCT FROM b.created_at
          OR t.financial_account_id IS DISTINCT FROM b.account_id OR t.currency IS DISTINCT FROM b.currency
          OR t.destination_account_id IS NOT NULL OR t.type NOT IN ('income', 'expense')) AS changed,
          EXISTS (SELECT 1 FROM finance_receipt_drafts d WHERE d.user_id=t.user_id AND d.transaction_id=t.id) AS receipt,
          EXISTS (SELECT 1 FROM transactions r WHERE r.user_id=t.user_id AND r.refund_of_id=t.id) AS refund,
          EXISTS (SELECT 1 FROM paystub_deposit_links p WHERE p.transaction_id=t.id) AS paystub,
          EXISTS (SELECT 1 FROM habit_check_in_links h WHERE h.user_id=t.user_id AND h.transaction_id=t.id) AS habit
        FROM transactions t JOIN statement_import_batches b
          ON b.user_id=t.user_id AND b.id=t.statement_import_batch_id
        WHERE t.user_id=$1 AND t.statement_import_batch_id=$2 ORDER BY t.statement_row_line NULLS LAST, t.id`, keys);
      const sources = new Map((batch.report.rows ?? []).filter(row => row.status === 'imported').map(row => [row.line, row]));
      const blockers: UndoBlocker[] = [];
      const currentLines = new Set(rows.map(row => row.line));
      for (const row of rows) {
        const reasons: UndoBlocker['reasons'] = [];
        if (row.changed) reasons.push('edited');
        for (const reason of ['receipt', 'refund', 'paystub', 'habit'] as const) if (row[reason]) reasons.push(reason);
        if (reasons.length) blockers.push({ id: row.id, line: row.line ?? undefined,
          page: row.line === null ? undefined : sources.get(row.line)?.page, description: row.description, reasons });
      }
      const missing = Math.max(0, batch.imported - rows.length);
      if (!batch.imported || rows.length !== batch.imported) {
        if (!currentLines.has(null)) {
          const missingSources = [...sources.values()].filter(row => !currentLines.has(row.line)).slice(0, missing);
          for (const { line, page } of missingSources) blockers.push({ line, page, reasons: ['missing'] });
        }
        throw new StatementUndoBlocked('Some transactions from this import are missing. Nothing was removed.', blockers, missing);
      }
      if (blockers.length) {
        throw new StatementUndoBlocked(blockers.every(item => item.reasons.length === 1 && item.reasons[0] === 'refund')
          ? 'Remove linked refunds before undoing this import. Nothing was removed.'
          : 'Some transactions from this import were edited or linked. Nothing was removed.', blockers, 0);
      }

      const deleted = await client.query(`DELETE FROM transactions WHERE user_id=$1 AND statement_import_batch_id=$2`, keys);
      if (deleted.rowCount !== batch.imported) throw new Error('Statement undo removal count did not match the batch.');
      const { rows: [updated] } = await client.query<{ undone_at: string }>(`
        UPDATE statement_import_batches SET undone_at=clock_timestamp(), file_sha256=NULL
        WHERE user_id=$1 AND id=$2 RETURNING undone_at`, keys);
      await client.query('COMMIT');
      res.json({ undone_at: updated.undone_at, removed: deleted.rowCount });
    } catch (error) {
      try { await client.query('ROLLBACK'); }
      catch (rollbackError) {
        discardConnection = true;
        console.error('Statement undo rollback failed:', rollbackError instanceof Error ? rollbackError.name : 'Unknown error');
      }
      throw error;
    } finally {
      client.release(discardConnection);
    }
  } catch (error) {
    if (error instanceof StatementUndoBlocked) return res.status(409).json({ error: error.message, blockers: error.blockers, missing: error.missing });
    if (error instanceof StatementPreviewError) return res.status(error.status).json({ error: error.message });
    console.error('Statement undo failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not undo the import. Check its status in Import history before retrying.' });
  }
});

interface CSVTransaction {
  date: string;
  description: string;
  amount: number;
  category: string;
  type: 'income' | 'expense';
  account?: string;
  is_recurring?: boolean;
  notes?: string;
}

// Parse CSV file
const parseCSV = (buffer: Buffer): Promise<{ transactions: CSVTransaction[]; unsupported: boolean }> => {
  return new Promise((resolve, reject) => {
    const results: CSVTransaction[] = [];
    let unsupported = false;
    const stream = Readable.from(buffer.toString());

    stream
      .pipe(csv())
      .on('data', (row: any) => {
        // Normalize column names (case-insensitive)
        const normalizedRow: any = {};
        Object.keys(row).forEach((key) => {
          const normalizedKey = key.toLowerCase().trim();
          normalizedRow[normalizedKey] = row[key];
        });

        const type = normalizedRow.type?.toLowerCase().trim();
        const currency = normalizedRow.currency?.toUpperCase().trim();
        if (type === 'transfer' || (currency && currency !== 'USD')
          || normalizedRow['linked account id']?.trim() || normalizedRow['destination account id']?.trim()) {
          unsupported = true;
          return;
        }

        // Validate required fields
        if (!normalizedRow.date || !normalizedRow.description || !normalizedRow.amount || !normalizedRow.category || !normalizedRow.type) {
          return; // Skip invalid rows
        }

        // Parse amount
        const amount = parseFloat(normalizedRow.amount.toString().replace(/[^0-9.-]/g, ''));
        if (isNaN(amount) || amount <= 0) {
          return; // Skip invalid amounts
        }

        // Validate type
        if (type !== 'income' && type !== 'expense') {
          return; // Skip invalid types
        }

        results.push({
          date: normalizedRow.date.trim(),
          description: normalizedRow.description.trim(),
          amount: amount,
          category: normalizedRow.category.trim(),
          type: type as 'income' | 'expense',
          account: normalizedRow.account?.trim() || undefined,
          is_recurring: normalizedRow.is_recurring?.toLowerCase().trim() === 'true',
          notes: normalizedRow.notes?.trim() || undefined,
        });
      })
      .on('end', () => resolve({ transactions: results, unsupported }))
      .on('error', reject);
  });
};
const unsupportedCsvMessage = 'CSV import only supports unlinked USD income and expenses, not transfers or linked account records.';

// Preview CSV import (validate and return preview)
router.post(
  '/preview',
  authenticate,
  upload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const { transactions, unsupported } = await parseCSV(req.file.buffer);
      if (unsupported) return res.status(400).json({ error: unsupportedCsvMessage });

      if (transactions.length === 0) {
        return res.status(400).json({ error: 'No valid transactions found in CSV' });
      }

      // Return preview with validation results
      res.json({
        preview: transactions.slice(0, 10), // First 10 for preview
        total: transactions.length,
        valid: transactions.length,
        invalid: 0, // Could be enhanced to track invalid rows
      });
    } catch (error: any) {
      console.error('CSV preview error:', error);
      res.status(500).json({ error: 'Failed to parse CSV file' });
    }
  }
);

// Import CSV transactions
router.post(
  '/import',
  authenticate,
  upload.single('file'),
  [
    body('skip_duplicates').optional().isBoolean(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const { skip_duplicates } = req.body;
      const { transactions, unsupported } = await parseCSV(req.file.buffer);
      if (unsupported) return res.status(400).json({ error: unsupportedCsvMessage });

      if (transactions.length === 0) {
        return res.status(400).json({ error: 'No valid transactions found in CSV' });
      }

      // Insert transactions
      const inserted: any[] = [];
      const skipped: any[] = [];

      for (const txn of transactions) {
        try {
          // Validate date format
          const date = new Date(txn.date);
          if (isNaN(date.getTime())) {
            skipped.push({ ...txn, error: 'Invalid date format' });
            continue;
          }

          // Check for duplicates if skip_duplicates is true
          if (skip_duplicates) {
            const existing = await pool.query(
              `SELECT id FROM transactions 
               WHERE user_id = $1 
                 AND currency = 'USD'
                 AND transaction_date = $2 
                 AND amount = $3 
                 AND description = $4 
                 AND type = $5`,
              [req.userId, txn.date, txn.amount, txn.description, txn.type]
            );

            if (existing.rows.length > 0) {
              skipped.push({ ...txn, error: 'Duplicate transaction' });
              continue;
            }
          }

          const result = await pool.query(
            `INSERT INTO transactions (user_id, type, amount, category, description, transaction_date, account, is_recurring, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING *`,
            [
              req.userId,
              txn.type,
              txn.amount,
              txn.category,
              txn.description,
              txn.date,
              txn.account || null,
              txn.is_recurring || false,
              txn.notes || null,
            ]
          );

          inserted.push(result.rows[0]);
        } catch (error: any) {
          if (error.code === '23505') { // Unique constraint violation
            skipped.push({ ...txn, error: 'Duplicate transaction' });
          } else {
            skipped.push({ ...txn, error: error.message });
          }
        }
      }

      res.json({
        imported: inserted.length,
        skipped: skipped.length,
        total: transactions.length,
        inserted: inserted,
        skipped_details: skipped,
      });
    } catch (error: any) {
      console.error('CSV import error:', error);
      res.status(500).json({ error: 'Failed to import CSV file' });
    }
  }
);

export default router;
