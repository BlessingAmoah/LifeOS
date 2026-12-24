import { useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import DashboardHistory from './DashboardHistory';
import GlobalSearch from './GlobalSearch';
// Notifications removed per design doc - only immigration deadlines are kept (handled in Immigration module)
import './Navbar.css';

const Navbar = ({ sectionsToggle }: { sectionsToggle: ReactNode }) => {
  const { isAuthenticated, user, logout } = useAuthStore();
  const location = useLocation();
  const [showSearch, setShowSearch] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [accountLocation, setAccountLocation] = useState<string | null>(null);
  const accountOpen = accountLocation === location.key;
  const accountToggle = useRef<HTMLButtonElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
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
  const avatar = avatarUrl ? (
    <img src={avatarUrl} alt="" className="navbar-avatar" />
  ) : (
    <span aria-hidden="true" className="navbar-avatar-placeholder">
      {displayName[0]?.toUpperCase() || 'U'}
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
          <button ref={searchToggle} type="button" onClick={() => setShowSearch(true)}
            className="navbar-search-btn" aria-label="Global Search">
            <span aria-hidden="true">🔍</span>
          </button>
          {sectionsToggle}
          <span className="navbar-welcome">
            Welcome back, {displayName}
          </span>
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
              {avatar}
            </button>
            <div className="navbar-account-options" id="navbar-account-options" hidden={!accountOpen}>
              <span>Welcome back, {displayName}</span>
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
      {showSearch && <GlobalSearch onClose={() => {
        setShowSearch(false);
        searchToggle.current?.focus();
      }} />}
    </nav>
  );
};

export default Navbar;
