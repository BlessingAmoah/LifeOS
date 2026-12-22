import { createRoutesFromElements, RouterProvider, Route, Navigate, useLocation, type createBrowserRouter } from 'react-router-dom';
import { useAuthStore } from './context/AuthContext';
import { SEOHead } from './components/SEOHead';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Identity from './pages/Identity';
import Profile from './pages/Profile';
import GrowthPillar from './pages/GrowthPillar';
import Habits from './pages/Habits';
import Tasks from './pages/Tasks';
import Health from './pages/Health';
import Documents from './pages/Documents';
import Financial from './pages/Financial';
import Career from './pages/Career';
import Immigration from './pages/Immigration';
import EvidenceOfGrace from './pages/EvidenceOfGrace';
import QuarterlyAudit from './pages/QuarterlyAudit';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import Contact from './pages/Contact';
import FAQ from './pages/FAQ';
import Layout from './components/Layout';
import IdleSessionWarning from './components/IdleSessionWarning';
import DraftNavigationGuard from './components/DraftNavigationGuard';
import { signInUrl } from './utils/signInDestination';

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuthStore();
  const { pathname, search } = useLocation();
  return isAuthenticated ? <>{children}</> : <Navigate to={signInUrl(pathname, search)} replace />;
}

export const appRoutes = createRoutesFromElements(
  <>
    <Route path="/" element={<Landing />} />
    <Route path="/login" element={<Login />} />
    <Route path="/register" element={<Register />} />
    <Route path="/privacy-policy" element={<PrivacyPolicy />} />
    <Route path="/terms-of-service" element={<TermsOfService />} />
    <Route path="/faq" element={<FAQ />} />
    <Route path="/contact" element={<Contact />} />
    <Route path="/dashboard" element={
      <PrivateRoute><DraftNavigationGuard><Layout /></DraftNavigationGuard></PrivateRoute>
    }>
      <Route index element={<Dashboard />} />
      <Route path="identity" element={<Identity />} />
      <Route path="profile" element={<Profile />} />
      <Route path="christian-life" element={<GrowthPillar key="christian_life" pillar="christian_life" />} />
      <Route path="personal" element={<GrowthPillar key="personal_growth" pillar="personal_growth" />} />
      <Route path="employment" element={<Career />} />
      <Route path="finance" element={<Financial />} />
      <Route path="habits" element={<Habits />} />
      <Route path="tasks" element={<Tasks />} />
      <Route path="health" element={<Health />} />
      <Route path="documents" element={<Documents />} />
      <Route path="immigration" element={<Immigration />} />
      <Route path="evidence-of-grace" element={<EvidenceOfGrace />} />
      <Route path="quarterly-audit" element={<QuarterlyAudit />} />
      {/* Legacy routes for backward compatibility */}
      <Route path="financial" element={<Financial />} />
      <Route path="career" element={<Career />} />
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </>
);

function App({ router }: { router: ReturnType<typeof createBrowserRouter> }) {
  const isAuthenticated = useAuthStore(state => state.isAuthenticated);
  return (
    <>
      <SEOHead />
      <RouterProvider router={router} />
      {isAuthenticated && <IdleSessionWarning />}
    </>
  );
}

export default App;
