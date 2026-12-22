import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import './AuthDialog.css';

export default function AuthDialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} className="auth-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="auth-link-button" onClick={onClose}>Close</button>
    </header>
    {children}
  </dialog>;
}
