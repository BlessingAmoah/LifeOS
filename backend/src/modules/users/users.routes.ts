import express from 'express';
import multer from 'multer';
import { body, matchedData, param, query, validationResult } from 'express-validator';
import { UsersController } from './users.controller';
import { authenticate, AuthRequest } from '../../middleware/auth.middleware';
import pool from '../../config/db';
import { isCalendarDate } from '../../utils/financeValidation';

const router = express.Router();
const usersController = new UsersController();
const identityLists = ['core_values', 'life_pillars', 'personal_rules', 'strengths', 'growth_areas'];
const isIdentityItem = (item: unknown) =>
  typeof item === 'string' || (typeof item === 'object' && item !== null &&
    'value' in item && typeof item.value === 'string' &&
    (!('title' in item) || typeof item.title === 'string') &&
    (!('description' in item) || typeof item.description === 'string'));
const periodUnits = { weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' } as const;
const identityRecordColumns = 'id, period, starts_on::text, snapshot, created_at';
const statementNotes = () => body('identity_statement_notes').optional().isString().bail()
  .isLength({ max: 5000 }).not().contains('\0');
const identitySnapshotFields = [
  body('identity_statement').isString(),
  statementNotes(),
  ...identityLists.map(field => body(field).isArray().bail()
    .custom((items: unknown[]) => items.every(isIdentityItem))),
];

// Configure multer for memory storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
  },
});

// Get profile
router.get('/', authenticate, (req, res) => usersController.getProfile(req as any, res));

router.get('/identity-records', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${identityRecordColumns} FROM core_identity_records
      WHERE user_id = $1 ORDER BY created_at DESC, id DESC`, [req.userId]);
    res.set('Cache-Control', 'no-store').json(rows);
  } catch (error) { next(error); }
});

router.get('/identity-records/statements', authenticate, query('date').custom(isCalendarDate),
  async (req: AuthRequest, res, next) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a valid calendar date.' });
    const { date } = matchedData<{ date: string }>(req);
    try {
      const { rows } = await pool.query<{ period: 'yearly' | 'quarterly'; statement: string }>(
        `SELECT DISTINCT ON (period) period, snapshot->>'identity_statement' AS statement
         FROM core_identity_records
         WHERE user_id = $1 AND (
           (period = 'yearly' AND starts_on = date_trunc('year', $2::date::timestamp)::date)
           OR (period = 'quarterly' AND starts_on = date_trunc('quarter', $2::date::timestamp)::date))
           AND btrim(snapshot->>'identity_statement') <> ''
         ORDER BY period, created_at DESC, id DESC`, [req.userId, date]);
      return res.set('Cache-Control', 'no-store').json({
        yearly: rows.find(row => row.period === 'yearly')?.statement ?? null,
        quarterly: rows.find(row => row.period === 'quarterly')?.statement ?? null,
      });
    } catch (error) { next(error); }
  });

router.post('/identity-records', authenticate, [
  body('period').isString().bail().isIn(Object.keys(periodUnits)),
  body('date').custom(isCalendarDate),
  ...identitySnapshotFields,
], async (req: AuthRequest, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Enter a valid period, date, and Core Identity details.' });
  const { period, date, ...snapshot } = matchedData<{ period: keyof typeof periodUnits; date: string } & Record<string, unknown>>(req);
  if (typeof snapshot.identity_statement === 'string' && !snapshot.identity_statement.trim()) delete snapshot.identity_statement_notes;
  try {
    const { rows } = await pool.query(`INSERT INTO core_identity_records (user_id, period, starts_on, snapshot)
      VALUES ($1, $2, date_trunc($3, $4::date::timestamp)::date, $5) RETURNING ${identityRecordColumns}`,
    [req.userId, period, periodUnits[period], date, snapshot]);
    res.set('Cache-Control', 'no-store').status(201).json(rows[0]);
  } catch (error) { next(error); }
});

router.patch('/identity-records/:id', authenticate, [
  param('id').isUUID(),
  body('identity_statement').optional().isString(),
  statementNotes(),
  ...identityLists.map(field => body(field).optional().isArray().bail()
    .custom((items: unknown[]) => items.every(isIdentityItem))),
],
  async (req: AuthRequest, res, next) => {
    const section = matchedData(req, { locations: ['body'] });
    const fields = Object.keys(section);
    const statement = fields.includes('identity_statement') && fields.every(key => key === 'identity_statement' || key === 'identity_statement_notes');
    const list = fields.length === 1 && identityLists.includes(fields[0]);
    if (!validationResult(req).isEmpty() || !(statement || list))
      return res.status(400).json({ error: 'Enter valid details for one Core Identity section.' });
    if (statement && !section.identity_statement.trim()) section.identity_statement_notes = '';
    try {
      const { rows } = await pool.query(`UPDATE core_identity_records SET snapshot = snapshot || $3::jsonb
        WHERE user_id = $1 AND id = $2 RETURNING ${identityRecordColumns}`, [req.userId, req.params.id, section]);
      if (!rows.length) return res.status(404).json({ error: 'Core Identity record not found.' });
      res.set('Cache-Control', 'no-store').json(rows[0]);
    } catch (error) { next(error); }
  });

// Update profile
router.put(
  '/',
  authenticate,
  [
    body('full_name').optional().isString(),
    body('location').optional().isString(),
    body('timezone').optional().isString(),
    body('phone_numbers').optional().isArray(),
    body('phone_numbers.*').optional().isString(),
    body('identity_statement').optional().isString(),
    statementNotes(),
    body('vision_short_term').optional().isString(),
    body('vision_long_term').optional().isString(),
    ...identityLists.map(field => body(field).optional().isArray().bail()
      .custom((items: unknown[]) => items.every(isIdentityItem))
      .withMessage('Entries must be strings or identity items with a name')),
  ],
  (req, res) => usersController.updateProfile(req as any, res)
);

// Upload avatar
router.post(
  '/avatar',
  authenticate,
  upload.single('avatar'),
  (req, res) => usersController.uploadAvatar(req as any, res)
);

export default router;
