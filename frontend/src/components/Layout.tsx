import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, Link, useLocation, useSearchParams } from 'react-router-dom';
import { HistoryYearContext } from '../hooks/useHistoryYear';
import { useAuthStore } from '../context/AuthContext';
import Navbar from './Navbar';
import Footer from './Footer';
import './Layout.css';
import './DashboardCards.css';

const dashboard = { path: '', label: 'Dashboard', icon: '📊' };
const legacyPlannerFavorites = [
  { path: 'tasks', label: 'Tasks', icon: '☑️' },
  { path: 'habits', label: 'Habits', icon: '✅' },
];
const sectionGroups = [
  { label: 'Daily', items: [
    { path: 'planner', label: 'Planner', icon: '📅' },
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
const destinations = sectionGroups.flatMap(group => group.items);
const navItems = [dashboard, ...destinations];
const destinationByPath = new Map([...destinations, ...legacyPlannerFavorites].map(item => [item.path, item]));
type SidebarPreferences = { collapsed: boolean; favorites: string[] };

function loadSidebarPreferences(key: string | null): SidebarPreferences {
  try {
    const saved: unknown = key ? JSON.parse(localStorage.getItem(key) ?? 'null') : null;
    if (typeof saved === 'object' && saved !== null) {
      return {
        collapsed: 'collapsed' in saved && saved.collapsed === true,
        favorites: 'favorites' in saved && Array.isArray(saved.favorites)
          ? [...new Set(saved.favorites.filter((path): path is string => typeof path === 'string' && destinationByPath.has(path)))]
          : [],
      };
    }
  } catch (error) {
    if (!(error instanceof DOMException || error instanceof SyntaxError)) throw error;
  }
  return { collapsed: false, favorites: [] };
}

const DashboardLayout = ({ userId }: { userId: string | undefined }) => {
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
  const sidebarKey = userId ? `lifeos-sidebar:${userId}` : null;
  const [{ collapsed: sidebarCollapsed, favorites }, setSidebarPreferences] = useState(() => loadSidebarPreferences(sidebarKey));
  const [sidebarNotice, setSidebarNotice] = useState('');
  const [favoriteChoice, setFavoriteChoice] = useState('');
  const manageFavorites = useRef<HTMLElement>(null);
  const movedFavoriteButton = useRef<HTMLButtonElement | null>(null);
  const saveSidebar = (preferences: SidebarPreferences, message = '') => {
    setSidebarPreferences(preferences);
    try {
      if (sidebarKey) localStorage.setItem(sidebarKey, JSON.stringify(preferences));
      setSidebarNotice(message);
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setSidebarNotice('Sidebar changes apply now but could not be saved on this browser.');
    }
  };
  const moveFavorite = (index: number, offset: number, button: HTMLButtonElement) => {
    const next = index + offset;
    if (next < 0 || next >= favorites.length) return;
    const reordered = [...favorites];
    [reordered[index], reordered[next]] = [reordered[next], reordered[index]];
    movedFavoriteButton.current = button;
    saveSidebar({ collapsed: sidebarCollapsed, favorites: reordered },
      `${destinationByPath.get(reordered[next])!.label} moved to position ${next + 1}.`);
  };
  useLayoutEffect(() => {
    movedFavoriteButton.current?.focus();
    movedFavoriteButton.current = null;
  }, [favorites]);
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

  const [, , section = '', plannerView] = location.pathname.split('/');
  const legacyView = legacyPlannerFavorites.some(item => item.path === section);
  const activePath = legacyView ? 'planner' : section;
  const availableFavorites = destinations.filter(item => !favorites.includes(item.path));
  const closeSections = () => {
    setOpenLocationKey(null);
    menuToggle.current?.focus();
  };
  const showSectionLabel = (element: HTMLAnchorElement, label: string) => {
    const { top, right, height } = element.getBoundingClientRect();
    setSectionLabel({ label, top: top + height / 2, left: right });
  };
  const sectionLink = (item: typeof dashboard, placement: 'desktop' | 'favorite' | 'mobile' = 'desktop') => {
    const mobile = placement === 'mobile';
    const legacyFavorite = placement === 'favorite' && legacyPlannerFavorites.some(saved => saved.path === item.path);
    const isActive = legacyFavorite ? item.path === (legacyView ? section : activePath === 'planner' ? plannerView : null)
      : item.path === activePath;
    const showLabel = (element: HTMLAnchorElement) => {
      if (!mobile && sidebarCollapsed) showSectionLabel(element, item.label);
    };
    return (
      <Link
        key={item.path || 'dashboard'}
        to={legacyFavorite ? `planner/${item.path}` : item.path}
        className={`nav-item ${isActive ? 'active' : ''}`}
        aria-current={isActive && placement !== 'favorite' ? 'page' : undefined}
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
          {navItems.map(item => sectionLink(item, 'mobile'))}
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
            onClick={() => { setSectionLabel(undefined); saveSidebar({ collapsed: !sidebarCollapsed, favorites }); }}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />
            </svg>
          </button>
          <nav id="desktop-dashboard-sections" className="sidebar-nav" aria-label="Dashboard sections">
            {sectionLink(dashboard)}
            {(favorites.length > 0 || !sidebarCollapsed) && <div className="sidebar-group" role="group" aria-label="Favorites">
              <p aria-hidden="true" className="sidebar-group-label">Favorites</p>
              {favorites.map(path => sectionLink(destinationByPath.get(path)!, 'favorite'))}
              {!sidebarCollapsed && <details className="sidebar-favorite-settings">
                <summary ref={manageFavorites}>Manage favorites</summary>
                <form onSubmit={event => {
                  event.preventDefault();
                  const item = destinationByPath.get(favoriteChoice);
                  if (!item || favorites.includes(item.path)) return;
                  saveSidebar({ collapsed: sidebarCollapsed, favorites: [...favorites, item.path] }, `${item.label} pinned.`);
                  setFavoriteChoice('');
                  manageFavorites.current?.focus();
                }}>
                  <label htmlFor="sidebar-favorite-choice">Section to pin</label>
                  <select id="sidebar-favorite-choice" value={favoriteChoice} onChange={event => setFavoriteChoice(event.target.value)}
                    disabled={availableFavorites.length === 0}>
                    <option value="">{availableFavorites.length === 0 ? 'All sections pinned' : 'Choose a section'}</option>
                    {availableFavorites.map(item =>
                      <option key={item.path} value={item.path}>{item.label}</option>)}
                  </select>
                  <button type="submit" className="btn-secondary" disabled={!favoriteChoice}>Pin favorite</button>
                </form>
                {favorites.length > 0 && <ol aria-label="Favorite order">
                  {favorites.map((path, index) => {
                    const { label } = destinationByPath.get(path)!;
                    return <li key={path}>
                      {label}
                      <div className="sidebar-favorite-buttons">
                        <button type="button" className="btn-secondary" aria-label={`Move ${label} up`}
                          aria-disabled={index === 0} onClick={event => moveFavorite(index, -1, event.currentTarget)}>&#8593;</button>
                        <button type="button" className="btn-secondary" aria-label={`Move ${label} down`}
                          aria-disabled={index === favorites.length - 1}
                          onClick={event => moveFavorite(index, 1, event.currentTarget)}>&#8595;</button>
                        <button type="button" className="btn-secondary" aria-label={`Unpin ${label}`} onClick={() => {
                          saveSidebar({ collapsed: sidebarCollapsed, favorites: favorites.filter(item => item !== path) }, `${label} unpinned.`);
                          manageFavorites.current?.focus();
                        }}>&#215;</button>
                      </div>
                    </li>;
                  })}
                </ol>}
              </details>}
            </div>}
            <p className="sidebar-notice" role="status">{sidebarNotice}</p>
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

export default function Layout() {
  const userId = useAuthStore(state => state.user?.id);
  return <DashboardLayout key={userId} userId={userId} />;
}
