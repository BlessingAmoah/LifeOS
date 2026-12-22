import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { useBlocker } from 'react-router-dom';

const DraftGuard = createContext<((message: string | null) => void) | null>(null);

export function useDraftNavigationWarning(message: string | null) {
  const setWarning = useContext(DraftGuard);
  useEffect(() => {
    setWarning?.(message);
    if (!message) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => {
      setWarning?.(null);
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, [message, setWarning]);
}

export default function DraftNavigationGuard({ children }: { children: ReactNode }) {
  const warning = useRef<string | null>(null);
  const setWarning = useCallback((message: string | null) => { warning.current = message; }, []);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    Boolean(warning.current) && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!warning.current || window.confirm(warning.current)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);

  return <DraftGuard.Provider value={setWarning}>{children}</DraftGuard.Provider>;
}
