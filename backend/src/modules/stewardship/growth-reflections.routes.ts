import express from 'express';
import { body, param, validationResult } from 'express-validator';
import db from '../../config/db';
import { AuthRequest } from '../../middleware/auth.middleware';

export const growthFields: Record<string, string[]> = {
  christian_life: ['upward', 'inward', 'withward', 'outward', 'scripture_anchors', 'intercession_legacy', 'work_altar'],
  personal_growth: ['learning_themes', 'book_archive', 'relational_reflections', 'character_notes'],
};

const router = express.Router({ mergeParams: true });
const columns = 'id, field, body, created_at, updated_at, version::text AS version, legacy';
const validBody = () => body('body').isString().bail().trim().isLength({ min: 1, max: 5000 });
const id = param('id').custom(value => /^legacy:[a-z_]+$/.test(value)
  || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value));
const version = body('version').isString().bail().isLength({ min: 1, max: 40000 });
const legacyVersion = 'jsonb_build_array(content->>$3, field_edit_times->>$3)::text';

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await db.query(`SELECT id, field, body, created_at, updated_at, version, legacy FROM (
      SELECT id::text, field, body, created_at, updated_at, version::text, legacy
      FROM growth_reflections WHERE user_id = $1 AND pillar = $2
      UNION ALL
      SELECT 'legacy:' || entry.key, entry.key, entry.value,
        (field_edit_times->>entry.key)::timestamptz, (field_edit_times->>entry.key)::timestamptz,
        jsonb_build_array(entry.value, field_edit_times->>entry.key)::text, TRUE
      FROM growth_content, jsonb_each_text(content) AS entry
      WHERE user_id = $1 AND pillar = $2 AND entry.key = ANY($3::text[]) AND btrim(entry.value) <> ''
    ) AS records ORDER BY created_at DESC NULLS LAST, id DESC`,
    [req.userId, req.params.pillar, growthFields[req.params.pillar]]);
    return res.json(rows);
  } catch (error) { next(error); }
});

router.post('/', [
  body('field').custom((field, { req }) => growthFields[req.params?.pillar]?.includes(field) === true),
  validBody(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a reflection card and enter at most 5,000 characters.' });
  try {
    const { rows: [saved] } = await db.query(`INSERT INTO growth_reflections (user_id, pillar, field, body, created_at, updated_at)
      VALUES ($1, $2, $3, $4, statement_timestamp(), statement_timestamp()) RETURNING ${columns}`, [req.userId, req.params.pillar, req.body.field, req.body.body]);
    return res.status(201).json(saved);
  } catch (error) { next(error); }
});

router.all('/:id', (req, res, next) => {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') return next('route');
  return next();
}, [id, version, body('body').if((_, { req }) => req.method === 'PATCH').isString().bail().trim().isLength({ min: 1, max: 5000 })], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter valid reflection details.' });
  const { pillar, id: recordId } = req.params;
  const deleting = req.method === 'DELETE';
  const args = [req.userId, pillar, recordId, req.body.version];
  try {
    if (!recordId.startsWith('legacy:')) {
      const { rows: [saved] } = await (deleting
        ? db.query(`DELETE FROM growth_reflections WHERE user_id = $1 AND pillar = $2 AND id = $3 AND version::text = $4 RETURNING id`, args)
        : db.query(`UPDATE growth_reflections SET body = $5, updated_at = clock_timestamp(), version = gen_random_uuid()
          WHERE user_id = $1 AND pillar = $2 AND id = $3 AND version::text = $4 RETURNING ${columns}`, [...args, req.body.body]));
      if (!saved) return res.status(409).json({ error: 'This reflection changed or is no longer available.' });
      return deleting ? res.sendStatus(204) : res.json(saved);
    }

    const field = recordId.slice('legacy:'.length);
    if (!growthFields[pillar].includes(field)) return res.status(400).json({ error: 'Choose a valid reflection card.' });
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { rows: [legacy] } = await client.query(`SELECT (field_edit_times->>$3)::timestamptz AS created_at
        FROM growth_content WHERE user_id = $1 AND pillar = $2
          AND nullif(btrim(content->>$3), '') IS NOT NULL AND ${legacyVersion} = $4 FOR UPDATE`,
      [req.userId, pillar, field, req.body.version]);
      if (!legacy) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This reflection changed or is no longer available.' });
      }
      const saved = deleting ? undefined : (await client.query(`INSERT INTO growth_reflections
        (user_id, pillar, field, body, created_at, legacy) VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING ${columns}`,
      [req.userId, pillar, field, req.body.body, legacy.created_at])).rows[0];
      await client.query(`UPDATE growth_content SET content = content - $3::text, field_edit_times = field_edit_times - $3::text,
        latest_section = CASE WHEN latest_section = $3 THEN NULL ELSE latest_section END, updated_at = clock_timestamp()
        WHERE user_id = $1 AND pillar = $2`, [req.userId, pillar, field]);
      await client.query('COMMIT');
      return deleting ? res.sendStatus(204) : res.json(saved);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  } catch (error) { next(error); }
});

export default router;
