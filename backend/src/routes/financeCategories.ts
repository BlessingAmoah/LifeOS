import express from 'express';
import { body, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';

const router = express.Router();
router.use(authenticate);
const kinds = ['expense', 'income', 'savings', 'investment'];

router.get('/', async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT kind, label, custom FROM (
        SELECT kinds.kind, categories.label, false AS custom, categories.position
        FROM unnest($2::text[]) AS kinds(kind)
        CROSS JOIN LATERAL finance_builtin_categories(kinds.kind) WITH ORDINALITY AS categories(label, position)
        UNION ALL
        SELECT c.kind, c.label, true, 0 FROM finance_custom_categories c WHERE c.user_id = $1
          AND NOT EXISTS (SELECT 1 FROM finance_builtin_categories(c.kind) AS categories(name)
            WHERE finance_category_key(name) = finance_category_alias_key(c.kind, c.label))
      ) catalog ORDER BY array_position($2::text[], kind), custom, position, label`, [req.userId, kinds]);
    return res.set('Cache-Control', 'no-store').json(rows);
  } catch {
    return res.status(500).json({ error: 'Could not load Finance categories.' });
  }
});

router.post('/', [
  body('kind').isString().isIn(kinds),
  body('label').isString().bail().customSanitizer(value => value.trim().replace(/\s+/g, ' '))
    .isLength({ min: 1, max: 100 }).matches(/^[^\x00-\x1f\x7f]+$/u),
], async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a type and enter a category name.' });
  const { kind, label } = req.body;
  try {
    const { rows } = await pool.query(`
      INSERT INTO finance_custom_categories (user_id, kind, label)
      SELECT $1, $2, $3
      WHERE finance_category_key($3) NOT IN ('uncategorized', 'transfer')
        AND NOT EXISTS (SELECT 1 FROM finance_builtin_categories($2) AS categories(name)
          WHERE finance_category_key(name) = finance_category_alias_key($2, $3))
      ON CONFLICT DO NOTHING
      RETURNING kind, label, true AS custom`, [req.userId, kind, label]);
    return rows.length ? res.status(201).json(rows[0]) : res.status(409).json({ error: 'This name is already used or reserved for this category type.' });
  } catch {
    return res.status(500).json({ error: 'Could not add the Finance category.' });
  }
});

export default router;
