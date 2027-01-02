import express from 'express';
import { body, param, validationResult } from 'express-validator';
import { StewardshipController } from './stewardship.controller';
import { authenticate } from '../../middleware/auth.middleware';
import { StewardshipService } from './stewardship.service';
import db from '../../config/db';
import growthRoutes from './growth.routes';
import commitmentActionRoutes from './commitment-actions.routes';
import customAuditPillars, { auditAccess, auditPillarKey } from './custom-audit-pillars.routes';

const router = express.Router();
const stewardshipService = new StewardshipService(db);
const stewardshipController = new StewardshipController(stewardshipService);

// All routes require authentication
router.use(authenticate);
router.use('/growth', growthRoutes);
router.use('/commitment-actions', commitmentActionRoutes);
router.use('/audit-pillars', customAuditPillars);

// Current quarter info
router.get('/current-quarter', (req, res) => stewardshipController.getCurrentQuarter(req, res));

// Read-only check
router.get(
  '/read-only/:quarter/:year',
  [param('quarter').isIn(['Q1', 'Q2', 'Q3', 'Q4']), param('year').isInt()],
  (req, res) => stewardshipController.checkReadOnly(req, res)
);

// Evidence of Grace
router.get('/evidence-of-grace', (req, res) => stewardshipController.getEvidenceOfGrace(req, res));

const gracePillarKeys = ['identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth',
  'hobbies', 'relationships', 'service', 'life_systems'];
const graceFields = [
  body('pillar').isIn(gracePillarKeys),
  body('title').isString().bail().trim().isLength({ min: 1, max: 255 }),
  body('description').isString().bail().trim().notEmpty(),
  body('testimony').optional({ values: 'null' }).isString(),
];
const graceError = 'Choose a Grace pillar and enter a title of up to 255 characters and a reflection.';

router.post(
  '/evidence-of-grace',
  [
    ...graceFields,
    body('quarter').optional().isIn(['Q1', 'Q2', 'Q3', 'Q4']),
    body('year').optional().isInt({ min: 1900, max: 9998 }).toInt(),
  ],
  (req: express.Request, res: express.Response) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: graceError });
    if ((req.body.quarter === undefined) !== (req.body.year === undefined)) {
      return res.status(400).json({ error: 'Send both the quarter and year, or neither.' });
    }
    return stewardshipController.createEvidenceOfGrace(req, res);
  }
);

router.put(
  '/evidence-of-grace/:id',
  [param('id').isInt({ min: 1 }).toInt(), ...graceFields],
  (req: express.Request, res: express.Response) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: graceError });
    return stewardshipController.updateEvidenceOfGrace(req, res);
  }
);

router.delete(
  '/evidence-of-grace/:id',
  param('id').isInt({ min: 1 }).toInt(),
  (req: express.Request, res: express.Response) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a valid Grace Log entry.' });
    return stewardshipController.deleteEvidenceOfGrace(req, res);
  }
);

// Identity Proofs
router.get('/identity-proofs', (req, res) => stewardshipController.getIdentityProofs(req, res));

router.post(
  '/identity-proofs',
  [
    body('pillar').isIn(['identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth']),
    body('imageUrl').notEmpty().isURL(),
  ],
  (req, res) => stewardshipController.createIdentityProof(req, res)
);

// Quarterly Audit
// Reports body errors before auditAccess, which reports only pillar and period errors.
const auditBody = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const errors = validationResult(req).array().filter(error => error.type === 'field' && error.location === 'body');
  return errors.length
    ? res.status(400).json({ error: 'Audit reflections must be text and actions a list of up to 100 short lines.' })
    : next();
};
router.get(
  '/quarterly-audit/:pillar/:quarter/:year',
  [
    param('pillar').custom(auditPillarKey),
    param('quarter').isIn(['Q1', 'Q2', 'Q3', 'Q4']),
    param('year').isInt(),
  ],
  auditAccess(), (req, res) => stewardshipController.getQuarterlyAudit(req, res)
);

router.post(
  '/quarterly-audit/:pillar/:quarter/:year',
  [
    param('pillar').custom(auditPillarKey),
    param('quarter').isIn(['Q1', 'Q2', 'Q3', 'Q4']),
    param('year').isInt(),
    ...['vision', 'reality', 'gapDelta', 'rootCause'].map(field =>
      body(field).optional({ values: 'null' }).isString().bail().isLength({ max: 20000 })),
    ...['stopItems', 'startItems', 'continueItems', 'nextCommitments'].flatMap(field => [
      body(field).optional({ values: 'null' }).isArray({ max: 100 }),
      body(`${field}.*`).isString().bail().trim().isLength({ min: 1, max: 2000 }),
    ]),
  ],
  auditBody, auditAccess(true), (req, res) => stewardshipController.saveQuarterlyAudit(req, res)
);

router.post(
  '/quarterly-audit/:pillar/:quarter/:year/complete',
  [
    param('pillar').custom(auditPillarKey),
    param('quarter').isIn(['Q1', 'Q2', 'Q3', 'Q4']),
    param('year').isInt(),
  ],
  auditAccess(true), (req, res) => stewardshipController.completeQuarterlyAudit(req, res)
);

export default router;
