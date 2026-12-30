import { useEffect, useLayoutEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { budgetAmountPattern } from '../utils/budgetPlan';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import type { BudgetSelection } from './BudgetPlanner';
import BudgetRollForward from './BudgetRollForward';
import ErrorMessage from './ErrorMessage';

type Target = { entry_type: 'income' | 'expense'; category: string; planned: string };
type CurrentTarget = Omit<Target, 'planned'> & { category_key: string; planned: string | null };
type Change = Target & { previous: string | null };
const maxRows = 200;
const key = (type: Target['entry_type'], category: string) => `${type}:${category}`;

function pastedTargets(text: string): Target[] {
  if (text.length > 40000) throw new Error('Paste a smaller batch (up to 40,000 characters).');
  const targets: Target[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r\n|\n|\r/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const [type, category, planned = '', ...extra] = line.split('\t').map(cell => cell.trim());
    const entry_type = type.toLowerCase();
    if (entry_type === 'type' && category?.toLowerCase() === 'category' && planned.toLowerCase() === 'planned' && !extra.length) continue;
    if (category !== undefined && !planned && !extra.length) continue;
    if (extra.length || (entry_type !== 'income' && entry_type !== 'expense') || !category || category.length > 100
      || !budgetAmountPattern.test(planned)) {
      throw new Error(`Row ${index + 1}: use Income or Expense, a category, and a nonnegative amount with up to two decimals.`);
    }
    const id = key(entry_type, category.toLowerCase());
    if (seen.has(id)) throw new Error(`Row ${index + 1}: ${category} appears more than once for ${entry_type}.`);
    seen.add(id);
    targets.push({ entry_type, category, planned });
    if (targets.length > maxRows) throw new Error(`Preview up to ${maxRows} targets at a time.`);
  }
  return targets;
}

export default function BudgetBulkTools({ selection, current, editing, onDirty, onBusy, displayOptions }: {
  selection: BudgetSelection;
  current: CurrentTarget[];
  editing: boolean;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  displayOptions: React.ReactNode;
}) {
  const client = useQueryClient();
  const [paste, setPaste] = useState('');
  const [preview, setPreview] = useState<{ label: string; changes: Change[] } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { currency, date, period } = selection;
  const reset = () => { setPreview(null); setPaste(''); setError(''); };
  const showPreview = (targets: Target[], label: string) => {
    if (targets.length > maxRows) throw new Error(`Preview up to ${maxRows} targets at a time.`);
    const existing = new Map(current.map(row => [key(row.entry_type, row.category_key), row]));
    const changes = targets.flatMap(row => {
      const current = existing.get(key(row.entry_type, row.category.toLowerCase()));
      const previous = current?.planned ?? null;
      return previous !== null && financeCents(previous) === financeCents(row.planned)
        ? [] : [{ ...row, category: current?.category ?? row.category, previous }];
    });
    setPreview({ label, changes });
  };
  const copy = useMutation({
    mutationFn: async () => {
      const previous = new Date(`${date}T00:00:00Z`);
      previous.setUTCDate(previous.getUTCDate() - 1);
      const { data } = await api.get<(Target & { period_start: string })[]>('/budgets/planner/targets', {
        params: { ...selection, date: previous.toISOString().slice(0, 10) },
      });
      showPreview(data, data.length ? `Copy from ${data[0].period_start}` : 'No previous-period targets found');
    },
    onError: error => setError(financeErrorMessage(error)),
  });
  const save = useMutation({
    mutationFn: (changes: Change[]) => api.put('/budgets/planner/bulk', { changes }, { params: selection }),
    onSuccess: async (_, changes) => {
      await client.invalidateQueries({ queryKey: ['budget-planner'] });
      reset();
      setNotice(`Saved ${changes.length} ${changes.length === 1 ? 'target' : 'targets'}.`);
    },
    onError: async error => {
      setError(financeErrorMessage(error));
      if (isAxiosError(error) && error.response?.status === 409) {
        setPreview(null);
        await client.invalidateQueries({ queryKey: ['budget-planner'] });
      }
    },
  });
  const dirty = Boolean(paste.trim() || preview?.changes.length);
  const busy = copy.isPending || save.isPending;
  useDraftNavigationWarning(save.isPending
    ? 'A budget save is still in progress. Check the planned amounts before trying again. Leave anyway?'
    : dirty ? 'Discard this unsaved budget preview?' : null, reset);
  useLayoutEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { onBusy(busy); return () => onBusy(false); }, [busy, onBusy]);
  const amount = (value: string | null) => value === null ? 'Not planned' : financeMoneyFromCents(currency, financeCents(value));
  const prepare = () => { setPreview(null); setError(''); setNotice(''); };

  return <details className="budget-bulk-tools">
    <summary className="btn-secondary">Tools</summary>
    <div className="budget-tool-options">{displayOptions}</div>
    <h4>Copy / paste targets</h4>
    <p>Update planned amounts for the {period} budget starting {date} ({currency}). Existing targets can be replaced;
      actuals and transactions stay unchanged.</p>
    <div className="budget-tracker-actions">
      <button type="button" className="btn-secondary" disabled={editing || busy} onClick={() => {
        prepare(); copy.mutate();
      }}>Copy previous period</button>
      <BudgetRollForward selection={selection} scope={{}} disabled={editing || busy || dirty} />
    </div>
    {copy.isPending && <p role="status">Loading previous targets...</p>}
    <div className="form-group">
      <label htmlFor="budget-paste-targets">Paste spreadsheet rows</label>
      <textarea id="budget-paste-targets" rows={4} value={paste} disabled={busy}
        aria-describedby="budget-paste-help" onChange={event => { prepare(); setPaste(event.target.value); }} />
      <small id="budget-paste-help">Paste up to 200 tab-separated rows: Type (Income or Expense), Category, Planned.
        Use plain amounts such as 125.50 or 0. Blank amounts are skipped.</small>
      <div>
        <small>Example (copy these two lines):</small>
        <pre className="budget-paste-example">{'Type\tCategory\tPlanned\nExpense\tGroceries\t125.50'}</pre>
      </div>
    </div>
    <div className="plan-actions">
      <button type="button" className="btn-secondary" disabled={editing || busy || !paste.trim()} onClick={() => {
        prepare();
        try { showPreview(pastedTargets(paste), 'Spreadsheet paste'); }
        catch (error) { setError(financeErrorMessage(error)); }
      }}>Preview paste</button>
      {dirty && <button type="button" className="btn-secondary" disabled={busy} onClick={reset}>Cancel bulk edits</button>}
    </div>
    {error && <ErrorMessage message={error} />}
    {notice && <p role="status">{notice}</p>}
    {preview && <section aria-label="Budget changes preview">
      <h4>{preview.label}</h4>
      {preview.changes.length ? <>
        <p>Review {preview.changes.length} {preview.changes.length === 1 ? 'target' : 'targets'} before saving.</p>
        <ul className="dashboard-card-list" role="list">
          {preview.changes.map(row => <li key={key(row.entry_type, row.category.toLowerCase())}>
            <strong>{row.category} ({row.entry_type})</strong>
            <span>{row.previous === null ? 'New target' : 'Replace target'}: {amount(row.previous)} → {amount(row.planned)}</span>
          </li>)}
        </ul>
        <button type="button" className="btn-primary" disabled={editing || busy} onClick={() => {
          setError(''); save.mutate(preview.changes);
        }}>{save.isPending ? 'Saving targets...' : 'Save previewed targets'}</button>
      </> : <p>No planned amounts would change.</p>}
    </section>}
  </details>;
}
