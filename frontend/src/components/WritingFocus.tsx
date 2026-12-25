import { useEffect, useState, type ReactNode } from 'react';

export default function WritingFocus({ children, actions }: {
  children: ReactNode;
  actions?: (focusButton: ReactNode) => ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) return;
    document.body.classList.add('writing-focus-active');
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) setFocused(false);
    };
    document.addEventListener('keydown', exit);
    return () => {
      document.body.classList.remove('writing-focus-active');
      document.removeEventListener('keydown', exit);
    };
  }, [focused]);
  const label = focused ? 'Exit focus' : 'Focus mode';
  const focusButton = <button type="button" className="btn-secondary writing-focus-toggle" aria-pressed={focused}
    aria-label={label} title={label} onClick={() => setFocused(!focused)}>{label}</button>;
  return <div className="writing-focus">
    {actions ? actions(focusButton) : focusButton}
    {children}
  </div>;
}
