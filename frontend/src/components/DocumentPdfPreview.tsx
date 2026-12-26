import { useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import {
  AnnotationMode, getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask, type PDFDocumentProxy, type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import api from '../services/api';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

GlobalWorkerOptions.workerSrc = workerUrl;

const pdfAssets = import.meta.glob<string>([
  '/node_modules/pdfjs-dist/cmaps/*',
  '/node_modules/pdfjs-dist/standard_fonts/*',
  '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}*',
], { eager: true, import: 'default', query: '?url&no-inline' });
const assetDirectories = { cMapUrl: 'cmaps', standardFontDataUrl: 'standard_fonts', wasmUrl: 'wasm' };

class PdfAssetFactory {
  async fetch({ kind, filename }: { kind: keyof typeof assetDirectories; filename: string }) {
    const url = pdfAssets[`/node_modules/pdfjs-dist/${assetDirectories[kind]}/${filename}`];
    if (!url) throw new Error('Unsupported PDF asset');
    const response = await fetch(url);
    if (!response.ok) throw new Error('PDF asset unavailable');
    return new Uint8Array(await response.arrayBuffer());
  }
}

export default function DocumentPdfPreview({ id, name }: { id: string; name: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let task: PDFDocumentLoadingTask | undefined;
    const load = async () => {
      try {
        const { data } = await api.get<ArrayBuffer>(`/documents/${encodeURIComponent(id)}/preview`, {
          responseType: 'arraybuffer', signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        task = getDocument({
          data, enableXfa: false, useWorkerFetch: false, BinaryDataFactory: PdfAssetFactory,
          maxImageSize: 24_000_000,
        });
        const document = await task.promise;
        if (!controller.signal.aborted) setPdf(document);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(isAxiosError(failure) && failure.response?.status === 413
          ? 'This PDF exceeds the 20 MB inline preview limit. Open the original instead.'
          : 'Could not preview this PDF. Use the original link if retrying does not help.');
      }
    };
    void load();
    return () => {
      controller.abort();
      if (task) void task.destroy().catch(() => undefined);
    };
  }, [id, retry]);

  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !target) return;
    let cancelled = false;
    let render: RenderTask | undefined;
    const draw = async () => {
      try {
        const source = await pdf.getPage(page);
        if (cancelled) return;
        const { width, height } = source.getViewport({ scale: 1 });
        const viewport = source.getViewport({ scale: Math.min(1400 / width, 2400 / height) });
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        render = source.render({ canvas: target, viewport, annotationMode: AnnotationMode.DISABLE });
        await render.promise;
        if (!cancelled) setReady(true);
      } catch {
        if (!cancelled) setError('Could not display this PDF page. Open the original instead.');
      }
    };
    void draw();
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [pdf, page]);

  const goToPage = (next: number) => {
    setError('');
    setReady(false);
    setPage(next);
  };
  const reload = () => {
    setError('');
    setReady(false);
    setPdf(undefined);
    setRetry(previous => previous + 1);
  };

  return <section className="document-inline-preview" aria-label="PDF preview">
    {pdf && <div className="documents-toolbar" role="group" aria-label="PDF pages">
      <button type="button" className="btn-secondary" aria-disabled={page === 1}
        onClick={() => { if (page > 1) goToPage(page - 1); }}>Previous page</button>
      <span role="status">Page {page} of {pdf.numPages}</span>
      <button type="button" className="btn-secondary" aria-disabled={page === pdf.numPages}
        onClick={() => { if (page < pdf.numPages) goToPage(page + 1); }}>Next page</button>
    </div>}
    {error ? <ErrorMessage message={error} onRetry={reload} />
      : !ready && <LoadingSpinner message="Loading PDF preview..." size="small" />}
    {pdf && <canvas ref={canvas} hidden={!ready || !!error} role="img" aria-label={`${name}, page ${page}`} />}
  </section>;
}
