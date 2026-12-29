import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Outlet, Link, useLocation, useSearchParams } from 'react-router-dom';
import { HistoryYearContext } from '../hooks/useHistoryYear';
import { useAuthStore } from '../context/AuthContext';
import { WorkspaceContext, defaultWorkspacePreferences, readLocalWorkspace, validWorkspacePath, writeLocalWorkspace, type HomeReturn, type WorkspaceLink } from '../hooks/useWorkspacePreferences';
import { WorkspaceCaptureProvider } from './WorkspaceCapture';
import { DailyActivityProvider } from './DailyActivityFeedback';
import Navbar from './Navbar';
import Footer from './Footer';
import WorkspaceIcon from './WorkspaceIcon';
import DetailPanel from './DetailPanel';
import type { SearchableSection } from './SectionFinder';
import './Layout.css';
import './DashboardCards.css';

const FavoriteSettings = lazy(() => import('./FavoriteSettings'));
const SectionFinder = lazy(() => import('./SectionFinder'));

const dashboard = { path: '', label: 'Dashboard', icon: 'home' };
const legacyPlannerFavorites = [
  { path: 'tasks', label: 'Tasks', icon: 'check' },
  { path: 'habits', label: 'Habits', icon: 'check' },
];
const sectionGroups = [
  { label: 'Daily', items: [
    { path: 'planner', label: 'Planner', icon: 'calendar' },
    { path: 'journal', label: 'Journal', icon: 'journal' },
    { path: 'health', label: 'Health', icon: 'health' },
  ] },
  { label: 'Management', items: [
    { path: 'finance', label: 'Finance', icon: 'finance' },
    { path: 'employment', label: 'Employment', icon: 'employment' },
    { path: 'documents', label: 'Documents', icon: 'folder' },
    { path: 'immigration', label: 'Immigration', icon: 'immigration' },
  ] },
  { label: 'Growth', items: [
    { path: 'identity', label: 'Identity', icon: 'identity' },
    { path: 'christian-life', label: 'Christian life', icon: 'faith' },
    { path: 'personal', label: 'Personal growth', icon: 'growth' },
  ] },
];
const review = { label: 'Review', items: [
  { path: 'evidence-of-grace', label: 'Grace Log', icon: 'grace' },
  { path: 'quarterly-audit', label: 'Quarterly audit', icon: 'audit' },
] };
const settings = { path: 'profile', label: 'Settings', icon: 'settings' };
const destinations = [...sectionGroups, review].flatMap(group => group.items);
const primaryMobile = [{ ...dashboard, label: 'Home' }, ...['planner', 'finance', 'journal'].map(path => destinations.find(item => item.path === path)!)];
const viewFavorites = [
  { path: 'finance?view=budgets', label: 'Budget', icon: 'finance' },
  { path: 'planner?view=goals', label: 'My goals', icon: 'goal' },
  { path: 'health?view=insights', label: 'Health insights', icon: 'health' },
  { path: 'planner/calendar', label: 'Planner calendar', icon: 'calendar' },
  { path: 'planner/tasks', label: 'Planner tasks', icon: 'check' },
  { path: 'planner/habits', label: 'Planner habits', icon: 'check' },
  { path: 'finance?view=accounts', label: 'Finance accounts', icon: 'finance' },
  { path: 'finance?view=transactions', label: 'Finance transactions', icon: 'finance' },
  { path: 'finance?view=review', label: 'Manual review', icon: 'finance' },
  { path: 'immigration?view=deadlines', label: 'Immigration deadlines', icon: 'immigration' },
  { path: 'immigration?view=appointments', label: 'Immigration appointments', icon: 'immigration' },
];
const destinationByPath = new Map([...destinations, ...legacyPlannerFavorites, ...viewFavorites].map(item => [item.path, item]));
const workspacePath = (path: string) => path ? `/dashboard/${path}` : '/dashboard';
const favoritePath = (path: string) => legacyPlannerFavorites.some(item => item.path === path) ? `planner/${path}` : path;
const searchableSections: SearchableSection[] = [
  { path: '/dashboard', label: 'Home', group: 'Workspace', keywords: 'dashboard' },
  ...[...sectionGroups, review].flatMap(({ label: group, items }) =>
    items.map(({ path, label }) => ({ path: workspacePath(path), label, group, keywords: path === 'planner' ? 'today' : undefined }))),
  { path: workspacePath(settings.path), label: settings.label, group: 'Workspace', keywords: 'profile' },
  ...viewFavorites.map(({ path, label }) => ({
    path: workspacePath(path), label, group: destinationByPath.get(path.split(/[/?]/u)[0])!.label,
  })),
];
const searchablePaths = new Map(searchableSections.map(item => [item.path, item]));
const plannerDestinationLabels: Record<string, string> = { tasks: 'Planner · Tasks', habits: 'Planner · Habits', calendar: 'Planner · Calendar' };
type SidebarPreferences = { collapsed: boolean; favorites: string[] };

function loadSidebarPreferences(key: string | null, known: Map<string, typeof dashboard>): SidebarPreferences {
  try {
    const saved: unknown = key ? JSON.parse(localStorage.getItem(key) ?? 'null') : null;
    if (typeof saved === 'object' && saved !== null) {
      return {
        collapsed: 'collapsed' in saved && saved.collapsed === true,
        favorites: 'favorites' in saved && Array.isArray(saved.favorites)
          ? [...new Set(saved.favorites.filter((path): path is string => typeof path === 'string' && known.has(path)))]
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
  const [mobileFiltering, setMobileFiltering] = useState(false);
  const sidebarKey = userId ? `lifeos-sidebar:${userId}` : null;
  const workspaceKey = userId ? `lifeos-workspace:${userId}` : null;
  const folderKey = userId ? `lifeos-folder-favorites:${userId}` : null;
  const recentKey = userId ? `lifeos-recent-records:${userId}` : null;
  const recentDestinationKey = userId ? `lifeos-recent-destinations:${userId}` : null;
  const [folderFavorites, setFolderFavorites] = useState(() => readLocalWorkspace<WorkspaceLink[]>(folderKey, [])
    .filter(item => typeof item?.path === 'string' && typeof item.label === 'string' && validWorkspacePath(item.path)));
  const known = new Map([...destinationByPath, ...folderFavorites.map(item =>
    [item.path.slice('/dashboard/'.length), { ...item, path: item.path.slice('/dashboard/'.length), icon: 'folder' }] as const)]);
  const [{ collapsed: sidebarCollapsed, favorites }, setSidebarPreferences] = useState(() => loadSidebarPreferences(sidebarKey, known));
  const [preferences, setPreferences] = useState(() => ({
    ...defaultWorkspacePreferences, ...readLocalWorkspace(workspaceKey, defaultWorkspacePreferences),
  }));
  const [recents, setRecents] = useState(() => readLocalWorkspace<WorkspaceLink[]>(recentKey, [])
    .filter(item => typeof item?.path === 'string' && typeof item.label === 'string' && validWorkspacePath(item.path)));
  const [recentDestinations, setRecentDestinations] = useState(() => {
    const saved = readLocalWorkspace<unknown>(recentDestinationKey, []);
    return Array.isArray(saved) ? [...new Set(saved.filter((path): path is string =>
      typeof path === 'string' && path !== '/dashboard' && searchablePaths.has(path)))].slice(0, 5) : [];
  });
  const homeReturns = useRef(new Map<string, HomeReturn>());
  const rememberHome = useCallback((key: string, snapshot: HomeReturn) => {
    const entries = homeReturns.current;
    entries.delete(key);
    entries.set(key, snapshot);
    if (entries.size > 12) entries.delete(entries.keys().next().value!);
  }, []);
  const homeReturn = useCallback((key: string) => homeReturns.current.get(key), []);
  const [reviewOpen, setReviewOpen] = useState(() => readLocalWorkspace(sidebarKey && `${sidebarKey}:review`, false));
  const remember = useCallback((item: WorkspaceLink) => {
    if (!recentKey || !validWorkspacePath(item.path)) return;
    setRecents(previous => {
      if (previous[0]?.path === item.path && previous[0].label === item.label) return previous;
      return [item, ...previous.filter(record => record.path !== item.path)].slice(0, 8);
    });
  }, [recentKey]);
  useLayoutEffect(() => { writeLocalWorkspace(recentKey, recents); }, [recentKey, recents]);
  const [sidebarNotice, setSidebarNotice] = useState('');
  const [favoriteSettingsRequested, setFavoriteSettingsRequested] = useState(false);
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
  const pin = (item: WorkspaceLink) => {
    if (!validWorkspacePath(item.path)) return;
    const path = item.path.slice('/dashboard/'.length);
    const pinned = favorites.includes(path);
    const next = pinned ? folderFavorites.filter(folder => folder.path !== item.path) : [...folderFavorites, item];
    setFolderFavorites(next);
    writeLocalWorkspace(folderKey, next);
    saveSidebar({ collapsed: sidebarCollapsed, favorites: pinned ? favorites.filter(id => id !== path) : [...favorites, path] },
      `${item.label} ${pinned ? 'unpinned' : 'pinned'}.`);
  };
  const moveFavorite = (index: number, offset: number, button: HTMLButtonElement) => {
    const next = index + offset;
    if (next < 0 || next >= favorites.length) return;
    const reordered = [...favorites];
    [reordered[index], reordered[next]] = [reordered[next], reordered[index]];
    movedFavoriteButton.current = button;
    saveSidebar({ collapsed: sidebarCollapsed, favorites: reordered },
      `${known.get(reordered[next])!.label} moved to position ${next + 1}.`);
  };
  useLayoutEffect(() => {
    movedFavoriteButton.current?.focus();
    movedFavoriteButton.current = null;
  }, [favorites]);
  const [sectionLabel, setSectionLabel] = useState<{ label: string; top: number; left: number }>();
  const menuOpen = openLocationKey === location.key;
  const menuToggle = useRef<HTMLButtonElement>(null);
  const mobileSections = useRef<HTMLDialogElement>(null);
  const mainContent = useRef<HTMLElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setKeyboardOpen(viewport.scale === 1 && window.innerHeight - viewport.height > 100);
    update();
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, []);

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
    const dialog = mobileSections.current;
    if (!menuOpen || !dialog || !menuToggle.current?.getClientRects().length) return;
    dialog.showModal();
    const mobile = matchMedia('(max-width: 768px)');
    const onResize = () => { if (!mobile.matches) setOpenLocationKey(null); };
    mobile.addEventListener('change', onResize);
    return () => { dialog.close(); mobile.removeEventListener('change', onResize); };
  }, [menuOpen]);

  const [, , section = '', plannerView] = location.pathname.split('/');
  const legacyView = legacyPlannerFavorites.some(item => item.path === section);
  const activePath = legacyView ? 'planner' : section === 'financial' ? 'finance' : section === 'career' ? 'employment' : section;
  const plannerSubView = activePath === 'planner' && (legacyView ? section : plannerView);
  const viewedPath = plannerSubView ? `planner/${plannerSubView}` : `${activePath}?view=${params.get('view')}`;
  const activeView = viewFavorites.find(item => item.path === viewedPath);
  const visitedPath = activePath ? workspacePath(activeView?.path ?? activePath) : '';
  useEffect(() => {
    if (!recentDestinationKey || !searchablePaths.has(visitedPath)) return;
    setRecentDestinations(previous => previous[0] === visitedPath ? previous :
      [visitedPath, ...previous.filter(path => path !== visitedPath)].slice(0, 5));
  }, [recentDestinationKey, visitedPath]);
  useEffect(() => { writeLocalWorkspace(recentDestinationKey, recentDestinations); }, [recentDestinationKey, recentDestinations]);
  useEffect(() => { sidebar.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }, [activePath]);
  const currentDestination = (plannerSubView && plannerDestinationLabels[plannerSubView]) || activeView?.label
    || (activePath === '' ? 'Home' : activePath === settings.path ? settings.label : known.get(activePath)?.label);
  const availableFavorites = [...destinations, ...viewFavorites].filter(item => !favorites.some(path => favoritePath(path) === item.path));
  const closeSections = () => {
    mobileSections.current?.close();
    setOpenLocationKey(null);
    menuToggle.current?.focus();
  };
  const showSectionLabel = (element: HTMLAnchorElement, label: string) => {
    const { top, right, height } = element.getBoundingClientRect();
    setSectionLabel({ label, top: top + height / 2, left: right });
  };
  const sectionLink = (item: typeof dashboard, placement: 'desktop' | 'favorite' | 'mobile' = 'desktop') => {
    const mobile = placement === 'mobile';
    const legacyFavorite = placement !== 'desktop' && legacyPlannerFavorites.some(saved => saved.path === item.path);
    const isActive = legacyFavorite ? item.path === (legacyView ? section : activePath === 'planner' ? plannerView : null)
      : item.path.includes('?') || item.path.includes('/') ? item.path === viewedPath || item.path === `${activePath}${location.search}` : item.path === activePath;
    const showLabel = (element: HTMLAnchorElement) => {
      if (!mobile && sidebarCollapsed) showSectionLabel(element, item.label);
    };
    return (
      <Link
        key={item.path || 'dashboard'}
        to={legacyFavorite ? favoritePath(item.path) : item.path}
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
          if (menuOpen) closeSections();
        }}
      >
        <WorkspaceIcon name={item.icon} />
        <span className="nav-label">{item.label}</span>
      </Link>
    );
  };

  const recentList = recents.length > 0 && <details className="workspace-recents">
    <summary>Recent records</summary>
    <ul>{recents.map(item => <li key={item.path}><Link to={item.path} onClick={menuOpen ? closeSections : undefined}>{item.label}</Link></li>)}</ul>
    <button className="btn-secondary" type="button" onClick={() => setRecents([])}>Clear recent records</button>
  </details>;
  const favoriteItems = favorites.map(path => known.get(path)!);
  const favoriteSettings = (restoreFocus?: () => void) => <Suspense fallback={<p role="status">Loading favorites…</p>}>
    <FavoriteSettings available={availableFavorites}
    favorites={favoriteItems} restoreFocus={restoreFocus} move={moveFavorite}
    pin={path => saveSidebar({ collapsed: sidebarCollapsed, favorites: [...favorites, path] }, `${known.get(path)!.label} pinned.`)}
    unpin={path => {
      const folderPath = workspacePath(path);
      if (folderFavorites.some(item => item.path === folderPath)) {
        const next = folderFavorites.filter(item => item.path !== folderPath);
        setFolderFavorites(next);
        writeLocalWorkspace(folderKey, next);
      }
      saveSidebar({ collapsed: sidebarCollapsed, favorites: favorites.filter(item => item !== path) }, `${known.get(path)!.label} unpinned.`);
    }} />
  </Suspense>;
  const findSections = (close: () => void, mobile = false) => <Suspense fallback={<p role="status">Loading sections…</p>}>
    <SectionFinder sections={searchableSections} close={close} autoFocus={!mobile}
      onFilter={mobile ? setMobileFiltering : undefined} />
  </Suspense>;
  const sectionFinder = (id: string, iconOnly = false) => <DetailPanel title="Find a section" triggerLabel="Find a section"
    trigger={iconOnly ? <WorkspaceIcon name="search" /> : 'Find a section'} triggerId={id} centered>
    {close => findSections(close)}
  </DetailPanel>;
  const favoriteManager = <DetailPanel title="Manage favorites" trigger="Manage favorites" centered>
    {() => <div className="sidebar-favorite-settings">{favoriteSettings()}<p role="status">{sidebarNotice}</p></div>}
  </DetailPanel>;
  return (
    <WorkspaceContext.Provider value={{ preferences, savePreferences: value => {
      setPreferences(value);
      if (!writeLocalWorkspace(workspaceKey, value)) setSidebarNotice('Workspace settings could not be saved on this browser.');
    }, remember, pin, isPinned: path => favorites.includes(path.slice('/dashboard/'.length)),
    pinnedFolders: folderFavorites.filter(folder => favorites.includes(folder.path.slice('/dashboard/'.length))),
    homeFavorites: favoriteItems.map(({ path, label }) => ({
      path: workspacePath(favoritePath(path)), label,
    })),
    homeRecents: recentDestinations.map(path => searchablePaths.get(path)!),
    navigationControls: <>{sectionFinder('home-section-finder')}{favoriteManager}</>, rememberHome, homeReturn }}>
    <div className="layout" data-density={preferences.density} data-keyboard-open={keyboardOpen || undefined}>
    <WorkspaceCaptureProvider>
    <DailyActivityProvider>
      <div className="layout-header" ref={header}>
        <Navbar />
      </div>
      <nav className="workspace-mobile-bar" aria-label="Mobile navigation">
        {primaryMobile.map(item => sectionLink(item, 'mobile'))}
        <button ref={menuToggle} type="button" className="nav-item"
          aria-controls="dashboard-sections" aria-haspopup="dialog" aria-expanded={menuOpen}
          aria-current={!primaryMobile.some(item => item.path === activePath) ? 'location' : undefined}
          onClick={() => { setMobileFiltering(false); setOpenLocationKey(location.key); }}><WorkspaceIcon name="menu" /><span className="nav-label">More</span></button>
      </nav>
      <dialog ref={mobileSections} id="dashboard-sections" className="workspace-mobile-sheet"
        aria-labelledby="workspace-more-title" onCancel={event => { event.preventDefault(); closeSections(); }}
        onClick={event => { if (event.target === event.currentTarget) closeSections(); }}>
        <div className="workspace-mobile-content">
          <header><h2 id="workspace-more-title">More sections</h2>
            <button type="button" className="btn-secondary" onClick={closeSections} autoFocus>Close</button></header>
          {currentDestination && <p className="workspace-current-location">Current: <strong>{currentDestination}</strong></p>}
          {menuOpen && findSections(closeSections, true)}
          {!mobileFiltering && <>
            {favorites.length > 0 && <section><h3>Favorites</h3>{favorites.map(path => sectionLink(known.get(path)!, 'mobile'))}</section>}
            {recentList}
            {[...sectionGroups, review].map(group => <section key={group.label}>
              <h3>{group.label}</h3>
              {group.items.filter(item => !primaryMobile.some(primary => primary.path === item.path)).map(item => sectionLink(item, 'mobile'))}
            </section>)}
            {sectionLink(settings, 'mobile')}
          </>}
        </div>
      </dialog>
      <div className="layout-body">
        <aside ref={sidebar} className={`sidebar${sidebarCollapsed ? ' sidebar-collapsed' : ''}`} onScroll={event => {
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
            <div className="sidebar-section-finder">{sectionFinder('sidebar-section-finder', sidebarCollapsed)}</div>
            {(favorites.length > 0 || !sidebarCollapsed) && <div className="sidebar-group" role="group" aria-label="Favorites">
              <p aria-hidden="true" className="sidebar-group-label">Favorites</p>
              {favorites.map(path => sectionLink(known.get(path)!, 'favorite'))}
              {!sidebarCollapsed && <details className="sidebar-favorite-settings"
                onToggle={event => { if (event.currentTarget.open) setFavoriteSettingsRequested(true); }}>
                <summary ref={manageFavorites}>Manage favorites</summary>
                {favoriteSettingsRequested && favoriteSettings(() => manageFavorites.current?.focus())}
              </details>}
            </div>}
            <p className="sidebar-notice" role="status">{sidebarNotice}</p>
            {sectionGroups.map(group => <div key={group.label} className="sidebar-group" role="group" aria-label={group.label}>
              <p aria-hidden="true" className="sidebar-group-label">{group.label}</p>
              {group.items.map(item => sectionLink(item))}
            </div>)}
            <details className="sidebar-group sidebar-review" open={reviewOpen || review.items.some(item => item.path === activePath)}
              onToggle={event => {
                if (review.items.some(item => item.path === activePath)) return;
                setReviewOpen(event.currentTarget.open);
                writeLocalWorkspace(sidebarKey && `${sidebarKey}:review`, event.currentTarget.open);
              }}>
              <summary aria-label="Review"><WorkspaceIcon name="audit" /><span className="nav-label">Review</span></summary>
              {review.items.map(item => sectionLink(item))}
            </details>
            {sectionLink(settings)}
            {!sidebarCollapsed && recentList}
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
    </DailyActivityProvider>
    </WorkspaceCaptureProvider>
    </div>
    </WorkspaceContext.Provider>
  );
};

export default function Layout() {
  const userId = useAuthStore(state => state.user?.id);
  return <DashboardLayout key={userId} userId={userId} />;
}
