import express, { type RequestHandler } from 'express';
import multer from 'multer';
import csv from 'csv-parser';
import { Readable } from 'stream';
import { body, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import {
  normalizeStatement, readStatement, readStatementMapping, statementFileLimit, StatementPreviewError,
} from '../utils/statementPreview';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const statementUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: statementFileLimit, files: 1, fields: 2, fieldSize: 2048 },
}).single('file');

const uploadStatement: RequestHandler = (req, res, next) => {
  statementUpload(req, res, error => {
    if (error instanceof multer.MulterError) {
      res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
        error: error.code === 'LIMIT_FILE_SIZE' ? 'CSV files must be 1 MiB or smaller.' : 'Upload one CSV with valid preview options.',
      });
    } else if (error) {
      next(error);
    } else {
      next();
    }
  });
};

router.post('/account-preview', authenticate, uploadStatement,
  body('account_id').isString().bail().isUUID(), async (req: AuthRequest, res) => {
  const { account_id: accountId, mapping } = req.body ?? {};
  if (!validationResult(req).isEmpty() || !req.file ||
      (mapping !== undefined && typeof mapping !== 'string')) {
    return res.status(400).json({ error: 'Select a destination account and upload one CSV.' });
  }
  try {
    const { rows } = await pool.query<{ id: string; name: string; currency: string }>(
      `SELECT id, name, currency FROM financial_accounts WHERE id = $1 AND user_id = $2 AND NOT is_archived`,
      [accountId, req.userId],
    );
    if (!rows.length) return res.status(404).json({ error: 'Active destination account not found.' });
    const account = rows[0];
    const statement = readStatement(req.file.buffer);
    if (!statement.records.length) throw new StatementPreviewError('The CSV has headers but no data rows.');
    if (mapping === undefined) return res.json({ account, columns: statement.columns });
    const result = normalizeStatement(statement, readStatementMapping(mapping, statement.columns.length), account.currency);
    res.json({ account, ...result });
  } catch (error) {
    if (error instanceof StatementPreviewError) return res.status(400).json({ error: error.message });
    console.error('Statement preview failed:', error instanceof Error ? error.name : 'Unknown error');
    res.status(500).json({ error: 'Could not preview the statement.' });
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
