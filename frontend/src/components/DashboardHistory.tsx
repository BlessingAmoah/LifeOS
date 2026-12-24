import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import NavigationArrow from './NavigationArrow';

type Entry = { index: number; sameDocument: boolean; url: string | null };
type BrowserNavigation = { currentEntry: Entry | null; entries: () => Entry[] };
type Bounds = { first: number; current: number; last: number };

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
  const [available, setAvailable] = useState({ back: false, forward: false });

  useLayoutEffect(() => {
    const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
    if (navigation?.currentEntry) {
      const { index } = navigation.currentEntry;
      const entries = navigation.entries();
      setAvailable({ back: isDashboardEntry(entries[index - 1]), forward: isDashboardEntry(entries[index + 1]) });
      return;
    }

    // Older browsers only expose the current history state. Track the contiguous dashboard visits we observe.
    const index = window.history.state?.idx;
    const previous = bounds.current;
    if (typeof index !== 'number') {
      bounds.current = null;
      setAvailable({ back: false, forward: false });
      return;
    }
    const next = action === 'PUSH' && previous && index === previous.current + 1
      ? { first: previous.first, current: index, last: index }
      : previous && index >= previous.first && index <= previous.last
        ? { ...previous, current: index }
        : { first: index, current: index, last: index };
    bounds.current = next;
    setAvailable({ back: index > next.first, forward: index < next.last });
  }, [action, location]);

  if (/^\/dashboard\/*$/i.test(location.pathname) || (!available.back && !available.forward)) return null;

  return <div className="navbar-history" role="group" aria-label="Dashboard history">
    {available.back && <button className="navigation-arrow" type="button" aria-label="Go back" title="Go back"
      onClick={() => navigate(-1)}>
      <NavigationArrow />
    </button>}
    {available.forward && <button className="navigation-arrow" type="button" aria-label="Go forward" title="Go forward"
      onClick={() => navigate(1)}>
      <NavigationArrow direction="forward" />
    </button>}
  </div>;
}
