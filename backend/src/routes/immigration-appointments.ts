import express from 'express';
import { body, param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { isCalendarDate } from '../utils/financeValidation';
import { createCaseStep, optionalCaseId } from '../utils/immigrationCaseSteps';

const router = express.Router();
router.use(authenticate);
const columns = `id, title, TO_CHAR(appointment_date, 'YYYY-MM-DD') AS appointment_date,
  LEFT(appointment_time::text, 5) AS appointment_time, time_zone, location, notes, status`;
const fields = [
  body('title').isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('appointment_date').custom(isCalendarDate).withMessage('Enter a valid appointment date.'),
  body('appointment_time').optional({ values: 'null' }).isString().bail().matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  ...(['time_zone', 'location', 'notes'] as const).map((field, index) =>
    body(field).optional({ values: 'null' }).isString().bail().trim().isLength({ max: [80, 255, 4000][index] })),
  body('status').isString().isIn(['scheduled', 'completed', 'cancelled']),
];

router.get('/', async (req: AuthRequest, res) => {
  try {
    const { rows } = await pool.query(`SELECT ${columns} FROM immigration_appointments
      WHERE user_id = $1 ORDER BY appointment_date, appointment_time NULLS LAST, id`, [req.userId]);
    return res.json(rows);
  } catch (error) {
    console.error('Load immigration appointments error:', error);
    return res.status(500).json({ error: 'Could not load appointments.' });
  }
});

router.post('/', fields, optionalCaseId(), save);
router.put('/:id', param('id').isUUID(), fields, save);

async function save(req: AuthRequest, res: express.Response) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  const { title, appointment_date, appointment_time, time_zone, location, notes, status } = req.body;
  if (time_zone && !appointment_time) return res.status(400).json({ error: 'Set an appointment time before adding its time zone.' });
  const values = [req.userId, title, appointment_date, appointment_time ?? null, time_zone || null, location || null, notes || null, status];
  try {
    const appointment = req.params.id
      ? (await pool.query(`UPDATE immigration_appointments SET title=$2, appointment_date=$3, appointment_time=$4,
          time_zone=$5, location=$6, notes=$7, status=$8 WHERE user_id=$1 AND id=$9 RETURNING ${columns}`, [...values, req.params.id])).rows[0]
      : await createCaseStep(req.body.case_id, req.userId, 'appointment_id', `INSERT INTO immigration_appointments
          (user_id, title, appointment_date, appointment_time, time_zone, location, notes, status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${columns}`, values);
    if (!appointment) return res.status(404).json({ error: req.params.id ? 'Appointment not found.' : 'Case not found.' });
    return res.status(req.params.id ? 200 : 201).json(appointment);
  } catch (error) {
    console.error('Save immigration appointment error:', error);
    return res.status(500).json({ error: 'Could not save the appointment.' });
  }
}

router.delete('/:id', param('id').isUUID(), async (req: AuthRequest, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid appointment ID.' });
  try {
    const { rowCount } = await pool.query('DELETE FROM immigration_appointments WHERE user_id=$1 AND id=$2', [req.userId, req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Appointment not found.' });
    return res.sendStatus(204);
  } catch (error) {
    console.error('Delete immigration appointment error:', error);
    return res.status(500).json({ error: 'Could not delete the appointment.' });
  }
});

export default router;
