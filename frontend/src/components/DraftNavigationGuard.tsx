import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useBlocker, useLocation, type Location } from 'react-router-dom';
import { useAuthStore } from '../context/AuthContext';
import ConfirmationDialog from './ConfirmationDialog';

type DraftWarning = {
  message: string;
  pathname: string;
  discard?: () => void;
  ignoreSearch?: string;
  preserveFor?: (location: Location) => boolean;
  labels?: { cancel: string; confirm: string };
  saving?: boolean;
};
const DraftGuard = createContext<((id: string, warning: Omit<DraftWarning, 'pathname'> | null) => void) | null>(null);
type DraftAction = { message: string; run: () => void };
const DraftConfirmation = createContext<((action: DraftAction) => void) | null>(null);

export function useConfirmDraftDiscard() {
  const request = useContext(DraftConfirmation);
  return (message: string | null, run: () => void) => {
    if (!message) return run();
    if (!request) throw new Error('Draft confirmation requires DraftNavigationGuard.');
    request({ message, run });
  };
}

export function useDraftNavigationWarning(message: string | null, discard?: () => void, ignoreSearch?: string, preserveFor?: (location: Location) => boolean,
  labels?: DraftWarning['labels'], saving?: boolean) {
  const setWarning = useContext(DraftGuard);
  const id = useId();
  const discardRef = useRef(discard);
  const preserveRef = useRef(preserveFor);
  useEffect(() => { discardRef.current = discard; }, [discard]);
  useEffect(() => { preserveRef.current = preserveFor; }, [preserveFor]);
  useEffect(() => {
    if (!message) return;
    setWarning?.(id, { message, discard: () => discardRef.current?.(), ignoreSearch, labels, saving,
      preserveFor: location => !!preserveRef.current?.(location) });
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
  }, [id, message, setWarning, ignoreSearch, labels, saving]);
}

function scopedSearch(search: string, ignore?: string) {
  const params = new URLSearchParams(search);
  if (ignore) params.delete(ignore);
  params.sort();
  return params.toString();
}

export default function DraftNavigationGuard({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const warnings = useRef(new Map<string, DraftWarning>());
  const blocked = useRef<DraftWarning[]>([]);
  const [action, setAction] = useState<DraftAction | null>(null);
  const request = useCallback((next: DraftAction) => setAction(current => current ?? next), []);
  const setWarning = useCallback((id: string, next: Omit<DraftWarning, 'pathname'> | null) => {
    if (next) warnings.current.set(id, { ...next, pathname });
    else warnings.current.delete(id);
  }, [pathname]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!useAuthStore.getState().isAuthenticated) return false;
    blocked.current = [...warnings.current.values()].filter(active => active.pathname === currentLocation.pathname && !active.preserveFor?.(nextLocation) &&
      (currentLocation.pathname !== nextLocation.pathname
      || scopedSearch(currentLocation.search, active.ignoreSearch) !== scopedSearch(nextLocation.search, active.ignoreSearch)));
    return blocked.current.length > 0;
  });

  const navigation = blocker.state === 'blocked' ? blocker : null;
  const active = blocked.current;
  const saving = navigation && active.some(item => item.saving);
  const labels = navigation && active.length === 1 ? active[0].labels : undefined;
  const message = navigation
    ? active.length > 1 ? 'Discard all unsaved changes on this page?' : active[0]?.message
    : action?.message;

  return <DraftGuard.Provider value={setWarning}>
    <DraftConfirmation.Provider value={request}>
      {children}
      {message && <ConfirmationDialog key={navigation ? 'navigation' : 'action'} title="Unsaved changes"
        consequence={message} cancelLabel={labels?.cancel ?? 'Keep editing'} confirmLabel={labels?.confirm ?? 'Continue'}
        confirmDisabled={Boolean(saving)}
        onCancel={() => {
          if (navigation) navigation.reset();
          else setAction(null);
        }}
        onConfirm={() => {
          setAction(null);
          if (navigation) {
            active.forEach(item => item.discard?.());
            navigation.proceed();
          } else action?.run();
        }} />}
    </DraftConfirmation.Provider>
  </DraftGuard.Provider>;
}
