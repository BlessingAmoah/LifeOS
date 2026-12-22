import { createContext, useCallback, useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { useBlocker } from 'react-router-dom';
import { useAuthStore } from '../context/AuthContext';

type DraftWarning = {
  message: string;
  discard?: () => void;
  ignoreSearch?: string;
};
const DraftGuard = createContext<((id: string, warning: DraftWarning | null) => void) | null>(null);

export function confirmDraftDiscard(message: string | null) {
  return !message || window.confirm(message);
}

export function useDraftNavigationWarning(message: string | null, discard?: () => void, ignoreSearch?: string) {
  const setWarning = useContext(DraftGuard);
  const id = useId();
  const discardRef = useRef(discard);
  useEffect(() => { discardRef.current = discard; }, [discard]);
  useEffect(() => {
    if (!message) return;
    setWarning?.(id, { message, discard: () => discardRef.current?.(), ignoreSearch });
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!useAuthStore.getState().isAuthenticated) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => {
      setWarning?.(id, null);
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, [id, message, setWarning, ignoreSearch]);
}

function scopedSearch(search: string, ignore?: string) {
  const params = new URLSearchParams(search);
  if (ignore) params.delete(ignore);
  params.sort();
  return params.toString();
}

export default function DraftNavigationGuard({ children }: { children: ReactNode }) {
  const warnings = useRef(new Map<string, DraftWarning>());
  const blocked = useRef<DraftWarning[]>([]);
  const setWarning = useCallback((id: string, next: DraftWarning | null) => {
    if (next) warnings.current.set(id, next);
    else warnings.current.delete(id);
  }, []);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!useAuthStore.getState().isAuthenticated) return false;
    blocked.current = [...warnings.current.values()].filter(active => currentLocation.pathname !== nextLocation.pathname
      || scopedSearch(currentLocation.search, active.ignoreSearch) !== scopedSearch(nextLocation.search, active.ignoreSearch));
    return blocked.current.length > 0;
  });

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    const active = blocked.current;
    const message = active.length > 1 ? 'Discard all unsaved changes on this page?' : active[0]?.message ?? null;
    blocked.current = [];
    if (!useAuthStore.getState().isAuthenticated || confirmDraftDiscard(message)) {
      active.forEach(item => item.discard?.());
      blocker.proceed();
    } else blocker.reset();
  }, [blocker]);

  return <DraftGuard.Provider value={setWarning}>{children}</DraftGuard.Provider>;
}
