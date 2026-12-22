import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, Link, useLocation, useSearchParams } from 'react-router-dom';
import { HistoryYearContext } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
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
  const currentYear = Number(useLocalCalendarDate().slice(0, 4));
  const maxYear = Math.max(currentYear + 1, selectedYear ?? 0);
  const yearOptions = Array.from({ length: maxYear - 1899 }, (_, index) => maxYear - index);
  const canCompare = selectedYear !== null && selectedYear > 1900;
  const year = canCompare && previous ? selectedYear - 1 : selectedYear;
  const page = location.pathname.replace(/\/$/, '');
  const currentFinanceView = page === '/dashboard/finance' &&
    (['accounts', 'insurance', 'receipts', 'investments', 'goals'].includes(params.get('view') ?? '') ||
      (params.get('view') === 'transactions' && params.get('panel') === 'import'));
  const view = params.get('view');
  const currentOnly = (page === '/dashboard/health' && view !== 'logs') ||
    (page === '/dashboard/tasks' && (view === 'todo' || view === 'overdue')) ||
    (page === '/dashboard/habits' && view !== 'list' && view !== 'calendar') ||
    (page === '/dashboard/employment' && (view === 'skills' || view === 'goals'));
  const showHistory = !currentFinanceView && !currentOnly &&
    !['/dashboard/identity', '/dashboard/profile', '/dashboard/christian-life', '/dashboard/personal'].includes(page);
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
  const mobileSections = useRef<HTMLElement>(null);
  const mainContent = useRef<HTMLElement>(null);
  const header = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = header.current;
    const layout = element?.parentElement;
    if (!element || !layout) return;
    const update = () => layout.style.setProperty('--dashboard-header-height', `${element.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (menuOpen && menuToggle.current?.getClientRects().length) {
      mobileSections.current?.querySelector('a')?.focus();
    }
  }, [menuOpen]);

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
  const closeSections = () => {
    setOpenLocationKey(null);
    menuToggle.current?.focus();
  };
  const sectionLinks = (mobile: boolean) => navItems.map(item => {
    const isActive = item === activeSection;
    return (
      <Link
        key={item.path || 'dashboard'}
        to={{ pathname: item.path, search: historySearch.toString() }}
        className={`nav-item ${isActive ? 'active' : ''}`}
        aria-current={isActive ? 'page' : undefined}
        title={item.label}
        onClick={event => {
          if (!mobile || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          setOpenLocationKey(null);
          mainContent.current?.focus();
        }}
      >
        <span className="nav-icon" aria-hidden="true">{item.icon}</span>
        <span className="nav-label">{item.label}</span>
      </Link>
    );
  });

  return (
    <div className="layout">
      <div className="layout-header" ref={header}>
        <Navbar sectionsToggle={
          <button ref={menuToggle} type="button" className="mobile-section-toggle"
            aria-controls="dashboard-sections" aria-expanded={menuOpen}
            onKeyDown={event => {
              if (event.key === 'Escape' && menuOpen) closeSections();
            }}
            onClick={() => setOpenLocationKey(menuOpen ? null : location.key)}>
            Sections <span aria-hidden="true">{menuOpen ? '-' : '+'}</span>
          </button>
        } />
        <nav ref={mobileSections} id="dashboard-sections" className="mobile-sections"
          aria-label="Dashboard sections" hidden={!menuOpen}
          onKeyDown={event => {
            if (event.key === 'Escape') closeSections();
          }}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== menuToggle.current) {
              setOpenLocationKey(null);
            }
          }}>
          {sectionLinks(true)}
        </nav>
      </div>
      <div className="layout-body">
        <aside className="sidebar">
          <div className="sidebar-header">
            <h1><strong>LifeOS</strong></h1>
          </div>
          <nav className="sidebar-nav" aria-label="Dashboard sections">
            {sectionLinks(false)}
          </nav>
        </aside>
        <main className="main-content" ref={mainContent} tabIndex={-1}>
          <HistoryYearContext.Provider value={{ year, selectedYear, selectYear }}>
            {showHistory &&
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
              <small id="history-year-scope">{year !== null ? `${year} history · Live reminders unchanged` : 'Live reminders unchanged'}</small>
            </section>}
            <Suspense fallback={<p role="status">Loading section…</p>}>
              <Outlet />
            </Suspense>
          </HistoryYearContext.Provider>
        </main>
      </div>
      <Footer compact />
    </div>
  );
};

export default Layout;
