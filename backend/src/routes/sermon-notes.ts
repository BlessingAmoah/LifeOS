import express from 'express';
import { body, param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { readWritingUpload, writingUploadField } from '../services/writingUpload';

const router = express.Router();
router.use(authenticate);
const summaryFields = `id, title, preached_on::text, preacher, scripture, series, created_at, updated_at,
  left(btrim(regexp_replace(regexp_replace(content, '<[^>]*>', ' ', 'g'), '\\s+', ' ', 'g')), 240) AS excerpt`;
const fields = `${summaryFields}, content`;
const text = (field: string) => body(field).optional({ values: 'null' }).isString().bail().trim().isLength({ max: 200 });
const noteBody = [
  body('title').isString().bail().trim().isLength({ min: 1, max: 200 }),
  body('preached_on').custom(isCalendarDate),
  text('preacher'), text('scripture'), text('series'),
  body('content').optional().isString().bail().isLength({ max: 5_000_000 }), writingUploadField,
];
const noteError = { error: 'Enter a sermon title of up to 200 characters and a valid date.' };
const notFound = { error: 'Sermon note not found.' };
const invalid = (req: AuthRequest) => !validationResult(req).isEmpty();

// Long notes (pictures, tables) arrive in parts, like Documents.
async function noteContent(req: AuthRequest): Promise<string | null> {
  const { writing_upload, content } = req.body;
  if (!writing_upload) return content ?? '';
  const parts = await readWritingUpload(req.userId, writing_upload.id, writing_upload.parts);
  if (parts === null) return null;
  try {
    const value: unknown = JSON.parse(parts);
    return typeof value === 'string' && !value.includes('\0') && value.length <= 5_000_000 ? value : null;
  } catch { return null; }
}

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${summaryFields} FROM sermon_notes WHERE user_id = $1
      ORDER BY preached_on DESC, created_at DESC, id`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.get('/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(404).json(notFound);
  try {
    const { rows: [note] } = await pool.query(`SELECT ${fields} FROM sermon_notes WHERE user_id = $1 AND id = $2`,
      [req.userId, req.params.id]);
    if (!note) return res.status(404).json(notFound);
    res.json(note);
  } catch (error) { next(error); }
});

router.post('/', noteBody, async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json(noteError);
  try {
    const content = await noteContent(req);
    if (content === null) return res.status(400).json({ error: 'The sermon notes did not upload completely. Try saving again.' });
    const { title, preached_on, preacher, scripture, series } = req.body;
    const { rows: [note] } = await pool.query(`INSERT INTO sermon_notes (user_id, title, preached_on, preacher, scripture, series, content)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${fields}`,
    [req.userId, title, preached_on, preacher ?? '', scripture ?? '', series ?? '', content]);
    res.status(201).json(note);
  } catch (error) { next(error); }
});

router.put('/:id', [param('id').isUUID(), ...noteBody], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json(noteError);
  try {
    const content = await noteContent(req);
    if (content === null) return res.status(400).json({ error: 'The sermon notes did not upload completely. Try saving again.' });
    const { title, preached_on, preacher, scripture, series } = req.body;
    const { rows: [note] } = await pool.query(`UPDATE sermon_notes SET title = $3, preached_on = $4, preacher = $5,
        scripture = $6, series = $7, content = $8, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND id = $2 RETURNING ${fields}`,
    [req.userId, req.params.id, title, preached_on, preacher ?? '', scripture ?? '', series ?? '', content]);
    if (!note) return res.status(404).json(notFound);
    res.json(note);
  } catch (error) { next(error); }
});

router.delete('/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(404).json(notFound);
  try {
    const { rowCount } = await pool.query('DELETE FROM sermon_notes WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json(notFound);
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
