import express from 'express';
import { body, query, validationResult } from 'express-validator';
import type { Pool } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();
const contentLimits = { name: 120, headline: 140, contact: 360, summary: 600, experience: 4000, education: 1200, skills: 1200, projects: 1800 } as const;
const resumeContent = () => body('resume_content').optional().custom(value =>
  value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.entries(value).every(([field, text]) => Object.prototype.hasOwnProperty.call(contentLimits, field) &&
    typeof text === 'string' && !text.includes('\0') && text.length <= contentLimits[field as keyof typeof contentLimits])
).withMessage('Invalid resume content or a section exceeds its maximum length.')
  .bail().customSanitizer(value => Object.fromEntries(Object.entries(value as Record<string, string>)
    .map(([field, text]) => [field, text.trim()] as const).filter(([, text]) => text)));
const lastUpdated = () => body('last_updated').optional().isString().bail()
  .isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}(?:$|[T ])/).bail()
  .customSanitizer((value: string) => value.slice(0, 10));
const versionColumns = `id, user_id, version_name, description, file_url, target_role,
  to_char(last_updated, 'YYYY-MM-DD') AS last_updated, COALESCE(is_current, false) AS is_current, notes, created_at, updated_at,
  resume_content <> '{}'::jsonb AS has_resume_content`;

async function writeVersion<T>(userId: string | undefined, makeCurrent: boolean, write: (db: Pick<Pool, 'query'>) => Promise<T | undefined>) {
  if (!makeCurrent) return write(pool);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Serialize promotions even when this user has no current version yet.
    await db.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
    await db.query('UPDATE resume_versions SET is_current = false WHERE user_id = $1 AND is_current = true', [userId]);
    const result = await write(db);
    await db.query(result ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

// Get all resume versions
router.get(
  '/',
  authenticate,
  [
    query('is_current').optional().isBoolean(),
    query('start_date').optional().isISO8601({ strict: true }),
    query('end_date').optional().isISO8601({ strict: true }),
    query('limit').optional().isInt({ min: 1, max: 1000 }),
    query('offset').optional().isInt({ min: 0 }),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { is_current, limit = 100, offset = 0, start_date, end_date } = req.query;

      let query = `SELECT ${versionColumns} FROM resume_versions WHERE user_id = $1`;
      const params: any[] = [req.userId];
      let paramIndex = 2;

      if (is_current === 'true') {
        query += ` AND is_current = true`;
      } else if (is_current === 'false') {
        query += ` AND is_current IS NOT TRUE`;
      }

      query += ` AND ($${paramIndex}::date IS NULL OR last_updated >= $${paramIndex}::date)
                 AND ($${paramIndex + 1}::date IS NULL OR last_updated <= $${paramIndex + 1}::date)
                 ORDER BY is_current DESC, resume_versions.last_updated DESC, id DESC LIMIT $${paramIndex + 2} OFFSET $${paramIndex + 3}`;
      params.push(start_date ?? null, end_date ?? null, limit, offset);

      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (error: any) {
      console.error('Get resume versions error:', error);
      res.status(500).json({ error: 'Failed to fetch resume versions' });
    }
  }
);

// Get single resume version
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT ${versionColumns}, resume_content FROM resume_versions WHERE id = $1 AND user_id = $2`,
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Resume version not found' });
    }
    res.json(result.rows[0]);
  } catch (error: any) {
    console.error('Get resume version error:', error);
    res.status(500).json({ error: 'Failed to fetch resume version' });
  }
});

// Create resume version
router.post(
  '/',
  authenticate,
  [
    body('version_name').isString().bail().trim().isLength({ min: 1, max: 255 }),
    body('description').optional().isString(),
    body('file_url').optional().isString(),
    body('target_role').optional().isString().isLength({ max: 255 }),
    lastUpdated(),
    body('is_current').optional().isBoolean().bail().toBoolean(),
    body('notes').optional().isString(),
    resumeContent(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { version_name, description, file_url, target_role, last_updated, is_current = false, notes, resume_content = {} } = req.body;

      const saved = await writeVersion(req.userId, is_current, async db => (await db.query(
        `INSERT INTO resume_versions (user_id, version_name, description, file_url, target_role, last_updated, is_current, notes, resume_content)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE), $7, $8, $9)
         RETURNING ${versionColumns}`,
        [req.userId, version_name, description || null, file_url || null, target_role || null, last_updated ?? null,
          is_current, notes || null, resume_content]
      )).rows[0]);
      res.status(201).json(saved);
    } catch (error: any) {
      console.error('Create resume version error:', error);
      res.status(500).json({ error: 'Failed to create resume version' });
    }
  }
);

// Update resume version
router.put(
  '/:id',
  authenticate,
  [
    body('version_name').optional().isString().bail().trim().isLength({ min: 1, max: 255 }),
    body('description').optional().isString(),
    body('file_url').optional().isString(),
    body('target_role').optional().isString().isLength({ max: 255 }),
    lastUpdated(),
    body('is_current').optional().isBoolean().bail().toBoolean(),
    body('notes').optional().isString(),
    resumeContent(),
  ],
  async (req: AuthRequest, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const fields = ['version_name', 'description', 'file_url', 'target_role', 'last_updated', 'is_current', 'notes', 'resume_content']
        .filter(field => req.body[field] !== undefined);
      if (!fields.length) {
        return res.status(400).json({ error: 'No fields to update' });
      }
      const updates = fields.map((field, index) => `${field} = $${index + 1}`);
      const saved = await writeVersion(req.userId, req.body.is_current === true, async db => (await db.query(
        `UPDATE resume_versions SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $${fields.length + 1} AND user_id = $${fields.length + 2}
         RETURNING ${versionColumns}`,
        [...fields.map(field => req.body[field]), id, req.userId]
      )).rows[0]);
      if (!saved) return res.status(404).json({ error: 'Resume version not found' });
      res.json(saved);
    } catch (error: any) {
      console.error('Update resume version error:', error);
      res.status(500).json({ error: 'Failed to update resume version' });
    }
  }
);

// Delete resume version
router.delete('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      'DELETE FROM resume_versions WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, req.userId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Resume version not found' });
    }
    res.json({ message: 'Resume version deleted successfully' });
  } catch (error: any) {
    console.error('Delete resume version error:', error);
    res.status(500).json({ error: 'Failed to delete resume version' });
  }
});

export default router;
