import express from 'express';
import { body, param, query, validationResult } from 'express-validator';
import pool from '../config/db';
import type { AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
const sources = {
  finance: { table: 'transactions', column: 'transaction_id', day: 'transaction_date',
    title: "COALESCE(NULLIF(btrim(description), ''), category)", available: 'true' },
  health: { table: 'health_logs', column: 'health_log_id', day: 'logged_on', title: "'Health log'", available: 'true' },
  journal: { table: 'journal_workspace_entries', column: 'journal_entry_id', day: "(updated_at AT TIME ZONE 'UTC')::date",
    title: "COALESCE(NULLIF(btrim(title), ''), 'Untitled ' || kind)", available: 'trashed_at IS NULL' },
} as const;
type SourceKind = keyof typeof sources;
const kinds = Object.keys(sources);
const pageSize = 20;
const checkInParams = [param('habitId').isUUID(), param('day').custom(isCalendarDate)];
const path = '/check-ins/:habitId/:day/link';

router.get('/check-in-sources', [
  query('kind').isIn(kinds), query('page').optional().isInt({ min: 1, max: 10000 }).toInt(),
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid source and page.' });
  const { table, day, title, available } = sources[req.query.kind as SourceKind];
  try {
    const { rows } = await pool.query(`
      SELECT id, ${title} AS title, ${day}::text AS day
      FROM ${table} WHERE user_id = $1 AND ${available}
      ORDER BY ${day} DESC, id LIMIT $2 OFFSET $3`,
    [req.userId, pageSize + 1, (Number(req.query.page ?? 1) - 1) * pageSize]);
    res.json({ rows: rows.slice(0, pageSize), more: rows.length > pageSize });
  } catch (error) { next(error); }
});

router.get(path, checkInParams, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid check-in.' });
  try {
    const { rows: [row] } = await pool.query(`
      SELECT CASE
        WHEN k.transaction_id IS NOT NULL THEN 'finance'
        WHEN k.health_log_id IS NOT NULL THEN 'health'
        WHEN k.journal_entry_id IS NOT NULL THEN 'journal'
      END AS kind,
      COALESCE(t.id, e.id, j.id) AS id,
      COALESCE(NULLIF(btrim(t.description), ''), t.category,
        CASE WHEN e.id IS NOT NULL THEN 'Health log' END,
        NULLIF(btrim(j.title), ''), 'Untitled ' || j.kind) AS title,
      COALESCE(t.transaction_date, e.logged_on, (j.updated_at AT TIME ZONE 'UTC')::date)::text AS day
      FROM habit_logs l JOIN habits h ON h.id = l.habit_id
      LEFT JOIN habit_check_in_links k ON k.log_id = l.id AND k.user_id = h.user_id
      LEFT JOIN transactions t ON t.id = k.transaction_id AND t.user_id = h.user_id
      LEFT JOIN health_logs e ON e.id = k.health_log_id AND e.user_id = h.user_id
      LEFT JOIN journal_workspace_entries j ON j.id = k.journal_entry_id AND j.user_id = h.user_id AND j.trashed_at IS NULL
      WHERE h.user_id = $1 AND h.id = $2 AND l.completed_on = $3`, [req.userId, req.params.habitId, req.params.day]);
    if (!row) return res.status(404).json({ error: 'Check-in not found.' });
    res.json({ source: row.kind ? row : null });
  } catch (error) { next(error); }
});

router.put(path, [...checkInParams, body('kind').isIn(kinds), body('id').isUUID()], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid check-in and source record.' });
  const { table, column, available } = sources[req.body.kind as SourceKind];
  try {
    const { rowCount } = await pool.query(`
      WITH check_in AS (
        SELECT l.id FROM habit_logs l JOIN habits h ON h.id = l.habit_id
        WHERE h.user_id = $1 AND h.id = $2 AND l.completed_on = $3 AND h.converted_at IS NULL
        FOR SHARE OF h, l
      ), source AS (
        SELECT id FROM ${table} WHERE user_id = $1 AND id = $4 AND ${available} FOR KEY SHARE
      )
      INSERT INTO habit_check_in_links (log_id, user_id, ${column})
      SELECT check_in.id, $1, source.id FROM check_in CROSS JOIN source
      ON CONFLICT (log_id) DO UPDATE SET transaction_id = excluded.transaction_id,
        health_log_id = excluded.health_log_id, journal_entry_id = excluded.journal_entry_id
      WHERE habit_check_in_links.user_id = excluded.user_id RETURNING log_id`,
    [req.userId, req.params.habitId, req.params.day, req.body.id]);
    if (!rowCount) return res.status(404).json({ error: 'The check-in or source is no longer available.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

router.delete(path, checkInParams, async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid check-in.' });
  try {
    const { rowCount } = await pool.query(`
      WITH check_in AS (
        SELECT l.id FROM habit_logs l JOIN habits h ON h.id = l.habit_id
        WHERE h.user_id = $1 AND h.id = $2 AND l.completed_on = $3 AND h.converted_at IS NULL
        FOR SHARE OF h, l
      )
      DELETE FROM habit_check_in_links k USING check_in c WHERE k.log_id = c.id AND k.user_id = $1 RETURNING k.log_id`,
    [req.userId, req.params.habitId, req.params.day]);
    if (!rowCount) return res.status(404).json({ error: 'No link is available to remove.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
