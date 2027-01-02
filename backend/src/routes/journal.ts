import { json, Router, urlencoded, type Request, type Response } from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { readWritingUpload, writingUploadField } from '../services/writingUpload';

const router = Router();
router.use(authenticate, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.put('/entries/:id', json({ limit: '5mb' }));
router.use(json(), urlencoded({ extended: true }));

const kinds = ['diary', 'note', 'reflection', 'meditation'];
const summary = 'id, folder_id, kind, title, subtitle, revision, created_at, updated_at, trashed_at';
const detail = `${summary}, content`;
const pageSize = 50;
const blocks = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'table', 'writingImage'];
const allowedChildren: Record<string, string[]> = {
  doc: blocks,
  paragraph: ['text', 'hardBreak'],
  heading: ['text', 'hardBreak'],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: blocks,
  taskList: ['taskItem'],
  taskItem: blocks,
  table: ['tableRow'],
  tableRow: ['tableCell', 'tableHeader'],
  tableCell: blocks,
  tableHeader: blocks,
  text: [],
  hardBreak: [],
  writingImage: [],
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const boundedInteger = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const journalColors = [
  'red', 'burgundy', 'pink', 'coral', 'peach', 'orange', 'amber', 'gold', 'yellow', 'brown',
  'lime', 'green', 'mint', 'teal', 'sky', 'blue', 'navy', 'indigo', 'purple', 'lavender',
  'gray', 'slate', 'charcoal', 'beige',
];
const relatedModules = ['identity', 'personal', 'christian-life', 'employment', 'finance', 'health', 'immigration', 'evidence-of-grace'];
const validColor = (value: unknown): boolean => typeof value === 'string' && journalColors.includes(value);
const journalFonts = ['arial', 'helvetica', 'times', 'courier', 'georgia', 'verdana', 'comic'];
const writingSizes = [8, 10, 12, 14, 18, 24, 36];

function validWritingLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && url.href === value;
  } catch { return false; }
}

function validWritingImage(attrs: Record<string, unknown>) {
  const { src, alt, size, width } = attrs;
  const sized = width === undefined || (Number.isInteger(width) && Number(width) >= 16 && Number(width) <= 1200);
  return Object.keys(attrs).length === (width === undefined ? 3 : 4) && sized && ['small', 'medium', 'large'].some(value => value === size)
    && typeof alt === 'string' && alt.length <= 500 && !alt.includes('\0')
    && typeof src === 'string' && src.length <= 8_000_000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(src);
}

function validMark(mark: unknown) {
  if (!isRecord(mark)) return false;
  if (mark.type === 'bold' || mark.type === 'italic' || mark.type === 'strike') return Object.keys(mark).length === 1;
  if (Object.keys(mark).length !== 2 || !isRecord(mark.attrs) || Object.keys(mark.attrs).length !== 1) return false;
  if (mark.type === 'fontFamily') return typeof mark.attrs.font === 'string' && journalFonts.includes(mark.attrs.font);
  if (mark.type === 'fontSize') return typeof mark.attrs.points === 'number' && writingSizes.includes(mark.attrs.points);
  if (mark.type === 'writingLink') return validWritingLink(mark.attrs.href);
  return (mark.type === 'ink' || mark.type === 'highlight') && validColor(mark.attrs.color);
}

function validCellAttributes(attrs: Record<string, unknown>) {
  const { rowspan = 1, colspan = 1, colwidth, align } = attrs;
  return Object.keys(attrs).every(key => ['rowspan', 'colspan', 'colwidth', 'align'].includes(key))
    && boundedInteger(rowspan, 1, 100) && boundedInteger(colspan, 1, 100)
    && (colwidth == null || (Array.isArray(colwidth) && colwidth.length <= colspan
      && colwidth.every(value => boundedInteger(value, 0, 10000))))
    && (align == null || (typeof align === 'string' && ['left', 'center', 'right', 'justify'].includes(align)));
}

function extractText(document: unknown) {
  const text: string[] = [];
  const visit = (node: unknown, types: string[], depth: number): boolean => {
    if (depth > 16 || !isRecord(node) || typeof node.type !== 'string'
      || !types.includes(node.type)) return false;
    const { type, content, marks, attrs } = node;
    if (marks !== undefined && (!['text', 'hardBreak'].includes(type) || !Array.isArray(marks)
      || marks.length > 8 || !marks.every(validMark) || new Set(marks.map(mark => mark.type)).size !== marks.length)) return false;
    if (attrs !== undefined || ['heading', 'writingImage', 'taskItem'].includes(type)) {
      if (!isRecord(attrs)) return false;
      const { textAlign, ...blockAttrs } = attrs;
      const aligned = textAlign === undefined || textAlign === 'center' || textAlign === 'right';
      if (type === 'heading') {
        if (!aligned || Object.keys(blockAttrs).length !== 1 || !boundedInteger(blockAttrs.level, 1, 6)) return false;
      } else if (type === 'paragraph') {
        if (textAlign === undefined || !aligned || Object.keys(blockAttrs).length) return false;
      } else if (type === 'orderedList') {
        if (Object.keys(attrs).some(key => key !== 'start' && key !== 'type')
          || typeof attrs.start !== 'number' || !Number.isSafeInteger(attrs.start)
          || attrs.start < 1 || attrs.start > 999999
          || (attrs.type != null && !['1', 'A', 'a', 'I', 'i'].includes(String(attrs.type)))) return false;
      } else if (type === 'taskItem') {
        if (Object.keys(attrs).length !== 1 || typeof attrs.checked !== 'boolean') return false;
      } else if (type === 'tableCell' || type === 'tableHeader') {
        if (!validCellAttributes(attrs)) return false;
      } else if (type === 'writingImage') {
        if (!aligned || !validWritingImage(blockAttrs)) return false;
        text.push(' ', attrs.alt as string, ' ');
      } else if (type === 'doc') {
        if (!Object.keys(attrs).length || !Object.entries(attrs).every(([key, value]) =>
          key === 'paper' ? validColor(value) : key === 'related' && typeof value === 'string' && relatedModules.includes(value))) return false;
      } else return false;
    }
    if (type === 'text') {
      if (content !== undefined || typeof node.text !== 'string' || !node.text || node.text.includes('\0')) return false;
      text.push(node.text);
      return true;
    }
    if (node.text !== undefined) return false;
    const children = allowedChildren[type];
    if (!children.length) return content === undefined;
    const required = !['paragraph', 'heading'].includes(type);
    if (content === undefined) return !required;
    if (!Array.isArray(content) || (required && !content.length)) return false;
    if (['listItem', 'taskItem'].includes(type) && (!isRecord(content[0]) || content[0].type !== 'paragraph')) return false;
    if (type !== 'doc') text.push(' ');
    return content.every(child => visit(child, children, depth + 1));
  };
  if (!visit(document, ['doc'], 0)) return null;
  return text.join('').replace(/\s+/g, ' ').trim();
}

function valid(req: Request, res: Response) {
  if (validationResult(req).isEmpty()) return true;
  res.status(400).json({ error: 'Invalid journal fields.' });
  return false;
}

function rejected(res: Response, error: unknown) {
  const code = isRecord(error) ? error.code : null;
  if (code === '23503') return res.status(409).json({ error: 'The folder is not available or still contains entries.' });
  if (code === '23505') return res.status(409).json({ error: 'That folder name or entry ID already exists.' });
  console.error('Journal database operation failed', { code });
  return res.status(500).json({ error: 'Could not complete the journal request.' });
}

const id = param('id').isUUID();
const folderName = body('name').isString().bail().trim().isLength({ min: 1, max: 100 }).not().contains('\0');
const folderFields = 'id, name, parent_id';
const revision = (min: number) => body('revision').custom(value =>
  Number.isSafeInteger(value) && value >= min && value <= 2147483646);
const notFound = (res: Response) => res.status(404).json({ error: 'Journal item not found.' });
const changed = (res: Response) => res.status(409).json({
  code: 'JOURNAL_REVISION_CONFLICT',
  error: 'This entry changed or is no longer available. Reload the latest version before saving.',
});

router.get('/folders', async (req: AuthRequest, res) => {
  try {
    const folders = await pool.query(`SELECT ${folderFields} FROM journal_folders WHERE user_id = $1 ORDER BY lower(name), id`, [req.userId]);
    res.json(folders.rows);
  } catch (error) { rejected(res, error); }
});

router.post('/folders', folderName, async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query(`INSERT INTO journal_folders (user_id, name) VALUES ($1, $2) RETURNING ${folderFields}`, [req.userId, req.body.name]);
    res.status(201).json(result.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.post('/folders/:id/subfolders', [id, folderName], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query(`INSERT INTO journal_folders (user_id, name, parent_id)
      SELECT $1, $2, $3::uuid WHERE EXISTS (
        SELECT 1 FROM journal_folders WHERE user_id = $1 AND id = $3::uuid
      ) RETURNING ${folderFields}`, [req.userId, req.body.name, req.params.id]);
    if (!result.rowCount) return notFound(res);
    res.status(201).json(result.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.put('/folders/:id', id, folderName, async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query(`UPDATE journal_folders SET name = $3 WHERE user_id = $1 AND id = $2 RETURNING ${folderFields}`, [req.userId, req.params.id, req.body.name]);
    if (!result.rowCount) return notFound(res);
    res.json(result.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.delete('/folders/:id', id, async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  const client = await pool.connect().catch((error: unknown) => { rejected(res, error); return null; });
  if (!client) return;
  try {
    await client.query('BEGIN');
    const folder = await client.query('SELECT id FROM journal_folders WHERE user_id = $1 AND id = $2 FOR UPDATE', [req.userId, req.params.id]);
    if (!folder.rowCount) {
      await client.query('ROLLBACK');
      return notFound(res);
    }
    const children = await client.query('SELECT 1 FROM journal_folders WHERE user_id = $1 AND parent_id = $2 LIMIT 1', [req.userId, req.params.id]);
    if (children.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Delete this folder’s subfolders first.' });
    }
    const active = await client.query('SELECT 1 FROM journal_workspace_entries WHERE user_id = $1 AND folder_id = $2 AND trashed_at IS NULL LIMIT 1', [req.userId, req.params.id]);
    if (active.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Move the folder’s entries elsewhere or send them to Trash first.' });
    }
    await client.query('UPDATE journal_workspace_entries SET folder_id = NULL, revision = revision + 1 WHERE user_id = $1 AND folder_id = $2 AND trashed_at IS NOT NULL', [req.userId, req.params.id]);
    await client.query('DELETE FROM journal_folders WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    await client.query('COMMIT');
    res.sendStatus(204);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => console.error('Could not roll back journal folder deletion.'));
    rejected(res, error);
  } finally { client.release(); }
});

router.post('/entries/search', [
  body('view').optional().isString().bail().custom(value => ['all', 'unfiled', 'trash'].includes(value) || /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)),
  body('kind').optional().isString().isIn(kinds),
  body('q').optional().isString().bail().trim().isLength({ max: 160 }).not().contains('\0'),
  body('page').optional().custom(value => Number.isSafeInteger(value) && value >= 0 && value <= 100000),
], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  const { view = 'all', kind = null, q = '', page = 0 } = req.body;
  const folder = ['all', 'unfiled', 'trash'].includes(String(view)) ? null : view;
  const filters = [view === 'trash' ? 'trashed_at IS NOT NULL' : 'trashed_at IS NULL'];
  if (view === 'unfiled') filters.push('folder_id IS NULL');
  try {
    const result = await pool.query(
      `SELECT ${summary} FROM journal_workspace_entries WHERE user_id = $1 AND ${filters.join(' AND ')}
        AND ($2::uuid IS NULL OR folder_id = $2) AND ($3::text IS NULL OR kind = $3)
        AND ($4 = '' OR strpos(lower(title || ' ' || subtitle || ' ' || body_text), lower($4)) > 0)
        ORDER BY updated_at DESC, id DESC LIMIT $5 OFFSET $6`,
      [req.userId, folder, kind, q, pageSize + 1, page * pageSize],
    );
    res.json({ entries: result.rows.slice(0, pageSize), hasMore: result.rows.length > pageSize });
  } catch (error) { rejected(res, error); }
});

const reviewCodes = { daily: 1, weekly: 2, monthly: 3, quarterly: 4, yearly: 5 } as const;
const reviewIdPrefix = 'd1c925bd-e338-431f-8467-0';
const reviewFolderName = 'Reflection & Review';
function isReviewWriteupId(id: string) {
  const match = /^[1-5]00(\d{4})(\d{2})(\d{2})$/.exec(id.slice(reviewIdPrefix.length));
  if (!id.toLowerCase().startsWith(reviewIdPrefix) || !match) return false;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  return date >= '1900-01-01' && date <= '9998-12-31' && isCalendarDate(date);
}

const insertEntry = `INSERT INTO journal_workspace_entries (user_id, id, folder_id, kind, title, subtitle, content, body_text)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (user_id, id) DO NOTHING RETURNING ${summary}`;

type EntryValues = [userId: AuthRequest['userId'], id: string, folderId: string | null, kind: string,
  title: string, subtitle: string, content: string, plainText: string];

async function insertReviewInFolder([userId, id, , ...fields]: EntryValues) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [folder] } = await client.query(`INSERT INTO journal_folders (user_id, name) VALUES ($1, $2)
      ON CONFLICT (user_id, lower(name)) WHERE parent_id IS NULL DO UPDATE SET name = journal_folders.name RETURNING id`, [userId, reviewFolderName]);
    const result = await client.query(insertEntry, [userId, id, folder.id, ...fields]);
    await client.query(result.rowCount ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => console.error('Could not roll back journal review creation.'));
    throw error;
  } finally { client.release(); }
}

router.get('/review-history', [
  query('period').isString().bail().isIn(Object.keys(reviewCodes)),
  query('page').optional().isString().bail().isInt({ min: 1, max: 10000 }).toInt(),
], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  const period = req.query.period as keyof typeof reviewCodes;
  const prefix = `${reviewIdPrefix}${reviewCodes[period]}00`;
  const limit = 20;
  const offset = (Number(req.query.page ?? 1) - 1) * limit;
  try {
    const { rows } = await pool.query(`SELECT id, title, updated_at FROM journal_workspace_entries
      WHERE user_id = $1 AND trashed_at IS NULL AND id BETWEEN $2::uuid AND $3::uuid
      ORDER BY id DESC LIMIT $4 OFFSET $5`, [req.userId, `${prefix}19000101`, `${prefix}99981231`, limit + 1, offset]);
    res.json({ rows: rows.slice(0, limit), more: rows.length > limit });
  } catch (error) { rejected(res, error); }
});

router.get('/entries/:id', id, async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query(`SELECT ${detail} FROM journal_workspace_entries WHERE user_id = $1 AND id = $2`, [req.userId, req.params.id]);
    // Review write-ups are created on first save; ?optional=1 lets callers check for one without a 404.
    if (!result.rowCount) return req.query.optional === '1' ? res.json(null) : notFound(res);
    res.json(result.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.put('/entries/:id', [
  id, revision(0),
  body('kind').isString().isIn(kinds),
  body('title').isString().bail().isLength({ max: 160 }).not().contains('\0'),
  body('subtitle').isString().bail().isLength({ max: 240 }).not().contains('\0'),
  body('folder_id').optional({ values: 'null' }).isString().bail().isUUID(),
  writingUploadField,
], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  const { kind, title, subtitle, writing_upload, folder_id, revision: previous } = req.body;
  try {
    let content: unknown = req.body.content;
    if (writing_upload) {
      const serialized = await readWritingUpload(req.userId, writing_upload.id, writing_upload.parts);
      if (serialized === null) return res.status(422).json({ error: 'The writing upload is incomplete.' });
      try { content = JSON.parse(serialized); }
      catch { return res.status(400).json({ error: 'Unsupported journal content.' }); }
    }
    const plainText = extractText(content);
    if (plainText === null || folder_id === undefined) return res.status(400).json({ error: 'Unsupported journal content or missing folder.' });
    const values: EntryValues = [req.userId, req.params.id, folder_id, kind, title, subtitle, JSON.stringify(content), plainText];
    const autoFileReview = previous === 0 && isReviewWriteupId(req.params.id);
    const result = previous === 0
      ? await (autoFileReview ? insertReviewInFolder(values) : pool.query(insertEntry, values))
      : await pool.query(`UPDATE journal_workspace_entries SET folder_id = $3, kind = $4, title = $5, subtitle = $6,
          content = $7, body_text = $8, updated_at = CURRENT_TIMESTAMP, revision = revision + 1
          WHERE user_id = $1 AND id = $2 AND revision = $9 AND trashed_at IS NULL RETURNING ${summary}`, [...values, previous]);
    if (result.rowCount) return res.status(previous === 0 ? 201 : 200).json(result.rows[0]);
    // A response can be lost after a successful save. Only acknowledge the exact same write.
    const same = await pool.query(`SELECT ${summary} FROM journal_workspace_entries
      WHERE user_id = $1 AND id = $2 AND ($10::boolean OR folder_id IS NOT DISTINCT FROM $3) AND kind = $4 AND title = $5
        AND subtitle = $6 AND content = $7 AND body_text = $8 AND revision = $9 AND trashed_at IS NULL`, [...values, previous + 1, autoFileReview]);
    if (!same.rowCount) return changed(res);
    res.json(same.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.patch('/entries/:id/folder', [id, revision(1),
  body('folder_id').custom(value => value === null || (typeof value === 'string'
    && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))),
], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query(`UPDATE journal_workspace_entries SET folder_id = $4,
          updated_at = CURRENT_TIMESTAMP, revision = revision + 1
      WHERE user_id = $1 AND id = $2 AND revision = $3 AND trashed_at IS NULL RETURNING ${summary}`,
    [req.userId, req.params.id, req.body.revision, req.body.folder_id]);
    if (!result.rowCount) return changed(res);
    res.json(result.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.patch('/entries/:id/trash', [id, revision(1), body('trashed').custom(value => typeof value === 'boolean')], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query(`UPDATE journal_workspace_entries
      SET trashed_at = CASE WHEN $4::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
          updated_at = CURRENT_TIMESTAMP, revision = revision + 1
      WHERE user_id = $1 AND id = $2 AND revision = $3 AND (trashed_at IS NULL) = $4 RETURNING ${summary}`,
    [req.userId, req.params.id, req.body.revision, req.body.trashed]);
    if (!result.rowCount) return changed(res);
    res.json(result.rows[0]);
  } catch (error) { rejected(res, error); }
});

router.delete('/entries/:id', [id, query('revision').isString().bail().isInt({ min: 1, max: 2147483647 })], async (req: AuthRequest, res) => {
  if (!valid(req, res)) return;
  try {
    const result = await pool.query('DELETE FROM journal_workspace_entries WHERE user_id = $1 AND id = $2 AND revision = $3 AND trashed_at IS NOT NULL',
      [req.userId, req.params.id, req.query.revision]);
    if (!result.rowCount) return changed(res);
    res.sendStatus(204);
  } catch (error) { rejected(res, error); }
});

export default router;
