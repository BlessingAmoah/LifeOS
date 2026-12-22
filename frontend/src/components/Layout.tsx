import { useRef, useState } from 'react';
import { Outlet, Link, useLocation, useSearchParams } from 'react-router-dom';
import { HistoryYearContext } from '../hooks/useHistoryYear';
import Navbar from './Navbar';
import Footer from './Footer';
import './Layout.css';
import './DashboardCards.css';

const Layout = () => {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const rawYear = params.get('year') ?? '';
  const selectedYear = /^\d{4}$/.test(rawYear) && Number(rawYear) >= 1900 && Number(rawYear) <= 9998 ? Number(rawYear) : null;
  const previous = params.get('previous') === '1';
  const currentYear = new Date().getFullYear();
  const maxYear = Math.max(currentYear + 1, selectedYear ?? 0);
  const yearOptions = Array.from({ length: maxYear - 1899 }, (_, index) => maxYear - index);
  const canCompare = selectedYear !== null && selectedYear > 1900;
  const year = canCompare && previous ? selectedYear - 1 : selectedYear;
  const selectYear = (next: number | null) => {
    const updated = new URLSearchParams(params);
    if (next === null) updated.delete('year');
    else updated.set('year', String(next));
    updated.delete('previous');
    updated.delete('task');
    if (location.pathname.replace(/\/$/, '') === '/dashboard/tasks') updated.delete('date');
    setParams(updated);
  };
  const historySearch = new URLSearchParams();
  if (selectedYear !== null) historySearch.set('year', String(selectedYear));
  if (canCompare && previous) historySearch.set('previous', '1');
  const [openLocationKey, setOpenLocationKey] = useState<string | null>(null);
  const menuOpen = openLocationKey === location.key;
  const menuToggle = useRef<HTMLButtonElement>(null);
  const mainContent = useRef<HTMLElement>(null);

  const navItems = [
    { path: '', label: 'Dashboard', icon: '📊' },
    { path: 'tasks', label: 'Tasks', icon: '☑️' },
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
                  to={{ pathname: item.path, search: historySearch.toString() }}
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
          <HistoryYearContext.Provider value={{ year, selectedYear, selectYear }}>
            <section className="history-year-bar" aria-label="History period">
              <label htmlFor="dashboard-history-year">History year</label>
              <select id="dashboard-history-year" value={selectedYear ?? ''} aria-describedby="history-year-scope"
                onChange={event => selectYear(event.target.value ? Number(event.target.value) : null)}>
                <option value="">All years</option>
                {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
              {canCompare && <button type="button" className="btn-secondary" aria-pressed={previous}
                onClick={() => {
                  const updated = new URLSearchParams(params);
                  if (previous) updated.delete('previous');
                  else updated.set('previous', '1');
                  updated.delete('task');
                  if (location.pathname.replace(/\/$/, '') === '/dashboard/tasks') updated.delete('date');
                  setParams(updated);
                }}>Previous year ({selectedYear - 1})</button>}
              <small id="history-year-scope">{year !== null ? `Showing ${year} history. ` : ''}Live records and reminders stay current.</small>
            </section>
            <Outlet />
          </HistoryYearContext.Provider>
        </main>
      </div>
      <Footer />
    </div>
  );
};

export default Layout;
