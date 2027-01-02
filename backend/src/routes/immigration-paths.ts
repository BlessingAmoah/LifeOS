import { randomUUID } from 'crypto';
import express from 'express';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';

const router = express.Router();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const key = (max: number) => new RegExp(`^[a-z][a-z0-9_]{0,${max - 1}}$`);
const pathKey = key(40);
const stepKey = key(80);
const maxText = 4000;
const statuses = ['open', 'completed', 'skipped'];
const maxPathSteps = 50;

const stepColumns = `s.id, s.case_id, s.path_key, s.path_label, s.step_key, s.position, s.title,
  s.documents_needed, s.follow_up, s.is_critical AS critical,
  CASE WHEN s.status = 'skipped' THEN 'skipped'
    WHEN d.id IS NOT NULL THEN CASE WHEN d.completed THEN 'completed' ELSE 'open' END
    ELSE s.status END AS status,
  TO_CHAR(CASE WHEN d.id IS NOT NULL THEN d.completed_date ELSE s.completed_date END, 'YYYY-MM-DD') AS completed_date,
  d.id AS deadline_id, TO_CHAR(d.deadline_date, 'YYYY-MM-DD') AS due_date`;
const stepFrom = `FROM immigration_path_steps s
  LEFT JOIN deadlines_reminders d ON d.id = s.deadline_id AND d.user_id = s.user_id`;

const optionalText = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && value.length <= maxText);
const cleanText = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
const validTitle = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.trim().length <= 255;
const validDue = (value: unknown) => value === null || value === undefined || value === '' || isCalendarDate(value);

async function createDeadline(client: PoolClient, userId: string, step: {
  case_id: string; path_label: string; title: string; is_critical: boolean;
}, dueDate: string) {
  const { rows: [deadline] } = await client.query(`INSERT INTO deadlines_reminders
      (user_id, deadline_type, deadline_date, title, description, is_critical)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [
    userId, step.path_label, dueDate, step.title.trim(), `Planning step from the ${step.path_label} path.`, step.is_critical,
  ]);
  await client.query('INSERT INTO immigration_case_steps (case_id, deadline_id) VALUES ($1, $2)', [step.case_id, deadline.id]);
  return deadline.id as string;
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const readSteps = (client: PoolClient | typeof pool, where: string, values: unknown[]) =>
  client.query(`SELECT ${stepColumns} ${stepFrom} WHERE ${where} ORDER BY s.case_id, s.path_key, s.position, s.id`, values);

router.get('/steps', authenticate, async (req: AuthRequest, res, next) => {
  try {
    res.json((await readSteps(pool, 's.user_id = $1', [req.userId])).rows);
  } catch (error) { next(error); }
});

router.post('/cases/:caseId', authenticate, async (req: AuthRequest, res, next) => {
  const { path, label, steps } = req.body ?? {};
  const invalid = !uuid.test(req.params.caseId) || typeof path !== 'string' || !pathKey.test(path)
    || typeof label !== 'string' || !label.trim() || label.trim().length > 100
    || !Array.isArray(steps) || !steps.length || steps.length > 30
    || new Set(steps.map(step => step?.step_key)).size !== steps.length
    || steps.some(step => !step || typeof step.step_key !== 'string' || !stepKey.test(step.step_key) || !validTitle(step.title)
      || !validDue(step.due_date) || !optionalText(step.documents_needed) || !optionalText(step.follow_up)
      || (step.critical !== undefined && typeof step.critical !== 'boolean'));
  if (invalid) return res.status(400).json({ error: 'Choose a valid path with titled steps and calendar due dates.' });
  try {
    const created = await inTransaction(async client => {
      const owned = await client.query('SELECT id FROM status_timeline WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [req.params.caseId, req.userId]);
      if (!owned.rowCount) throw new HttpError(404, 'Case not found.');
      const existing = await client.query('SELECT 1 FROM immigration_path_steps WHERE case_id = $1 AND path_key = $2 LIMIT 1',
        [req.params.caseId, path]);
      if (existing.rowCount) {
        throw new HttpError(409, `This case already has the ${label.trim()} path. Edit its steps instead of starting it again.`);
      }
      const ids: string[] = [];
      for (const [position, step] of steps.entries()) {
        const record = { case_id: req.params.caseId, path_label: label.trim(), title: step.title, is_critical: step.critical === true };
        const deadlineId = step.due_date ? await createDeadline(client, req.userId!, record, step.due_date) : null;
        const { rows: [saved] } = await client.query(`INSERT INTO immigration_path_steps
            (user_id, case_id, path_key, path_label, step_key, position, title, documents_needed, follow_up, is_critical, deadline_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`, [
          req.userId, req.params.caseId, path, record.path_label, step.step_key, position, step.title.trim(),
          cleanText(step.documents_needed), cleanText(step.follow_up), record.is_critical, deadlineId,
        ]);
        ids.push(saved.id);
      }
      return (await readSteps(client, 's.id = ANY($1::uuid[])', [ids])).rows;
    });
    res.status(201).json(created);
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if ((error as { code?: string }).code === '23505') {
      return res.status(409).json({ error: 'This path was already started on this case. Refresh to see its steps.' });
    }
    next(error);
  }
});

router.post('/cases/:caseId/paths/:path/steps', authenticate, async (req: AuthRequest, res, next) => {
  const { title, due_date, documents_needed, follow_up } = req.body ?? {};
  const invalid = !uuid.test(req.params.caseId) || !pathKey.test(req.params.path) || !validTitle(title) || !validDue(due_date)
    || !optionalText(documents_needed) || !optionalText(follow_up);
  if (invalid) return res.status(400).json({ error: 'Enter a step title and a calendar due date.' });
  try {
    const created = await inTransaction(async client => {
      const owned = await client.query('SELECT id FROM status_timeline WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [req.params.caseId, req.userId]);
      if (!owned.rowCount) throw new HttpError(404, 'Case not found.');
      const { rows: [path] } = await client.query(`SELECT MIN(path_label) AS path_label, COUNT(*)::int AS steps,
          COALESCE(MAX(position), -1) + 1 AS position
        FROM immigration_path_steps WHERE case_id = $1 AND path_key = $2 AND user_id = $3`,
      [req.params.caseId, req.params.path, req.userId]);
      if (!path.steps) throw new HttpError(404, 'Path not found on this case.');
      if (path.steps >= maxPathSteps) throw new HttpError(400, `A path can have up to ${maxPathSteps} steps.`);
      const record = { case_id: req.params.caseId, path_label: path.path_label as string, title, is_critical: false };
      const deadlineId = due_date ? await createDeadline(client, req.userId!, record, due_date) : null;
      const { rows: [saved] } = await client.query(`INSERT INTO immigration_path_steps
          (user_id, case_id, path_key, path_label, step_key, position, title, documents_needed, follow_up, is_critical, deadline_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10) RETURNING id`, [
        req.userId, req.params.caseId, req.params.path, record.path_label, `added_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
        path.position, title.trim(), cleanText(documents_needed), cleanText(follow_up), deadlineId,
      ]);
      return (await readSteps(client, 's.id = $1', [saved.id])).rows[0];
    });
    res.status(201).json(created);
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.put('/steps/:id', authenticate, async (req: AuthRequest, res, next) => {
  const { title, due_date, documents_needed, follow_up, status, completed_date } = req.body ?? {};
  const invalid = !uuid.test(req.params.id)
    || [title, due_date, documents_needed, follow_up, status].every(value => value === undefined)
    || (title !== undefined && !validTitle(title)) || !validDue(due_date)
    || !optionalText(documents_needed) || !optionalText(follow_up)
    || (status !== undefined && !statuses.includes(status))
    || (completed_date !== undefined && (status !== 'completed' || !isCalendarDate(completed_date)));
  if (invalid) return res.status(400).json({ error: 'Enter a title, a calendar due date, and a valid step status.' });
  try {
    const saved = await inTransaction(async client => {
      const { rows: [step] } = await client.query(`SELECT s.id, s.case_id, s.path_label, s.title, s.documents_needed,
          s.follow_up, s.is_critical, s.status, TO_CHAR(s.completed_date, 'YYYY-MM-DD') AS completed_date,
          d.id AS linked_deadline, d.completed AS deadline_completed,
          TO_CHAR(d.completed_date, 'YYYY-MM-DD') AS deadline_completed_date
        FROM immigration_path_steps s LEFT JOIN deadlines_reminders d ON d.id = s.deadline_id AND d.user_id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2 FOR UPDATE OF s`, [req.params.id, req.userId]);
      if (!step) throw new HttpError(404, 'Path step not found.');
      const current = step.status === 'skipped' ? 'skipped'
        : step.linked_deadline ? (step.deadline_completed ? 'completed' : 'open') : step.status;
      const currentDate = step.linked_deadline ? step.deadline_completed_date : step.completed_date;
      const nextStatus: string = status ?? current;
      const nextTitle: string = title === undefined ? step.title : title.trim();
      const completedOn = nextStatus !== 'completed' ? null
        : completed_date ?? (current === 'completed' ? currentDate : null);
      let deadlineId: string | null = step.linked_deadline;
      const dueDate = due_date === undefined ? undefined : due_date || null;
      if (nextStatus === 'skipped' || dueDate === null) {
        if (deadlineId) await client.query('DELETE FROM deadlines_reminders WHERE id = $1 AND user_id = $2', [deadlineId, req.userId]);
        deadlineId = null;
      } else if (dueDate && deadlineId) {
        await client.query('UPDATE deadlines_reminders SET deadline_date = $1 WHERE id = $2 AND user_id = $3',
          [dueDate, deadlineId, req.userId]);
      } else if (dueDate) {
        deadlineId = await createDeadline(client, req.userId!, { ...step, title: nextTitle }, dueDate);
      }
      if (deadlineId) {
        await client.query(`UPDATE deadlines_reminders SET title = $1, completed = $2,
            completed_date = CASE WHEN $2 THEN COALESCE($3::date, CURRENT_DATE) ELSE NULL END
          WHERE id = $4 AND user_id = $5`, [nextTitle, nextStatus === 'completed', completedOn, deadlineId, req.userId]);
      }
      await client.query(`UPDATE immigration_path_steps SET title = $1, documents_needed = $2, follow_up = $3, status = $4::text,
          completed_date = CASE WHEN $4::text = 'completed' THEN COALESCE($5::date, CURRENT_DATE) ELSE NULL END, deadline_id = $6
        WHERE id = $7`, [
        nextTitle, documents_needed === undefined ? step.documents_needed : cleanText(documents_needed),
        follow_up === undefined ? step.follow_up : cleanText(follow_up), nextStatus, completedOn, deadlineId, step.id,
      ]);
      return (await readSteps(client, 's.id = $1', [step.id])).rows[0];
    });
    res.json(saved);
  } catch (error) {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

router.delete('/steps/:id', authenticate, async (req: AuthRequest, res, next) => {
  if (!uuid.test(req.params.id)) return res.status(400).json({ error: 'Choose a valid path step.' });
  try {
    const deleted = await inTransaction(async client => {
      const { rows: [step] } = await client.query(
        'DELETE FROM immigration_path_steps WHERE id = $1 AND user_id = $2 RETURNING deadline_id', [req.params.id, req.userId]);
      if (step?.deadline_id) {
        await client.query('DELETE FROM deadlines_reminders WHERE id = $1 AND user_id = $2', [step.deadline_id, req.userId]);
      }
      return !!step;
    });
    if (!deleted) return res.status(404).json({ error: 'Path step not found.' });
    res.sendStatus(204);
  } catch (error) { next(error); }
});

export default router;
