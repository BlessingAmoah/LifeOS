import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { config } from './config/env';
import pool from './config/db';
import { isReady } from './config/readiness';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';

// Import routes
import authRoutes from './modules/auth/auth.routes';
import usersRoutes from './modules/users/users.routes';
// TODO: Migrate these to modules structure
import habitRoutes from './routes/habits';
import plannerTaskRoutes from './routes/planner-tasks';
import goalMilestoneRoutes from './routes/goal-milestones';
import plannerActivityRoutes from './routes/planner-activities';
import plannerShoppingRoutes from './routes/planner-shopping';
import healthRoutes from './routes/health';
import documentRoutes from './routes/documents';
import journalRoutes from './routes/journal';
import writingUploads from './routes/writingUploads';
import healthGoalsRoutes from './routes/health-goals';
import visionBoardsRoutes from './routes/vision-boards';
import transactionsRoutes from './routes/transactions';
import financialAccountsRoutes from './routes/financial-accounts';
import financeExportRoutes from './routes/finance-export';
import financeReceiptRoutes from './routes/finance-receipts';
import gmailReceiptRoutes from './routes/gmail-receipts';
import insurancePoliciesRoutes from './routes/insurance-policies';
import savingsGoalsRoutes from './routes/savings-goals';
import investmentsRoutes from './routes/investments';
import netWorthRoutes from './routes/net-worth';
import financialDashboardRoutes from './routes/financial-dashboard';
import exchangeRatesRoutes from './routes/exchange-rates';
import transactionsImportRoutes from './routes/transactions-import';
import spiritualGoalsRoutes from './routes/spiritual-goals';
import prayerLogsRoutes from './routes/prayer-logs';
import prayerRequestsRoutes from './routes/prayer-requests';
import sermonNotesRoutes from './routes/sermon-notes';
import learningLogRoutes from './routes/learning-log';
import scripturesRoutes from './routes/scriptures';
import spiritualReflectionsRoutes from './routes/spiritual-reflections';
import statusTimelineRoutes from './routes/status-timeline';
import immigrationAppointmentsRoutes from './routes/immigration-appointments';
import immigrationPathsRoutes from './routes/immigration-paths';
import documentChecklistRoutes from './routes/document-checklist';
import deadlinesRemindersRoutes from './routes/deadlines-reminders';
import caseNotesRoutes from './routes/case-notes';
import uploadedDocumentsRoutes from './routes/uploaded-documents';
import visaMilestonesRoutes from './routes/visa-milestones';
import financialPlansRoutes from './routes/financial-plans';
import searchRoutes from './routes/search';
import notificationsRoutes from './routes/notifications';
import stewardshipRoutes from './modules/stewardship/stewardship.routes';
import budgetsRoutes from './routes/budgets';
import financeCategoriesRoutes from './routes/financeCategories';
import careerGoalsRoutes from './routes/career-goals';
import skillsRoutes from './routes/skills';
import rolesRoutes from './routes/roles';
import feedbackNotesRoutes from './routes/feedback-notes';
import resumeVersionsRoutes from './routes/resume-versions';
import interviewPrepRoutes from './routes/interview-prep';
import careerMilestonesRoutes from './routes/career-milestones';
import careerProfileRoutes from './routes/career-profile';
import impactNotesRoutes from './routes/impact-notes';
import promotionRoutes from './routes/promotion';
import applicationsRoutes from './routes/applications';

const app = express();

// Debug: Log registered routes on startup (production-safe)
if (config.nodeEnv === 'production') {
  app.on('mount', () => {
    const routes = app._router?.stack
      ?.filter((r: any) => r.route)
      .map((r: any) => r.route.path) || [];
    console.log('✓ Registered routes:', routes.slice(0, 10).join(', '), routes.length > 10 ? '...' : '');
  });
}

// Middleware
app.use((req, res, next) => {
  const requestId = randomUUID();
  const start = performance.now();
  res.setHeader('X-Request-ID', requestId);
  if (config.nodeEnv === 'production') {
    res.once('finish', () => {
      console.log(JSON.stringify({
        event: 'http_request', requestId, method: req.method,
        route: typeof req.route?.path === 'string' ? `${req.baseUrl}${req.route.path}` : 'unmatched',
        status: res.statusCode, durationMs: Math.round(performance.now() - start),
        dbPoolWaiting: pool.waitingCount,
      }));
    });
  }
  next();
});
app.use(cors());
app.use('/api/journal', journalRoutes);
app.use('/api/writing-uploads', writingUploads);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Root route
app.get('/', (_req, res) => {
  res.status(200).json({
    service: 'LifeOS Backend API',
    version: '1.0.0',
    environment: config.nodeEnv || 'production',
    status: 'running',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    endpoints: {
      health: '/health',
      readiness: '/ready',
      auth: '/api/auth',
      profiles: '/api/profiles',
      habits: '/api/habits',
      documents: '/api/documents',
      transactions: '/api/transactions',
      exchangeRates: '/api/exchange-rates',
      financialAccounts: '/api/financial-accounts',
      insurancePolicies: '/api/insurance-policies',
      savingsGoals: '/api/savings-goals',
      financialPlans: '/api/financial-plans',
      investments: '/api/investments',
      netWorth: '/api/net-worth',
      spiritualGoals: '/api/spiritual-goals',
      prayerLogs: '/api/prayer-logs',
      scriptures: '/api/scriptures',
      spiritualReflections: '/api/spiritual-reflections',
      statusTimeline: '/api/status-timeline',
      documentChecklist: '/api/document-checklist',
      deadlinesReminders: '/api/deadlines-reminders',
      caseNotes: '/api/case-notes',
      uploadedDocuments: '/api/uploaded-documents',
      visaMilestones: '/api/visa-milestones',
    },
  });
});

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/ready', async (_req, res) => {
  const ready = await isReady();
  res.set('Cache-Control', 'no-store').status(ready ? 200 : 503)
    .json({ status: ready ? 'ready' : 'not_ready' });
});

// API root route
app.get('/api', (_req, res) => {
  res.status(200).json({
    service: 'LifeOS Backend API',
    version: '1.0.0',
    environment: config.nodeEnv || 'production',
    status: 'running',
    endpoints: {
      auth: '/api/auth',
      profiles: '/api/profiles',
      habits: '/api/habits',
      documents: '/api/documents',
      health: '/api/health',
      transactions: '/api/transactions',
      exchangeRates: '/api/exchange-rates',
      financialAccounts: '/api/financial-accounts',
      insurancePolicies: '/api/insurance-policies',
      savingsGoals: '/api/savings-goals',
      investments: '/api/investments',
      netWorth: '/api/net-worth',
    },
  });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/profiles', usersRoutes);
app.use('/api/habits', habitRoutes);
app.use('/api/planner-tasks', plannerTaskRoutes);
app.use('/api/goal-milestones', goalMilestoneRoutes);
app.use('/api/planner-activities', plannerActivityRoutes);
app.use('/api/planner-shopping', plannerShoppingRoutes);
app.use('/api/health', healthRoutes);
    app.use('/api/health-goals', healthGoalsRoutes);
    app.use('/api/vision-boards', visionBoardsRoutes);
    app.use('/api/documents', documentRoutes);
    app.use('/api/transactions', transactionsRoutes);
    app.use('/api/financial-accounts', financialAccountsRoutes);
    app.use('/api/finance-export', financeExportRoutes);
    app.use('/api/finance-receipts', financeReceiptRoutes);
    app.use('/api/integrations/gmail', gmailReceiptRoutes);
    app.use('/api/insurance-policies', insurancePoliciesRoutes);
    app.use('/api/savings-goals', savingsGoalsRoutes);
    app.use('/api/financial-plans', financialPlansRoutes);
    app.use('/api/investments', investmentsRoutes);
    app.use('/api/net-worth', netWorthRoutes);
    app.use('/api/financial-dashboard', financialDashboardRoutes);
    app.use('/api/exchange-rates', exchangeRatesRoutes);
    app.use('/api/transactions-import', transactionsImportRoutes);
    app.use('/api/spiritual-goals', spiritualGoalsRoutes);
    app.use('/api/prayer-logs', prayerLogsRoutes);
    app.use('/api/prayer-requests', prayerRequestsRoutes);
    app.use('/api/sermon-notes', sermonNotesRoutes);
    app.use('/api/learning-log', learningLogRoutes);
    app.use('/api/scriptures', scripturesRoutes);
    app.use('/api/spiritual-reflections', spiritualReflectionsRoutes);
    app.use('/api/status-timeline', statusTimelineRoutes);
    app.use('/api/immigration-appointments', immigrationAppointmentsRoutes);
    app.use('/api/immigration-paths', immigrationPathsRoutes);
    app.use('/api/document-checklist', documentChecklistRoutes);
    app.use('/api/deadlines-reminders', deadlinesRemindersRoutes);
    app.use('/api/case-notes', caseNotesRoutes);
    app.use('/api/uploaded-documents', uploadedDocumentsRoutes);
    app.use('/api/visa-milestones', visaMilestonesRoutes);
    app.use('/api/search', searchRoutes);
    app.use('/api/notifications', notificationsRoutes);
    app.use('/api/stewardship', stewardshipRoutes);
    app.use('/api/budgets', budgetsRoutes);
    app.use('/api/finance-categories', financeCategoriesRoutes);
    app.use('/api/career-goals', careerGoalsRoutes);
    app.use('/api/skills', skillsRoutes);
    app.use('/api/roles', rolesRoutes);
    app.use('/api/feedback-notes', feedbackNotesRoutes);
    app.use('/api/resume-versions', resumeVersionsRoutes);
    app.use('/api/interview-prep', interviewPrepRoutes);
    app.use('/api/career-milestones', careerMilestonesRoutes);
    app.use('/api/career-profile', careerProfileRoutes);
    app.use('/api/impact-notes', impactNotesRoutes);
    app.use('/api/promotion', promotionRoutes);
    app.use('/api/applications', applicationsRoutes);

// Error handling
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
