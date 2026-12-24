import { useEffect, useRef, useState, type ReactNode } from 'react';

export default function JournalDropdown({ label, primary, icon, children }: {
  label: string;
  primary?: boolean;
  icon?: boolean;
  children: (close: () => HTMLElement | null) => ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      const dropdown = details.current;
      if (dropdown?.open && event.target instanceof Node && !dropdown.contains(event.target)) dropdown.open = false;
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);
  const close = () => {
    if (details.current) details.current.open = false;
    trigger.current?.focus({ preventScroll: true });
    return trigger.current;
  };
  return <details ref={details} className={`journal-dropdown${icon ? ' journal-icon-menu' : ''}`}
    onToggle={event => setOpen(event.currentTarget.open)} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault();
      close();
    }
  }}>
    <summary ref={trigger} className={primary ? 'btn-primary' : 'btn-secondary'} aria-label={icon ? label : undefined}>
      {icon ? <span aria-hidden="true">⋯</span> : label}
    </summary>
    <div className="journal-dropdown-content">{children(close)}</div>
  </details>;
}
