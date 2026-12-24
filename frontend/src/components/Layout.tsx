import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, Link, useLocation, useSearchParams } from 'react-router-dom';
import { HistoryYearContext } from '../hooks/useHistoryYear';
import Navbar from './Navbar';
import Footer from './Footer';
import './Layout.css';
import './DashboardCards.css';

const dashboard = { path: '', label: 'Dashboard', icon: '📊' };
const sectionGroups = [
  { label: 'Daily', items: [
    { path: 'tasks', label: 'Tasks', icon: '☑️' },
    { path: 'habits', label: 'Habits', icon: '✅' },
    { path: 'journal', label: 'Journal', icon: '📝' },
    { path: 'health', label: 'Health', icon: '💪' },
  ] },
  { label: 'Management', items: [
    { path: 'finance', label: 'Finance', icon: '💰' },
    { path: 'employment', label: 'Employment', icon: '💼' },
    { path: 'documents', label: 'Documents', icon: '📁' },
    { path: 'immigration', label: 'Immigration', icon: '🌍' },
  ] },
  { label: 'Growth', items: [
    { path: 'identity', label: 'Identity', icon: '👤' },
    { path: 'christian-life', label: 'Christian Life', icon: '🙏' },
    { path: 'personal', label: 'Personal Growth', icon: '🤝' },
  ] },
];
const navItems = [dashboard, ...sectionGroups.flatMap(group => group.items)];

const Layout = () => {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const rawYear = params.get('year') ?? '';
  const selectedYear = /^\d{4}$/.test(rawYear) && Number(rawYear) >= 1900 && Number(rawYear) <= 9998 ? Number(rawYear) : null;
  const previous = params.get('previous') === '1';
  const year = selectedYear !== null && selectedYear > 1900 && previous ? selectedYear - 1 : selectedYear;
  const selectYear = (next: number | null) => {
    const updated = new URLSearchParams(params);
    if (next === null) updated.delete('year');
    else updated.set('year', String(next));
    updated.delete('previous');
    setParams(updated);
  };
  const [openLocationKey, setOpenLocationKey] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sectionLabel, setSectionLabel] = useState<{ label: string; top: number; left: number }>();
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

  const activePath = location.pathname.split('/')[2] ?? '';
  const closeSections = () => {
    setOpenLocationKey(null);
    menuToggle.current?.focus();
  };
  const showSectionLabel = (element: HTMLAnchorElement, label: string) => {
    const { top, right, height } = element.getBoundingClientRect();
    setSectionLabel({ label, top: top + height / 2, left: right });
  };
  const sectionLink = (item: typeof dashboard, mobile = false) => {
    const isActive = item.path === activePath;
    const showLabel = (element: HTMLAnchorElement) => {
      if (!mobile && sidebarCollapsed) showSectionLabel(element, item.label);
    };
    return (
      <Link
        key={item.path || 'dashboard'}
        to={item.path}
        className={`nav-item ${isActive ? 'active' : ''}`}
        aria-current={isActive ? 'page' : undefined}
        aria-label={!mobile && sidebarCollapsed ? item.label : undefined}
        onFocus={event => showLabel(event.currentTarget)}
        onBlur={() => setSectionLabel(undefined)}
        onPointerEnter={event => { if (event.pointerType === 'mouse') showLabel(event.currentTarget); }}
        onPointerLeave={event => { if (!event.currentTarget.matches(':focus-visible')) setSectionLabel(undefined); }}
        onKeyDown={event => { if (event.key === 'Escape') setSectionLabel(undefined); }}
        onClick={event => {
          setSectionLabel(undefined);
          if (!mobile || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          setOpenLocationKey(null);
          mainContent.current?.focus();
        }}
      >
        <span className="nav-icon" aria-hidden="true">{item.icon}</span>
        <span className="nav-label">{item.label}</span>
      </Link>
    );
  };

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
          {navItems.map(item => sectionLink(item, true))}
        </nav>
      </div>
      <div className="layout-body">
        <aside className={`sidebar${sidebarCollapsed ? ' sidebar-collapsed' : ''}`} onScroll={event => {
          if (!sidebarCollapsed) return;
          const link = event.currentTarget.querySelector<HTMLAnchorElement>('a:focus-visible');
          const label = link?.getAttribute('aria-label');
          if (link && label) showSectionLabel(link, label);
          else setSectionLabel(undefined);
        }}>
          <button type="button" className="sidebar-toggle btn-secondary"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-controls="desktop-dashboard-sections" aria-expanded={!sidebarCollapsed}
            onClick={() => { setSectionLabel(undefined); setSidebarCollapsed(!sidebarCollapsed); }}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />
            </svg>
          </button>
          <nav id="desktop-dashboard-sections" className="sidebar-nav" aria-label="Dashboard sections">
            {sectionLink(dashboard)}
            {sectionGroups.map(group => <div key={group.label} className="sidebar-group" role="group" aria-label={group.label}>
              <p aria-hidden="true" className="sidebar-group-label">{group.label}</p>
              {group.items.map(item => sectionLink(item))}
            </div>)}
          </nav>
        </aside>
        {sidebarCollapsed && sectionLabel && <span className="sidebar-section-label" aria-hidden="true"
          style={{ top: sectionLabel.top, left: sectionLabel.left }}>{sectionLabel.label}</span>}
        <main className="main-content" ref={mainContent} tabIndex={-1}>
          <HistoryYearContext.Provider value={{ year, selectYear }}>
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
