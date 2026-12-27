import { useEffect, useRef, useState, type ReactNode } from 'react';
import './WritingPages.css';

const wordsPerPage = 500;
const blocks = /^(ADDRESS|ARTICLE|BLOCKQUOTE|DIV|H[1-6]|LI|OL|P|PRE|SECTION|TD|TH|TR|UL)$/;
type Point = { node: Node; offset: number };

function pageStarts(root: HTMLElement): Point[] {
  const pages: Point[] = [{ node: root, offset: 0 }];
  let words = 0;
  let continuing = false;
  const visit = (node: Node, table?: HTMLElement) => {
    if (node instanceof Text) {
      for (const match of node.data.matchAll(/\S+/g)) {
        if (match.index !== 0 || !continuing) {
          if (!table && words >= wordsPerPage) {
            pages.push({ node, offset: match.index });
            words = 0;
          }
          words++;
        }
      }
      if (node.length) continuing = /\S$/.test(node.data);
    } else if (node instanceof HTMLElement && node.getAttribute('contenteditable') !== 'false') {
      if (!table && node.tagName === 'TABLE') {
        const before = words;
        continuing = false;
        node.childNodes.forEach(child => visit(child, node));
        const count = words - before;
        if (before > 0 && words > wordsPerPage) {
          const first = node.querySelector('td, th');
          if (first) {
            pages.push({ node: first, offset: 0 });
            words = count;
          }
        }
        continuing = false;
        return;
      }
      const boundary = blocks.test(node.tagName) || node.tagName === 'BR';
      if (boundary) continuing = false;
      node.childNodes.forEach(child => visit(child, table));
      if (boundary) continuing = false;
    }
  };
  root.childNodes.forEach(node => visit(node));
  return pages;
}

function rangeAt({ node, offset }: Point) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  return range;
}

function pointBox(point: Point) {
  const range = rangeAt(point);
  if (point.node instanceof Text && point.offset < point.node.length) range.setEnd(point.node, point.offset + 1);
  const rect = range.getBoundingClientRect();
  return rect.height ? rect : (point.node instanceof Element ? point.node : point.node.parentElement)!.getBoundingClientRect();
}

function pageAt(pages: Point[], node: Node, offset: number) {
  let low = 0;
  let high = pages.length;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (rangeAt(pages[middle]).comparePoint(node, offset) < 0) high = middle;
    else low = middle;
  }
  return low;
}

export default function WritingPages({ children, selector, placeCaret }: {
  children: ReactNode;
  selector: string;
  placeCaret?: (node: Node, offset: number) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const starts = useRef<Point[]>([]);
  const current = useRef(0);
  const [page, setPage] = useState(0);
  const [markers, setMarkers] = useState<{ top: number; left: number }[]>([]);
  const [destination, setDestination] = useState('');

  useEffect(() => {
    if (!surface.current) return;
    const canvas: HTMLDivElement = surface.current;
    let root: HTMLElement | null = null;
    let frame = 0;
    let dirty = true;
    let composing = false;
    let edited = false;
    const resize = new ResizeObserver(() => schedule());
    const update = () => {
      frame = 0;
      const next = canvas.querySelector<HTMLElement>(selector);
      if (root !== next) {
        if (root) resize.unobserve(root);
        root = next;
        if (root) resize.observe(root);
        dirty = true;
      }
      if (!root || composing) return;
      if (dirty) starts.current = pageStarts(root);
      dirty = false;

      const origin = canvas.getBoundingClientRect();
      setMarkers(starts.current.slice(1).map(point => {
        const box = pointBox(point);
        return { top: box.top - origin.top, left: box.left - origin.left };
      }));
      trackSelection();
    };
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    function trackSelection() {
      if (!root || dirty || composing) return;
      const selection = window.getSelection();
      const node = selection?.focusNode;
      if (node && root.contains(node)) {
        const index = pageAt(starts.current, node, selection.focusOffset);
        if (edited && index !== current.current && selection.isCollapsed) {
          const caret = selection.getRangeAt(0).getBoundingClientRect();
          const toolbar = canvas.parentElement?.querySelector('.journal-toolbar, .editor-toolbar')?.getBoundingClientRect();
          if (caret.height && (caret.bottom > window.innerHeight - 55 || caret.top < (toolbar?.bottom ?? 0))) {
            window.scrollBy({ top: caret.top - window.innerHeight / 2 });
          }
        }
        current.current = index;
        setPage(index);
      } else if (current.current >= starts.current.length) {
        current.current = Math.max(0, starts.current.length - 1);
        setPage(current.current);
      }
      edited = false;
    }
    const observer = new MutationObserver(() => { dirty = true; schedule(); });
    observer.observe(canvas, { subtree: true, childList: true, characterData: true });
    const onInput = () => { edited = true; dirty = true; schedule(); };
    const onStart = () => { composing = true; };
    const onEnd = () => { composing = false; onInput(); };
    canvas.addEventListener('input', onInput);
    canvas.addEventListener('compositionstart', onStart);
    canvas.addEventListener('compositionend', onEnd);
    document.addEventListener('selectionchange', trackSelection);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      canvas.removeEventListener('input', onInput);
      canvas.removeEventListener('compositionstart', onStart);
      canvas.removeEventListener('compositionend', onEnd);
      document.removeEventListener('selectionchange', trackSelection);
      window.removeEventListener('resize', schedule);
    };
  }, [selector]);

  const go = (index: number) => {
    const root = surface.current?.querySelector<HTMLElement>(selector);
    const point = starts.current[index];
    if (!point || !root?.contains(point.node)) return;
    const range = rangeAt(point);
    const top = pointBox(point).top;
    if (root.isContentEditable) {
      if (placeCaret) placeCaret(point.node, point.offset);
      else {
        root.focus({ preventScroll: true });
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
    window.scrollBy({ top: top - window.innerHeight * .4, behavior: 'instant' });
    setDestination('');
    current.current = index;
    setPage(index);
  };

  const total = markers.length + 1;
  const target = Number(destination);
  return <div className="writing-pages">
    <div className="writing-page-surface">
      <div ref={surface}>{children}</div>
      {markers.map(({ top, left }, index) => <div className="writing-page-marker" key={index}
        style={{ top, left }} aria-hidden="true"><span>{index + 2}</span></div>)}
    </div>
    <nav className="writing-page-navigation" aria-label="Writing pages">
      <button type="button" onClick={() => go(page - 1)} disabled={page === 0}>Previous</button>
      <span aria-live="polite">Page {page + 1} of {total}</span>
      <button type="button" onClick={() => go(page + 1)} disabled={page + 1 >= total}>Next</button>
      {total > 1 && <div className="writing-page-jump">
        <input inputMode="numeric" aria-label="Page number" placeholder={String(page + 1)}
          value={destination} onChange={event => setDestination(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (Number.isInteger(target) && target >= 1 && target <= total) go(target - 1);
          }} />
        <button type="button" onClick={() => go(target - 1)}
          disabled={!Number.isInteger(target) || target < 1 || target > total}>Go to page</button>
      </div>}
    </nav>
  </div>;
}
