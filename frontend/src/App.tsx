import { lazy, Suspense } from 'react';
import { createRoutesFromElements, RouterProvider, Route, Navigate, Outlet, useLocation, type createBrowserRouter } from 'react-router-dom';
import { useAuthStore } from './context/AuthContext';
import { SEOHead } from './components/SEOHead';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Layout from './components/Layout';
import IdleSessionWarning from './components/IdleSessionWarning';
import DraftNavigationGuard from './components/DraftNavigationGuard';
import ErrorMessage from './components/ErrorMessage';
import { signInUrl } from './utils/signInDestination';
import { legacyHabitsLink, plannerPaths } from './utils/planner';

const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const Contact = lazy(() => import('./pages/Contact'));
const FAQ = lazy(() => import('./pages/FAQ'));
const Identity = lazy(() => import('./pages/Identity'));
const Profile = lazy(() => import('./pages/Profile'));
const GrowthPillar = lazy(() => import('./pages/GrowthPillar'));
const Planner = lazy(() => import('./pages/Planner'));
const Health = lazy(() => import('./pages/Health'));
const Documents = lazy(() => import('./pages/Documents'));
const Journal = lazy(() => import('./pages/Journal'));
const Financial = lazy(() => import('./pages/Financial'));
const Career = lazy(() => import('./pages/Career'));
const Immigration = lazy(() => import('./pages/Immigration'));
const EvidenceOfGrace = lazy(() => import('./pages/EvidenceOfGrace'));
const QuarterlyAudit = lazy(() => import('./pages/QuarterlyAudit'));

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuthStore();
  const { pathname, search } = useLocation();
  return isAuthenticated ? <>{children}</> : <Navigate to={signInUrl(pathname, search)} replace />;
}

function LegacyPlannerRedirect({ habits = false }: { habits?: boolean }) {
  const { search, hash } = useLocation();
  return <Navigate replace to={habits ? { ...legacyHabitsLink(new URLSearchParams(search)), hash }
    : { pathname: plannerPaths.tasks, search, hash }} />;
}

export const appRoutes = createRoutesFromElements(
  <>
    <Route path="/" element={<Landing />} />
    <Route path="/login" element={<Login />} />
    <Route path="/register" element={<Register />} />
    <Route element={<Suspense fallback={<p role="status">Loading…</p>}><Outlet /></Suspense>}>
      <Route path="/privacy-policy" element={<PrivacyPolicy />} />
      <Route path="/terms-of-service" element={<TermsOfService />} />
      <Route path="/faq" element={<FAQ />} />
      <Route path="/contact" element={<Contact />} />
    </Route>
    <Route path="/dashboard" element={
      <PrivateRoute><DraftNavigationGuard><Layout /></DraftNavigationGuard></PrivateRoute>
    }>
      <Route index element={<Dashboard />} />
      <Route element={<Outlet />} errorElement={
        <ErrorMessage message="This section couldn’t load." onRetry={() => window.location.reload()} />
      }>
        <Route path="identity" element={<Identity />} />
        <Route path="profile" element={<Profile />} />
        <Route path="christian-life" element={<GrowthPillar key="christian_life" pillar="christian_life" />} />
        <Route path="personal" element={<GrowthPillar key="personal_growth" pillar="personal_growth" />} />
        <Route path="employment" element={<Career />} />
        <Route path="finance" element={<Financial />} />
        <Route path="habits" element={<LegacyPlannerRedirect habits />} />
        <Route path="tasks" element={<LegacyPlannerRedirect />} />
        <Route path="planner" element={<Planner />}>
          <Route index element={null} />
          <Route path="tasks" element={null} />
          <Route path="habits" element={null} />
          <Route path="calendar" element={null} />
          <Route path="shopping" element={null} />
        </Route>
        <Route path="health" element={<Health />} />
        <Route path="documents" element={<Documents />} />
        <Route path="journal" element={<Journal />} />
        <Route path="immigration" element={<Immigration />} />
        <Route path="evidence-of-grace" element={<EvidenceOfGrace />} />
        <Route path="quarterly-audit" element={<QuarterlyAudit />} />
        {/* Legacy routes for backward compatibility */}
        <Route path="financial" element={<Financial />} />
        <Route path="career" element={<Career />} />
      </Route>
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </>
);

function App({ router }: { router: ReturnType<typeof createBrowserRouter> }) {
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  return (
    <>
      <SEOHead />
      <RouterProvider router={router} useTransitions={false} />
      {isAuthenticated && <IdleSessionWarning />}
    </>
  );
}

export default App;
