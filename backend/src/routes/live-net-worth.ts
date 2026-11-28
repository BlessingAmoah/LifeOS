import express, { RequestHandler } from 'express';
import { body, param, validationResult } from 'express-validator';
import pool from '../config/db';
import { authenticate, AuthRequest } from '../middleware/auth.middleware';
import { getLiveNetWorth } from '../utils/liveNetWorth';

const router = express.Router();
const validate: RequestHandler = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return;
  }
  next();
};
router.use(authenticate);

router.get('/', async (req: AuthRequest, res) => {
  try {
    res.json(await getLiveNetWorth(req.userId));
  } catch (error) {
    console.error('Get live net worth error:', error);
    res.status(500).json({ error: 'Could not calculate live net worth' });
  }
});

router.patch('/accounts/:id', param('id').isUUID(), body('source').custom(value =>
  value === null || ['balance', 'holdings', 'cash_and_holdings'].includes(value)
).withMessage('Choose how to value this investment account'), validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`UPDATE financial_accounts SET net_worth_source = $3, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND user_id = $2 AND account_type = 'investment' AND NOT is_archived RETURNING id`,
    [req.params.id, req.userId, req.body.source]);
    if (!result.rows.length) return res.status(404).json({ error: 'Active investment account not found' });
    res.json({ id: result.rows[0].id });
  } catch (error) {
    console.error('Update live net worth account source error:', error);
    res.status(500).json({ error: 'Could not change how this account is counted' });
  }
});

router.patch('/holdings/:id', param('id').isUUID(), body('standalone').custom(value =>
  value === null || typeof value === 'boolean'
).withMessage('Choose how to count this unlinked holding'), validate, async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`UPDATE investments SET net_worth_standalone = $3
      WHERE id = $1 AND user_id = $2 AND financial_account_id IS NULL RETURNING id`,
    [req.params.id, req.userId, req.body.standalone]);
    if (!result.rows.length) return res.status(404).json({ error: 'Unlinked holding not found' });
    res.json({ id: result.rows[0].id });
  } catch (error) {
    console.error('Update live net worth holding source error:', error);
    res.status(500).json({ error: 'Could not change how this holding is counted' });
  }
});

router.get('/snapshots', async (req: AuthRequest, res) => {
  try {
    const result = await pool.query(`SELECT TO_CHAR(snapshot_date, 'YYYY-MM-DD') AS snapshot_date, report
      FROM live_net_worth_snapshots WHERE user_id = $1 ORDER BY snapshot_date DESC LIMIT 100`, [req.userId]);
    res.json(result.rows);
  } catch (error) {
    console.error('Get saved live net worth error:', error);
    res.status(500).json({ error: 'Could not load saved live snapshots' });
  }
});

router.post('/snapshots', async (req: AuthRequest, res) => {
  try {
    const report = await getLiveNetWorth(req.userId);
    if (!report.currencies.some(total => total.net !== null) || report.currencies.some(total => total.missing || total.review)) {
      return res.status(422).json({ error: 'Resolve missing values and items needing review before saving a live snapshot' });
    }
    const result = await pool.query(`INSERT INTO live_net_worth_snapshots (user_id, snapshot_date, report)
      VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
      RETURNING TO_CHAR(snapshot_date, 'YYYY-MM-DD') AS snapshot_date, report`, [req.userId, report.as_of, report]);
    if (!result.rows.length) return res.status(409).json({ error: 'A live snapshot for today (UTC) is already saved' });
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Save live net worth snapshot error:', error);
    res.status(500).json({ error: 'Could not save live net worth snapshot' });
  }
});

export default router;
