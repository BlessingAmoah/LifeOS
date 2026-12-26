import express from 'express';
import { body, param, validationResult } from 'express-validator';
import db from '../../config/db';
import { AuthRequest } from '../../middleware/auth.middleware';
import growthReflections, { growthFields as fields } from './growth-reflections.routes';

const router = express.Router();
const pillarValidation = param('pillar').isIn(Object.keys(fields));

router.use('/:pillar/reflections', pillarValidation, (req, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid growth pillar' });
  return next();
}, growthReflections);

router.get('/:pillar', pillarValidation, async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json({ error: 'Invalid growth pillar' });
  }
  try {
    if (req.query.summary === '1') {
      const { rows: [summary] } = await db.query(`SELECT (
        (SELECT count(*) FROM growth_reflections WHERE user_id = $1 AND pillar = $2) +
        (SELECT count(*) FROM growth_content, jsonb_each_text(content) AS entry
          WHERE user_id = $1 AND pillar = $2 AND entry.key = ANY($3::text[]) AND btrim(entry.value) <> '')
        )::integer AS reflection_count`, [req.userId, req.params.pillar, fields[req.params.pillar]]);
      return res.json(summary);
    }
    const result = await db.query(
      'SELECT content, latest_section, field_edit_times, updated_at FROM growth_content WHERE user_id = $1 AND pillar = $2',
      [req.userId, req.params.pillar]
    );
    res.json(result.rows[0] || { content: {}, latest_section: null, field_edit_times: {}, updated_at: null });
  } catch (error) {
    console.error('Get growth content error:', error);
    res.status(500).json({ error: 'Failed to load growth content' });
  }
});

router.patch('/:pillar/:field', [
  pillarValidation,
  param('field').custom((field, { req }) => fields[req.params?.pillar]?.includes(field) === true),
  body(['value', 'previous']).custom(value => value === null || (typeof value === 'string' && value.length <= 5000)),
  body('previousEdit').custom(value => value === null || (typeof value === 'string' && value.length <= 64)),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid reflection and enter at most 5000 characters.' });
  const { pillar, field } = req.params;
  const { value, previous, previousEdit } = req.body;
  const args = [req.userId, pillar, field, value, previous, previousEdit];
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    await client.query(`INSERT INTO growth_content (user_id, pillar) VALUES ($1, $2)
      ON CONFLICT (user_id, pillar) DO NOTHING`, args.slice(0, 2));
    const { rows: [saved] } = await client.query(`
      UPDATE growth_content SET
        content = CASE WHEN $4::text IS NULL THEN content - $3::text ELSE jsonb_set(content, ARRAY[$3], to_jsonb($4::text)) END,
        field_edit_times = CASE WHEN $4::text IS NULL THEN field_edit_times - $3
          ELSE jsonb_set(field_edit_times, ARRAY[$3], to_jsonb(clock_timestamp())) END,
        latest_section = CASE WHEN $4::text IS NOT NULL THEN $3
          WHEN latest_section = $3 THEN NULL ELSE latest_section END,
        updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND pillar = $2 AND (content->>$3) IS NOT DISTINCT FROM $5::text
        AND (field_edit_times->>$3) IS NOT DISTINCT FROM $6::text
      RETURNING content, latest_section, field_edit_times, updated_at`, args);
    if (!saved) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This reflection changed in another tab. Your draft is still open.' });
    }
    await client.query('COMMIT');
    res.json(saved);
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { client?.release(); }
});

router.put(
  '/:pillar',
  pillarValidation,
  body('content').custom((content: unknown, { req }) => {
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      throw new Error('Content must be an object');
    }
    const allowed = fields[req.params?.pillar];
    if (!allowed || Object.entries(content).some(([key, value]) =>
      !allowed.includes(key) || typeof value !== 'string' || value.length > 5000
    )) {
      throw new Error('Content must use supported text fields of at most 5000 characters');
    }
    return true;
  }),
  async (req: AuthRequest, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
    try {
      const result = await db.query(
        `INSERT INTO growth_content (user_id, pillar, content, latest_section, field_edit_times)
         VALUES ($1, $2, $3, (
           SELECT CASE WHEN COUNT(*) = 1 THEN MIN(key) END
           FROM jsonb_each_text($3::jsonb) WHERE BTRIM(value) <> ''
         ), (
           SELECT COALESCE(jsonb_object_agg(key, CURRENT_TIMESTAMP), '{}'::jsonb)
           FROM jsonb_each_text($3::jsonb) WHERE BTRIM(value) <> ''
         ))
         ON CONFLICT (user_id, pillar) DO UPDATE
         SET content = EXCLUDED.content, updated_at = CURRENT_TIMESTAMP,
             field_edit_times = (
               SELECT COALESCE(jsonb_object_agg(key, CASE
                 WHEN growth_content.content->key IS DISTINCT FROM EXCLUDED.content->key THEN to_jsonb(CURRENT_TIMESTAMP)
                 ELSE growth_content.field_edit_times->key
               END) FILTER (WHERE growth_content.content->key IS DISTINCT FROM EXCLUDED.content->key
                 OR growth_content.field_edit_times ? key), '{}'::jsonb)
               FROM jsonb_each_text(EXCLUDED.content) WHERE BTRIM(value) <> ''
             ),
             latest_section = (
               SELECT CASE
                 WHEN COUNT(*) = 0 THEN growth_content.latest_section
                 WHEN COUNT(*) = 1 AND NULLIF(BTRIM(EXCLUDED.content->>MIN(key)), '') IS NOT NULL THEN MIN(key)
                 WHEN COUNT(*) = 1 AND MIN(key) IS DISTINCT FROM growth_content.latest_section
                   THEN growth_content.latest_section
               END
               FROM jsonb_object_keys(growth_content.content || EXCLUDED.content) AS changed(key)
               WHERE growth_content.content->key IS DISTINCT FROM EXCLUDED.content->key
             )
         RETURNING content, latest_section, field_edit_times, updated_at`,
        [req.userId, req.params.pillar, JSON.stringify(req.body.content)]
      );
      res.json(result.rows[0]);
    } catch (error) {
      console.error('Save growth content error:', error);
      res.status(500).json({ error: 'Failed to save growth content' });
    }
  }
);

export default router;
