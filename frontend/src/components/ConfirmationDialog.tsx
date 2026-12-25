import { useEffect, useId, useRef } from 'react';
import './DetailPanel.css';

export default function ConfirmationDialog({ title, consequence, confirmLabel, cancelLabel = 'Cancel', confirmDisabled, onConfirm, onCancel }: {
  title: string;
  consequence: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    cancel.current?.focus();
    return () => dialog.close();
  }, []);

  const finish = (action: () => void) => {
    ref.current?.close();
    action();
  };
  return <dialog ref={ref} className="detail-panel detail-panel-centered confirm-dialog"
    role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId}
    onCancel={event => { event.preventDefault(); finish(onCancel); }}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <header className="detail-panel-heading"><h3 id={titleId}>{title}</h3></header>
    <div className="detail-panel-content">
      <p id={descriptionId}>{consequence}</p>
      <div className="confirm-dialog-actions">
        <button ref={cancel} type="button" className="btn-secondary" onClick={() => finish(onCancel)}>{cancelLabel}</button>
        <button type="button" className="btn-danger" disabled={confirmDisabled} onClick={() => finish(onConfirm)}>{confirmLabel}</button>
      </div>
    </div>
  </dialog>;
}
