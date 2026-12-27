import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import NavigationArrow from './NavigationArrow';

type Entry = { index: number; sameDocument: boolean; url: string | null };
type BrowserNavigation = { currentEntry: Entry | null; entries: () => Entry[] };
type Bounds = { first: number; current: number; last: number };

const isHome = (pathname: string) => /^\/dashboard\/*$/i.test(pathname);

function isDashboardEntry(entry: Entry | undefined) {
  if (!entry?.sameDocument || !entry.url) return false;
  const { pathname } = new URL(entry.url);
  return pathname === '/dashboard' || pathname.startsWith('/dashboard/');
}

export default function DashboardHistory() {
  const location = useLocation();
  const action = useNavigationType();
  const navigate = useNavigate();
  const bounds = useRef<Bounds | null>(null);
  const homeEntries = useRef(new Set<number>());
  const [available, setAvailable] = useState({ back: false, forward: false, backHome: false });

  useLayoutEffect(() => {
    const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
    if (navigation?.currentEntry) {
      const { index } = navigation.currentEntry;
      const entries = navigation.entries();
      const previous = entries[index - 1];
      setAvailable({ back: isDashboardEntry(previous), forward: isDashboardEntry(entries[index + 1]),
        backHome: !!previous?.url && isHome(new URL(previous.url).pathname) });
      return;
    }

    // Older browsers only expose the current history state. Track the contiguous dashboard visits we observe.
    const index = window.history.state?.idx;
    const previous = bounds.current;
    if (typeof index !== 'number') {
      bounds.current = null;
      homeEntries.current.clear();
      setAvailable({ back: false, forward: false, backHome: false });
      return;
    }
    const next = action === 'PUSH' && previous && index === previous.current + 1
      ? { first: previous.first, current: index, last: index }
      : previous && index >= previous.first && index <= previous.last
        ? { ...previous, current: index }
        : { first: index, current: index, last: index };
    bounds.current = next;
    for (const homeIndex of homeEntries.current) {
      if (homeIndex < next.first || homeIndex > next.last) homeEntries.current.delete(homeIndex);
    }
    if (isHome(location.pathname)) homeEntries.current.add(index);
    else homeEntries.current.delete(index);
    setAvailable({ back: index > next.first, forward: index < next.last, backHome: homeEntries.current.has(index - 1) });
  }, [action, location]);

  if (isHome(location.pathname) || (!available.back && !available.forward)) return null;

  const backLabel = available.backHome ? 'Back to Home' : 'Go back';
  return <div className="navbar-history" role="group" aria-label="Dashboard history">
    {available.back && <button className="navigation-arrow" type="button" aria-label={backLabel} title={backLabel}
      onClick={() => navigate(-1)}>
      <NavigationArrow />
    </button>}
    {available.forward && <button className="navigation-arrow" type="button" aria-label="Go forward" title="Go forward"
      onClick={() => navigate(1)}>
      <NavigationArrow direction="forward" />
    </button>}
  </div>;
}
