import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { isMediaSize, mediaSizes, writingImage, writingLink, type MediaSize, type WritingLink, type WritingMedia } from './writingMedia';
import './WritingInserts.css';

const crops = { original: 0, square: 1, wide: 16 / 9, portrait: 3 / 4 };
type Crop = keyof typeof crops;
type Point = { x: number; y: number };
type Stroke = { color: string; points: Point[] };
type Tool = 'Picture' | 'Draw' | 'Link';

function renderMedia(source: HTMLCanvasElement | ImageBitmap, crop: Crop, maxSide: number) {
  const ratio = crops[crop];
  const width = ratio ? Math.min(source.width, source.height * ratio) : source.width;
  const height = ratio ? Math.min(source.height, source.width / ratio) : source.height;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(width * scale));
  output.height = Math.max(1, Math.round(height * scale));
  output.getContext('2d')?.drawImage(source, (source.width - width) / 2, (source.height - height) / 2, width, height,
    0, 0, output.width, output.height);
  return output.toDataURL('image/png');
}

const pictureType = /^image\/(?:png|jpeg|webp)$/;

// A copied picture arrives as a file; copied web content with text keeps the normal paste.
export function clipboardPicture(clipboard: DataTransfer | null) {
  if (!clipboard || clipboard.getData('text/plain').trim()) return undefined;
  return Array.from(clipboard.files).find(file => pictureType.test(file.type) && file.size <= 15_000_000);
}

export async function pastedPicture(file: File): Promise<WritingMedia | null> {
  try {
    const image = await createImageBitmap(file);
    try {
      const src = renderMedia(image, 'original', 1200);
      return writingImage(src) ? { src, alt: 'Pasted picture', size: 'medium' } : null;
    } finally { image.close(); }
  } catch { return null; }
}

export default function WritingInserts({ disabled, remember, insertMedia, insertLink }: {
  disabled?: boolean;
  remember: () => string;
  insertMedia: (media: WritingMedia) => void;
  insertLink: (link: WritingLink) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const pointer = useRef<number | null>(null);
  const fileVersion = useRef(0);
  const [bitmap, setBitmap] = useState<ImageBitmap>();
  const [tool, setTool] = useState<Tool>();
  const [crop, setCrop] = useState<Crop>('original');
  const [size, setSize] = useState<MediaSize>('medium');
  const [description, setDescription] = useState('');
  const [ink, setInk] = useState('#174d79');
  const [transparent, setTransparent] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);
  const [preview, setPreview] = useState('');
  const [href, setHref] = useState('');
  const [feedback, setFeedback] = useState('');
  const id = useId();

  function paint(removeBackground: boolean) {
    const surface = canvas.current;
    const ctx = surface?.getContext('2d');
    if (!surface || !ctx) return;
    ctx.clearRect(0, 0, surface.width, surface.height);
    if (!removeBackground) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, surface.width, surface.height);
    }
    for (const { color, points } of strokes.current) {
      ctx.strokeStyle = ctx.fillStyle = color;
      ctx.lineWidth = 5;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      if (points.length === 1) {
        ctx.arc(points[0].x, points[0].y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        points.forEach(({ x, y }, index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        ctx.stroke();
      }
    }
  }

  useEffect(() => {
    if (tool) dialog.current?.showModal();
  }, [tool]);
  useEffect(() => () => bitmap?.close(), [bitmap]);
  useEffect(() => {
    if (tool === 'Draw') paint(transparent);
    const source = tool === 'Picture' ? bitmap : tool === 'Draw' && strokeCount ? canvas.current : undefined;
    setPreview(source ? renderMedia(source, crop, 192) : '');
  }, [tool, bitmap, crop, transparent, strokeCount]);

  function open(next: Tool) {
    const selected = remember();
    setDescription(next === 'Link' ? selected : '');
    setHref('');
    setBitmap(undefined);
    setFeedback('');
    setCrop('original');
    setSize('medium');
    setTransparent(false);
    setStrokeCount(0);
    strokes.current = [];
    pointer.current = null;
    setTool(next);
  }
  function close() {
    fileVersion.current++;
    dialog.current?.close();
    setBitmap(undefined);
    setTool(undefined);
  }
  async function load(file?: File) {
    const version = ++fileVersion.current;
    setBitmap(undefined);
    setFeedback('');
    if (!file) return;
    if (!pictureType.test(file.type) || file.size > 15_000_000) {
      setFeedback('Choose a PNG, JPEG, or WebP picture under 15 MB.');
      return;
    }
    try {
      const image = await createImageBitmap(file);
      if (version === fileVersion.current) setBitmap(image);
      else image.close();
    } catch {
      if (version === fileVersion.current) setFeedback('This picture could not be opened.');
    }
  }
  function draw(event: PointerEvent<HTMLCanvasElement>, start: boolean) {
    if (start ? pointer.current !== null || event.button !== 0 : pointer.current !== event.pointerId) return;
    const surface = event.currentTarget;
    const box = surface.getBoundingClientRect();
    const point = { x: (event.clientX - box.left) * surface.width / box.width, y: (event.clientY - box.top) * surface.height / box.height };
    if (start) {
      surface.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
      strokes.current.push({ color: ink, points: [point] });
    } else strokes.current[strokes.current.length - 1]?.points.push(point);
    paint(transparent);
  }
  function submit() {
    if (tool === 'Link') {
      const value = writingLink(href.trim());
      if (!value) { setFeedback('Enter a web address starting with https:// or http://.'); return; }
      close();
      insertLink({ href: value, label: description.trim() || value });
    } else {
      const source = tool === 'Picture' ? bitmap : strokeCount ? canvas.current : undefined;
      if (!source) return;
      const src = renderMedia(source, crop, 1200);
      const alt = description.trim() || (tool === 'Draw' ? 'Drawing' : 'Picture');
      close();
      insertMedia({ src, alt, size });
    }
  }

  return <>
    {(['Picture', 'Draw', 'Link'] as const).map(item => <button type="button" className="btn-secondary writing-insert-button"
      key={item} disabled={disabled} onClick={() => open(item)}>{item}</button>)}
    {tool && createPortal(<dialog ref={dialog} aria-labelledby={id} className="writing-insert-dialog" onCancel={event => {
      event.preventDefault(); close();
    }}>
      <h2 id={id}>{tool === 'Draw' ? 'Draw a sketch' : tool === 'Picture' ? 'Insert a picture' : 'Insert a link'}</h2>
      {tool === 'Picture' && <label>Choose an image<input type="file" accept="image/png,image/jpeg,image/webp"
        onChange={event => void load(event.target.files?.[0])} /></label>}
      {tool === 'Draw' && <>
        <canvas ref={canvas} className="writing-sketch" width={720} height={320} aria-label="Drawing canvas"
          data-transparent={transparent || undefined} onPointerDown={event => draw(event, true)} onPointerMove={event => draw(event, false)}
          onLostPointerCapture={() => { pointer.current = null; setStrokeCount(strokes.current.length); }} />
        <div className="writing-sketch-controls">
          <label>Ink <input type="color" value={ink} onChange={event => setInk(event.target.value)} /></label>
          <button type="button" className="btn-secondary" disabled={!strokeCount} onClick={() => {
            strokes.current.pop(); setStrokeCount(strokes.current.length);
          }}>Undo stroke</button>
          <button type="button" className="btn-secondary" disabled={!strokeCount} onClick={() => {
            strokes.current = []; setStrokeCount(0);
          }}>Clear</button>
          <label><input type="checkbox" checked={transparent} onChange={event => setTransparent(event.target.checked)} /> Transparent background</label>
        </div>
      </>}
      {tool !== 'Link' && <>
        <div className="writing-media-fields">
          <label>Crop<select value={crop} onChange={event => {
            const value = event.target.value;
            if (Object.prototype.hasOwnProperty.call(crops, value)) setCrop(value as Crop);
          }}>
            <option value="original">Original</option><option value="square">Square</option>
            <option value="wide">Wide (16:9)</option><option value="portrait">Portrait (3:4)</option>
          </select></label>
          <label>Display size<select value={size} onChange={event => {
            const value = event.target.value;
            if (isMediaSize(value)) setSize(value);
          }}>{mediaSizes.map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
        </div>
        {preview && <img className="writing-media-preview" alt="Crop preview" src={preview} data-size={size}
          data-transparent={tool === 'Draw' && transparent || undefined} />}
      </>}
      <label>{tool === 'Link' ? 'Text to display' : 'Image description'}
        <input maxLength={tool === 'Link' ? undefined : 500} value={description} onChange={event => setDescription(event.target.value)} />
      </label>
      {tool === 'Link' && <label>Web address<input type="url" autoFocus maxLength={2048} value={href} placeholder="https://example.com"
        onChange={event => setHref(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') submit();
        }} /></label>}
      {feedback && <p role="alert">{feedback}</p>}
      <div className="writing-insert-actions">
        <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn-primary" onClick={submit} disabled={tool === 'Picture' ? !bitmap : tool === 'Draw' ? !strokeCount : false}>
          {tool === 'Draw' ? 'Insert sketch' : tool === 'Picture' ? 'Insert picture' : 'Insert link'}
        </button>
      </div>
    </dialog>, document.body)}
  </>;
}
