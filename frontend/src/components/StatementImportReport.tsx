import { useState } from 'react';

export type StatementSource = { line: number; page?: number };
export type StatementBatchSummary = {
  id: string;
  created_at: string;
  undone_at: string | null;
  account: { id: string; name: string; currency: string };
  imported: number;
  skipped: number;
  rejected: number;
};
export type StatementReport = StatementBatchSummary & {
  total: number;
  reconciliation_supported: boolean;
  rows: (StatementSource & { status: 'imported' | 'skipped' | 'rejected'; reasons: string[] })[];
};

export const statementRowPageSize = 25;
export const statementSourceLabel = ({ line, page }: StatementSource) => page === undefined ? line : `Page ${page}, row ${line - 1}`;

export function StatementRowPagination({ page, rowCount, onChange }: { page: number; rowCount: number; onChange: (page: number) => void }) {
  if (rowCount <= statementRowPageSize) return null;
  return <div className="finance-actions">
    <button type="button" className="btn-secondary" disabled={!page} onClick={() => onChange(page - 1)}>Previous rows</button>
    <button type="button" className="btn-secondary" disabled={(page + 1) * statementRowPageSize >= rowCount} onClick={() => onChange(page + 1)}>Next rows</button>
  </div>;
}

export default function StatementImportReport({ report, compact = false }: { report: StatementReport; compact?: boolean }) {
  const [page, setPage] = useState(0);
  const start = page * statementRowPageSize;
  const end = Math.min(start + statementRowPageSize, report.total);
  const outcomes = <>
    <div className="statement-table" tabIndex={0} role="region" aria-label="Scrollable saved outcomes">
      <table>
        <caption>Saved outcomes: rows {start + 1}–{end} of {report.total}</caption>
        <thead><tr><th scope="col">{report.rows[0]?.page === undefined ? 'CSV line' : 'PDF source'}</th><th scope="col">Result</th><th scope="col">Reason</th></tr></thead>
        <tbody>{report.rows.slice(start, end).map(row => <tr key={row.line}>
          <th scope="row">{statementSourceLabel(row)}</th><td>{row.status}</td><td>{row.reasons.join(' ') || '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <StatementRowPagination page={page} rowCount={report.total} onChange={setPage} />
  </>;
  return <section aria-label="Saved import report">
    <div role="status">
      {report.undone_at && <p><strong>Undone</strong> on <time dateTime={report.undone_at}>{new Date(report.undone_at).toLocaleString()}</time>. The original outcomes are shown below.</p>}
      {compact ? <dl className="statement-report-counts">
        <div><dt>Imported</dt><dd>{report.imported}</dd></div>
        <div><dt>Skipped</dt><dd>{report.skipped}</dd></div>
        <div><dt>Rejected</dt><dd>{report.rejected}</dd></div>
      </dl> : <>
        <p>{report.total} {report.total === 1 ? 'row' : 'rows'}: {report.imported} imported, {report.skipped} skipped, {report.rejected} rejected.</p>
        <p>Batch: {report.id} · <time dateTime={report.created_at}>{new Date(report.created_at).toLocaleString()}</time></p>
      </>}
    </div>
    {compact ? <details className="statement-report-disclosure" open>
      <summary>Saved row outcomes</summary>
      <p className="finance-muted">Batch: {report.id}</p>
      {outcomes}
    </details> : outcomes}
  </section>;
}
