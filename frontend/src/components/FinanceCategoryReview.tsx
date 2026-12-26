import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { financeErrorMessage, financeMoney } from '../utils/finance';
import api from '../services/api';
import { useFinanceCategories } from '../hooks/useFinanceCategories';
import { readLocalWorkspace, writeLocalWorkspace } from '../hooks/useWorkspacePreferences';
import type { FinanceCategoryKind } from '../data/budgetCategories';
import ErrorMessage from './ErrorMessage';
import { FinanceCategoryOptions } from './FinanceCategoryCatalog';
import { StatementRowPagination as Pagination, statementRowPageSize as pageSize } from './StatementImportReport';

export type FinanceCategorySuggestion = {
  category: string;
  title: string;
  reason: 'same_title' | 'title_variant' | 'reference_changed' | 'opposite_direction';
};
export type FinanceCategoryMatch = { suggestion: FinanceCategorySuggestion } | { reason: 'no_match' | 'conflicting_history' };
const matchLabels: Record<FinanceCategorySuggestion['reason'], string> = {
  same_title: 'Same title',
  title_variant: 'Similar title',
  reference_changed: 'Reference changed',
  opposite_direction: 'Same transfer account, opposite direction',
};
export function CategoryMatchDetails({ match }: { match: FinanceCategoryMatch }) {
  if (!('suggestion' in match)) return match.reason === 'conflicting_history'
    ? <p className="finance-muted">Similar titles have different categories in your history.</p>
    : <p className="finance-muted">No reliable match in your categorized history.</p>;
  return <details>
    <summary>Why this matched</summary>
    <p className="finance-muted">{matchLabels[match.suggestion.reason]}: {match.suggestion.title}</p>
  </details>;
}

type ReviewRow = {
  id: string;
  description: string | null;
  transaction_date: string;
  type: 'income' | 'expense' | 'transfer';
  kind: FinanceCategoryKind | 'transfer';
  currency: string;
  amount: string;
  account_name: string | null;
} & FinanceCategoryMatch;
type Choice = { id: string; category: string };
type Applied = Choice & { previous_category: string; version: string };
const path = '/transactions/category-review';
const batchSize = 100;

export default function FinanceCategoryReview({ owner, onClose, onChange }: {
  owner: string; onClose: () => void; onChange: () => void;
}) {
  const review = useQuery({
    queryKey: ['transaction-category-review', owner],
    queryFn: async () => (await api.get<ReviewRow[]>(path)).data,
    gcTime: 0, refetchOnReconnect: false, refetchOnWindowFocus: false,
  });
  const { labels } = useFinanceCategories();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [applied, setApplied] = useState<Applied[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const layoutKey = `lifeos-transaction-category-review-layout:${owner}`;
  const [grid, setGrid] = useState(() => readLocalWorkspace<string>(layoutKey, 'list') === 'grid');
  const [readyPage, setReadyPage] = useState(0);
  const [othersPage, setOthersPage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const readyHeading = useRef<HTMLHeadingElement>(null);
  const unmatchedHeading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const rows = review.data ?? [];
  const reviewed = rows.filter(row => !hidden.has(row.id)).map(row => ({
    row, category: choices[row.id] ?? ('suggestion' in row ? row.suggestion.category : ''),
  }));
  const ready = reviewed.filter(item => item.category);
  const unmatched = reviewed.filter(item => !item.category);
  const selected = ready.filter(({ row }) => selection[row.id] ?? true);
  const locked = busy || review.isFetching || review.isError;

  const apply = async () => {
    const requested = selected.map(({ row, category }) => ({ id: row.id, category }));
    const changed: Applied[] = [];
    const processed: string[] = [];
    setBusy(true);
    setError('');
    try {
      for (let index = 0; index < requested.length; index += batchSize) {
        const batch = requested.slice(index, index + batchSize);
        changed.push(...(await api.post<Applied[]>(`${path}/apply`, { rows: batch })).data);
        processed.push(...batch.map(row => row.id));
      }
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally {
      if (changed.length) {
        setApplied(changed);
        onChange();
      }
      setHidden(previous => new Set([...previous, ...processed]));
      const skipped = processed.length - changed.length;
      setNotice(`${changed.length} ${changed.length === 1 ? 'transaction' : 'transactions'} categorized.${skipped ? ` ${skipped} no longer uncategorized or available; not changed.` : ''}`);
      setBusy(false);
      status.current?.focus();
    }
  };

  const undo = async () => {
    const restored = new Set<string>();
    let processed = 0;
    setBusy(true);
    setError('');
    try {
      for (let index = 0; index < applied.length; index += batchSize) {
        const batch = applied.slice(index, index + batchSize);
        for (const { id } of (await api.post<{ id: string }[]>(`${path}/undo`, { rows: batch })).data) restored.add(id);
        processed += batch.length;
      }
    } catch (requestError) {
      setError(financeErrorMessage(requestError));
    } finally {
      if (restored.size) {
        setHidden(previous => new Set([...previous].filter(id => !restored.has(id))));
        onChange();
      }
      setApplied(applied.slice(processed));
      const skipped = processed - restored.size;
      setNotice(`${restored.size} ${restored.size === 1 ? 'transaction returned' : 'transactions returned'} to uncategorized.${skipped ? ` ${skipped} changed after applying and were not undone.` : ''}`);
      setBusy(false);
      status.current?.focus();
    }
  };

  const renderRows = (entries: typeof reviewed, page: number, changePage: (page: number) => void) => {
    const activePage = Math.min(page, Math.max(0, Math.ceil(entries.length / pageSize) - 1));
    const start = activePage * pageSize;
    return entries.length > 0 && <>
      {entries.length > pageSize && <p className="finance-muted">Showing {start + 1}–{Math.min(start + pageSize, entries.length)} of {entries.length}</p>}
      <ul className="dashboard-card-list transaction-category-rows" data-grid={grid} role="list">
        {entries.slice(start, start + pageSize).map(({ row, category }) => {
          const name = row.description || 'Untitled transaction';
          const context = `${name}, ${row.transaction_date}, ${financeMoney(row.currency, row.amount)}`;
          const options = row.kind === 'transfer' ? ['Transfer'] : labels(row.kind);
          return <li key={row.id} className="finance-panel">
            <div className="finance-panel-heading">
              <h4>{name}</h4>
              <strong>{row.type === 'income' ? '+' : row.type === 'expense' ? '−' : ''}{financeMoney(row.currency, row.amount)} {row.currency}</strong>
            </div>
            <p className="finance-muted"><time dateTime={row.transaction_date}>{row.transaction_date}</time> · {row.account_name || 'No linked account'}</p>
            <div className="finance-actions">
              {category && <label className="transaction-category-checkbox"><input type="checkbox" checked={selection[row.id] ?? true}
                aria-label={`Select ${context}`} disabled={locked}
                onChange={event => setSelection(previous => ({ ...previous, [row.id]: event.target.checked }))} /> Select</label>}
              <select aria-label={`Category for ${context}`} value={category} disabled={locked}
                onChange={event => {
                  const value = event.target.value;
                  setChoices(previous => ({ ...previous, [row.id]: value }));
                  if (!category && value) {
                    setSelection(previous => ({ ...previous, [row.id]: true }));
                    setReadyPage(0);
                    readyHeading.current?.focus();
                  } else if (!value && category) {
                    setOthersPage(0);
                    unmatchedHeading.current?.focus();
                  }
                }}>
                <FinanceCategoryOptions labels={options} value={category} placeholder="Keep uncategorized" />
              </select>
            </div>
            <CategoryMatchDetails match={row} />
          </li>;
        })}
      </ul>
      <Pagination page={activePage} rowCount={entries.length} onChange={changePage} />
    </>;
  };

  return <section className="finance-panel transaction-category-review" aria-labelledby="category-review-title">
    <div className="finance-panel-heading">
      <h2 id="category-review-title" ref={heading} tabIndex={-1}>Review uncategorized transactions</h2>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Back to transactions</button>
    </div>
    <p>Checks every uncategorized transaction across all accounts and dates, regardless of ledger filters.</p>
    {review.isPending ? <p role="status">Checking categorized history…</p> : review.isError
      ? <ErrorMessage message={financeErrorMessage(review.error)} onRetry={() => void review.refetch()} />
      : <>
        <p><strong>{ready.length} ready to categorize · {unmatched.length} without a category choice</strong></p>
        <p className="finance-muted">{rows.length} checked. Only the category changes, not the amount, account, or transaction type.</p>
        <div className="finance-actions">
          <button type="button" className="btn-primary" disabled={locked || !selected.length} onClick={() => void apply()}>
            Apply to {selected.length} {selected.length === 1 ? 'transaction' : 'transactions'}
          </button>
          <button type="button" className="btn-secondary" disabled={locked || !applied.length} onClick={() => void undo()}>Undo last apply</button>
        </div>
        <p role="status" tabIndex={-1} ref={status}>{busy ? 'Updating categories…' : notice}</p>
        {error && <ErrorMessage message={error} />}
        <section aria-labelledby="categories-ready-title">
          <div className="finance-panel-heading">
            <h3 id="categories-ready-title" ref={readyHeading} tabIndex={-1}>Ready to categorize</h3>
            <div className="finance-receipt-groups" role="group" aria-label="Category review layout">
              {['List', 'Grid'].map(mode => <button key={mode} type="button" aria-pressed={grid === (mode === 'Grid')}
                onClick={() => {
                  setGrid(mode === 'Grid');
                  writeLocalWorkspace(layoutKey, mode.toLowerCase());
                }}>{mode}</button>)}
            </div>
          </div>
          <div className="finance-actions">
            <button type="button" className="btn-secondary" disabled={locked || selected.length === ready.length}
              onClick={() => setSelection(previous => ({ ...previous, ...Object.fromEntries(ready.map(({ row }) => [row.id, true])) }))}>Select all ready</button>
            <button type="button" className="btn-secondary" disabled={locked || !selected.length}
              onClick={() => setSelection(previous => ({ ...previous, ...Object.fromEntries(ready.map(({ row }) => [row.id, false])) }))}>Clear selection</button>
            <span role="status">{selected.length} of {ready.length} ready selected</span>
          </div>
          {ready.length ? renderRows(ready, readyPage, setReadyPage) : <p>No categories ready to apply.</p>}
        </section>
        <section aria-labelledby="categories-remaining-title">
          <h3 id="categories-remaining-title" ref={unmatchedHeading} tabIndex={-1}>Stays uncategorized</h3>
          {unmatched.length ? renderRows(unmatched, othersPage, setOthersPage) : <p>No transactions without a category choice.</p>}
        </section>
        {applied.length > 0 && <details>
          <summary>Moved to categories in the last apply</summary>
          <ul>{[...new Set(applied.map(row => row.category))].map(category =>
            <li key={category}>{category} · {applied.filter(row => row.category === category).length}</li>)}</ul>
        </details>}
      </>}
  </section>;
}
