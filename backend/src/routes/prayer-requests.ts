import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { userTimeZone } from '../utils/quarterly';
import { localDate } from '../utils/tabAccountBalances';

const router = express.Router();
router.use(authenticate);
const fields = `id, title, for_whom, scripture, notes, started_on::text, answered_on::text, answer,
  testimony_entry_id, created_at, updated_at`;
const text = (field: string, max: number) => body(field).optional({ values: 'null' }).isString().bail().trim().isLength({ max });
const requestBody = [
  body('title').isString().bail().trim().isLength({ min: 1, max: 200 }),
  text('for_whom', 200), text('scripture', 200), text('notes', 4000),
];
const requestError = 'Enter a prayer request title of up to 200 characters.';
const invalid = (req: AuthRequest) => !validationResult(req).isEmpty();
const notFound = { error: 'Prayer request not found.' };
const answerRange = { error: 'Choose an answered date between the day you started praying and today.' };

router.get('/', [
  query('status').optional().isIn(['praying', 'answered']),
  query('year').optional().isInt({ min: 1900, max: 9998 }).toInt(),
], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Choose a valid status or year.' });
  const { status, year } = req.query as { status?: string; year?: number };
  const filters = ['user_id = $1'];
  const values: unknown[] = [req.userId];
  if (status === 'praying') filters.push('answered_on IS NULL');
  if (status === 'answered') filters.push('answered_on IS NOT NULL');
  if (year !== undefined) {
    values.push(year);
    filters.push(`answered_on >= make_date($${values.length}, 1, 1) AND answered_on < make_date($${values.length} + 1, 1, 1)`);
  }
  try {
    const { rows } = await pool.query(`SELECT ${fields} FROM prayer_requests WHERE ${filters.join(' AND ')}
      ORDER BY answered_on IS NOT NULL, COALESCE(answered_on, started_on) DESC, created_at DESC, id`, values);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post('/', [...requestBody, body('started_on').optional({ values: 'null' }).custom(isCalendarDate)], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: requestError });
  const { title, for_whom, scripture, notes, started_on } = req.body;
  try {
    const { rows } = await pool.query(`INSERT INTO prayer_requests (user_id, title, for_whom, scripture, notes, started_on)
      VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE)) RETURNING ${fields}`,
    [req.userId, title, for_whom ?? '', scripture ?? '', notes ?? '', started_on ?? null]);
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});

router.put('/:id', [param('id').isUUID(), ...requestBody], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: requestError });
  const { title, for_whom, scripture, notes } = req.body;
  try {
    const { rows } = await pool.query(`UPDATE prayer_requests SET title = $3, for_whom = $4, scripture = $5, notes = $6,
      updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2 RETURNING ${fields}`,
    [req.userId, req.params.id, title, for_whom ?? '', scripture ?? '', notes ?? '']);
    if (!rows.length) return res.status(404).json(notFound);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.put('/:id/answer', [
  param('id').isUUID(), body('answered_on').custom(isCalendarDate), text('answer', 4000),
], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Enter the date this prayer was answered.' });
  try {
    if (req.body.answered_on > localDate(await userTimeZone(req.userId))) return res.status(400).json(answerRange);
    const { rows } = await pool.query(`UPDATE prayer_requests SET answered_on = $3, answer = $4, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $1 AND id = $2 AND $3::date >= started_on RETURNING ${fields}`, [req.userId, req.params.id, req.body.answered_on, req.body.answer ?? '']);
    if (rows.length) return res.json(rows[0]);
    const { rowCount } = await pool.query('SELECT 1 FROM prayer_requests WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    return rowCount ? res.status(400).json(answerRange) : res.status(404).json(notFound);
  } catch (error) { next(error); }
});

router.post('/:id/reopen', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Choose a valid prayer request.' });
  try {
    const { rows } = await pool.query(`UPDATE prayer_requests SET answered_on = NULL, answer = '', testimony_entry_id = NULL,
      updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2 RETURNING ${fields}`, [req.userId, req.params.id]);
    if (!rows.length) return res.status(404).json(notFound);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

// Links an answered prayer to the caller's own Grace Log entry shared as its testimony.
router.put('/:id/testimony', [param('id').isUUID(), body('testimony_entry_id').isInt({ min: 1 }).toInt()], async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Choose a valid Grace Log entry.' });
  try {
    const { rows } = await pool.query(`UPDATE prayer_requests AS prayer SET testimony_entry_id = entry.id, updated_at = CURRENT_TIMESTAMP
      FROM evidence_of_grace AS entry
      WHERE prayer.user_id = $1 AND prayer.id = $2 AND prayer.answered_on IS NOT NULL AND entry.user_id = $1 AND entry.id = $3
      RETURNING ${fields.split(',').map(field => `prayer.${field.trim()}`).join(', ')}`,
    [req.userId, req.params.id, req.body.testimony_entry_id]);
    if (!rows.length) return res.status(404).json({ error: 'Answered prayer or Grace Log entry not found.' });
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.delete('/:id', param('id').isUUID(), async (req: AuthRequest, res, next) => {
  if (invalid(req)) return res.status(400).json({ error: 'Choose a valid prayer request.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM prayer_requests WHERE user_id = $1 AND id = $2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json(notFound);
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
