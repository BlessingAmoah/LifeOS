import express from 'express';
import { createCaseStep, optionalCaseId } from '../utils/immigrationCaseSteps';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();
const calendarDate = /^\d{4}-\d{2}-\d{2}$/;
const expiryField = () => body('expiry_date').optional({ values: 'null' }).matches(calendarDate).isISO8601({ strict: true });

router.put('/:id/attachment', authenticate, [
  param('id').isUUID(),
  body('source').isIn(['documents', 'private']),
  body('file_id').isUUID(),
  body('permission').equals('confirmed'),
  expiryField(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Select a file and confirm permission to link it.' });
  const { source, file_id, expiry_date } = req.body;
  const client = await pool.connect().catch(next);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const checklist = (await client.query(
      'SELECT *, expiry_date::text AS saved_expiry FROM document_checklist WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [req.params.id, req.userId],
    )).rows[0];
    if (!checklist) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Checklist item not found.' }); }
    const privateFile = source === 'private';
    const column = privateFile ? 'uploaded_document_id' : 'document_id';
    if (checklist[column] === file_id) { await client.query('COMMIT'); return res.json(checklist); }
    if (checklist.document_id || checklist.uploaded_document_id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Unlink the current file before attaching another.' });
    }
    const file = (await client.query(privateFile
      ? 'SELECT id, expiry_date::text AS saved_expiry FROM uploaded_documents WHERE id = $1 AND user_id = $2 FOR UPDATE'
      : "SELECT id, NULL AS saved_expiry FROM documents WHERE id = $1 AND user_id = $2 AND document_type = 'file' FOR UPDATE",
    [file_id, req.userId])).rows[0];
    if (!file) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'File not found.' }); }
    const conflict = checklist.saved_expiry && file.saved_expiry && checklist.saved_expiry !== file.saved_expiry;
    if (conflict && expiry_date !== checklist.saved_expiry && expiry_date !== file.saved_expiry) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Choose which expiry to keep.', dates: [checklist.saved_expiry, file.saved_expiry] });
    }
    const saved = await client.query(
      `UPDATE document_checklist SET ${column} = $1, expiry_date = $2, updated_at = NOW()
       WHERE id = $3 AND user_id = $4 RETURNING *`,
      [file_id, conflict ? expiry_date : checklist.saved_expiry ?? file.saved_expiry ?? expiry_date ?? null, req.params.id, req.userId],
    );
    if (privateFile) await client.query('UPDATE uploaded_documents SET expiry_date = NULL WHERE id = $1 AND user_id = $2', [file_id, req.userId]);
    await client.query('COMMIT');
    return res.json(saved.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') return res.status(409).json({ error: 'This file is already attached to another item.' });
    console.error('Error attaching immigration file:', error);
    return res.status(500).json({ error: 'Could not attach the file.' });
  } finally { client.release(); }
});

router.delete('/:id/attachment', authenticate, param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid checklist item.' });
  const client = await pool.connect().catch(next);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const { rows: [item] } = await client.query(
      'SELECT *, expiry_date::text AS saved_expiry FROM document_checklist WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [req.params.id, req.userId],
    );
    if (!item) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Checklist item not found.' }); }
    if (item.uploaded_document_id) await client.query(
      'UPDATE uploaded_documents SET expiry_date = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3',
      [item.saved_expiry, item.uploaded_document_id, req.userId],
    );
    const saved = await client.query(
      `UPDATE document_checklist SET document_id = NULL, uploaded_document_id = NULL,
       expiry_date = CASE WHEN uploaded_document_id IS NOT NULL THEN NULL ELSE expiry_date END,
       updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
      [req.params.id, req.userId],
    );
    await client.query('COMMIT');
    return res.json(saved.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error unlinking immigration file:', error);
    return res.status(500).json({ error: 'Could not unlink the file.' });
  } finally { client.release(); }
});

// Get all document checklist items
router.get(
  '/',
  authenticate,
  [
    query('status').optional().isIn(['missing', 'uploaded', 'submitted']),
    query('required_for_stage').optional().trim(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { status, required_for_stage } = req.query;

      let query = `SELECT c.*, COALESCE(
        (SELECT file_name FROM documents d WHERE d.id = c.document_id AND d.user_id = c.user_id),
        (SELECT file_name FROM uploaded_documents u WHERE u.id = c.uploaded_document_id AND u.user_id = c.user_id)
      ) AS attachment_name FROM document_checklist c WHERE c.user_id = $1`;
      const params: any[] = [req.userId];
      let paramIndex = 2;

      if (status) {
        query += ` AND status = $${paramIndex++}`;
        params.push(status);
      }
      if (required_for_stage) {
        query += ` AND required_for_stage = $${paramIndex++}`;
        params.push(required_for_stage);
      }

      query += ' ORDER BY created_at DESC';

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (error: any) {
      console.error('Error fetching document checklist:', error);
      res.status(500).json({ error: 'Failed to fetch document checklist' });
    }
  }
);

// Get a single item
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query('SELECT * FROM document_checklist WHERE id = $1 AND user_id = $2', [id, req.userId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Document checklist item not found' });
    }

    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Error fetching document checklist item:', error);
    res.status(500).json({ error: 'Failed to fetch document checklist item' });
  }
});

// Create a new item
router.post(
  '/',
  authenticate,
  [
    body('document_name').notEmpty().trim(),
    optionalCaseId(),
    body('required_for_stage').optional().trim(),
    body('status').optional().isIn(['missing', 'uploaded', 'submitted']),
    expiryField(),
    body('approved').optional().isBoolean().toBoolean(),
    body('notes').optional().trim(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { document_name, required_for_stage, status = 'missing', expiry_date, notes, approved = false } = req.body;

      const result = await createCaseStep(req.body.case_id, req.userId, 'document_id',
        'INSERT INTO document_checklist (user_id, document_name, required_for_stage, status, expiry_date, notes, approved) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
        [req.userId, document_name, required_for_stage || null, status, expiry_date || null, notes || null, approved]
      );

      if (!result) return res.status(404).json({ error: 'Case not found.' });
      res.status(201).json(result);
    } catch (error: any) {
      console.error('Error creating document checklist item:', error);
      res.status(500).json({ error: 'Failed to create document checklist item' });
    }
  }
);

// Update an item
router.put(
  '/:id',
  authenticate,
  [
    body('document_name').optional().trim(),
    body('required_for_stage').optional().trim(),
    body('status').optional().isIn(['missing', 'uploaded', 'submitted']),
    expiryField(),
    body('approved').optional().isBoolean().toBoolean(),
    body('notes').optional().trim(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { document_name, required_for_stage, status, expiry_date, notes, approved } = req.body;

      const updates: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      if (document_name !== undefined) {
        updates.push(`document_name = $${paramIndex++}`);
        values.push(document_name);
      }
      if (required_for_stage !== undefined) {
        updates.push(`required_for_stage = $${paramIndex++}`);
        values.push(required_for_stage);
      }
      if (status !== undefined) {
        updates.push(`status = $${paramIndex++}`);
        values.push(status);
      }
      if (expiry_date !== undefined) {
        updates.push(`expiry_date = $${paramIndex++}`);
        values.push(expiry_date);
      }
      if (approved !== undefined) {
        updates.push(`approved = $${paramIndex++}`);
        values.push(approved);
      }
      if (notes !== undefined) {
        updates.push(`notes = $${paramIndex++}`);
        values.push(notes);
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      values.push(id, req.userId);
      const query = `UPDATE document_checklist SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP 
                     WHERE id = $${paramIndex++} AND user_id = $${paramIndex++} RETURNING *`;

      const result = await pool.query(query, values);

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Document checklist item not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Error updating document checklist item:', error);
      res.status(500).json({ error: 'Failed to update document checklist item' });
    }
  }
);

// Delete an item
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(`DELETE FROM document_checklist WHERE id = $1 AND user_id = $2
      AND document_id IS NULL AND uploaded_document_id IS NULL RETURNING id`, [id, req.userId]);

    if (result.rows.length === 0) {
      return res.status(409).json({ error: 'Checklist item not found or still attached. Unlink the file first.' });
    }

    res.json({ message: 'Document checklist item deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting document checklist item:', error);
    res.status(500).json({ error: 'Failed to delete document checklist item' });
  }
});

export default router;
