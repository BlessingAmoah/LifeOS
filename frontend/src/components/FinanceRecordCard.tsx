import { useId, useRef, useState, type ReactNode } from 'react';
import './FinanceRecordCard.css';

export default function FinanceRecordCard({ title, summary, children }: {
  title: string;
  summary: ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = () => dialog.current?.close();

  return <div className="finance-record">
    <button type="button" className="finance-record-trigger" aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal();
      setOpen(true);
    }}>
      <strong>{title}</strong>
      {summary}
    </button>
    <dialog ref={dialog} className="finance-record-dialog" aria-labelledby={titleId}
      onClose={event => { if (!event.currentTarget.open) setOpen(false); }} onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          close();
        }
      }}>
      <header className="finance-record-heading">
        <h3 id={titleId}>{title}</h3>
        <button type="button" className="btn-secondary" onClick={close}>Close details</button>
      </header>
      {open && children(close)}
    </dialog>
  </div>;
}
