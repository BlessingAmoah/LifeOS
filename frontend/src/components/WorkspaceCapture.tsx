import { createContext, lazy, Suspense, useContext, useRef, useState, type ReactNode } from 'react';

const QuickTask = lazy(() => import('../pages/PlannerAdd').then(module => ({ default: module.QuickTaskDialog })));
const CaptureDialog = lazy(() => import('./WorkspaceCaptureDialog'));
type Capture = 'task' | 'expense' | 'journal';
const CaptureContext = createContext<(type: Capture, trigger: HTMLElement | null) => void>(() => {});
export const useWorkspaceCapture = () => useContext(CaptureContext);

export function WorkspaceCaptureProvider({ children }: { children: ReactNode }) {
  const [capture, setCapture] = useState<Capture>();
  const [message, setMessage] = useState('');
  const previous = useRef<HTMLElement | null>(null);
  const close = (notice?: string) => {
    setCapture(undefined);
    if (notice) setMessage(notice);
    previous.current?.focus({ preventScroll: true });
  };
  return <CaptureContext.Provider value={(type, trigger) => {
    previous.current = trigger;
    setMessage('');
    setCapture(type);
  }}>
    {children}
    <span className="workspace-capture-status" role="status">{message}</span>
    {capture && <Suspense fallback={<p role="status">{capture === 'task' ? 'Opening task capture…' : 'Opening capture…'}</p>}>
      {capture === 'task' ? <QuickTask onClose={close} /> : <CaptureDialog key={capture} type={capture} onClose={close} />}
    </Suspense>}
  </CaptureContext.Provider>;
}
