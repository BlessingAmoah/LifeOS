import { json, Router } from 'express';
import { body, param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';

const router = Router();
router.use(authenticate);
const uploadId = param('id').isUUID(4);

router.put('/:id/:part', json({ limit: '100kb' }), [uploadId, param('part').isInt({ min: 0, max: 2147483646 }),
  body('data').isString().bail().notEmpty().custom(value => Buffer.byteLength(value) <= 64_000 && !value.includes('\0')),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid writing upload part.' });
  try {
    const result = await pool.query(
      `INSERT INTO writing_upload_parts (user_id, upload_id, part, data) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, upload_id, part) DO UPDATE SET expires_at = now() + interval '1 hour'
       WHERE writing_upload_parts.data = EXCLUDED.data`,
      [req.userId, req.params.id, req.params.part, req.body.data]);
    if (!result.rowCount) return res.status(409).json({ error: 'This upload part already contains different text.' });
    res.status(204).end();
  } catch (error) { next(error); }
});

router.delete('/:id', uploadId, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid writing upload.' });
  try {
    await pool.query('DELETE FROM writing_upload_parts WHERE user_id = $1 AND upload_id = $2', [req.userId, req.params.id]);
    res.status(204).end();
  } catch (error) { next(error); }
});

export default router;
