import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useBudgetCategoryNames } from '../hooks/useBudgetCategoryNames';
import { AddFinanceCategory, FinanceCategoryOptions } from './FinanceCategoryCatalog';
import { financeCents, financeDecimalFromCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { categoryKey, isLongWorkspacePeriod, needsCategories, rowKey, wantsCategories, workspaceMonths,
  type PlanLine, type SavedBudgetView } from '../utils/budgetWorkspace';
import BudgetMonthTargets, { monthTargetSummary } from './BudgetMonthTargets';
import BudgetRollForward from './BudgetRollForward';
import { columnCells, columnHeads, workspaceApi, type WorkspaceColumn } from './BudgetWorkspaceColumns';
import { BudgetTransactionForm, type WorkspaceSelection } from './BudgetWorkspaceTracking';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import ConfirmButton from './ConfirmButton';
import { BudgetHiddenRows, BudgetRowActions, useBudgetHiddenRows } from './BudgetRowActions';

const centsPattern = '(?:0|[1-9][0-9]{0,9})(?:\\.[0-9]{1,2})?';
type CategoryLine = PlanLine & { period_start?: string; actualCents?: bigint; monthPlans?: Record<string, string>; legacyPlanned?: string | null };
const fromKey = (key: string, names: ReturnType<typeof useBudgetCategoryNames>): PlanLine => {
  const [type, ...parts] = key.split(':');
  const category_key = parts.join(':');
  const entry_type = type === 'income' ? 'income' : 'expense';
  return { entry_type, category: names.label(entry_type, category_key), category_key };
};
const presetRows = (names: ReturnType<typeof useBudgetCategoryNames>): PlanLine[] =>
  (['income', 'expense'] as const).flatMap(entry_type => names.presets(entry_type).map(category =>
  ({ entry_type, category, category_key: categoryKey(category) })));

function useCategoryLines(selection: WorkspaceSelection, withGroups = false) {
  const actual = useQuery({
    queryKey: ['budget-planner', 'workspace-activity', selection],
    queryFn: async ({ signal }) => (await api.get<(PlanLine & { period_start?: string })[]>('/budgets/planner', { params: selection, signal })).data,
  });
  const targets = useQuery({
    queryKey: ['budget-planner', 'workspace-targets', selection],
    queryFn: async ({ signal }) => (await api.get<PlanLine[]>('/budgets/planner/targets', { params: selection, signal })).data,
  });
  const groups = useQuery({
    queryKey: ['budget-category-groups'],
    enabled: withGroups,
    queryFn: async ({ signal }) => (await api.get<{ category_key: string; category: string; spending_group: NonNullable<PlanLine['spending_group']> }[]>(
      '/budgets/report/classification', { signal })).data,
  });
  const classifications = new Map((Array.isArray(groups.data) ? groups.data : []).map(row => [row.category_key, row.spending_group]));
  const long = isLongWorkspacePeriod(selection.period);
  const rows = new Map<string, CategoryLine>();
  for (const row of Array.isArray(actual.data) ? actual.data : []) {
    const key = rowKey(row);
    const previous = rows.get(key);
    const amount = row.actual == null ? previous?.actualCents : (previous?.actualCents ?? 0n) + financeCents(row.actual);
    const monthPlans = long && row.planned != null && row.period_start
      ? { ...previous?.monthPlans, [row.period_start]: row.planned } : previous?.monthPlans;
    rows.set(key, { ...row, planned: null, actualCents: amount, monthPlans });
  }
  if (long) for (const row of rows.values()) {
    const plans = Object.values(row.monthPlans ?? {});
    if (plans.length) row.planned = financeDecimalFromCents(plans.reduce((sum, value) => sum + financeCents(value), 0n));
  }
  for (const row of Array.isArray(targets.data) ? targets.data : []) {
    const key = rowKey(row);
    const previous = rows.get(key);
    rows.set(key, long
      ? { ...row, ...previous, planned: previous?.planned ?? null, legacyPlanned: row.planned, spending_group: row.spending_group ?? previous?.spending_group }
      : { ...previous, ...row, spending_group: row.spending_group ?? previous?.spending_group });
  }
  for (const row of withGroups && Array.isArray(groups.data) ? groups.data : []) {
    const line = { ...row, entry_type: 'expense' as const };
    const key = rowKey(line);
    if (!rows.has(key)) rows.set(key, line);
  }
  return { rows, activity: actual.data, classifications, loading: actual.isLoading || targets.isLoading || withGroups && groups.isLoading,
    error: actual.error ?? targets.error ?? (withGroups && groups.error),
    retry: () => { void actual.refetch(); void targets.refetch(); if (withGroups) void groups.refetch(); } };
}

export function SavedBudgetViewForm({ selection, existing, onSave, onDelete }: {
  selection: WorkspaceSelection; existing?: SavedBudgetView; onSave: (view: SavedBudgetView) => void; onDelete?: () => void;
}) {
  const client = useQueryClient();
  const names = useBudgetCategoryNames();
  const { rows, loading, error, retry } = useCategoryLines({ ...selection, period: 'yearly' });
  const [name, setName] = useState(existing?.name ?? '');
  const [chosen, setChosen] = useState(existing?.categories ?? []);
  const [filter, setFilter] = useState('');
  const [extraType, setExtraType] = useState<'income' | 'expense'>('expense');
  const choices = new Map<string, PlanLine>([...presetRows(names), ...rows.values()].map(row => [rowKey(row), row]));
  for (const key of chosen) if (!choices.has(key)) choices.set(key, fromKey(key, names));
  const mutation = useMutation({
    mutationFn: async (action: 'save' | 'delete') => {
      const path = `${workspaceApi}/views`;
      if (action === 'delete') {
        await api.delete(`${path}/${existing!.id}`);
        return null;
      }
      const payload = { name, categories: chosen };
      return (existing ? await api.put<SavedBudgetView>(`${path}/${existing.id}`, payload) : await api.post<SavedBudgetView>(path, payload)).data;
    },
    onSuccess: async result => {
      await client.invalidateQueries({ queryKey: ['budget-workspace', 'views'] });
      if (result) onSave(result);
      else onDelete?.();
    },
  });
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if (name.trim() && chosen.length) mutation.mutate('save');
  }}>
    <label>Tab name<input required maxLength={60} value={name} onChange={event => setName(event.target.value)} /></label>
    <p>This tab shows existing Budget records. Deleting it does not delete plans or transactions.</p>
    <label>Find categories<input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
    {loading && <p role="status">Loading Budget categories…</p>}
    {error && <ErrorMessage message={financeErrorMessage(error)} onRetry={retry} />}
    <fieldset className="budget-category-options">
      <legend>Show categories ({chosen.length} selected)</legend>
      {[...choices].filter(([key]) => key.includes(categoryKey(filter))).map(([key, row]) =>
        <label key={key} className="budget-tracker-check"><input type="checkbox" checked={chosen.includes(key)}
          disabled={chosen.length >= 50 && !chosen.includes(key)} onChange={event => setChosen(current =>
            event.target.checked ? [...current, key] : current.filter(item => item !== key))} />
          {row.category} ({row.entry_type})</label>)}
    </fieldset>
    <div className="budget-tracker-actions">
      <label>Type<select value={extraType} onChange={event => setExtraType(event.target.value === 'income' ? 'income' : 'expense')}>
        <option value="expense">Expense</option><option value="income">Income</option>
      </select></label>
      <AddFinanceCategory kind={extraType} onAdded={label => {
        const key = `${extraType}:${categoryKey(label)}`;
        setChosen(current => current.length < 50 && !current.includes(key) ? [...current, key] : current);
      }} />
    </div>
    <div className="budget-tracker-actions">
      <button className="btn-primary" disabled={!chosen.length || mutation.isPending}>Save tab</button>
      {existing && <ConfirmButton className="btn-secondary" confirmationTitle={`Delete ${existing.name}?`}
        consequence="Only the saved view and its extra columns will be removed." confirmLabel="Delete tab"
        disabled={mutation.isPending} onConfirm={() => mutation.mutate('delete')}>Delete tab</ConfirmButton>}
    </div>
    {mutation.error && <ErrorMessage message={financeErrorMessage(mutation.error)} />}
  </form>;
}

function PlanForm({ selection, group, choices, initial, knownRows, classifications, classifyOnly = false, close }: {
  selection: WorkspaceSelection; group?: 'needs' | 'wants'; choices?: PlanLine[]; initial?: PlanLine; classifyOnly?: boolean;
  knownRows: Map<string, PlanLine>; classifications: Map<string, NonNullable<PlanLine['spending_group']>>; close: () => void;
}) {
  const client = useQueryClient();
  const names = useBudgetCategoryNames();
  const [key, setKey] = useState(initial ? rowKey(initial) : choices?.[0] ? rowKey(choices[0]) : '');
  const [label, setLabel] = useState(initial?.category ?? '');
  const [amount, setAmount] = useState(initial?.planned ?? '');
  const update = useMutation({
    mutationFn: async (planned: string | null | undefined) => {
      const row = initial ?? choices?.find(choice => rowKey(choice) === key) ?? knownRows.get(`expense:${categoryKey(label)}`)
        ?? { entry_type: 'expense', category: label.trim(), category_key: categoryKey(label) };
      const currentGroup = classifications.get(row.category_key) ?? row.spending_group;
      const spending_group = planned !== null && group && !currentGroup
        && !(group === 'needs' ? needsCategories : wantsCategories)
          .some(category => categoryKey(names.current('expense', category)) === row.category_key)
        ? group : undefined;
      if (group && currentGroup && currentGroup !== group && !(group === 'needs' && currentGroup === 'debt'))
        throw new Error('This category already belongs to a different spending group.');
      if (planned === undefined) {
        if (spending_group) await api.put('/budgets/report/classification', { category: row.category, spending_group });
        return;
      }
      await api.put('/budgets/planner', { category: row.category, entry_type: row.entry_type, planned,
        spending_group, create_only: !initial }, { params: selection });
    },
    onSuccess: async () => {
      await Promise.all(['budget-planner', 'budget-activity', 'budget-category-groups'].map(key => client.invalidateQueries({ queryKey: [key] })));
      close();
    },
  });
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if (!(initial || choices ? key : label.trim())) return;
    if (!amount && group && !initial) update.mutate(undefined);
    else if (new RegExp(`^${centsPattern}$`).test(amount)) update.mutate(amount);
  }}>
    {initial ? <p>{initial.category}</p> : choices ? <label>Category<select value={key} onChange={event => setKey(event.target.value)}>
      {choices.map(row => <option key={rowKey(row)} value={rowKey(row)}>{row.category} ({row.entry_type})</option>)}
    </select></label> : <>
      <label>Category<select required value={label} onChange={event => setLabel(event.target.value)}>
        <FinanceCategoryOptions labels={[...new Set([...names.catalogLabels('expense'),
          ...[...knownRows.values()].filter(row => row.entry_type === 'expense').map(row => row.category)])]} />
      </select></label>
      <AddFinanceCategory kind="expense" onAdded={setLabel} trigger="Create shared category" />
    </>}
    {classifyOnly ? <p>Add the row here, then use Edit months to plan each month. {selection.period === 'yearly' ? 'Yearly' : 'Quarterly'} totals add up monthly targets.</p>
      : <label>Planned amount ({selection.currency}){group && !initial ? ' (optional)' : ''}<input value={amount} required={!group || !!initial} inputMode="decimal" pattern={centsPattern}
      onChange={event => setAmount(event.target.value)} /></label>}
    <button className="btn-primary" disabled={update.isPending}>{group && !initial && !amount ? 'Save category' : 'Save target'}</button>
    {initial?.planned != null && <ConfirmButton className="btn-secondary" confirmationTitle={`Remove target for ${initial.category}?`}
      consequence="Actual amounts and transaction history are unchanged." confirmLabel="Remove target"
      disabled={update.isPending} onConfirm={() => update.mutate(null)}>Remove target</ConfirmButton>}
    {update.error && <ErrorMessage message={financeErrorMessage(update.error)} />}
  </form>;
}

function CategoryMonthsForm({ selection, initial, choices, close }: {
  selection: WorkspaceSelection; initial?: CategoryLine; choices?: CategoryLine[]; close: () => void;
}) {
  const client = useQueryClient();
  const [key, setKey] = useState(initial ? rowKey(initial) : choices?.[0] ? rowKey(choices[0]) : '');
  const row = initial ?? choices?.find(choice => rowKey(choice) === key);
  if (!row) return <p>No categories are available.</p>;
  return <BudgetMonthTargets key={key} months={workspaceMonths(selection.date, selection.period)} initial={row.monthPlans ?? {}}
    currency={selection.currency} close={close}
    save={(month, planned) => api.put('/budgets/planner', { category: row.category, entry_type: row.entry_type, planned },
      { params: { period: 'monthly', date: month, currency: selection.currency } })}
    onSaved={() => Promise.all(['budget-planner', 'budget-activity'].map(item => client.invalidateQueries({ queryKey: [item] })))}>
    {initial ? <p>{initial.category}</p> : <label>Category<select value={key} onChange={event => setKey(event.target.value)}>
      {choices!.map(choice => <option key={rowKey(choice)} value={rowKey(choice)}>{choice.category} ({choice.entry_type})</option>)}
    </select></label>}
  </BudgetMonthTargets>;
}

function LegacyTarget({ selection, row, money }: { selection: WorkspaceSelection; row: CategoryLine; money: (amount: bigint) => string }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.put('/budgets/planner', { category: row.category, entry_type: row.entry_type, planned: null }, { params: selection }),
    onSuccess: () => Promise.all(['budget-planner', 'budget-activity'].map(item => client.invalidateQueries({ queryKey: [item] }))),
  });
  return <span className="budget-legacy-target">Older {selection.period} target {money(financeCents(row.legacyPlanned!))} · not added
    <ConfirmButton className="btn-secondary" confirmationTitle={`Remove older ${selection.period} target for ${row.category}?`}
      consequence="Monthly targets, actual amounts, and transaction history are unchanged." confirmLabel="Remove older target"
      disabled={remove.isPending} aria-label={`Remove older ${selection.period} target for ${row.category}`}
      onConfirm={() => remove.mutate()}>Remove</ConfirmButton>
    {remove.error && <ErrorMessage message={financeErrorMessage(remove.error)} />}
  </span>;
}

export function BudgetCategoryView({ selection, group, saved, columns, incomeToday }: {
  selection: WorkspaceSelection; group?: 'needs' | 'wants'; saved?: SavedBudgetView; columns: WorkspaceColumn[]; incomeToday?: string;
}) {
  const { rows, activity, classifications, loading, error, retry } = useCategoryLines(selection, Boolean(group));
  const names = useBudgetCategoryNames();
  const scope = saved?.id ?? group ?? (incomeToday ? 'income' : undefined);
  const hidden = useBudgetHiddenRows(scope);
  const presets = presetRows(names);
  const title = saved?.name ?? (incomeToday ? 'Income' : group === 'needs' ? 'Needs' : group === 'wants' ? 'Wants' : 'Overview category details');
  const groupPreset = (group === 'needs' ? needsCategories : wantsCategories).map(category => names.current('expense', category));
  const groupKeys = new Set(groupPreset.map(categoryKey));
  const available: PlanLine[] = saved ? saved.categories.map(key => rows.get(key) ?? presets.find(row => rowKey(row) === key) ?? fromKey(key, names))
    : group ? [...new Map<string, PlanLine>([
      ...groupPreset.map(category => ({ category, category_key: categoryKey(category), entry_type: 'expense' as const })),
      ...rows.values(),
    ].map(row => [rowKey(row), row])).values()].filter(row => {
      const explicit = classifications.get(row.category_key) ?? row.spending_group;
      return row.entry_type === 'expense' && (explicit ? explicit === group || (group === 'needs' && explicit === 'debt')
        : groupKeys.has(row.category_key));
    })
    : incomeToday ? [...new Map([...presets, ...rows.values()].filter(row => row.entry_type === 'income')
      .map(row => [rowKey(row), row])).values()] : [...rows.values()];
  const filtered = available.filter(row => !hidden.keys.has(rowKey(row)));
  const long = isLongWorkspacePeriod(selection.period);
  const monthCount = workspaceMonths(selection.date, selection.period).length;
  const targetChoices = saved || incomeToday ? filtered.filter(row => row.planned == null) : undefined;
  const canEdit = group || saved || incomeToday;
  const incomeRecords = incomeToday && Array.isArray(activity) ? activity.filter(row => row.entry_type === 'income' && !hidden.keys.has(rowKey(row)))
    .flatMap(row => (row.records ?? []).map(record => ({ ...record, category: row.category })))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)) : [];
  const money = (amount: bigint) => financeMoneyFromCents(selection.currency, amount);
  return <section className="budget-tracker" aria-label={`${title} categories`}>
    <div className="budget-workspace-heading"><h2>{title}</h2>
      <div className="budget-tracker-actions">
        {scope && <BudgetHiddenRows scope={scope} rows={hidden.rows} />}
        {canEdit && !loading && !error && !hidden.error && <BudgetRollForward selection={selection}
          scope={{ categories: new Set(filtered.map(rowKey)) }} />}
        {(group || (!loading && !error && !!targetChoices?.length)) && <DetailPanel title={incomeToday ? 'Add income target' : `Add ${title} row`}
          trigger={incomeToday ? '+ Add target' : '+ Add row'} triggerClassName="btn-primary">
          {close => long && !group ? <CategoryMonthsForm close={close} selection={selection} choices={targetChoices} />
            : <PlanForm close={close} selection={selection} group={group} knownRows={rows} classifications={classifications}
              choices={targetChoices} classifyOnly={long} />}
        </DetailPanel>}
        {incomeToday && !loading && !error && <DetailPanel title="Record income" trigger="+ Record income" triggerClassName="btn-primary">
          {close => <BudgetTransactionForm close={close} selection={selection} today={incomeToday}
            capture={{ type: 'income', categories: names.catalogLabels('income') }} />}
        </DetailPanel>}
      </div>
    </div>
    <p className="budget-tracker-note">{saved ? 'This is a saved view of the same Budget data. Targets and actuals are not duplicated.'
      : incomeToday ? long ? `${selection.period === 'yearly' ? 'Yearly' : 'Quarterly'} planned amounts add up your monthly targets. Edit months to change them; recorded income updates Overview automatically.`
        : 'Targets apply only to the selected period. Monthly targets and recorded income update Overview automatically.'
      : group ? long ? `Targets come from your monthly Budget plans and add up for the ${selection.period === 'yearly' ? 'year' : 'quarter'}.`
        : 'Targets and actuals come from your existing Budget planner.' : 'Text fields are attached to the categories in your existing Budget.'}</p>
    {loading && <LoadingSpinner message="Loading Budget categories…" />}
    {error && <ErrorMessage message={financeErrorMessage(error)} onRetry={retry} />}
    {hidden.error && <ErrorMessage message={financeErrorMessage(hidden.error)} />}
    {!loading && !error && (!filtered.length ? <p>No categories in this period and currency.</p> :
      <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${title} budget table`}>
        <table className="budget-tracker-table">
          <thead><tr><th scope="col">{incomeToday ? 'Income category' : 'Category'}</th><th scope="col">Planned</th><th scope="col">Actual</th>
            {columnHeads(columns)}{canEdit && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{filtered.map(row => {
            const key = rowKey(row);
            const line = rows.get(key);
            const actual = line?.actualCents;
            const planned = line ? Object.keys(line.monthPlans ?? {}).length : 0;
            return <tr key={key}><th scope="row">{row.category}{saved && <small> · {row.entry_type}</small>}</th>
              <td>{row.planned == null ? '—' : money(financeCents(row.planned))}
                {long && (planned > 0 || line?.legacyPlanned != null) && <small className="budget-month-source">{monthTargetSummary(planned, monthCount)}</small>}
                {long && line?.legacyPlanned != null && <LegacyTarget selection={selection} row={line} money={money} />}</td>
              <td>{actual === undefined ? '—' : money(actual)}</td>{columnCells(columns, key, row.category)}
              {canEdit && <td><div className="budget-row-buttons">
                {long ? <DetailPanel title={`Monthly targets for ${row.category}`} trigger="Edit months"
                  triggerLabel={`Edit monthly targets for ${row.category}`}>
                  {close => <CategoryMonthsForm close={close} selection={selection} initial={line ?? row} />}
                </DetailPanel> : <DetailPanel title={`Target for ${row.category}`} trigger="Edit target" triggerLabel={`Edit target for ${row.category}`}>
                  {close => <PlanForm close={close} selection={selection} group={group} initial={row} knownRows={rows} classifications={classifications} />}
                </DetailPanel>}
                {scope && <BudgetRowActions scope={scope} originalKey={names.original(row.entry_type, row.category_key)}
                  row={{ kind: row.entry_type, category: row.category, row_key: key, label: row.category }} />}
              </div></td>}
            </tr>;
          })}</tbody>
        </table>
      </div>)}
    {incomeToday && !loading && !error && <details>
      <summary>Recorded income ({incomeRecords.length})</summary>
      <p className="budget-tracker-note">Open a transaction to edit it. Legacy manual actuals can appear in the totals without a matching transaction.</p>
      {incomeRecords.length > 0 && <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label="Recorded income transactions">
        <table className="budget-tracker-table">
          <thead><tr><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Amount</th>
            <th scope="col">Description</th><th scope="col">Record</th></tr></thead>
          <tbody>{incomeRecords.map(record => <tr key={record.id}>
            <td><time dateTime={record.date}>{record.date}</time></td><th scope="row">{record.category}</th>
            <td>{money(financeCents(record.amount))}</td><td>{record.description || '—'}</td>
            <td><Link to={`?view=transactions&transaction=${encodeURIComponent(record.id)}`}>Open transaction</Link></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details>}
  </section>;
}
