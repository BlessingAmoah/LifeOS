import express from 'express';
import { body, param, validationResult } from 'express-validator';
import db from '../../config/db';
import { AuthRequest } from '../../middleware/auth.middleware';
import { currentQuarterFor } from '../../utils/quarterly';

const router = express.Router();
const builtInNames = ['Identity', 'Employment', 'Finance', 'Immigration', 'Health', 'Christian Life', 'Personal Growth'];
const builtInKeys = [...builtInNames.map(name => name.toLowerCase().replace(/ /g, '_')),
  'hobbies', 'relationships', 'service', 'life_systems'];
// The four newer life-area pillars are built in from 2027; earlier audits keep the original seven.
const lifeAreaPillarsFrom = 2027;
const lifeAreaPillarNames = ['Hobbies & lifestyle', 'Hobbies', 'Relationships & community', 'Relationships',
  'Service & giving', 'Service', 'Life systems'];
const customKey = /^custom-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const period = [param('quarter').isIn(['Q1', 'Q2', 'Q3', 'Q4']), param('year').isInt({ min: 1900, max: 9998 })];
const active = '((year, quarter) = ($2, $3) OR (carry_forward AND (year, quarter) < ($2, $3)))';
const fields = "'custom-' || id AS value, name AS label, purpose, carry_forward, quarter, year";

export const auditPillarKey = (value: string) => builtInKeys.includes(value) || customKey.test(value);

export function auditAccess(write = false) {
  return async (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid audit pillar and period.' });
    const { pillar, quarter, year } = req.params;
    if (builtInKeys.indexOf(pillar) >= builtInNames.length && Number(year) < lifeAreaPillarsFrom) {
      return res.status(404).json({ error: 'This pillar is not available in the selected audit.' });
    }
    const match = customKey.exec(pillar);
    if (!match) return next();
    const current = await currentQuarterFor(req.userId);
    if (write && (current.quarter !== quarter || current.year !== Number(year))) {
      return res.status(409).json({ error: 'Only the current audit can be edited.' });
    }
    try {
      const { rows } = await db.query(`SELECT 1 FROM custom_audit_pillars WHERE user_id = $1 AND ${active}
        AND id = $4 AND (NOT $5::boolean OR NOT EXISTS (
          SELECT 1 FROM quarterly_lock_status WHERE user_id = $1 AND is_locked
        ))`, [req.userId, year, quarter, match[1], write]);
      return rows.length ? next() : res.status(404).json({ error: 'This pillar is not available in the selected audit.' });
    } catch (error) { next(error); }
  };
}

router.get('/:quarter/:year', period, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid audit period.' });
  try {
    const { rows } = await db.query(`SELECT ${fields} FROM custom_audit_pillars WHERE user_id = $1 AND ${active}
      ORDER BY created_at, id`, [req.userId, req.params.year, req.params.quarter]);
    return res.json(rows);
  } catch (error) { next(error); }
});

router.post('/:quarter/:year', [
  ...period,
  body('name').isString().bail().customSanitizer(value => value.trim().replace(/\s+/g, ' ')).isLength({ min: 1, max: 60 }),
  body('purpose').optional().isString().bail().trim().isLength({ max: 160 }),
  body('carryForward').isBoolean({ strict: true }),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a pillar name and choose when to include it.' });
  const { quarter, year } = req.params;
  const current = await currentQuarterFor(req.userId);
  if (quarter !== current.quarter || Number(year) !== current.year) return res.status(409).json({ error: 'Only the current audit can be edited.' });
  const { name, purpose = '', carryForward } = req.body;
  const reserved = Number(year) >= lifeAreaPillarsFrom ? [...builtInNames, ...lifeAreaPillarNames] : builtInNames;
  if (reserved.some(label => label.toLowerCase() === name.toLowerCase())) {
    return res.status(409).json({ error: 'A pillar with this name is already in this audit.' });
  }
  try {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.userId]);
      const { rows: [conflict] } = await client.query(`SELECT
        EXISTS(SELECT 1 FROM quarterly_lock_status WHERE user_id = $1 AND is_locked) AS locked,
        EXISTS(SELECT 1 FROM custom_audit_pillars WHERE user_id = $1 AND ${active} AND lower(name) = lower($4)) AS duplicate`,
      [req.userId, year, quarter, name]);
      if (conflict.locked || conflict.duplicate) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: conflict.locked ? 'This audit is locked.' : 'A pillar with this name is already in this audit.' });
      }
      const { rows: [pillar] } = await client.query(`INSERT INTO custom_audit_pillars (user_id, year, quarter, name, purpose, carry_forward)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${fields}`, [req.userId, year, quarter, name, purpose, carryForward]);
      await client.query('COMMIT');
      return res.status(201).json(pillar);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  } catch (error) { next(error); }
});

export default router;
