import { useEffect, useId, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import './DetailPanel.css';

type Props = Omit<ComponentPropsWithoutRef<'button'>, 'onClick' | 'type'> & {
  confirmationTitle: string;
  consequence: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export default function ConfirmButton({ confirmationTitle, consequence, confirmLabel, onConfirm, ...triggerProps }: Props) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      cancel.current?.focus();
    }
  }, [open]);

  return <>
    <button {...triggerProps} type="button" aria-haspopup="dialog" onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    }} />
    {open && <dialog ref={dialog} className="detail-panel detail-panel-centered confirm-dialog"
      role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onClose={() => setOpen(false)}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
      <header className="detail-panel-heading"><h3 id={titleId}>{confirmationTitle}</h3></header>
      <div className="detail-panel-content">
        <p id={descriptionId}>{consequence}</p>
        <div className="confirm-dialog-actions">
          <button ref={cancel} type="button" className="btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className="btn-danger" onClick={() => {
            dialog.current?.close();
            onConfirm();
          }}>{confirmLabel}</button>
        </div>
      </div>
    </dialog>}
  </>;
}
