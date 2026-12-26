import { useEffect, useRef, useState, type FormEvent } from 'react';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { financeMoney, financeErrorMessage } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import PaystubImport from './PaystubImport';
import { useFinanceCategories } from '../hooks/useFinanceCategories';
import { AddFinanceCategory, FinanceCategoryOptions } from './FinanceCategoryCatalog';
import { CategoryMatchDetails, type FinanceCategoryMatch } from './FinanceCategoryReview';
import TransactionMatchComparison from './TransactionMatchComparison';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from './DraftNavigationGuard';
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
  reversalCredit?: boolean;
  bankMatch?: { id: string; date: string; amount: string; currency: string; type: string; description: string | null };
  savedMatch?: { id: string; date: string; amount: string; description: string };
  repeatedIdLine?: number;
  warning?: string;
  categoryMatch?: FinanceCategoryMatch;
  transferMatch?: { account_name: string; date: string; amount: string; kind: 'recorded_transfer' | 'opposite_entry' };
  transaction?: { date: string; amount: string; type: 'income' | 'expense'; description: string; category: string | null };
};
type Result = Pick<Header, 'account'> & { rows: Row[]; total: number; valid: number; rejected: number; blocked?: number; previewOnly?: number; existingBatchId: string | null };
const emptyMapping = {
  date: '', description: '', category: '', dateFormat: '', mode: '', amount: '', negative: '', debit: '', credit: '',
};
const sampleCsvHeaders = ['Date', 'Description', 'Sample Debit', 'Sample Credit'];
const sampleMapping = { ...emptyMapping, date: '0', description: '1', debit: '2', credit: '3', mode: 'split', dateFormat: 'YYYY-MM-DD' };
const needsReview = (row: Row) => row.similar || Boolean(row.savedMatch || row.bankMatch || row.repeatedIdLine || row.reversalCredit || row.warning || row.transferMatch) || row.issues.length > 0;
const possibleTransfer = (row: Row) => Boolean(row.warning || row.transferMatch);
const filters = {
  All: () => true,
  Rejected: (row: Row) => !row.transaction && !row.previewActivity,
  'Possible duplicates': (row: Row) => row.similar,
  'Bank ID matches': (row: Row) => Boolean(row.bankMatch || row.repeatedIdLine),
  Flagged: needsReview,
  'Possible transfers': possibleTransfer,
};

// Source data stays local; preview responses omit the rejected cells.
function useOriginalStatement(file: File | undefined, pdf: boolean) {
  const [source, setSource] = useState<{ file: File; url?: string; lines?: string[] }>();
  useEffect(() => {
    if (!file) { setSource(undefined); return; }
    if (pdf) {
      const url = URL.createObjectURL(file.slice(0, file.size, 'application/pdf'));
      setSource({ file, url });
      return () => URL.revokeObjectURL(url);
    }
    let cancelled = false;
    file.text().then(text => {
      if (!cancelled) setSource({ file, lines: text.split(/\r\n?|\n/) });
    }).catch(() => { if (!cancelled) setSource({ file }); });
    return () => { cancelled = true; };
  }, [file, pdf]);
  return source?.file === file ? source : undefined;
}

function originalRow(lines: string[], line: number) {
  let quoted = false;
  let end = line - 1;
  while (end < lines.length) {
    const text = lines[end++];
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '"') continue;
      if (quoted && text[i + 1] === '"') i++;
      else if (quoted || i === 0 || text[i - 1] === ',') quoted = !quoted;
    }
    if (!quoted) break;
  }
  return lines.slice(line - 1, end).join('\n') || '(blank)';
}
const discardMessage = 'Discard this statement review? Your file selection, mapping, and edits will be lost. This does not undo previously imported batches.';
type SavedReview = {
  accountId: string; fingerprint: string; mapping: typeof emptyMapping; lines: number[];
  combined?: boolean; savedAt?: number; rows?: [number, string][]; categories?: [number, string][];
};
const savedReviewLimit = 10;
const reviewId = (review: SavedReview) => `${review.accountId}:${review.combined ? 'combined' : 'single'}:${review.fingerprint}`;

function isSavedReview(value: unknown): value is SavedReview {
  if (!value || typeof value !== 'object' || !('accountId' in value) || !('fingerprint' in value)
    || !('mapping' in value) || !('lines' in value)) return false;
  const mapping = value.mapping;
  return typeof value.accountId === 'string' && typeof value.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(value.fingerprint)
    && (!('combined' in value) || typeof value.combined === 'boolean')
    && (!('savedAt' in value) || (typeof value.savedAt === 'number' && Number.isFinite(value.savedAt)))
    && Boolean(mapping && typeof mapping === 'object' && Object.entries(emptyMapping).every(([key]) =>
      typeof Object.getOwnPropertyDescriptor(mapping, key)?.value === 'string'))
    && Array.isArray(value.lines) && value.lines.length <= 2000
    && value.lines.every(line => Number.isSafeInteger(line) && line > 0)
    && (!('rows' in value) || validEntries(value.rows, hash => /^[a-f0-9]{64}$/.test(hash)))
    && (!('categories' in value) || validEntries(value.categories, category => category.length <= 100));
}

function validEntries(value: unknown, valid: (value: string) => boolean) {
  return Array.isArray(value) && value.length <= 2000 && value.every(entry =>
    Array.isArray(entry) && entry.length === 2 && Number.isSafeInteger(entry[0]) && entry[0] > 0 &&
    typeof entry[1] === 'string' && valid(entry[1]));
}

async function digest(input: BufferSource) {
  const hash = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function statementFingerprint(file: File) {
  if (file.size > 1024 * 1024) throw new Error('Choose a statement of 1 MiB or less.');
  return digest(await file.arrayBuffer());
}

function fingerprintRows(result: Result): Promise<[number, string][]> {
  const encoder = new TextEncoder();
  const repeatedSources = new Set(result.rows.flatMap(row => row.repeatedIdLine ? [row.repeatedIdLine] : []));
  return Promise.all(result.rows.map(async row => [row.line, await digest(encoder.encode(JSON.stringify([
    result.account.currency, row.page, row.transaction, row.previewActivity, row.issues, row.similar, row.similarDescription,
    row.bankMatch, row.savedMatch, row.repeatedIdLine, repeatedSources.has(row.line), row.reversalCredit, row.warning, row.transferMatch,
  ])))]));
}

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
  const ownerId = useAuthStore(state => state.user?.id);
  const { labels: categoryLabels } = useFinanceCategories();
  const recoveryKey = ownerId ? `lifeos-statement-review:${ownerId}` : '';
  const [savedReviews, setSavedReviews] = useState<SavedReview[]>([]);
  const [selectedReviewId, setSelectedReviewId] = useState('');
  const recovery = savedReviews.find(review => reviewId(review) === selectedReviewId) ?? savedReviews[0];
  const [recoveryFile, setRecoveryFile] = useState<File | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const activeReview = useRef<{ id: string; file: File } | null>(null);
  useEffect(() => {
    if (!recoveryKey) return;
    try {
      const saved = window.sessionStorage.getItem(recoveryKey);
      if (!saved) return;
      const value: unknown = JSON.parse(saved);
      const entries: unknown[] = Array.isArray(value) ? value : [value];
      if (entries.length > savedReviewLimit || !entries.every(isSavedReview)) throw new Error('Invalid saved statement review');
      setSavedReviews(entries);
    } catch (failure) {
      if (!(failure instanceof Error)) throw failure;
      setRecoveryMessage('Could not read the saved review. You can start a new review.');
    }
  }, [recoveryKey]);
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
  const [changedLines, setChangedLines] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [report, setReport] = useState<StatementReport | null>(null);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<keyof typeof filters>('All');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const mappingHeadingRef = useRef<HTMLHeadingElement>(null);
  const hasDraft = Boolean(file && !report);
  useDraftNavigationWarning(!paystubMode && busy
    ? 'A statement request is still in progress. If you leave during an import, check Import history before trying again. Leave anyway?'
    : !paystubMode && hasDraft ? discardMessage : null);
  const confirmDraftDiscard = useConfirmDraftDiscard();
  const confirmDiscard = (run: () => void, message = discardMessage) => confirmDraftDiscard(hasDraft ? message : null, run);
  const step = report ? 'report' : confirming ? 'confirmation' : result ? 'preview' : header ? 'mapping' : 'setup';
  useEffect(() => {
    (step === 'mapping' ? mappingHeadingRef : stepHeadingRef).current?.focus();
  }, [step]);
  const eligible = accounts.filter(account => !account.is_archived);
  const selected = eligible.some(account => account.id === accountId);
  const options = { headers: { 'Content-Type': 'multipart/form-data' } };
  const repeatedSources = new Set(result?.rows.flatMap(row => row.repeatedIdLine ? [row.repeatedIdLine] : []));
  const flagged = (row: Row) => needsReview(row) || changedLines.has(row.line) || repeatedSources.has(row.line);
  const matchesFilter = (row: Row, name: keyof typeof filters) => name === 'Flagged' ? flagged(row) : filters[name](row);
  const visibleRows = result?.rows.filter(row => matchesFilter(row, filter));
  const rowCount = visibleRows?.length ?? 0;
  const selectedWithWarnings = result?.rows.filter(row => picked.has(row.line) && flagged(row)).length ?? 0;
  const start = page * pageSize;
  const isPdf = header?.format === 'pdf';
  const source = useOriginalStatement(result && !report ? file : undefined, isPdf);
  const unmatched = combinedHeader?.unmatched ?? [];
  const unmatchedNotice = unmatched.length > 0 && <details>
    <summary>{unmatched.length} unmatched entries (will not import)</summary>
    <ul className="dashboard-card-list" role="list">{unmatched.map(item => <li key={item.line}>
      <strong className="dashboard-card-title">{sourceLabel(item)}{item.suffix && `, ending ${item.suffix}`}</strong>{item.reason}
    </li>)}</ul>
  </details>;
  const sourceHeading = isPdf ? 'PDF source' : 'CSV line';
  const templates = header?.templates ?? [];
  const matchingTemplates = templates.filter(template => template.header_signature === header?.header_signature);
  const templatePath = `/transactions-import/accounts/${accountId}/csv-templates`;

  const resetResult = () => {
    setResult(null);
    setReport(null);
    setPicked(new Set());
    setChangedLines(new Set());
    setCategoryEdits({});
    setConfirming(false);
    setPage(0);
    setFilter('All');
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
    confirmDraftDiscard(header && hasDraft ? 'Change the destination account and clear this statement mapping?' : null, () => {
      setCombined(useCombined);
      setCombinedHeader(null);
      setAccountId('');
      reset();
    });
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
  const formData = (statement: File, destination = accountId, useCombined = combined,
    formatHeader = header, columns = mapping) => {
    const data = new FormData();
    if (destination) data.append('account_id', destination);
    if (useCombined) data.append('combined', 'true');
    data.append('file', statement);
    data.append('fuzzy', 'true');
    if (formatHeader) {
      data.append('mapping', JSON.stringify(formatHeader.format === 'pdf'
        ? (formatHeader.pdfLayout ? {} : { dateFormat: columns.dateFormat }) : {
        date: Number(columns.date), description: Number(columns.description), dateFormat: columns.dateFormat,
        category: columns.category === '' ? undefined : Number(columns.category), mode: columns.mode,
        ...(columns.mode === 'signed'
          ? { amount: Number(columns.amount), negative: columns.negative }
          : { debit: Number(columns.debit), credit: Number(columns.credit) }),
      }));
    }
    return data;
  };
  const forgetReview = (id: string) => {
    if (!recoveryKey) return;
    try {
      const remaining = savedReviews.filter(review => reviewId(review) !== id);
      if (remaining.length) window.sessionStorage.setItem(recoveryKey, JSON.stringify(remaining));
      else window.sessionStorage.removeItem(recoveryKey);
      setSavedReviews(remaining);
      if (activeReview.current?.id === id) activeReview.current = null;
      setRecoveryFile(null);
      setRecoveryMessage('');
    } catch (failure) {
      if (!(failure instanceof DOMException)) throw failure;
      setRecoveryMessage('Could not clear the saved review from this browser tab.');
    }
  };
  const saveReview = async () => {
    if (!file || !result || !recoveryKey || busy) return;
    setBusy(true);
    try {
      const [fingerprint, rows] = await Promise.all([statementFingerprint(file), fingerprintRows(result)]);
      const saved: SavedReview = { fingerprint, accountId, combined, mapping, lines: [...picked], rows, savedAt: Date.now(),
        categories: result.rows.flatMap(row => row.transaction && !row.bankMatch && categoryEdits[row.line] !== undefined
          ? [[row.line, categoryEdits[row.line]]] : []) };
      const id = reviewId(saved);
      const updated = [saved, ...savedReviews.filter(review => reviewId(review) !== id)];
      if (updated.length > savedReviewLimit) {
        setRecoveryMessage(`This tab has ${savedReviewLimit} saved reviews. Discard one before saving another.`);
        return;
      }
      window.sessionStorage.setItem(recoveryKey, JSON.stringify(updated));
      activeReview.current = { id, file };
      setSavedReviews(updated);
      setSelectedReviewId(id);
      setRecoveryMessage('Review saved for this tab only, including category edits. Reopen with the original file before closing the tab.');
    } catch (failure) {
      setRecoveryMessage(`Could not save this review: ${financeErrorMessage(failure)}`);
    } finally { setBusy(false); }
  };
  const resumeReview = () => {
    if (!recovery || !recoveryFile || busy) return;
    if (!eligible.some(account => account.id === recovery.accountId)) {
      setRecoveryMessage('The saved destination account isn’t available. Start a new review.');
      return;
    }
    confirmDiscard(() => void restoreReview(recovery, recoveryFile));
  };
  const restoreReview = async (recovery: SavedReview, recoveryFile: File) => {
    setBusy(true);
    setRecoveryMessage('');
    try {
      if (await statementFingerprint(recoveryFile) !== recovery.fingerprint) {
        setRecoveryMessage('This is not the original file. Choose the exact same statement.');
        return;
      }
      const previewPath = '/transactions-import/account-preview';
      const useCombined = recovery.combined === true;
      const routed = useCombined ? (await api.post<CombinedHeader>(previewPath,
        formData(recoveryFile, '', true, null), options)).data : null;
      const matchingAccount = routed?.matches.find(account => account.id === recovery.accountId);
      if (routed && !matchingAccount) {
        setRecoveryMessage('The statement no longer matches the saved account. Start a fresh review to check account routing.');
        return;
      }
      const restoredHeader = routed && matchingAccount
        ? { account: matchingAccount, columns: routed.columns, format: routed.format, pdfLayout: routed.pdfLayout }
        : (await api.post<Header>(previewPath, formData(recoveryFile, recovery.accountId, false, null), options)).data;
      const fresh = (await api.post<Result>(previewPath,
        formData(recoveryFile, recovery.accountId, useCombined, restoredHeader, recovery.mapping), options)).data;
      const savedLines = new Set(recovery.lines);
      const before = new Map(recovery.rows ?? []);
      const after = recovery.rows ? new Map(await fingerprintRows(fresh)) : undefined;
      const changes = new Set(after ? [...after].filter(([line, hash]) => before.get(line) !== hash).map(([line]) => line) : []);
      const removed = after ? [...before.keys()].filter(line => !after.has(line)).length : 0;
      const repeatedSources = new Set(fresh.rows.flatMap(row => row.repeatedIdLine ? [row.repeatedIdLine] : []));
      const restorable = fresh.existingBatchId ? [] : fresh.rows.filter(row => row.transaction && !row.bankMatch &&
        (after ? !changes.has(row.line) : !needsReview(row) && !repeatedSources.has(row.line)));
      const editable = new Set(restorable.map(row => row.line));
      const restoredGroups = new Set<number>();
      const restored = restorable.flatMap(row => {
        const group = row.repeatedIdLine ?? row.line;
        if (!savedLines.has(row.line) || restoredGroups.has(group)) return [];
        restoredGroups.add(group);
        return [row.line];
      });
      const categories = (recovery.categories ?? []).filter(([line]) => editable.has(line));
      resetResult();
      setFiles([recoveryFile]);
      activeReview.current = { id: reviewId(recovery), file: recoveryFile };
      setFileIndex(0);
      setCombined(useCombined);
      setCombinedHeader(routed);
      setAccountId(recovery.accountId);
      setHeader(restoredHeader);
      setMapping(recovery.mapping);
      setResult(fresh);
      setPicked(new Set(restored));
      setCategoryEdits(Object.fromEntries(categories));
      setChangedLines(changes);
      setRecoveryFile(null);
      setRecoveryMessage(`Review reopened. ${restored.length} ${restored.length === 1 ? 'selection' : 'selections'} and ${categories.length} category ${categories.length === 1 ? 'edit' : 'edits'} restored.${
        changes.size ? ` ${changes.size} changed ${changes.size === 1 ? 'row needs' : 'rows need'} a fresh review.` : ''}${
        removed ? ` ${removed} previously reviewed ${removed === 1 ? 'row is' : 'rows are'} no longer available.` : ''}${
        after ? '' : ' Recheck flagged rows from the older saved review.'}`);
    } catch (failure) {
      setRecoveryMessage(`Could not reopen the saved review: ${financeErrorMessage(failure)}`);
    } finally { setBusy(false); }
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
    if (busy) return;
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
      data.append('category_overrides', JSON.stringify(result.rows.flatMap(({ line, transaction, categoryMatch }) =>
        picked.has(line) && transaction && (categoryEdits[line] !== undefined || categoryMatch)
          ? [[line, categoryEdits[line] ?? transaction.category ?? '']] : [])));
      const response = await api.post<StatementReport>('/transactions-import/account-import', data, options);
      setReport(response.data);
      setConfirming(false);
      const active = activeReview.current;
      if (active?.file === file && savedReviews.some(review => reviewId(review) === active.id
        && review.accountId === accountId && Boolean(review.combined) === combined)) forgetReview(active.id);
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
  return <section className="finance-panel statement-import" aria-label="Bank statement import">
    <div className="finance-panel-heading statement-workspace-heading">
      <div>
        <p className="statement-kicker">Finance / Imports &amp; Receipts</p>
        <h2 ref={stepHeadingRef} tabIndex={-1}>{report ? 'Statement import report' : confirming ? 'Confirm statement import' : result ? 'Review statement rows' : 'Import statement'}</h2>
        {!result && <p className="finance-muted statement-heading-copy">Choose an account and statement, then review the rows before importing.</p>}
      </div>
      <button type="button" className="btn-secondary" aria-label="Close statement import" disabled={busy} onClick={onClose}>Close</button>
    </div>
    {!report && <ol className="statement-steps" aria-label="Statement import progress">
      {['Choose file', 'Review rows', 'Import selected'].map((label, index) => (
        <li key={label} aria-current={index === (confirming ? 2 : result ? 1 : 0) ? 'step' : undefined}>
          <span aria-hidden="true">{index + 1}</span>{label}
        </li>
      ))}
    </ol>}
    {!result && !report && recovery && <details>
      <summary>Resume saved review</summary>
      {savedReviews.length > 1 && <label>Saved review <select value={reviewId(recovery)} disabled={busy}
        onChange={event => { setSelectedReviewId(event.target.value); setRecoveryFile(null); setRecoveryMessage(''); }}>
        {savedReviews.map((review, index) => <option key={reviewId(review)} value={reviewId(review)}>
          {index + 1}. {accounts.find(account => account.id === review.accountId)?.name ?? 'Account unavailable'}
          {review.combined ? ' · Combined' : ''}{review.savedAt ? ` · ${new Date(review.savedAt).toLocaleString()}` : ''}
        </option>)}
      </select></label>}
      <label>Reselect the original statement <input type="file" accept=".csv,text/csv,.pdf,application/pdf"
        key={reviewId(recovery)}
        disabled={busy} onChange={event => setRecoveryFile(event.target.files?.[0] ?? null)} /></label>
      <div className="finance-actions">
        <button type="button" className="btn-secondary" disabled={!recoveryFile || busy || loading}
          onClick={resumeReview}>Resume review</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => forgetReview(reviewId(recovery))}>Discard saved review</button>
      </div>
    </details>}
    {result && !report && !confirming && !result.existingBatchId && recoveryKey &&
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void saveReview()}>Save review for later</button>}
    {recoveryMessage && <p role="status">{recoveryMessage}</p>}
    {file && files.length > 1 && <div className="form-group">
      <label htmlFor="statement-queue">Statement to review ({fileIndex + 1} of {files.length})</label>
      <select id="statement-queue" value={fileIndex} disabled={busy} onChange={event => {
        const index = Number(event.target.value);
        if (index !== fileIndex) confirmDiscard(() => selectFile(index));
      }}>
        {files.map((item, index) => <option key={index} value={index}>{item.name}</option>)}
      </select>
      <p>Each file needs its own review and confirmation.</p>
    </div>}
    <div role="alert">{error && <ErrorMessage message={error} />}</div>
    {!combined && file && /\bup to 25 PDF pages\b/i.test(error) && <button type="button" className="btn-secondary"
      disabled={busy} onClick={() => changeMode(true)}>Switch to Combined statement</button>}
    {templateNotice && <p role="status">{templateNotice}</p>}
    <div className="statement-workspace-columns" hidden={result !== null}>
    {!loading && !eligible.length && <p>Add an active account in Finance → Accounts before previewing a statement.</p>}
    <form className="financial-form statement-card statement-setup" onSubmit={submit}>
      <h3>Set up statement import</h3>
      <fieldset className="statement-fields" disabled={busy || loading || !eligible.length}>
        {!combined && <div className="form-group">
          <label htmlFor="statement-account">Destination account</label>
          <select id="statement-account" required value={accountId} onChange={event => {
            const id = event.target.value;
            confirmDiscard(() => { setAccountId(id); reset(); });
          }}>
            <option value="">{loading ? 'Loading accounts…' : 'Select an account'}</option>
            {eligible.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
          </select>
        </div>}
        <label className="statement-combined"><input type="checkbox" checked={combined} onChange={event => changeMode(event.target.checked)} /> Combined statement (match accounts by last four digits)</label>
        <div className="form-group statement-file">
          <label htmlFor="statement-file">Bank statement files</label>
          <input id="statement-file" type="file" accept=".csv,text/csv,.pdf,application/pdf" multiple required={!file}
            aria-describedby="statement-file-help" disabled={!selected && !combined}
            onChange={event => {
              const next = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (!next.length) return;
              if (next.some(item => !/\.(csv|pdf)$/i.test(item.name) || !item.size || item.size > 1024 * 1024)) {
                setError('Choose non-empty CSV or selectable-text PDF files up to 1 MiB each. No files were replaced or imported.');
                return;
              }
              confirmDiscard(() => {
                setError('');
                setFiles(next);
                selectFile(0);
              });
            }} />
          {file && <p>Selected file: {file.name}</p>}
          <small id="statement-file-help">CSV or selectable-text PDF · 1 MiB max each</small>
        </div>
        {combinedHeader && <>
          <label htmlFor="statement-match">Matched account to review</label>
          <select id="statement-match" required value={accountId} onChange={event => {
            const id = event.target.value;
            if (result || header) confirmDiscard(() => selectMatch(id));
            else selectMatch(id);
          }}>
            <option value="">{combinedHeader.matches.length ? 'Select a matched account' : 'No unique account matches'}</option>
            {combinedHeader.matches.map(match => <option key={match.id} value={match.id}>
              {match.name} (ending {match.suffix}, {match.count} rows)
            </option>)}
          </select>
          {!result && unmatchedNotice}
        </>}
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
        <div className="statement-setup-actions">
          <button className="btn-primary" disabled={(!selected && (!combined || Boolean(combinedHeader))) || !file}>
            {busy ? 'Reading statement…' : header ? 'Preview rows' : combined ? 'Find matching accounts' : 'Read statement'}
          </button>
          <small className="finance-muted">Nothing is imported until you confirm.</small>
        </div>
      </fieldset>
    </form>
    <aside className="statement-card statement-guide" aria-label="Statement import help">
    <h3>What happens next</h3>
    <p className="finance-muted">Map CSV columns if needed, then review the transactions and any duplicate warnings.</p>
    <p className="statement-note">Only selected transactions are imported. Recorded balances do not change.</p>
    <details>
      <summary>Overlapping statements and corrections</summary>
      <p>Include one stable FITID, Transaction ID or Bank Transaction ID column in each CSV.
        Matching IDs on the same account are blocked. Older imports without saved IDs
        still need manual duplicate checks.</p>
      <p>CSV rows marked Pending or Reversed in a status column are excluded. For files
        without a status column, use posted entries only. Compare flagged rows with
        your account history. Two identical purchases may both be real. Check reversals
        against the original entry before including them.</p>
      <p>Closing this tab can lose the preview. Keep your original file. If an import
        was interrupted, check import history before retrying.</p>
    </details>
    <details>
      <summary>Supported files</summary>
      <p>Use posted transactions, up to 2,000 rows per file. CSV headers: Date, Description, Amount or Date, Description, Debit, Credit.</p>
      <p>PDFs need selectable text (25 pages, or 160 combined). LifeOS automatically recognizes small changes to supported PDF headers and flags similar transaction descriptions.</p>
      <p>Combined statements need an account number or suffix column, or PDF account markers. Transaction dates determine the month. Missing or shared endings are not routed.</p>
      <a href={`${import.meta.env.BASE_URL}lifeos-sample-statement.csv`} download>Download sample CSV</a>
      {' — cancel before importing to keep fictional transactions out of your records.'}
    </details>
    {!header && !combinedHeader && <button type="button" className="btn-secondary" disabled={busy} onClick={() => confirmDiscard(() => {
      setFiles([]);
      setPaystubMode(true);
    })}>Import paystub</button>}
    {!isPdf && templates.length > 0 && <details>
      <summary>Manage saved CSV templates</summary>
      <ul className="dashboard-card-list" role="list">{templates.map(template => <li key={template.id}>
        <strong className="dashboard-card-title">{template.name}</strong>
        <CardActions name={template.name}>{close =>
          <ConfirmButton className="btn-secondary" disabled={busy}
            confirmationTitle={`Delete the CSV template "${template.name}"?`} consequence="Previous imports will not change."
            confirmLabel="Delete template" onConfirm={() => { close(); void deleteTemplate(template); }}>
            Delete template
          </ConfirmButton>
        }</CardActions>
      </li>)}</ul>
    </details>}
    </aside>
    </div>
    {result && <section aria-label="Statement row results">
      <h3>{result.account.name} ({result.account.currency})</h3>
      {!report && <>
        {unmatchedNotice}
        <p>Recorded balances will not change. Selected transfers post as income or expenses, not transfers.</p>
      </>}
      {report && <>
        <StatementImportReport report={report} />
        {combined && <button type="button" className="btn-secondary" onClick={() => selectMatch('')}>Review another matched account</button>}
        {fileIndex + 1 < files.length && <button type="button" className="btn-secondary" onClick={() => selectFile(fileIndex + 1)}>Review next file</button>}
      </>}
      {!report && !confirming && <>
      <p role="status">{result.total} rows: {result.valid} valid, {result.rejected} rejected{result.previewOnly ? `, ${result.previewOnly} preview only` : ''}. {picked.size} selected{selectedWithWarnings > 0 ? ` (${selectedWithWarnings} with warnings)` : ''}.</p>
      {result.previewOnly ? <p>Preview-only activity cannot be selected or posted to your transactions.</p> : null}
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
        confirmDiscard(resetResult, 'Return to setup and clear row selections and category edits? The file and mapping will stay.');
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
      {!!result.blocked && <p role="status">Already saved: {result.blocked}. Review Bank ID matches to compare or correct them.</p>}
      {!result.existingBatchId && result.valid > 0 && <div className="finance-actions">
        <button type="button" className="btn-secondary" disabled={busy || confirming} onClick={() =>
          setPicked(new Set(result.rows.filter(row => row.transaction && !flagged(row)).map(row => row.line)))}>
          Select all without warnings
        </button>
        <button type="button" className="btn-secondary" disabled={busy || confirming || !picked.size} onClick={() => setPicked(new Set())}>Clear selection</button>
        <button type="button" className="btn-primary" disabled={busy || confirming || !picked.size} onClick={() => setConfirming(true)}>Review import</button>
      </div>}
      </>}
      {confirming && <div className="finance-panel" aria-label="Confirm statement import">
        <p>Import {picked.size} selected {picked.size === 1 ? 'row' : 'rows'} into {result.account.name} ({result.account.currency})? Unselected rows will be skipped. To import the same file again, first undo this batch in Import history.</p>
        {selectedWithWarnings > 0 && <p><strong>{selectedWithWarnings} {selectedWithWarnings === 1 ? 'selected row needs' : 'selected rows need'} review.</strong></p>}
        {result.rows.some(row => row.similar && picked.has(row.line)) && <p>Your selection includes possible duplicates.</p>}
        {result.rows.some(row => possibleTransfer(row) && picked.has(row.line)) && <p>Your selection includes possible transfers.</p>}
        {result.rows.some(row => row.reversalCredit && picked.has(row.line)) &&
          <p>Selected reversal credits will count as income. They will not cancel an earlier transaction.</p>}
        <div className="finance-actions">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => { void importRows(); }}>{busy ? 'Importing…' : 'Import selected'}</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Back to selection</button>
        </div>
      </div>}
      {!report && !confirming && <>
      <div className="finance-actions statement-review-filter" role="group" aria-label="Filter statement rows">
        {(Object.keys(filters) as (keyof typeof filters)[]).map(name =>
          <button key={name} type="button" className={filter === name ? 'btn-primary' : 'btn-secondary'}
            aria-pressed={filter === name} onClick={() => { setFilter(name); setPage(0); }}>
            {name} ({result.rows.filter(row => matchesFilter(row, name)).length})
          </button>)}
      </div>
      {!rowCount ? <p>No statement rows to show.</p> :
      <div className="statement-table" tabIndex={0} role="region" aria-label="Scrollable statement rows">
        <table className="statement-review-table" role="table">
          <caption>{filter}: rows {start + 1}–{Math.min(start + pageSize, rowCount)} of {rowCount} ({isPdf ? 'PDF page and extracted row' : 'line numbers refer to the CSV'})</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col">{sourceHeading}</th><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Category</th><th scope="col">Type</th><th scope="col">Amount</th><th scope="col">Result</th></tr></thead>
          <tbody role="rowgroup">{visibleRows?.slice(start, start + pageSize).map(({ line, page, transaction, previewActivity, issues, similar, similarDescription, warning, transferMatch, reversalCredit, bankMatch, savedMatch, repeatedIdLine, categoryMatch }) => <tr key={line} role="row">
            <th scope="row" role="rowheader" className="statement-review-source">{sourceLabel({ line, page })}</th>
            <td role="cell" className="statement-review-date">{transaction?.date ?? previewActivity?.date ?? '—'}</td>
            <td role="cell" className="statement-review-description">{transaction?.description ?? previewActivity?.description ?? '—'}</td>
            <td role="cell" className="statement-review-category">{transaction && !bankMatch ? <><select
              aria-label={`Category for ${sourceLabel({ line, page })}`}
              value={categoryEdits[line] ?? transaction.category ?? ''} disabled={busy || confirming || Boolean(result.existingBatchId)}
              onChange={event => {
                const value = event.target.value;
                setCategoryEdits(previous => ({ ...previous, [line]: value }));
              }}>
              <FinanceCategoryOptions labels={categoryLabels(transaction.type)}
                value={categoryEdits[line] ?? transaction.category ?? ''} placeholder="Uncategorized" />
            </select>
            {categoryMatch && ('suggestion' in categoryMatch || categoryMatch.reason === 'conflicting_history') &&
              <CategoryMatchDetails match={categoryMatch} />}
            {!busy && !confirming && !result.existingBatchId && <AddFinanceCategory kind={transaction.type}
              onAdded={label => setCategoryEdits(previous => ({ ...previous, [line]: label }))} />}
            </> : '—'}</td><td role="cell" className="statement-review-type">{transaction?.type ?? (previewActivity?.code === 'CDEP' ? 'Wallet transfer' : previewActivity?.code) ?? '—'}</td>
            <td role="cell" className="statement-review-amount">{transaction ? financeMoney(result.account.currency, transaction.amount) : previewActivity ? financeMoney('USD', previewActivity.amount) : '—'}</td>
            <td role="cell" className="statement-review-result">{transaction ? <>
              {changedLines.has(line) && <p><strong>Changed since your saved review.</strong> Confirm this row again before importing.</p>}
              {bankMatch && <div>
                <strong>Already saved · Import blocked</strong>
                <p>The bank transaction ID is already recorded.</p>
                <TransactionMatchComparison label="Incoming" incoming={{ ...transaction, currency: result.account.currency, account: result.account.name }}
                  saved={{ ...bankMatch, account: result.account.name }} />
                <a href={`/dashboard/finance?view=transactions&transaction=${encodeURIComponent(bankMatch.id)}`}
                  target="_blank" rel="noopener noreferrer">Review saved transaction (new tab)</a>
              </div>}
              {(repeatedIdLine || repeatedSources.has(line)) && <p>{repeatedIdLine ? `Repeated bank ID from line ${repeatedIdLine}.` : 'Another row repeats this bank ID.'} Choose only one row.</p>}
              {!result.existingBatchId && !bankMatch && <label>
                <input type="checkbox" checked={picked.has(line)} disabled={busy || confirming ||
                  (!picked.has(line) && result.rows.some(row => (row.repeatedIdLine ?? row.line) === (repeatedIdLine ?? line) && picked.has(row.line)))}
                  onChange={event => {
                    const checked = event.target.checked;
                    setPicked(previous => {
                      const next = new Set(previous);
                      if (checked) next.add(line); else next.delete(line);
                      return next;
                    });
                  }} /> {savedMatch ? 'Keep separate: ' : ''}{page === undefined ? `Include line ${line}` : `Include ${sourceLabel({ line, page })}`}
              </label>}
              {similar && !bankMatch && !repeatedIdLine && <div>{similarDescription ? 'Possible duplicate — similar description. Review before selecting.' : 'Possible duplicate — review before selecting.'}</div>}
              {savedMatch && <div>
                <TransactionMatchComparison label="Incoming" incoming={{ ...transaction, currency: result.account.currency, account: result.account.name }}
                  saved={{ ...savedMatch, currency: result.account.currency, account: result.account.name }} />
                <a href={`/dashboard/finance?view=transactions&transaction=${encodeURIComponent(savedMatch.id)}`}
                  target="_blank" rel="noopener noreferrer">Review saved transaction (new tab)</a>
                <p>Leave this row unselected to use the saved expense without importing another.</p>
              </div>}
              {reversalCredit && <div>Possible reversal credit. Check the original payment before selecting as income.</div>}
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
              {!similar && !warning && !transferMatch && <div>Valid</div>}
            </> : <>{changedLines.has(line) && <p>Changed since your saved review.</p>}{previewActivity ? 'Preview only' : `Rejected: ${issues.join(' ')}`}</>}
              {source?.url ? <a href={`${source.url}#page=${page ?? 1}`} target="_blank" rel="noopener noreferrer">Open original PDF</a>
                : source?.lines ? <details><summary>Original row</summary>
                  <code>{originalRow(source.lines, line)}</code>
                </details> : source && <p>Could not read original row.</p>}
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
      <StatementRowPagination page={page} rowCount={rowCount} onChange={setPage} />
      </>}
    </section>}
  </section>;
}
