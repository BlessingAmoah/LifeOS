import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import CloseButton from './CloseButton';
import './DetailPanel.css';

export default function DetailPanel({ title, trigger, triggerLabel, triggerId, triggerClassName = 'btn-secondary', triggerRef, centered = false, disabled, hiddenTrigger, onOpen, children }: {
  title: string;
  trigger: ReactNode;
  triggerLabel?: string;
  triggerId?: string;
  triggerClassName?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  centered?: boolean;
  disabled?: boolean;
  /** Opened from elsewhere, e.g. a card actions menu, by clicking the trigger through its ref. */
  hiddenTrigger?: boolean;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = () => dialog.current?.close();

  return <>
    <button ref={triggerRef} id={triggerId} type="button" className={hiddenTrigger ? undefined : triggerClassName} aria-label={triggerLabel} aria-haspopup="dialog" disabled={disabled} hidden={hiddenTrigger} onClick={event => {
      if (!hiddenTrigger) event.currentTarget.focus({ preventScroll: true });
      onOpen?.();
      dialog.current?.showModal();
      setOpen(true);
    }}>{trigger}</button>
    <dialog ref={dialog} className={`detail-panel${centered ? ' detail-panel-centered' : ''}`} aria-labelledby={titleId}
      onClose={event => { if (!event.currentTarget.open) setOpen(false); }}>
      <header className="detail-panel-heading">
        <h3 id={titleId} title={title}>{title}</h3>
        <CloseButton onClick={close} />
      </header>
      {open && <div className="detail-panel-content">{children(close)}</div>}
    </dialog>
  </>;
}
