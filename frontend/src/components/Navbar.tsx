import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import DashboardHistory from './DashboardHistory';
import type { SearchReturn } from './GlobalSearch';
import WorkspaceAdd from './WorkspaceAdd';
// Notifications removed per design doc - only immigration deadlines are kept (handled in Immigration module)
import './Navbar.css';

const GlobalSearch = lazy(() => import('./GlobalSearch'));

const Navbar = () => {
  const { isAuthenticated, user, logout } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [showSearch, setShowSearch] = useState(false);
  const [restoreSearch, setRestoreSearch] = useState<SearchReturn>();
  const searchReturn = useRef<{ owner: string; origin: string; snapshot: SearchReturn }>();
  const previousSearchOrigin = useRef<string>();
  const searchOrigin: string | undefined = location.state?.searchOrigin;
  const searchVisit = searchReturn.current;
  const viewingResult = !!searchVisit && searchVisit.owner === user?.id && searchVisit.origin === searchOrigin
    && searchVisit.snapshot.path === `${location.pathname}${location.search}`;
  useEffect(() => {
    const visit = searchReturn.current;
    const fromResult = previousSearchOrigin.current;
    previousSearchOrigin.current = searchOrigin;
    if (!visit || visit.owner !== user?.id) {
      searchReturn.current = undefined;
      setRestoreSearch(undefined);
      setShowSearch(false);
      return;
    }
    const [resultPath, resultQuery] = visit.snapshot.path.split('?');
    const recordParam = ['task', 'record', 'document', 'transaction', 'entry'].find(key => new URLSearchParams(resultQuery).has(key));
    const closedInModule = fromResult === visit.origin && location.pathname === resultPath && !searchOrigin
      && recordParam && !new URLSearchParams(location.search).has(recordParam);
    if (location.key === visit.origin || closedInModule) {
      setRestoreSearch(visit.snapshot);
      setShowSearch(true);
    }
  }, [location.key, location.pathname, location.search, searchOrigin, user?.id]);
  const [storageError, setStorageError] = useState(false);
  const [accountLocation, setAccountLocation] = useState<string | null>(null);
  const accountOpen = accountLocation === location.key;
  const accountToggle = useRef<HTMLButtonElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!isAuthenticated || !location.pathname.startsWith('/dashboard') || showSearch) return;
    const openSearch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)
        || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      searchToggle.current?.click();
    };
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, [isAuthenticated, location.pathname, showSearch]);
  // Notifications removed per design doc - only immigration deadlines are kept (handled in Immigration module)

  // Fetch profile to get name and avatar
  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get('/profiles').then(res => res.data),
    enabled: isAuthenticated && location.pathname.startsWith('/dashboard'),
  });

  // Show navbar on all pages, but with different content based on authentication
  if (!isAuthenticated || !location.pathname.startsWith('/dashboard')) {
    // Show landing page navbar with CTA
    return (
      <nav className="navbar">
        <div className="navbar-container">
          <Link to="/" className="navbar-brand">
            <strong>LifeOS</strong>
          </Link>
          <div className="navbar-links">
            <Link to="/faq" className="navbar-link">FAQ</Link>
            <Link to="/login" className="navbar-link">Sign In</Link>
            <Link to="/register" className="navbar-cta-btn">
              Get Started
            </Link>
          </div>
        </div>
      </nav>
    );
  }

  const displayName = profile?.preferredName || profile?.preferred_name || profile?.fullName || profile?.full_name || user?.email || 'User';
  const avatarUrl = profile?.profileImageUrl || profile?.profile_image_url;
  const initials = displayName.trim().split(/\s+/u).slice(0, 2).map((part: string) => Array.from(part)[0]).join('').toUpperCase() || 'U';
  const appleKeyboard = /Mac|iPhone|iPad/u.test(globalThis.navigator?.platform ?? '');
  const avatar = avatarUrl ? (
    <img src={avatarUrl} alt="" className="navbar-avatar" />
  ) : (
    <span aria-hidden="true" className="navbar-avatar-placeholder">
      {initials}
    </span>
  );

  return (
    <nav className="navbar navbar-dashboard" aria-label="Dashboard header">
      <div className="navbar-container">
        <div className="navbar-start">
          <Link to="/dashboard" className="navbar-brand">
            <strong>LifeOS</strong>
          </Link>
          <DashboardHistory />
        </div>
        <div className="navbar-links">
          <button ref={searchToggle} type="button" onClick={() => {
            if (viewingResult) navigate(-1);
            else { setRestoreSearch(undefined); setShowSearch(true); }
          }} className="navbar-search-btn" aria-label={viewingResult ? 'Back to search results' : 'Search LifeOS — Global Search'}
            aria-keyshortcuts="Control+K Meta+K" aria-haspopup="dialog">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              {viewingResult ? <path d="m11 5-7 7 7 7m-7-7h16" /> : <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>}
            </svg>
            <span className="navbar-search-label">{viewingResult ? 'Back to search results' : 'Search LifeOS'}</span>
            {!viewingResult && <kbd aria-hidden="true">{appleKeyboard ? '⌘ K' : 'Ctrl K'}</kbd>}
          </button>
          <WorkspaceAdd />
          <div className="navbar-account" onKeyDown={event => {
            if (event.key === 'Escape' && accountOpen) {
              setAccountLocation(null);
              accountToggle.current?.focus();
            }
          }} onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setAccountLocation(null);
          }}>
            <button type="button" ref={accountToggle} className="navbar-account-toggle"
              aria-label="Account options" aria-expanded={accountOpen} aria-controls="navbar-account-options"
              onClick={() => setAccountLocation(accountOpen ? null : location.key)}>
              <span className="navbar-account-copy"><small>Welcome back</small><strong>{displayName}</strong></span>
              {avatar}
              <svg className="navbar-account-chevron" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m4 6 4 4 4-4" /></svg>
            </button>
            <div className="navbar-account-options" id="navbar-account-options" hidden={!accountOpen}>
              <p className="navbar-account-greeting">Welcome back, {displayName}</p>
              <Link to="/dashboard/profile" onClick={() => setAccountLocation(null)}>Profile</Link>
              <label>Appearance
                <select defaultValue={globalThis.document?.documentElement?.dataset.appearance ?? 'system'}
                  onChange={({ currentTarget: { value } }) => {
                    document.documentElement.dataset.appearance = value;
                    try {
                      localStorage.setItem('lifeos-appearance', value);
                      setStorageError(false);
                    } catch {
                      setStorageError(true);
                    }
                  }}>
                  <option value="system">Use device setting</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
              {storageError && <small role="alert">Appearance changed for this tab only. Browser storage unavailable.</small>}
              <button type="button" onClick={logout}>Logout</button>
            </div>
          </div>
        </div>
      </div>
      {showSearch && <Suspense fallback={<p role="status">Opening search…</p>}><GlobalSearch key={user?.id} restore={restoreSearch} originKey={location.key} onOpenResult={snapshot => {
        if (user?.id) searchReturn.current = { owner: user.id, origin: location.key, snapshot };
        setShowSearch(false);
      }} onClose={() => {
        setShowSearch(false);
        setRestoreSearch(undefined);
        searchReturn.current = undefined;
        searchToggle.current?.focus();
      }} /></Suspense>}
    </nav>
  );
};

export default Navbar;
