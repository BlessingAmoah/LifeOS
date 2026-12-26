import express from 'express';
import multer from 'multer';
import { body, param, query, validationResult } from 'express-validator';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import blobServiceClient, { containerName, generateBlobSASUrl, getContainerClient } from '../config/azure';
import { randomUUID } from 'node:crypto';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const previewTypes: ReadonlyMap<string, string> = new Map([
  ['.pdf', 'application/pdf'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.txt', 'text/plain; charset=utf-8'],
]);
const maxPdfPreviewBytes = 20 * 1024 * 1024;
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

router.get('/:id/access', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  try {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid document ID' });
    const file = await findUploadedFile(req.params.id, req.userId);
    if (!file) return res.status(404).json({ error: 'File not found' });

    const url = new URL(file.blob_url);
    if (!url.pathname.startsWith(`/${containerName}/${req.userId}/`)) {
      console.error('Stored document has an unexpected blob path');
      return res.status(500).json({ error: 'Could not open this file' });
    }
    const contentType = previewTypes.get(extname(file.file_name).toLowerCase());
    const filename = encodeURIComponent(file.file_name).replace(/['()*]/g, character =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    const accessUrl = generateBlobSASUrl(file.blob_url, 0.25, {
      contentType: contentType ?? 'application/octet-stream',
      contentDisposition: `${contentType ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`,
    });
    if (accessUrl === file.blob_url) return res.status(500).json({ error: 'Could not open this file' });
    res.set('Cache-Control', 'no-store').json({ access_url: accessUrl, previewable: !!contentType });
  } catch (error) {
    console.error('Get document access error:', error);
    res.status(500).json({ error: 'Could not open this file' });
  }
});

router.get('/:id/preview', authenticate, param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid document ID' });
  const abort = new AbortController();
  const cancel = () => abort.abort();
  res.once('close', cancel);
  try {
    const file = await findUploadedFile(req.params.id, req.userId);
    if (!file) return res.status(404).json({ error: 'File not found' });
    if (extname(file.file_name).toLowerCase() !== '.pdf') {
      return res.status(415).json({ error: 'Only PDFs use this preview endpoint' });
    }

    const path = new URL(file.blob_url).pathname;
    const prefix = `/${containerName}/${req.userId}/`;
    if (!path.startsWith(prefix)) return res.status(500).json({ error: 'Could not preview this file' });
    const blobName = decodeURIComponent(path.slice(containerName.length + 2));
    const blob = blobServiceClient.getContainerClient(containerName).getBlobClient(blobName);
    const options = { abortSignal: abort.signal };
    const { contentLength, etag } = await blob.getProperties(options);
    if (contentLength === undefined || !etag) return res.status(502).json({ error: 'Could not preview this file' });
    if (contentLength > maxPdfPreviewBytes) return res.status(413).json({ error: 'PDF exceeds the preview size limit' });

    const download = await blob.download(0, undefined, { ...options, conditions: { ifMatch: etag } });
    if (!download.readableStreamBody) return res.status(502).json({ error: 'Could not preview this file' });
    res.set({
      'Cache-Control': 'private, no-store',
      'Content-Type': 'application/pdf',
      'Content-Length': String(contentLength),
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(download.readableStreamBody, res, { signal: abort.signal });
  } catch {
    if (!abort.signal.aborted && !res.headersSent) res.status(502).json({ error: 'Could not preview this file' });
  } finally {
    res.off('close', cancel);
  }
});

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
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { file_name, content = '', content_format = 'rich', folder_id, type = 'immigration' } = req.body;

      // For text documents, we don't need a blob_url, but we'll create a placeholder
      const placeholderUrl = `text://${req.userId}/${randomUUID()}`;

      // Convert string "null" to actual null
      const folderId = (folder_id && folder_id !== 'null' && folder_id !== 'undefined' && folder_id !== '') 
        ? folder_id 
        : null;

      const result = await pool.query(
        `INSERT INTO documents (user_id, type, file_name, blob_url, document_type, content, content_format, folder_id)
         VALUES ($1, $2, $3, $4, 'text', $5, $6, $7)
         RETURNING *`,
        [req.userId, type, file_name, placeholderUrl, content, content_format, folderId]
      );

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
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { file_name, content, content_format, folder_id } = req.body;

      // Convert string "null" to actual null for folder_id
      const folderId = (folder_id !== undefined && folder_id !== null && folder_id !== 'null' && folder_id !== 'undefined' && folder_id !== '') 
        ? folder_id 
        : null;

      const result = await pool.query(
        `UPDATE documents
         SET file_name = COALESCE($1, file_name),
             content = COALESCE($2, content),
             content_format = COALESCE($3, content_format),
             folder_id = $4,
             updated_at = NOW()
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
