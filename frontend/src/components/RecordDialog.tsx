import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import './DetailPanel.css';

export default function RecordDialog({ title, close, children, className = '', focusTitle = false }: {
  title: string; close: () => void; children: ReactNode; className?: string; focusTitle?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    if (focusTitle) dialog?.querySelector('h3')?.focus();
    return () => dialog?.close();
  }, [focusTitle]);

  return <dialog ref={ref} aria-labelledby={titleId} className={`detail-panel detail-panel-centered ${className}`}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      close();
    }}>
    <header className="detail-panel-heading"><h3 id={titleId} tabIndex={focusTitle ? -1 : undefined}>{title}</h3></header>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}
