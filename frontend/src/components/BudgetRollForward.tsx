import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import api from '../services/api';
import { isLongWorkspacePeriod, rowKey, trackerRowKey, workspaceBounds, workspaceMonths,
  type Entry, type PlanLine, type WorkspacePeriod } from '../utils/budgetWorkspace';
import { formatDateRange } from '../utils/dateRange';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { workspaceApi } from './BudgetWorkspaceColumns';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';

type Selection = { date: string; currency: string; period: WorkspacePeriod };
type Scope = { tracker: 'savings' | 'investments'; categories?: never } | { tracker?: never; categories?: ReadonlySet<string> };
type Target = { key: string; label: string; category: string; amount: string; date: string; period: WorkspacePeriod } &
  ({ entryType: PlanLine['entry_type']; account?: never } | { entryType?: never; account: string });
type PlanTarget = PlanLine & { period_start: string };
const periodLabel = { weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' };
const targetKey = (row: Target) => JSON.stringify([row.period, row.date, row.key]);
const periodText = (date: string, period: WorkspacePeriod) => {
  const { from, to } = workspaceBounds(date, period);
  return formatDateRange(from, to);
};

async function loadTargets(selection: Selection, { tracker, categories }: Scope): Promise<Target[]> {
  const { period, date, currency } = selection;
  const bounds = workspaceBounds(date, period);
  const long = isLongWorkspacePeriod(period);
  if (tracker) {
    const { data } = await api.get<Entry[]>(`${workspaceApi}/entries/${tracker}`, { params: { ...bounds, currency } });
    const targetPeriod = long ? 'monthly' : period;
    return data.filter(row => row.kind === 'target' && row.period === targetPeriod && (long || row.date === bounds.from))
      .map(row => ({ key: trackerRowKey(row), label: row.account ? `${row.category} (${row.account})` : row.category,
        category: row.category, account: row.account, amount: row.amount, date: row.date, period: targetPeriod }));
  }
  const load = async (path: string, targetPeriod: WorkspacePeriod): Promise<Target[]> => {
    const { data } = await api.get<PlanTarget[]>(path, { params: selection });
    return data.flatMap(row => row.planned == null || (categories && !categories.has(rowKey(row))) ? [] : [{
      key: rowKey(row), label: `${row.category} (${row.entry_type})`, category: row.category,
      entryType: row.entry_type, amount: row.planned, date: row.period_start, period: targetPeriod,
    }]);
  };
  const [monthly, exact] = await Promise.all([
    long ? load('/budgets/review', 'monthly') : [],
    !long || !categories ? load('/budgets/planner/targets', period) : [],
  ]);
  return [...monthly, ...exact];
}

async function previewCopy(selection: Selection, scope: Scope, destination: string) {
  const [source, existing] = await Promise.all([
    loadTargets(selection, scope), loadTargets({ ...selection, date: destination }, scope),
  ]);
  const filled = new Set(existing.map(targetKey));
  const destinationMonths = workspaceMonths(destination, selection.period);
  const shiftedMonths = new Map(workspaceMonths(selection.date, selection.period).map((month, i) => [month, destinationMonths[i]]));
  const candidates = source.flatMap(row => {
    const date = isLongWorkspacePeriod(selection.period) && row.period === 'monthly' ? shiftedMonths.get(row.date) : destination;
    return date ? [{ ...row, date }] : [];
  });
  const changes = candidates.filter(row => !filled.has(targetKey(row)));
  return { changes, kept: candidates.length - changes.length };
}

async function copyTargets(rows: Target[], currency: string, tracker?: Scope['tracker']) {
  let copied = 0;
  let kept = 0;
  try {
    if (tracker) {
      for (const row of rows) {
        try {
          await api.post(`${workspaceApi}/entries/${tracker}`, {
            date: row.date, currency, category: row.category, account: row.account,
            amount: row.amount, kind: 'target', period: row.period, balance: null, paid: true,
          });
          copied += 1;
        } catch (error) {
          if (!isAxiosError(error) || error.response?.status !== 409) throw error;
          kept += 1;
        }
      }
    } else {
      const groups = new Map<string, { date: string; period: WorkspacePeriod; changes: {
        entry_type: PlanLine['entry_type']; category: string; planned: string; previous: null;
      }[] }>();
      for (const row of rows) {
        if (!row.entryType) continue;
        const key = `${row.period}:${row.date}`;
        const group = groups.get(key) ?? { date: row.date, period: row.period, changes: [] };
        group.changes.push({ entry_type: row.entryType, category: row.category, planned: row.amount, previous: null });
        groups.set(key, group);
      }
      for (const { date, period, changes } of groups.values()) {
        for (let offset = 0; offset < changes.length; offset += 200) {
          const batch = changes.slice(offset, offset + 200);
          await api.put('/budgets/planner/bulk', { changes: batch }, { params: { date, period, currency } });
          copied += batch.length;
        }
      }
    }
  } catch (error) {
    const detail = financeErrorMessage(error);
    throw new Error(copied ? `Copied ${copied} before stopping. ${detail} Preview again to copy the remaining blanks.` : detail);
  }
  return { copied, kept };
}

function RollForwardForm({ selection, scope }: { selection: Selection; scope: Scope }) {
  const client = useQueryClient();
  const { from, to } = workspaceBounds(selection.date, selection.period);
  const dayAfter = new Date(`${to}T00:00:00Z`);
  dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
  const minimum = dayAfter.toISOString().slice(0, 10);
  const year = selection.period === 'yearly';
  const week = selection.period === 'weekly';
  const inputValue = (date: string) => date.slice(0, year ? 4 : week ? 10 : 7);
  const [date, setDate] = useState(() => inputValue(minimum));
  const [result, setResult] = useState<Awaited<ReturnType<typeof previewCopy>>>();
  const [notice, setNotice] = useState('');
  const preview = useMutation({
    mutationFn: (destination: string) => previewCopy(selection, scope, destination),
    onSuccess: setResult,
  });
  const save = useMutation({
    mutationFn: (rows: Target[]) => copyTargets(rows, selection.currency, scope.tracker),
    onSuccess: ({ copied, kept }) => setNotice(`Copied ${copied} ${copied === 1 ? 'target' : 'targets'}.`
      + (kept ? ` Kept ${kept} added since the preview.` : '')),
    onSettled: async () => {
      setResult(undefined);
      await client.invalidateQueries({ queryKey: scope.tracker
        ? ['budget-workspace', 'entries', scope.tracker] : ['budget-planner'] });
    },
  });
  const pending = preview.isPending || save.isPending;
  const label = year ? 'Destination year' : week ? 'Date in destination week'
    : selection.period === 'quarterly' ? 'Month in destination quarter' : 'Destination month';
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if (pending || !date) return;
    const destination = workspaceBounds(year ? `${Number(date)}-01-01` : week ? date : `${date}-01`, selection.period).from;
    if (destination <= from) return;
    setResult(undefined);
    setNotice('');
    save.reset();
    preview.mutate(destination);
  }}>
    <p>Copy planned amounts for {formatDateRange(from, to)} ({selection.currency}) into a future {periodLabel[selection.period]}.
      Existing amounts, including zero, stay unchanged. Actuals, transactions and contributions are not copied.</p>
    <label>{label}<input type={year ? 'number' : week ? 'date' : 'month'} required value={date}
      min={inputValue(minimum)} max={inputValue('9998-12-31')} disabled={pending} onChange={event => {
        setDate(event.target.value);
        setResult(undefined);
        setNotice('');
        preview.reset();
        save.reset();
      }} /></label>
    <button className="btn-secondary" disabled={pending}>{preview.isPending ? 'Loading targets…' : 'Preview roll forward'}</button>
    {(preview.error || save.error) && <ErrorMessage message={financeErrorMessage(preview.error ?? save.error)} />}
    {notice && <p role="status">{notice}</p>}
    {result && <section aria-label="Roll forward preview">
      <p>{result.changes.length ? `${result.changes.length} ${result.changes.length === 1 ? 'target' : 'targets'} to copy.`
        : 'No blank destination targets to fill.'}{result.kept ? ` ${result.kept} existing ${result.kept === 1 ? 'target' : 'targets'} will be kept.` : ''}</p>
      {result.changes.length > 0 && <>
        <ul className="dashboard-card-list" role="list">
          {result.changes.map(row => <li key={targetKey(row)}>
            <strong className="dashboard-card-title">{row.label}</strong>
            <span>{periodText(row.date, row.period)} · {row.period}</span>
            <strong className="dashboard-card-value">{financeMoneyFromCents(selection.currency, financeCents(row.amount))}</strong>
          </li>)}
        </ul>
        <button type="button" className="btn-primary" disabled={pending}
          onClick={() => save.mutate(result.changes)}>{save.isPending ? 'Copying targets…' : 'Copy to destination'}</button>
      </>}
    </section>}
  </form>;
}

export default function BudgetRollForward({ selection, scope, disabled }: { selection: Selection; scope: Scope; disabled?: boolean }) {
  return <DetailPanel title="Roll forward planned amounts" trigger="Roll forward" disabled={disabled}>
    {() => <RollForwardForm selection={selection} scope={scope} />}
  </DetailPanel>;
}
