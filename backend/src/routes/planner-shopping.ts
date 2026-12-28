import express from 'express';
import { param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
router.use(authenticate);
const categories = ['groceries', 'health', 'household', 'personal', 'clothing', 'technology'];
const fields = `id, kind, category, section, name, notes, availability, replacement_on::text AS replacement_on,
  wait_days, review_on::text AS review_on, ready, purchased_on::text AS purchased_on`;
const values = `kind, category, section, name, notes, availability, replacement_on, wait_days, review_on, ready`;
const types = `kind text, category text, section text, name text, notes text, availability text,
  replacement_on date, wait_days smallint, review_on date, ready boolean`;
const rowRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const cleanText = (value: unknown, limit: number) =>
  typeof value === 'string' && !value.includes('\0') && value.trim().length <= limit ? value.trim() : null;
const availability = (value: unknown): value is 'yes' | 'no' | 'unknown' =>
  value === 'yes' || value === 'no' || value === 'unknown';

function shoppingItem(value: unknown) {
  if (!rowRecord(value)) return null;
  const { kind, category, replacement_on, wait_days, review_on, ready } = value;
  const name = cleanText(value.name, 120);
  const notes = cleanText(value.notes ?? '', 300);
  const section = cleanText(value.section ?? '', 60);
  const groceryStock = kind === 'stock' && category === 'groceries';
  if (!name || notes === null || section === null || typeof category !== 'string' || !categories.includes(category)
    || (section && category !== 'household' && !groceryStock) || value.purchased_on != null) return null;
  if (kind === 'stock') {
    if (category === 'clothing' || category === 'technology' || !availability(value.availability)
      || (replacement_on != null && !isCalendarDate(replacement_on)) || wait_days != null || review_on != null || ready != null) return null;
    return { kind, category, section: !section || (groceryStock && section === 'Uncategorized') ? null : section,
      name, notes, availability: value.availability,
      replacement_on: replacement_on ?? null };
  }
  if (kind !== 'purchase' || value.availability != null || replacement_on != null
    || (ready != null && typeof ready !== 'boolean') || ((wait_days == null) !== (review_on == null))
    || (wait_days != null && wait_days !== 30 && wait_days !== 60 && wait_days !== 90)
    || (review_on != null && !isCalendarDate(review_on))) return null;
  return { kind, category, section: section || null, name, notes, wait_days: wait_days ?? null,
    review_on: review_on ?? null, ready: ready ?? null };
}

const id = param('id').isUUID();
const invalid = { error: 'Check the item name, group, dates, and status.' };
const missing = { error: 'Shopping item not found.' };
const duplicate = { error: 'An item with that name already exists in this group.' };
const uniqueViolation = (error: unknown) => rowRecord(error) && error.code === '23505';

router.get('/', async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${fields} FROM planner_shopping_items
      WHERE user_id = $1 ORDER BY kind, category, section, lower(name), id`, [req.userId]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post('/', async (req: AuthRequest, res, next) => {
  const item = shoppingItem(req.body);
  if (!item) return res.status(400).json(invalid);
  try {
    const { rows } = await pool.query(`INSERT INTO planner_shopping_items (user_id, ${values})
      SELECT $1, ${values} FROM jsonb_to_record($2) AS item(${types}) RETURNING ${fields}`,
    [req.userId, JSON.stringify(item)]);
    res.status(201).json(rows[0]);
  } catch (error) {
    if (uniqueViolation(error)) return res.status(409).json(duplicate);
    next(error);
  }
});

router.post('/import', async (req: AuthRequest, res, next) => {
  const source: unknown = req.body?.items;
  if (!Array.isArray(source) || source.length === 0 || source.length > 200) {
    return res.status(400).json({ error: 'Import between 1 and 200 items at a time.' });
  }
  const items = source.map(shoppingItem);
  const invalidIndex = items.findIndex(item => !item);
  if (invalidIndex !== -1) return res.status(400).json({ error: `Row ${invalidIndex + 1}: ${invalid.error}` });
  try {
    const { rowCount } = await pool.query(`INSERT INTO planner_shopping_items (user_id, ${values})
      SELECT $1, ${values} FROM jsonb_to_recordset($2) AS item(${types}) ON CONFLICT DO NOTHING`,
    [req.userId, JSON.stringify(items)]);
    const added = rowCount ?? 0;
    res.json({ added, skipped: items.length - added });
  } catch (error) { next(error); }
});

router.put('/:id', id, async (req: AuthRequest, res, next) => {
  const item = shoppingItem(req.body);
  if (!item || !validationResult(req).isEmpty()) return res.status(400).json(invalid);
  try {
    const { rows } = await pool.query(`UPDATE planner_shopping_items AS target
      SET (category, section, name, notes, availability, replacement_on, wait_days, review_on, ready) =
        (item.category, item.section, item.name, item.notes, item.availability, item.replacement_on, item.wait_days, item.review_on, item.ready)
      FROM jsonb_to_record($3) AS item(${types})
      WHERE target.user_id = $1 AND target.id = $2 AND target.kind = item.kind
      RETURNING target.id`, [req.userId, req.params.id, JSON.stringify(item)]);
    return rows.length ? res.sendStatus(204) : res.status(404).json(missing);
  } catch (error) {
    if (uniqueViolation(error)) return res.status(409).json(duplicate);
    next(error);
  }
});

router.patch('/:id/availability', id, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty() || !availability(req.body?.availability)) return res.status(400).json(invalid);
  try {
    const { rows } = await pool.query(`UPDATE planner_shopping_items SET availability = $3
      WHERE user_id = $1 AND id = $2 AND kind = 'stock' RETURNING ${fields}`, [req.userId, req.params.id, req.body.availability]);
    return rows.length ? res.json(rows[0]) : res.status(404).json(missing);
  } catch (error) { next(error); }
});

router.patch('/:id/purchase', id, async (req: AuthRequest, res, next) => {
  const date: unknown = req.body?.purchased_on;
  if (!validationResult(req).isEmpty() || (date !== null && !isCalendarDate(date))) return res.status(400).json(invalid);
  try {
    const { rows } = await pool.query(`UPDATE planner_shopping_items
      SET purchased_on = CASE WHEN $3::date IS NULL THEN NULL ELSE COALESCE(purchased_on, $3::date) END
      WHERE user_id = $1 AND id = $2 AND kind = 'purchase' RETURNING ${fields}`, [req.userId, req.params.id, date]);
    return rows.length ? res.json(rows[0]) : res.status(404).json(missing);
  } catch (error) { next(error); }
});

router.delete('/:id', id, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json(invalid);
  try {
    const { rowCount } = await pool.query('DELETE FROM planner_shopping_items WHERE user_id = $1 AND id = $2',
      [req.userId, req.params.id]);
    return rowCount ? res.sendStatus(204) : res.status(404).json(missing);
  } catch (error) { next(error); }
});

export default router;
