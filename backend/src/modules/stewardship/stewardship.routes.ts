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

router.post(
  '/evidence-of-grace',
  [
    body('pillar').isIn(['identity', 'employment', 'finance', 'immigration', 'health', 'christian_life', 'personal_growth',
      'hobbies', 'relationships', 'service', 'life_systems']),
    body('title').notEmpty().trim(),
    body('description').notEmpty().trim(),
  ],
  (req: express.Request, res: express.Response) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Choose a Grace pillar and enter a title and reflection.' });
    return stewardshipController.createEvidenceOfGrace(req, res);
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
  ],
  auditAccess(true), (req, res) => stewardshipController.saveQuarterlyAudit(req, res)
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
