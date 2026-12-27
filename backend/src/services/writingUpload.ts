import pool from '../config/db';
import { body } from 'express-validator';

export const writingUploadField = body('writing_upload').optional().custom((value, { req }) =>
  req.body.content === undefined && value && typeof value.id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.id) &&
  Number.isInteger(value.parts) && value.parts > 0 && value.parts <= 2147483647);

export async function readWritingUpload(userId: string | undefined, id: string, parts: number): Promise<string | null> {
  const { rows: [row] } = await pool.query<{ data: string | null }>(
    `SELECT CASE WHEN count(*) = $3::integer THEN string_agg(data, '' ORDER BY part) END AS data
     FROM writing_upload_parts
     WHERE user_id = $1 AND upload_id = $2 AND part < $3 AND expires_at > now()`, [userId, id, parts]);
  return row.data;
}

export async function cleanExpiredWritingUploads() {
  await pool.query(`DELETE FROM writing_upload_parts WHERE expires_at <= now()`);
}
