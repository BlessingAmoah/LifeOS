import express from 'express';
import multer from 'multer';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { getContainerClient } from '../config/azure';
import { randomUUID } from 'node:crypto';
import { storedFilePreview } from './stored-file-preview';
import { readWritingUpload, writingUploadField } from '../services/writingUpload';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const findUploadedFile = async (id: string, userId: string | undefined) => {
  const { rows } = await pool.query<{ blob_url: string; file_name: string }>(
    `SELECT blob_url, file_name FROM documents WHERE id = $1 AND user_id = $2 AND document_type = 'file'`,
    [id, userId],
  );
  return rows[0];
};

// Get all folders
router.get('/folders', authenticate, async (req: AuthRequest, res) => {
  try {
    const { parent_folder_id } = req.query;
    let query = 'SELECT * FROM folders WHERE user_id = $1';
    const params: any[] = [req.userId];

    // Handle null/undefined properly - convert string "null" to actual null
    if (parent_folder_id && parent_folder_id !== 'null' && parent_folder_id !== 'undefined') {
      query += ' AND parent_folder_id = $2';
      params.push(parent_folder_id);
    } else {
      query += ' AND parent_folder_id IS NULL';
    }

    query += ' ORDER BY name ASC';
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error: any) {
    console.error('Get folders error:', error);
    res.status(500).json({ error: 'Failed to fetch folders' });
  }
});

router.get('/folders/:id/path', authenticate, param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid folder.' });
  try {
    const result = await pool.query(`WITH RECURSIVE ancestors AS (
      SELECT f.*, ARRAY[f.id] AS visited FROM folders f WHERE f.id = $1 AND f.user_id = $2
      UNION ALL
      SELECT parent.*, a.visited || parent.id FROM ancestors a
      JOIN folders parent ON parent.id = a.parent_folder_id AND parent.user_id = $2
      WHERE NOT parent.id = ANY(a.visited)
    )
    SELECT id, name, parent_folder_id FROM ancestors ORDER BY cardinality(visited) DESC`, [req.params.id, req.userId]);
    if (!result.rows.length) return res.status(404).json({ error: 'Folder not found.' });
    return res.json(result.rows);
  } catch (error) { next(error); }
});

// Create folder
router.post(
  '/folders',
  authenticate,
  [
    body('name').notEmpty().isString(),
    body('parent_folder_id').optional().custom((value) => {
      // Allow null, undefined, or valid UUID
      if (value === null || value === undefined || value === 'null' || value === '') {
        return true;
      }
      // Validate UUID format
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      return uuidRegex.test(value);
    }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, parent_folder_id } = req.body;
      // Convert string "null" or empty string to actual null
      const parentId = (parent_folder_id && parent_folder_id !== 'null' && parent_folder_id !== 'undefined' && parent_folder_id !== '') 
        ? parent_folder_id 
        : null;
      
      const result = await pool.query(
        'INSERT INTO folders (user_id, name, parent_folder_id) VALUES ($1, $2, $3) RETURNING *',
        [req.userId, name, parentId]
      );
      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create folder error:', error);
      res.status(500).json({ error: 'Failed to create folder' });
    }
  }
);

// Update folder
router.put(
  '/folders/:id',
  authenticate,
  [body('name').optional().isString(), body('parent_folder_id').optional().isUUID()],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, parent_folder_id } = req.body;
      
      // Convert string "null" to actual null for parent_folder_id
      const parentId = (parent_folder_id !== undefined && parent_folder_id !== null && parent_folder_id !== 'null' && parent_folder_id !== 'undefined' && parent_folder_id !== '') 
        ? parent_folder_id 
        : null;

      const result = await pool.query(
        `UPDATE folders SET name = COALESCE($1, name), parent_folder_id = $2, updated_at = NOW()
         WHERE id = $3 AND user_id = $4 RETURNING *`,
        [name, parentId, req.params.id, req.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Folder not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Update folder error:', error);
      res.status(500).json({ error: 'Failed to update folder' });
    }
  }
);

// Delete folder
router.delete('/folders/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM folders WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Folder not found' });
    }

    res.json({ message: 'Folder deleted successfully' });
  } catch (error: any) {
    console.error('Delete folder error:', error);
    res.status(500).json({ error: 'Failed to delete folder' });
  }
});

// Get all documents
router.get('/', authenticate, [
  query('page').optional().equals('true'),
  query('cursor').optional().isString().bail().isLength({ max: 2048 }),
  query('sort').optional().isIn(['newest', 'name']),
  query('year').optional().isInt({ min: 1900, max: 9998 }).toInt(),
  query('q').optional().isString().bail().isLength({ max: 250 }),
], async (req: AuthRequest, res) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid document list filters.' });
    const { type, folder_id, document_type, page, cursor, year, q, sort } = req.query;
    const paged = page === 'true';
    const nameOrder = sort === 'name';
    const pageSize = 24;

    const sortDate = "COALESCE(created_at, TIMESTAMP '0001-01-01')";
    const sortName = "lower(COALESCE(file_name, ''))";
    const sortKey = nameOrder ? sortName : sortDate;
    const order = nameOrder ? 'ASC' : 'DESC';
    const cursorPrefix = nameOrder ? 'name:' : '';
    let query = `SELECT ${paged ? `id, file_name, document_type, folder_id, created_at,
      ${nameOrder ? sortName : `to_char(${sortDate}, 'YYYY-MM-DD HH24:MI:SS.US')`} AS cursor_key` : '*'} FROM documents WHERE user_id = $1`;
    const params: any[] = [req.userId];
    let paramIndex = 2;

    if (type) {
      query += ` AND type = $${paramIndex++}`;
      params.push(type);
    }

    if (folder_id && folder_id !== 'null' && folder_id !== 'undefined') {
      query += ` AND folder_id = $${paramIndex++}`;
      params.push(folder_id);
    } else {
      query += ' AND folder_id IS NULL';
    }

    if (document_type) {
      query += ` AND document_type = $${paramIndex++}`;
      params.push(document_type);
    }

    if (paged && q) {
      query += ` AND strpos(lower(file_name), lower($${paramIndex++})) > 0`;
      params.push(q);
    }
    if (paged && year) {
      query += ` AND created_at >= $${paramIndex++}::date AND created_at < $${paramIndex++}::date`;
      params.push(`${year}-01-01`, `${Number(year) + 1}-01-01`);
    }
    if (paged && typeof cursor === 'string') {
      const separator = cursor.lastIndexOf('|');
      const key = cursor.slice(cursorPrefix.length, separator);
      const id = cursor.slice(separator + 1);
      if (separator < cursorPrefix.length || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
        (nameOrder ? !cursor.startsWith(cursorPrefix) || key.includes('\0') : !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(key))) {
        return res.status(400).json({ error: 'Invalid document list filters.' });
      }
      query += ` AND (${sortKey}, id) ${nameOrder ? '>' : '<'} ($${paramIndex++}::${nameOrder ? 'text' : 'timestamp'}, $${paramIndex++}::uuid)`;
      params.push(key, id);
    }
    query += ` ORDER BY ${paged || nameOrder ? sortKey : 'created_at'} ${order}, id ${order}`;
    if (paged) query += ` LIMIT ${pageSize + 1}`;
    const result = await pool.query(query, params);
    if (!paged) return res.json(result.rows);
    const last = result.rows[pageSize - 1];
    res.json({
      rows: result.rows.slice(0, pageSize).map(({ cursor_key, ...row }) => row),
      next_cursor: result.rows.length > pageSize ? `${cursorPrefix}${last.cursor_key}|${last.id}` : null,
    });
  } catch (error: any) {
    if (error.code === '22007' || error.code === '22008' || error.code === '22P02') {
      return res.status(400).json({ error: 'Invalid document list filters.' });
    }
    console.error('Get documents error:', error);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

router.get('/linkable-files', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`SELECT d.id, d.file_name, f.name AS folder_name
      FROM documents d LEFT JOIN folders f ON f.id = d.folder_id AND f.user_id = d.user_id
      WHERE d.user_id = $1 AND d.document_type = 'file' AND NOT EXISTS
        (SELECT 1 FROM document_checklist c WHERE c.document_id = d.id AND c.user_id = d.user_id)
      ORDER BY d.file_name, d.id`, [req.userId]);
    res.json(result.rows);
  } catch (error) {
    console.error('Error listing linkable documents:', error);
    res.status(500).json({ error: 'Could not load eligible files.' });
  }
});

const filePreview = storedFilePreview(findUploadedFile, userId => userId);
router.get('/:id/access', authenticate, param('id').isUUID(), filePreview.access);
router.get('/:id/preview', authenticate, param('id').isUUID(), filePreview.preview);

// Get single document
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT d.*, c.id AS immigration_checklist_id, c.expiry_date::text AS immigration_expiry
       FROM documents d LEFT JOIN document_checklist c ON c.document_id = d.id AND c.user_id = d.user_id
       WHERE d.id = $1 AND d.user_id = $2`,
      [req.params.id, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get document error:', error);
    res.status(500).json({ error: 'Failed to fetch document' });
  }
});

// Upload document (file)
router.post(
  '/',
  authenticate,
  upload.single('file'),
  [
    body('type').optional().isIn(['immigration', 'journal_attachment']),
    body('folder_id').optional().isUUID(),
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

      const { type = 'immigration', folder_id } = req.body;
      const file = req.file;
      const fileName = `${req.userId}/${randomUUID()}-${file.originalname}`;

      // Upload to Azure Blob Storage
      const containerClient = await getContainerClient();
      const blockBlobClient = containerClient.getBlockBlobClient(fileName);

      await blockBlobClient.upload(file.buffer, file.size, {
        blobHTTPHeaders: { blobContentType: file.mimetype },
      });

      const blobUrl = blockBlobClient.url;

      // Convert string "null" to actual null
      const folderId = (folder_id && folder_id !== 'null' && folder_id !== 'undefined' && folder_id !== '') 
        ? folder_id 
        : null;

      // Save document record
      const result = await pool.query(
        `INSERT INTO documents (user_id, type, file_name, blob_url, document_type, folder_id)
         VALUES ($1, $2, $3, $4, 'file', $5)
         RETURNING *`,
        [req.userId, type, file.originalname, blobUrl, folderId]
      );

      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Upload document error:', error);
      res.status(500).json({ error: 'Failed to upload document' });
    }
  }
);

// Create text document
router.post(
  '/text',
  authenticate,
  [
    body('file_name').notEmpty().isString(),
    body('content').optional().isString(),
    body('content_format').optional().isIn(['plain', 'rich']),
    body('folder_id').optional().isUUID(),
    body('type').optional().isIn(['immigration', 'journal_attachment']),
    writingUploadField,
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { file_name, content_format = 'rich', folder_id, type = 'immigration', writing_upload } = req.body;
      const content = await textContent(req);
      if (content === null) return res.status(422).json({ error: 'The writing upload is incomplete or invalid.' });

      // For text documents, we don't need a blob_url, but we'll create a placeholder
      const placeholderUrl = `text://${req.userId}/${randomUUID()}`;

      // Convert string "null" to actual null
      const folderId = (folder_id && folder_id !== 'null' && folder_id !== 'undefined' && folder_id !== '') 
        ? folder_id 
        : null;

      const result = await pool.query(
        `INSERT INTO documents (user_id, type, file_name, blob_url, document_type, content, content_format, folder_id, id)
         VALUES ($1, $2, $3, $4, 'text', $5, $6, $7, COALESCE($8, gen_random_uuid()))
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [req.userId, type, file_name, placeholderUrl, content ?? '', content_format, folderId, writing_upload?.id]
      );

      if (!result.rowCount) {
        const existing = await pool.query(
          `SELECT * FROM documents WHERE id = $1 AND user_id = $2 AND document_type = 'text'
           AND type = $3 AND file_name = $4 AND content = $5 AND content_format = $6
           AND folder_id IS NOT DISTINCT FROM $7::uuid`,
          [writing_upload?.id, req.userId, type, file_name, content, content_format, folderId]);
        if (!existing.rowCount) return res.status(409).json({ error: 'Could not retry this document creation.' });
        return res.status(201).json(existing.rows[0]);
      }
      res.status(201).json(result.rows[0]);
    } catch (error: any) {
      console.error('Create text document error:', error);
      res.status(500).json({ error: 'Failed to create text document' });
    }
  }
);

// Update text document
router.put(
  '/text/:id',
  authenticate,
  [
    body('file_name').optional().isString(),
    body('content').optional().isString(),
    body('content_format').optional().isIn(['plain', 'rich']),
    body('folder_id').optional().isUUID(),
    writingUploadField,
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { file_name, content_format, folder_id } = req.body;
      const content = await textContent(req);
      if (content === null) return res.status(422).json({ error: 'The writing upload is incomplete or invalid.' });

      // Convert string "null" to actual null for folder_id
      const folderId = (folder_id !== undefined && folder_id !== null && folder_id !== 'null' && folder_id !== 'undefined' && folder_id !== '') 
        ? folder_id 
        : null;

      const result = await pool.query(
        `UPDATE documents
         SET file_name = COALESCE($1, file_name),
             content = COALESCE($2, content),
             content_format = COALESCE($3, content_format),
             folder_id = $4
         WHERE id = $5 AND user_id = $6 AND document_type = 'text'
         RETURNING *`,
        [file_name, content, content_format, folderId, req.params.id, req.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Text document not found' });
      }

      res.json(result.rows[0]);
    } catch (error: any) {
      console.error('Update text document error:', error);
      res.status(500).json({ error: 'Failed to update text document' });
    }
  }
);

async function textContent(req: AuthRequest): Promise<string | null | undefined> {
  const { writing_upload, content } = req.body;
  if (!writing_upload) return content;
  const parts = await readWritingUpload(req.userId, writing_upload.id, writing_upload.parts);
  if (parts === null) return null;
  try {
    const text: unknown = JSON.parse(parts);
    return typeof text === 'string' && !text.includes('\0') ? text : null;
  } catch { return null; }
}

// Delete document
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const docResult = await pool.query(
      'DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING *',
      [req.params.id, req.userId]
    );

    if (docResult.rows.length === 0) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const document = docResult.rows[0];

    // Delete from Azure Blob Storage (only for file documents)
    if (document.document_type === 'file' && document.blob_url && !document.blob_url.startsWith('text://')) {
      try {
        const containerClient = await getContainerClient();
        const blobName = document.blob_url.split('/').slice(-2).join('/');
        const blockBlobClient = containerClient.getBlockBlobClient(blobName);
        await blockBlobClient.delete();
      } catch (blobError) {
        console.error('Error deleting blob:', blobError);
        // Continue with database deletion even if blob deletion fails
      }
    }

    res.json({ message: 'Document deleted successfully' });
  } catch (error: any) {
    if (error.code === '23503') return res.status(409).json({ error: 'Unlink this file from Immigration before deleting it.' });
    console.error('Delete document error:', error);
    res.status(500).json({ error: 'Failed to delete document' });
  }
});

export default router;
