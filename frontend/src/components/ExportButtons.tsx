import { useMutation } from '@tanstack/react-query';
import ErrorMessage from './ErrorMessage';

export default function ExportButtons({ onCsv, onPdf }: {
  onCsv: () => void;
  onPdf: () => Promise<void>;
}) {
  const download = useMutation({
    mutationFn: async (format: 'CSV' | 'PDF') => {
      if (format === 'CSV') onCsv();
      else await onPdf();
    },
  });

  return <>
    <button type="button" className="btn-secondary" title="Export to CSV" disabled={download.isPending}
      onClick={() => download.mutate('CSV')}>📥 CSV</button>
    <button type="button" className="btn-secondary" title="Export to PDF" disabled={download.isPending}
      onClick={() => download.mutate('PDF')}>📄 PDF</button>
    {download.isPending && <p role="status">Preparing {download.variables} export...</p>}
    {download.isError && <ErrorMessage
      message={`Could not export ${download.variables}. Try again, or reload the page if the problem persists.`} />}
  </>;
}
