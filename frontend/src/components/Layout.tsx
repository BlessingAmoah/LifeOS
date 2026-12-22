import { useRef, useState } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import Footer from './Footer';
import './Layout.css';
import './DashboardCards.css';

const Layout = () => {
  const location = useLocation();
  const [openLocationKey, setOpenLocationKey] = useState<string | null>(null);
  const menuOpen = openLocationKey === location.key;
  const menuToggle = useRef<HTMLButtonElement>(null);
  const mainContent = useRef<HTMLElement>(null);

  const navItems = [
    { path: '', label: 'Dashboard', icon: '📊' },
    { path: 'identity', label: 'Identity', icon: '👤' },
    { path: 'employment', label: 'Employment', icon: '💼' },
    { path: 'finance', label: 'Finance', icon: '💰' },
    { path: 'christian-life', label: 'Christian Life', icon: '🙏' },
    { path: 'personal', label: 'Personal Growth', icon: '🤝' },
    { path: 'habits', label: 'Habits', icon: '✅' },
    { path: 'health', label: 'Health', icon: '💪' },
    { path: 'documents', label: 'Documents', icon: '📁' },
    { path: 'immigration', label: 'Immigration', icon: '🌍' },
  ];

  const activeSection = navItems.find(item => `/dashboard${item.path ? `/${item.path}` : ''}` === location.pathname.replace(/\/$/, ''));

  return (
    <div className="layout">
      <Navbar />
      <div className="layout-body">
        <aside className="sidebar" onKeyDown={event => {
          if (event.key === 'Escape' && menuOpen && menuToggle.current?.getClientRects().length) {
            setOpenLocationKey(null);
            menuToggle.current.focus();
          }
        }}>
          <div className="sidebar-header">
            <h1><strong>LifeOS</strong></h1>
          </div>
          <button ref={menuToggle} type="button" className="mobile-section-toggle"
            aria-controls="dashboard-sections" aria-expanded={menuOpen}
            onClick={() => setOpenLocationKey(menuOpen ? null : location.key)}>
            <span>Sections{activeSection && <strong>: {activeSection.label}</strong>}</span>
            <span aria-hidden="true">{menuOpen ? '-' : '+'}</span>
          </button>
          <nav id="dashboard-sections" className={`sidebar-nav${menuOpen ? ' is-open' : ''}`} aria-label="Dashboard sections">
            {navItems.map((item) => {
              const isActive = item === activeSection;
              return (
                <Link
                  key={item.path || 'dashboard'}
                  to={item.path}
                  className={`nav-item ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  title={item.label}
                  onClick={event => {
                    if (!menuOpen || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                    setOpenLocationKey(null);
                    if (menuToggle.current?.getClientRects().length) mainContent.current?.focus();
                  }}
                >
                  <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                  <span className="nav-label">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>
        <main className="main-content" ref={mainContent} tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <Footer />
    </div>
  );
};

export default Layout;
