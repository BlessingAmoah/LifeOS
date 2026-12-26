import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import LoadingSpinner from './LoadingSpinner';
import ErrorMessage from './ErrorMessage';
import './StoredDocumentPreview.css';

function PdfViewerUnavailable() {
  return <ErrorMessage message="Could not load the PDF viewer. Open the original in a new tab." />;
}

const DocumentPdfPreview = lazy(() => import('./DocumentPdfPreview').catch(() => ({ default: PdfViewerUnavailable })));

function DocumentImagePreview({ url, name, onRetry }: { url: string; name: string; onRetry: () => void }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  return <section className="document-inline-preview" aria-label="Image preview">
    {state === 'loading' && <LoadingSpinner message="Loading image preview..." size="small" />}
    {state === 'error'
      ? <ErrorMessage message="Could not preview this image." onRetry={onRetry} />
      : <img src={url} alt={name} hidden={state !== 'ready'} referrerPolicy="no-referrer"
        onLoad={() => setState('ready')} onError={() => setState('error')} />}
  </section>;
}

export default function StoredDocumentPreview({ id, name, source = 'documents' }: {
  id: string;
  name: string;
  source?: 'documents' | 'uploaded-documents';
}) {
  const base = `/${source}/${encodeURIComponent(id)}`;
  const access = useQuery({
    queryKey: ['document-access', source, id],
    queryFn: ({ signal }) => api.get<{ access_url: string; previewable: boolean; file_name?: string }>(`${base}/access`, { signal })
      .then(response => response.data),
    gcTime: 0,
    retry: false,
  });
  const refresh = () => void access.refetch();
  if (access.isPending || access.isFetching) return <LoadingSpinner message="Preparing secure file link..." />;
  if (access.isError) return <ErrorMessage message="Could not open this file." onRetry={refresh} />;
  const filename = access.data.file_name ?? name;
  return <>
    <div className="documents-toolbar">
      <a className="btn-secondary document-access-link" href={access.data.access_url} target="_blank" rel="noopener noreferrer">
        {access.data.previewable ? 'Open preview (new tab)' : 'Download file (new tab)'}
      </a>
      <button type="button" className="btn-secondary" onClick={refresh}>Refresh link</button>
    </div>
    {access.data.previewable && /\.pdf$/i.test(filename) &&
      <Suspense fallback={<LoadingSpinner message="Loading PDF viewer..." size="small" />}>
        <DocumentPdfPreview key={base} path={`${base}/preview`} name={filename} />
      </Suspense>}
    {access.data.previewable && /\.(?:png|jpe?g|gif|webp)$/i.test(filename) &&
      <DocumentImagePreview key={`${base}:${access.dataUpdatedAt}`} url={access.data.access_url} name={filename} onRetry={refresh} />}
  </>;
}
