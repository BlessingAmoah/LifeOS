import { useEffect, useId, useRef, useState } from 'react';

export default function ShortHelp({ term, children }: { term: string; children: string }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [mode, setMode] = useState<'preview' | 'pinned' | null>(null);
  useEffect(() => {
    if (!mode) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.current?.contains(event.target)) setMode(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMode(null);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [mode]);
  const preview = () => setMode(previous => previous ?? 'preview');
  return <span ref={anchor} className="short-help"
    onPointerEnter={event => { if (event.pointerType === 'mouse') preview(); }}
    onPointerLeave={() => { if (mode === 'preview' && !anchor.current?.matches(':focus-within')) setMode(null); }}>
    <button type="button" aria-label={`About ${term}`} aria-expanded={!!mode} aria-controls={id}
      aria-describedby={mode ? id : undefined} onFocus={preview} onBlur={() => setMode(null)}
      onClick={() => setMode(mode === 'pinned' ? null : 'pinned')}>ⓘ</button>
    <span id={id} role="tooltip" hidden={!mode}>{children}</span>
  </span>;
}
