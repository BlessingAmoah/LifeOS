import { useEffect, useState, type ReactNode } from 'react';

export default function WritingFocus({ children }: { children: ReactNode }) {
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
  return <div className="writing-focus">
    <button type="button" className="btn-secondary" aria-pressed={focused} onClick={() => setFocused(!focused)}>
      {focused ? 'Exit focus' : 'Focus mode'}
    </button>
    {children}
  </div>;
}
