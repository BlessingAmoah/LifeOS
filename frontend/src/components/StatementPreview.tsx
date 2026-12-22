import { useEffect, useRef, useState, type FormEvent } from 'react';
import api from '../services/api';
import { financeMoney, financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import PaystubImport from './PaystubImport';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import StatementImportReport, { StatementRowPagination, statementRowPageSize as pageSize, statementSourceLabel as sourceLabel,
  type StatementReport, type StatementSource } from './StatementImportReport';

type Account = { id: string; name: string; currency: string; is_archived: boolean };
type CsvTemplate = {
  id: string;
  name: string;
  header_signature: string;
  mapping: Partial<Record<keyof typeof emptyMapping, string | number>>;
};
type Header = {
  account: Pick<Account, 'id' | 'name' | 'currency'>;
  columns: string[];
  format?: 'pdf';
  header_signature?: string;
  templates?: CsvTemplate[];
  pdfLayout?: 'sectioned-bank-activity' | 'sectioned-card-activity' | 'activity-with-balance' | 'fidelity-cash-activity' | 'combined-activity';
};
type CombinedHeader = Pick<Header, 'columns' | 'format' | 'pdfLayout'> & {
  matches: (Header['account'] & { suffix: string; count: number })[];
  unmatched: (StatementSource & { suffix?: string; reason: string })[];
};
type Row = StatementSource & {
  issues: string[];
  previewActivity?: { date: string; description: string; code: string; amount: string };
  similar: boolean;
  similarDescription?: boolean;
  warning?: string;
  transferMatch?: { account_name: string; date: string; amount: string; kind: 'recorded_transfer' | 'opposite_entry' };
  transaction?: { date: string; amount: string; type: 'income' | 'expense'; description: string; category: string | null };
};
type Result = Pick<Header, 'account'> & { rows: Row[]; total: number; valid: number; rejected: number; previewOnly?: number; existingBatchId: string | null };
const emptyMapping = {
  date: '', description: '', category: '', dateFormat: '', mode: '', amount: '', negative: '', debit: '', credit: '',
};
const sampleCsvHeaders = ['Date', 'Description', 'Sample Debit', 'Sample Credit'];
const sampleMapping = { ...emptyMapping, date: '0', description: '1', debit: '2', credit: '3', mode: 'split', dateFormat: 'YYYY-MM-DD' };
const needsReview = (row: Row) => row.similar || Boolean(row.warning || row.transferMatch) || row.issues.length > 0;
const discardMessage = 'Discard this statement review? Your file selection, mapping, and edits will be lost. This does not undo previously imported batches.';

function templateMapping(template: CsvTemplate) {
  const mapping = { ...emptyMapping };
  for (const key of Object.keys(mapping) as (keyof typeof mapping)[]) {
    mapping[key] = String(template.mapping[key] ?? '');
  }
  return mapping;
}

export default function StatementPreview({ accounts, loading, onClose, onImported }: {
  accounts: Account[]; loading: boolean; onClose: () => void; onImported: () => void;
}) {
  const [accountId, setAccountId] = useState('');
  const [paystubMode, setPaystubMode] = useState(false);
  const [combined, setCombined] = useState(false);
  const [combinedHeader, setCombinedHeader] = useState<CombinedHeader | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileIndex, setFileIndex] = useState(0);
  const file = files[fileIndex];
  const [header, setHeader] = useState<Header | null>(null);
  const [mapping, setMapping] = useState(emptyMapping);
  const [appliedTemplate, setAppliedTemplate] = useState('');
  const [replacingTemplate, setReplacingTemplate] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateNotice, setTemplateNotice] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [categoryEdits, setCategoryEdits] = useState<Record<number, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [report, setReport] = useState<StatementReport | null>(null);
  const [page, setPage] = useState(0);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const mappingHeadingRef = useRef<HTMLHeadingElement>(null);
  const hasDraft = Boolean(file && !report);
  useDraftNavigationWarning(!paystubMode && busy
    ? 'A statement request is still in progress. If you leave during an import, check Import history before trying again. Leave anyway?'
    : !paystubMode && hasDraft ? discardMessage : null);
  const confirmDiscard = (message = discardMessage) => !hasDraft || window.confirm(message);
  const step = report ? 'report' : confirming ? 'confirmation' : result ? 'preview' : header ? 'mapping' : 'setup';
  useEffect(() => {
    (step === 'mapping' ? mappingHeadingRef : stepHeadingRef).current?.focus();
  }, [step]);
  const eligible = accounts.filter(account => !account.is_archived);
  const selected = eligible.some(account => account.id === accountId);
  const options = { headers: { 'Content-Type': 'multipart/form-data' } };
  const visibleRows = reviewOnly ? result?.rows.filter(needsReview) : result?.rows;
  const rowCount = visibleRows?.length ?? 0;
  const selectedWithWarnings = result?.rows.filter(row => picked.has(row.line) && needsReview(row)).length ?? 0;
  const start = page * pageSize;
  const isPdf = header?.format === 'pdf';
  const sourceHeading = isPdf ? 'PDF source' : 'CSV line';
  const templates = header?.templates ?? [];
  const matchingTemplates = templates.filter(template => template.header_signature === header?.header_signature);
  const templatePath = `/transactions-import/accounts/${accountId}/csv-templates`;

  const resetResult = () => {
    setResult(null);
    setReport(null);
    setPicked(new Set());
    setCategoryEdits({});
    setConfirming(false);
    setPage(0);
    setReviewOnly(false);
    setError('');
    setTemplateNotice('');
    setReplacingTemplate('');
    setTemplateName('');
  };

  const reset = () => {
    setHeader(null);
    setMapping(emptyMapping);
    setAppliedTemplate('');
    resetResult();
  };
  const changeMode = (useCombined: boolean) => {
    if (header && !confirmDiscard('Change the destination account and clear this statement mapping?')) return;
    setCombined(useCombined);
    setCombinedHeader(null);
    setAccountId('');
    reset();
  };
  const selectFile = (index: number) => {
    setFileIndex(index);
    setCombinedHeader(null);
    if (combined) setAccountId('');
    reset();
  };
  const selectMatch = (id: string) => {
    const account = combinedHeader?.matches.find(item => item.id === id);
    setAccountId(id);
    setHeader(account && combinedHeader ? {
      account, columns: combinedHeader.columns, format: combinedHeader.format, pdfLayout: combinedHeader.pdfLayout,
    } : null);
    resetResult();
  };
  const choose = (key: keyof typeof mapping, value: string) => {
    setMapping(previous => ({ ...previous, [key]: value }));
    setAppliedTemplate('');
    resetResult();
  };
  const applyTemplate = (id: string) => {
    const template = matchingTemplates.find(item => item.id === id);
    setAppliedTemplate(template?.id ?? '');
    setMapping(template ? templateMapping(template) : emptyMapping);
    resetResult();
  };
  const column = (key: 'date' | 'description' | 'category' | 'amount' | 'debit' | 'credit', label: string) => (
    <div className="form-group">
      <label htmlFor={`statement-${key}`}>{label}</label>
      <select id={`statement-${key}`} value={mapping[key]} required={key !== 'category'}
        onChange={event => choose(key, event.target.value)}>
        <option value="">{key === 'category' ? 'Not mapped' : 'Select a column'}</option>
        {header?.columns.map((name, index) => <option key={index} value={index}>{index + 1}. {name || 'Unnamed column'}</option>)}
      </select>
    </div>
  );
  const dateFormatField = <div className="form-group">
    <label htmlFor="statement-date-format">Date format</label>
    <select id="statement-date-format" required value={mapping.dateFormat} onChange={event => choose('dateFormat', event.target.value)}>
      <option value="">Select a date format</option>
      <option value="YYYY-MM-DD">YYYY-MM-DD</option>
      <option value="MM/DD/YYYY">MM/DD/YYYY (month first)</option>
      <option value="DD/MM/YYYY">DD/MM/YYYY (day first)</option>
    </select>
  </div>;
  const formData = (statement: File) => {
    const data = new FormData();
    if (accountId) data.append('account_id', accountId);
    if (combined) data.append('combined', 'true');
    data.append('file', statement);
    data.append('fuzzy', 'true');
    if (header) {
      data.append('mapping', JSON.stringify(isPdf ? (header.pdfLayout ? {} : { dateFormat: mapping.dateFormat }) : {
        date: Number(mapping.date), description: Number(mapping.description), dateFormat: mapping.dateFormat,
        category: mapping.category === '' ? undefined : Number(mapping.category), mode: mapping.mode,
        ...(mapping.mode === 'signed'
          ? { amount: Number(mapping.amount), negative: mapping.negative }
          : { debit: Number(mapping.debit), credit: Number(mapping.credit) }),
      }));
    }
    return data;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if ((!selected && (!combined || combinedHeader)) || !file || busy) return;
    setBusy(true);
    resetResult();
    const data = formData(file);
    try {
      if (combined && !combinedHeader) {
        const response = await api.post<CombinedHeader>('/transactions-import/account-preview', data, options);
        setCombinedHeader(response.data);
      } else if (header) {
        const response = await api.post<Result>('/transactions-import/account-preview', data, options);
        setResult(response.data);
      } else {
        const response = await api.post<Header>('/transactions-import/account-preview', data, options);
        setHeader(response.data);
        const matching = response.data.templates?.filter(template => template.header_signature === response.data.header_signature);
        if (matching?.length === 1) {
          setAppliedTemplate(matching[0].id);
          setMapping(templateMapping(matching[0]));
        } else if (response.data.format !== 'pdf' && response.data.columns.length === sampleCsvHeaders.length &&
          sampleCsvHeaders.every((name, index) => response.data.columns[index] === name)) {
          setMapping(sampleMapping);
        }
      }
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  const saveTemplate = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !header?.header_signature || !result?.valid || busy || !templateName.trim()) return;
    setBusy(true);
    setError('');
    setTemplateNotice('');
    try {
      const data = formData(file);
      data.append('name', templateName.trim());
      const { data: saved } = replacingTemplate
        ? await api.put<CsvTemplate>(`${templatePath}/${replacingTemplate}`, data, options)
        : await api.post<CsvTemplate>(templatePath, data, options);
      setHeader(previous => previous && {
        ...previous, templates: [...(previous.templates ?? []).filter(template => template.id !== saved.id), saved],
      });
      setAppliedTemplate(saved.id);
      setTemplateNotice(`CSV template "${saved.name}" ${replacingTemplate ? 'updated' : 'saved'}.`);
      setReplacingTemplate('');
      setTemplateName('');
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally { setBusy(false); }
  };

  const deleteTemplate = async (template: CsvTemplate) => {
    if (busy || !confirm(`Delete the CSV template "${template.name}"? Previous imports will not change.`)) return;
    setBusy(true);
    setError('');
    setTemplateNotice('');
    try {
      await api.delete(`${templatePath}/${template.id}`);
      setHeader(previous => previous && {
        ...previous, templates: (previous.templates ?? []).filter(item => item.id !== template.id),
      });
      if (appliedTemplate === template.id) setAppliedTemplate('');
      setTemplateNotice(`CSV template "${template.name}" deleted.`);
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally { setBusy(false); }
  };

  const importRows = async () => {
    if (!file || !selected || !result || result.existingBatchId || !picked.size || !confirming || busy || report) return;
    setBusy(true);
    setError('');
    try {
      const data = formData(file);
      data.append('selected_lines', JSON.stringify([...picked]));
      data.append('category_overrides', JSON.stringify([...picked]
        .filter(line => categoryEdits[line] !== undefined).map(line => [line, categoryEdits[line]])));
      const response = await api.post<StatementReport>('/transactions-import/account-import', data, options);
      setReport(response.data);
      setConfirming(false);
      onImported();
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally { setBusy(false); }
  };

  const openReport = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      const response = await api.get<StatementReport>(`/transactions-import/batches/${id}`);
      setReport(response.data);
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally { setBusy(false); }
  };

  if (paystubMode) return <PaystubImport onBack={() => setPaystubMode(false)} onClose={onClose} />;
  return <section className="finance-panel" aria-label="Bank statement import">
    <div className="finance-panel-heading">
      <h2 ref={stepHeadingRef} tabIndex={-1}>{report ? 'Statement import report' : confirming ? 'Confirm statement import' : result ? 'Review statement rows' : 'Set up statement import'}</h2>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Close statement import</button>
    </div>
    {file && files.length > 1 && <div className="form-group">
      <label htmlFor="statement-queue">Statement to review ({fileIndex + 1} of {files.length})</label>
      <select id="statement-queue" value={fileIndex} disabled={busy} onChange={event => {
        const index = Number(event.target.value);
        if (index !== fileIndex && confirmDiscard()) selectFile(index);
      }}>
        {files.map((item, index) => <option key={index} value={index}>{item.name}</option>)}
      </select>
      <p>Each file needs its own review and confirmation.</p>
    </div>}
    <div hidden={result !== null}>
    <p>Use a statement of posted transactions. Previewing changes nothing. Importing adds only the rows you approve and does not change account balances.</p>
    {!header && !combinedHeader && <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
      if (!confirmDiscard()) return;
      setFiles([]);
      setPaystubMode(true);
    }}>Import paystub</button>}
    {!header && <p><a href={`${import.meta.env.BASE_URL}lifeos-sample-statement.csv`} download>Download sample CSV</a>
      {' to try the preview with fictional transactions. Cancel without importing to keep these examples out of your records.'}</p>}
    {!loading && !eligible.length && <p>Add an active account in Finance → Accounts before previewing a statement.</p>}
    <form className="financial-form" onSubmit={submit}>
      <fieldset className="statement-fields" disabled={busy || loading || !eligible.length}>
        <label><input type="checkbox" checked={combined} onChange={event => changeMode(event.target.checked)} /> Combined statement (match accounts by last four digits)</label>
        {combined && <p>Use a CSV with an account number or suffix column, or a supported text PDF with account markers. Transaction dates determine the month. Missing or shared endings are not routed.</p>}
        {!combined && <div className="form-group">
          <label htmlFor="statement-account">Destination account</label>
          <select id="statement-account" required value={accountId} onChange={event => {
            if (!confirmDiscard()) return;
            setAccountId(event.target.value); reset();
          }}>
            <option value="">{loading ? 'Loading accounts…' : 'Select an account'}</option>
            {eligible.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
          </select>
        </div>}
        <div className="form-group">
          <label htmlFor="statement-file">Bank statement files</label>
          <input id="statement-file" type="file" accept=".csv,text/csv,.pdf,application/pdf" multiple required={!file} disabled={!selected && !combined}
            onChange={event => {
              const next = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (!next.length || !confirmDiscard()) return;
              setFiles(next);
              selectFile(0);
            }} />
          {file && <p>Selected file: {file.name}</p>}
          <p>Up to 1 MiB and 2,000 rows per file. PDFs need selectable text and can have up to {combined ? 160 : 25} pages.</p>
        </div>
        {combinedHeader && <>
          <label htmlFor="statement-match">Matched account to review</label>
          <select id="statement-match" required value={accountId} onChange={event => {
            if ((result || header) && !confirmDiscard()) return;
            selectMatch(event.target.value);
          }}>
            <option value="">{combinedHeader.matches.length ? 'Select a matched account' : 'No unique account matches'}</option>
            {combinedHeader.matches.map(match => <option key={match.id} value={match.id}>
              {match.name} (ending {match.suffix}, {match.count} rows)
            </option>)}
          </select>
          {combinedHeader.unmatched.length > 0 && <details>
            <summary>{combinedHeader.unmatched.length} unmatched entries (will not import)</summary>
            <ul className="dashboard-card-list" role="list">{combinedHeader.unmatched.map(item => <li key={item.line}>
              <strong className="dashboard-card-title">{sourceLabel(item)}{item.suffix && `, ending ${item.suffix}`}</strong>{item.reason}
            </li>)}</ul>
          </details>}
        </>}
        <p>LifeOS automatically recognizes small changes to supported PDF headers and flags similar transaction descriptions. Nothing is imported automatically.</p>
        {header && (isPdf ? <>
          <h3 ref={mappingHeadingRef} tabIndex={-1}>Check PDF statement format</h3>
          {header.pdfLayout ? <>
            <p>{header.pdfLayout === 'activity-with-balance' ? 'Dates and signed amounts were detected from the activity table.'
              : 'Posted dates and amounts were detected from the activity sections. Statement totals are not imported.'}</p>
            {header.pdfLayout === 'sectioned-card-activity' && <p>Card payments and credits are not imported as income.</p>}
            {header.pdfLayout === 'fidelity-cash-activity' &&
              <p>Only Fidelity Deposits and Withdrawals are included. Verify that the statement account matches {header.account.name}; trades, dividends, and other activity are not included.</p>}
          </> : <>
            <p>Debit is treated as money out and Credit as money in. Amounts must already be in {header.account.currency}; nothing is converted.</p>
            {dateFormatField}
          </>}
        </> : <>
          <h3 ref={mappingHeadingRef} tabIndex={-1}>Map statement columns</h3>
          {matchingTemplates.length > 0 && <div className="form-group">
            <label htmlFor="statement-csv-template">Matching CSV template</label>
            <select id="statement-csv-template" value={appliedTemplate} onChange={event => applyTemplate(event.target.value)}>
              <option value="">Map columns manually</option>
              {matchingTemplates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
            </select>
            <p>Review the selected columns, dates, and amount format before previewing.</p>
          </div>}
          {templates.length > 0 && matchingTemplates.length === 0 &&
            <p>No saved template matches these CSV headers. Map the columns before previewing.</p>}
          <p>Amounts are in {header.account.currency}, with a decimal point and optional comma thousands separators. Nothing is converted.</p>
          <div className="statement-mapping">
            {column('date', 'Date column')}
            {column('description', 'Description column')}
            {column('category', 'Category column (optional)')}
            {dateFormatField}
            <div className="form-group">
              <label htmlFor="statement-amount-mode">Amount format</label>
              <select id="statement-amount-mode" required value={mapping.mode} onChange={event => choose('mode', event.target.value)}>
                <option value="">Select an amount format</option>
                <option value="signed">One signed amount column</option>
                <option value="split">Separate debit and credit columns</option>
              </select>
            </div>
            {mapping.mode === 'signed' && <>
              {column('amount', 'Amount column')}
              <div className="form-group">
                <label htmlFor="statement-sign">Negative amounts mean</label>
                <select id="statement-sign" required value={mapping.negative} onChange={event => choose('negative', event.target.value)}>
                  <option value="">Select a sign convention</option>
                  <option value="expense">Expenses (positive amounts are income)</option>
                  <option value="income">Income (positive amounts are expenses)</option>
                </select>
              </div>
            </>}
            {mapping.mode === 'split' && <>{column('debit', 'Debit (expense) column')}{column('credit', 'Credit (income) column')}</>}
          </div>
        </>)}
        <button className="btn-primary" disabled={(!selected && (!combined || Boolean(combinedHeader))) || !file}>
          {busy ? 'Reading statement…' : header ? 'Preview rows' : combined ? 'Find matching accounts' : 'Read statement'}
        </button>
      </fieldset>
    </form>
    {!isPdf && templates.length > 0 && <details>
      <summary>Manage saved CSV templates</summary>
      <ul className="dashboard-card-list" role="list">{templates.map(template => <li key={template.id}>
        <strong className="dashboard-card-title">{template.name}</strong>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { void deleteTemplate(template); }}>
          Delete <span>{template.name}</span>
        </button>
      </li>)}</ul>
    </details>}
    </div>
    <div role="alert">{error && <ErrorMessage message={error} />}</div>
    {!combined && file && /\bup to 25 PDF pages\b/i.test(error) && <button type="button" className="btn-secondary"
      disabled={busy} onClick={() => changeMode(true)}>Switch to Combined statement</button>}
    {templateNotice && <p role="status">{templateNotice}</p>}
    {result && <section aria-label="Statement row results">
      <h3>{result.account.name} ({result.account.currency})</h3>
      {report && <>
        <StatementImportReport report={report} />
        {combined && <button type="button" className="btn-secondary" onClick={() => selectMatch('')}>Review another matched account</button>}
        {fileIndex + 1 < files.length && <button type="button" className="btn-secondary" onClick={() => selectFile(fileIndex + 1)}>Review next file</button>}
      </>}
      {!report && !confirming && <>
      <p role="status">{result.total} rows: {result.valid} valid, {result.rejected} rejected{result.previewOnly ? `, ${result.previewOnly} preview only` : ''}. {picked.size} selected{selectedWithWarnings > 0 ? ` (${selectedWithWarnings} with warnings)` : ''}.</p>
      {result.previewOnly ? <p>Preview-only activity cannot be selected or posted to your transactions.</p> : null}
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
        if (confirmDiscard('Return to setup and clear row selections and category edits? The file and mapping will stay.')) resetResult();
      }}>Back to import setup</button>
      {!isPdf && header?.header_signature && result.valid > 0 && <details>
        <summary>Save or update CSV template</summary>
        <form className="financial-form" onSubmit={saveTemplate}>
          {templates.length > 0 && <div className="form-group">
            <label htmlFor="statement-template-replace">Save mapping to</label>
            <select id="statement-template-replace" value={replacingTemplate} disabled={busy} onChange={event => {
              const template = templates.find(item => item.id === event.target.value);
              setReplacingTemplate(template?.id ?? '');
              setTemplateName(template?.name ?? '');
            }}>
              <option value="">New template</option>
              {templates.map(template => <option value={template.id} key={template.id}>Replace {template.name}</option>)}
            </select>
          </div>}
          <div className="form-group">
            <label htmlFor="statement-template-name">Template name</label>
            <input id="statement-template-name" value={templateName} maxLength={100} required disabled={busy}
              onChange={event => setTemplateName(event.target.value)} />
          </div>
          <button type="submit" className="btn-secondary" disabled={busy || !templateName.trim()}>
            {replacingTemplate ? 'Update template' : 'Save template'}
          </button>
          <p>Only the mapping is saved. No transactions are imported.</p>
        </form>
      </details>}
      {result.existingBatchId && <p>This file was already imported into this account.{' '}
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { if (result.existingBatchId) void openReport(result.existingBatchId); }}>View saved report</button>
      </p>}
      {!result.existingBatchId && result.valid > 0 && <div className="finance-actions">
        <button type="button" className="btn-secondary" disabled={busy || confirming} onClick={() =>
          setPicked(new Set(result.rows.filter(row => row.transaction).map(row => row.line)))}>
          Select all valid rows
        </button>
        <button type="button" className="btn-secondary" disabled={busy || confirming} onClick={() =>
          setPicked(new Set(result.rows.filter(row => row.transaction && !needsReview(row)).map(row => row.line)))}>
          Select all without warnings
        </button>
        <button type="button" className="btn-secondary" disabled={busy || confirming || !picked.size} onClick={() => setPicked(new Set())}>Clear selection</button>
        <button type="button" className="btn-primary" disabled={busy || confirming || !picked.size} onClick={() => setConfirming(true)}>Review import</button>
      </div>}
      </>}
      {confirming && <div className="finance-panel" aria-label="Confirm statement import">
        <p>Import {picked.size} selected {picked.size === 1 ? 'row' : 'rows'} into {result.account.name}? Unselected rows will be skipped. To import the same file again, first undo this batch in Import history.</p>
        {selectedWithWarnings > 0 && <p><strong>{selectedWithWarnings} {selectedWithWarnings === 1 ? 'selected row needs' : 'selected rows need'} review.</strong></p>}
        {result.rows.some(row => row.similar && picked.has(row.line)) && <p>Your selection includes possible duplicates.</p>}
        {result.rows.some(row => row.warning && picked.has(row.line)) && <p>Your selection includes possible transfers. Selected rows will be recorded as income or expenses, not transfers.</p>}
        <div className="finance-actions">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => { void importRows(); }}>{busy ? 'Importing…' : 'Confirm import'}</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Back to selection</button>
        </div>
      </div>}
      {!report && !confirming && <>
      <label className="statement-review-filter">
        <input type="checkbox" checked={reviewOnly} onChange={event => {
          setReviewOnly(event.target.checked);
          setPage(0);
        }} /> Only show rows that need review
      </label>
      {!rowCount ? <p>{reviewOnly ? 'No rows need review. Clear this filter to see all rows.' : 'No statement rows to show.'}</p> :
      <div className="statement-table" tabIndex={0} role="region" aria-label="Scrollable statement rows">
        <table className="statement-review-table" role="table">
          <caption>Rows {start + 1}–{Math.min(start + pageSize, rowCount)} of {rowCount}{reviewOnly ? ' needing review' : ''} ({isPdf ? 'PDF page and extracted row' : 'line numbers refer to the CSV'})</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col">{sourceHeading}</th><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Category</th><th scope="col">Type</th><th scope="col">Amount</th><th scope="col">Result</th></tr></thead>
          <tbody role="rowgroup">{visibleRows?.slice(start, start + pageSize).map(({ line, page, transaction, previewActivity, issues, similar, similarDescription, warning, transferMatch }) => <tr key={line} role="row">
            <th scope="row" role="rowheader" className="statement-review-source">{sourceLabel({ line, page })}</th>
            <td role="cell" className="statement-review-date">{transaction?.date ?? previewActivity?.date ?? '—'}</td>
            <td role="cell" className="statement-review-description">{transaction?.description ?? previewActivity?.description ?? '—'}</td>
            <td role="cell" className="statement-review-category">{transaction ? <input type="text" maxLength={100} placeholder="Uncategorized"
              aria-label={`Category for ${sourceLabel({ line, page })}`}
              value={categoryEdits[line] ?? transaction.category ?? ''} disabled={busy || confirming || Boolean(result.existingBatchId)}
              onChange={event => {
                const value = event.target.value;
                setCategoryEdits(previous => ({ ...previous, [line]: value }));
              }} /> : '—'}</td><td role="cell" className="statement-review-type">{transaction?.type ?? (previewActivity?.code === 'CDEP' ? 'Wallet transfer' : previewActivity?.code) ?? '—'}</td>
            <td role="cell" className="statement-review-amount">{transaction ? financeMoney(result.account.currency, transaction.amount) : previewActivity ? financeMoney('USD', previewActivity.amount) : '—'}</td>
            <td role="cell" className="statement-review-result">{transaction ? <>
              {!result.existingBatchId && <label>
                <input type="checkbox" checked={picked.has(line)} disabled={busy || confirming}
                  onChange={event => {
                    const checked = event.target.checked;
                    setPicked(previous => {
                      const next = new Set(previous);
                      if (checked) next.add(line); else next.delete(line);
                      return next;
                    });
                  }} /> {page === undefined ? `Include line ${line}` : `Include ${sourceLabel({ line, page })}`}
              </label>}
              {similar && <div>{similarDescription ? 'Possible duplicate — similar description. Review before selecting.' : 'Possible duplicate — review before selecting.'}</div>}
              {warning && <div>{warning}</div>}
              {transferMatch && <div>
                <strong>{transferMatch.kind === 'recorded_transfer' ? 'Possible match: recorded transfer' : 'Possible match: opposite entry'}</strong>
                <div>{transaction.type === 'expense'
                  ? `From ${result.account.name} to ${transferMatch.account_name}`
                  : `From ${transferMatch.account_name} to ${result.account.name}`}
                {' · '}{financeMoney(result.account.currency, transferMatch.amount)}
                {' · recorded '}<time dateTime={transferMatch.date}>{transferMatch.date}</time></div>
                {transferMatch.kind === 'recorded_transfer'
                  ? 'If this is the same transfer, leave this row unselected to skip it.'
                  : 'Review both entries before importing. LifeOS will not link or change either entry.'}
              </div>}
              {!similar && !warning && <div>Valid</div>}
            </> : previewActivity ? 'Preview only' : `Rejected: ${issues.join(' ')}`}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <StatementRowPagination page={page} rowCount={rowCount} onChange={setPage} />
      </>}
    </section>}
  </section>;
}
