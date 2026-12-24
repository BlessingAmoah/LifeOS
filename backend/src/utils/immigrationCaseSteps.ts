import { body } from 'express-validator';
import pool from '../config/db';

export const optionalCaseId = () => body('case_id').optional().isString().bail().isUUID();

export async function createCaseStep(
  caseId: string | undefined, userId: string | undefined,
  column: 'appointment_id' | 'deadline_id' | 'document_id', sql: string, values: unknown[],
) {
  if (!caseId) return (await pool.query(sql, values)).rows[0];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query('SELECT id FROM status_timeline WHERE id = $1 AND user_id = $2 FOR KEY SHARE', [caseId, userId]);
    if (!owned.rowCount) {
      await client.query('ROLLBACK');
      return null;
    }
    const { rows: [created] } = await client.query(sql, values);
    await client.query(`INSERT INTO immigration_case_steps (case_id, ${column}) VALUES ($1, $2)`, [caseId, created.id]);
    await client.query('COMMIT');
    return created;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
