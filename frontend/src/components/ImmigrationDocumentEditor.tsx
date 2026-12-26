import { useLayoutEffect, useRef, type ReactNode } from 'react';
import './DetailPanel.css';

export default function ImmigrationDocumentEditor({ title, close, children }: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
      else if (document.activeElement === document.body) document.getElementById('immigration-document-list-title')?.focus();
    };
  }, []);

  return <dialog ref={ref} className="detail-panel detail-panel-centered immigration-document-editor" aria-label={title}
    onCancel={event => {
      event.preventDefault();
      if (!event.currentTarget.querySelector('[aria-busy="true"]')) close();
    }}>
    <div className="detail-panel-content">{children}</div>
  </dialog>;
}
