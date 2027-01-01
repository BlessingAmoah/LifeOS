import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import WritingAlignIcon from './WritingAlignIcon';
import { isWritingAlignment, mediaSizes, minPictureSide, writingAlignments, writingImage, type MediaSize, type WritingAlignment } from './writingMedia';

export type PicturePatch = { src?: string; alt?: string; size?: MediaSize; width?: number | null; textAlign?: Exclude<WritingAlignment, 'left'> | null };
type Box = { x: number; y: number; w: number; h: number };
type Drag = { handle: string; x: number; y: number; box: Box };

const shapes = [['Free', 0], ['Square', 1], ['16:9', 16 / 9], ['3:4', 3 / 4], ['Original', -1]] as const;
const sizeCaps: Record<MediaSize, number> = { small: 12, medium: 22, large: 0 };

export default function PictureTools({ image, formattingToolbar, onChange, onRemove, onClose }: {
  image: HTMLImageElement | null;
  formattingToolbar: RefObject<HTMLDivElement>;
  onChange: (patch: PicturePatch) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [frame, setFrame] = useState<DOMRect>();
  const [mode, setMode] = useState<'crop' | 'alt'>();
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 1, h: 1 });
  const [shape, setShape] = useState<number>(0);
  const [natural, setNatural] = useState({ w: 1, h: 1 });
  const [source, setSource] = useState('');
  const [alt, setAlt] = useState('');
  const titleId = useId();
  const align = image?.dataset.writingAlign ?? 'left';

  const measure = useCallback(() => setFrame(image?.isConnected ? image.getBoundingClientRect() : undefined), [image]);
  useLayoutEffect(measure, [measure, align]);
  useLayoutEffect(() => {
    if (!image) return;
    const resize = new ResizeObserver(measure);
    resize.observe(image);
    addEventListener('scroll', measure, true);
    addEventListener('resize', measure);
    return () => { resize.disconnect(); removeEventListener('scroll', measure, true); removeEventListener('resize', measure); };
  }, [image, measure]);
  useEffect(() => {
    if (!image || mode) return;
    const dismiss = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && (target === image || bar.current?.contains(target))) return;
      if (target instanceof Element && target.closest('[data-picture-alignment]') && formattingToolbar.current?.contains(target)) return;
      onClose();
    };
    addEventListener('pointerdown', dismiss, true);
    return () => removeEventListener('pointerdown', dismiss, true);
  }, [image, mode, formattingToolbar, onClose]);
  useEffect(() => { if (mode) dialog.current?.showModal(); }, [mode]);

  if (!image || !frame) return null;
  const size = mediaSizes.find(value => value === image.dataset.writingImage) ?? 'medium';
  const width = Number(image.dataset.writingWidth) || null;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const cap = Math.round(sizeCaps[size] ? sizeCaps[size] * rem : image.parentElement?.clientWidth ?? 1200);
  const maxWidth = Math.max(minPictureSide, Math.min(cap, image.naturalWidth || cap, 1200));

  const ratio = (value: number) => value < 0 ? natural.w / natural.h : value;
  const fit = (next: Box, value = shape): Box => {
    const minW = Math.min(1, minPictureSide / natural.w), minH = Math.min(1, minPictureSide / natural.h);
    let { w, h } = next;
    if (value) {
      const relative = ratio(value) * natural.h / natural.w;
      h = w / relative;
      if (h > 1) { h = 1; w = relative; }
      if (w > 1) { w = 1; h = 1 / relative; }
    }
    w = Math.min(Math.max(w, minW), 1);
    h = Math.min(Math.max(h, minH), 1);
    return { w, h, x: Math.min(Math.max(next.x, 0), 1 - w), y: Math.min(Math.max(next.y, 0), 1 - h) };
  };
  function openCrop() {
    if (!image) return;
    setSource(image.src);
    setNatural({ w: image.naturalWidth || 1, h: image.naturalHeight || 1 });
    setBox({ x: 0, y: 0, w: 1, h: 1 });
    setShape(0);
    setMode('crop');
  }
  function close() {
    dialog.current?.close();
    setMode(undefined);
  }
  function pickShape(value: number) {
    setShape(value);
    if (!value) return;
    const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const next = fit({ ...box, w: 1 }, value);
    setBox(fit({ ...next, x: centre.x - next.w / 2, y: centre.y - next.h / 2 }, value));
  }
  function moveTo(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    const area = stage.current?.getBoundingClientRect();
    if (!start || !area) return;
    const dx = (event.clientX - start.x) / area.width, dy = (event.clientY - start.y) / area.height, from = start.box;
    if (start.handle === 'move') { setBox(fit({ ...from, x: from.x + dx, y: from.y + dy })); return; }
    let { x, y, w, h } = from;
    if (start.handle.includes('w')) { x = from.x + dx; w = from.w - dx; }
    if (start.handle.includes('e')) w = from.w + dx;
    if (start.handle.includes('n')) { y = from.y + dy; h = from.h - dy; }
    if (start.handle.includes('s')) h = from.h + dy;
    x = Math.max(0, x); y = Math.max(0, y);
    const next = fit({ x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) });
    if (start.handle.includes('w')) next.x = Math.max(0, from.x + from.w - next.w);
    if (start.handle.includes('n')) next.y = Math.max(0, from.y + from.h - next.h);
    setBox(next);
  }
  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, -.02], ArrowDown: [0, .02] }[event.key];
    if (!step) return;
    event.preventDefault();
    setBox(event.shiftKey ? fit({ ...box, w: box.w + step[0], h: box.h + step[1] }) : fit({ ...box, x: box.x + step[0], y: box.y + step[1] }));
  }
  function applyCrop() {
    const picture = new Image();
    picture.onload = () => {
      const output = document.createElement('canvas');
      output.width = Math.max(1, Math.round(box.w * picture.naturalWidth));
      output.height = Math.max(1, Math.round(box.h * picture.naturalHeight));
      output.getContext('2d')?.drawImage(picture, box.x * picture.naturalWidth, box.y * picture.naturalHeight,
        output.width, output.height, 0, 0, output.width, output.height);
      const src = output.toDataURL('image/png');
      close();
      if (writingImage(src)) onChange({ src, width: null });
    };
    picture.src = source;
  }

  const phone = innerWidth <= 480;
  const barHeight = 56;
  const below = frame.bottom + 6 + barHeight < innerHeight - 60;
  const pages = image.closest('.writing-pages')?.querySelector('.writing-page-navigation')?.getBoundingClientRect();
  const position = phone ? pages && pages.top < innerHeight && pages.bottom > 0 ? { bottom: innerHeight - pages.top + 6 } : undefined : {
    top: Math.max(8, below ? frame.bottom + 6 : frame.top - barHeight - 6),
    left: Math.max(8, Math.min(frame.left, innerWidth - 8 - (bar.current?.offsetWidth ?? 0))),
  };
  const result = `${Math.round(box.w * natural.w)} × ${Math.round(box.h * natural.h)} px`;

  return createPortal(<>
    <div className="picture-tools-outline" aria-hidden="true"
      style={{ top: frame.top - 3, left: frame.left - 3, width: frame.width + 6, height: frame.height + 6 }} />
    <div ref={bar} className="picture-tools" role="toolbar" aria-label="Picture tools" style={position}>
      <button type="button" className="btn-primary" onClick={openCrop}>Crop</button>
      {writingAlignments.map(side => <button type="button" key={side} aria-pressed={align === side}
        aria-label={`Align picture ${side}`} title={`Align picture ${side}`}
        onClick={() => onChange({ textAlign: isWritingAlignment(side) ? side : null })}>
        <WritingAlignIcon side={side} />
      </button>)}
      {mediaSizes.map(value => <button type="button" key={value} aria-pressed={size === value && !width}
        aria-label={`${value[0].toUpperCase()}${value.slice(1)} size`} title={`${value[0].toUpperCase()}${value.slice(1)} size`}
        onClick={() => onChange({ size: value, width: null })}>{value[0].toUpperCase()}</button>)}
      <label>Width<input type="range" aria-label="Picture width" min={minPictureSide} max={maxWidth}
        value={Math.min(width ?? Math.round(frame.width), maxWidth)}
        onChange={event => onChange({ width: Math.round(Number(event.target.value)) })} />
        <output>{width ? `${width}px` : 'Auto'}</output></label>
      <button type="button" onClick={() => { setAlt(image.alt); setMode('alt'); }}>Alt text</button>
      <button type="button" onClick={onRemove}>Remove</button>
    </div>
    {mode && <dialog ref={dialog} className="writing-insert-dialog picture-tools-dialog" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}>
      <h2 id={titleId}>{mode === 'crop' ? 'Crop picture' : 'Describe this picture'}</h2>
      {mode === 'crop' ? <>
        <div ref={stage} className="picture-crop-stage"
          style={{ aspectRatio: `${natural.w} / ${natural.h}`, width: `min(100%, calc(55dvh * ${natural.w / natural.h}))` }}>
          <img src={source} alt="" draggable={false} />
          <div className="picture-crop-box" tabIndex={0} role="group"
            aria-label={`Crop area, ${result}. Arrow keys move it, Shift plus arrow keys resize it.`}
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`,
              backgroundImage: `url("${source}")`, backgroundSize: `${100 / box.w}% ${100 / box.h}%`,
              backgroundPosition: `${box.w < 1 ? box.x / (1 - box.w) * 100 : 0}% ${box.h < 1 ? box.y / (1 - box.h) * 100 : 0}%` }}
            onKeyDown={nudge}
            onPointerDown={event => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              const handle = event.target instanceof HTMLElement ? event.target.dataset.handle ?? 'move' : 'move';
              drag.current = { handle, x: event.clientX, y: event.clientY, box };
            }}
            onPointerMove={moveTo} onLostPointerCapture={() => { drag.current = null; }}>
            {['nw', 'ne', 'sw', 'se'].map(handle => <span key={handle} data-handle={handle} className={`picture-crop-handle ${handle}`} />)}
          </div>
        </div>
        <div className="writing-media-fields" role="group" aria-label="Crop shape">
          {shapes.map(([label, value]) => <button type="button" className="btn-secondary" key={label} aria-pressed={shape === value}
            onClick={() => pickShape(value)}>{label}</button>)}
        </div>
        <p className="picture-crop-result" aria-live="polite">Result: {result}</p>
      </> : <label>Image description<input autoFocus maxLength={500} value={alt} onChange={event => setAlt(event.target.value)} /></label>}
      <div className="writing-insert-actions">
        {mode === 'crop' && <button type="button" className="btn-secondary" onClick={() => { setShape(0); setBox({ x: 0, y: 0, w: 1, h: 1 }); }}>Reset</button>}
        <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn-primary" onClick={() => {
          if (mode === 'crop') { applyCrop(); return; }
          close();
          onChange({ alt: alt.trim() });
        }}>{mode === 'crop' ? 'Apply crop' : 'Save description'}</button>
      </div>
    </dialog>}
  </>, document.body);
}
