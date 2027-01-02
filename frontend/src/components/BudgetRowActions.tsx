import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { categoryKey, needsCategories, wantsCategories } from '../utils/budgetWorkspace';
import { budgetCategories, budgetTrackerCategories } from '../data/budgetCategories';
import { financeErrorMessage, refreshFinance } from '../utils/finance';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import { workspaceApi } from './BudgetWorkspaceColumns';

type HiddenRow = { row_key: string; label: string };
export type RowTarget = { form: (close: () => void) => ReactNode; remove: () => void; removing: boolean };
/** Extra menu items that replace the menu with their own content, e.g. Payment history. */
export type RowPanel = { label: string; render: (close: () => void) => ReactNode };
type Row = HiddenRow & ({ kind: 'income' | 'expense'; category: string }
  | { kind: 'savings' | 'investments' | 'debt'; category: string; account: string });

export function useBudgetHiddenRows(scope?: string) {
  const query = useQuery({
    queryKey: ['budget-workspace', 'hidden-rows', scope], enabled: Boolean(scope),
    queryFn: async ({ signal }) => (await api.get<HiddenRow[]>(`${workspaceApi}/hidden-rows/${scope}`, { signal })).data,
  });
  const rows = Array.isArray(query.data) ? query.data : [];
  return { rows, keys: new Set(rows.map(row => row.row_key)), error: query.error };
}

function useSetHidden(scope: string, close?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ row, hidden }: { row: HiddenRow; hidden: boolean }) =>
      api.put(`${workspaceApi}/hidden-rows/${scope}`, { row_key: row.row_key, label: row.label, hidden }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['budget-workspace', 'hidden-rows', scope] });
      close?.();
    },
  });
}

export function HiddenRowsList({ scope, rows }: { scope: string; rows: HiddenRow[] }) {
  const show = useSetHidden(scope);
  return <>
    <p>Hidden rows still count in totals. Restore a row to show it in this tab again.</p>
    <ul className="budget-hidden-rows">{rows.map(row => <li key={row.row_key}>
      <span>{row.label}</span>
      <button type="button" className="btn-secondary" disabled={show.isPending}
        aria-label={`Restore ${row.label}`} onClick={() => show.mutate({ row, hidden: false })}>Restore</button>
    </li>)}</ul>
    {show.error && <ErrorMessage message={financeErrorMessage(show.error)} />}
  </>;
}

export function BudgetHiddenRows({ scope, rows }: { scope: string; rows: HiddenRow[] }) {
  return rows.length > 0 && <DetailPanel title="Hidden Budget rows" trigger={`Hidden rows (${rows.length})`}>
    {() => <HiddenRowsList scope={scope} rows={rows} />}
  </DetailPanel>;
}

/** A ⋯ menu whose items open their content in place, with Back to return to the menu. */
export function MenuPanels({ name, panels }: { name: string; panels: RowPanel[] }) {
  return <CardActions name={name}>{close => <PanelList panels={panels} close={close} />}</CardActions>;
}

function PanelList({ panels, close }: { panels: RowPanel[]; close: () => void }) {
  const [open, setOpen] = useState<number>();
  const panel = open === undefined ? undefined : panels[open];
  if (panel) return <>
    {panel.render(close)}
    <button type="button" className="btn-secondary" onClick={() => setOpen(undefined)}>Back</button>
  </>;
  return <>{panels.map((item, index) => <button key={item.label} type="button" className="btn-secondary"
    onClick={() => setOpen(index)}>{item.label}</button>)}</>;
}

function Actions({ scope, row, reserved, target, panels = [], close }: {
  scope: string; row: Row; reserved: string[]; target?: RowTarget; panels?: RowPanel[]; close: () => void;
}) {
  const client = useQueryClient();
  const [editing, setEditing] = useState<'name' | 'account' | 'target' | number>();
  const [name, setName] = useState(row.category);
  const originalAccount = 'account' in row ? row.account : '';
  const [account, setAccount] = useState(originalAccount);
  const editingAccount = editing === 'account';
  const changed = editingAccount ? account.trim() !== originalAccount : Boolean(name.trim() && name.trim() !== row.category);
  const hide = useSetHidden(scope, close);
  const shared = row.kind === 'income' || row.kind === 'expense';
  const rename = useMutation({
    mutationFn: () => {
      if (!editingAccount && categoryKey(name) !== categoryKey(row.category) && reserved.some(label => categoryKey(label) === categoryKey(name))) {
        throw new Error('That category already exists. Choose a different name.');
      }
      return api.put(`${workspaceApi}/row-name`, { kind: row.kind, category: row.category, name: editingAccount ? row.category : name.trim(),
        ...('account' in row ? { account: originalAccount } : {}),
        ...(editingAccount ? { new_account: account.trim() } : {}) });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['budget-workspace'] }),
        ...(shared ? [refreshFinance(client, 'transactions'),
          client.invalidateQueries({ queryKey: ['budget-category-groups'] }),
          client.invalidateQueries({ queryKey: ['budgets'] })] : []),
      ]);
      close();
    },
  });
  const editForm = editing === 'target' ? target?.form : typeof editing === 'number' ? panels[editing]?.render : undefined;
  if (editForm) return <>
    {editForm(close)}
    <button type="button" className="btn-secondary" onClick={() => setEditing(undefined)}>Back</button>
  </>;
  return editing === 'name' || editingAccount ? <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if (changed) rename.mutate();
  }}>
    {editingAccount ? <label>Bank / account (optional)<input autoFocus maxLength={100}
      value={account} onChange={event => setAccount(event.target.value)} /></label>
      : <label>New name<input autoFocus required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>}
    <p>{shared ? 'Renames this category in existing transactions, targets, and Budget reports.'
      : editingAccount ? 'Changes the bank or account on this row and its past entries across all periods.'
        : 'Renames this row and its existing entries in this tracker, across all periods.'} Amounts and dates are unchanged.</p>
    <div className="budget-tracker-actions">
      <button className="btn-primary" disabled={rename.isPending || !changed}>{editingAccount ? 'Save bank / account' : 'Save name'}</button>
      <button type="button" className="btn-secondary" disabled={rename.isPending} onClick={() => { rename.reset(); setEditing(undefined); }}>Back</button>
    </div>
    {rename.error && <ErrorMessage message={financeErrorMessage(rename.error)} />}
  </form> : <>
    {panels.map((panel, index) => <button key={panel.label} type="button" className="btn-secondary"
      onClick={() => setEditing(index)}>{panel.label}</button>)}
    {target && <>
      <button type="button" className="btn-secondary" disabled={target.removing} onClick={() => setEditing('target')}>Edit target</button>
      <ConfirmButton className="btn-secondary" confirmationTitle={`Delete target for ${row.label}?`}
        consequence="This removes the target only. Contributions are unchanged." confirmLabel="Delete target"
        disabled={target.removing} onConfirm={() => { close(); target.remove(); }}>Delete target</ConfirmButton>
    </>}
    <button type="button" className="btn-secondary" disabled={hide.isPending} onClick={() => setEditing('name')}>Rename</button>
    {(row.kind === 'savings' || row.kind === 'investments') &&
      <button type="button" className="btn-secondary" disabled={hide.isPending} onClick={() => setEditing('account')}>Edit bank / account</button>}
    <button type="button" className="btn-secondary" disabled={hide.isPending} onClick={() => hide.mutate({ row, hidden: true })}>Hide</button>
    {hide.error && <ErrorMessage message={financeErrorMessage(hide.error)} />}
  </>;
}

const reservedNames = {
  income: budgetCategories.income,
  expense: [...budgetCategories.expense, ...needsCategories, ...wantsCategories, ...Object.values(budgetTrackerCategories).flat()],
};

export function BudgetRowActions({ scope, row, originalKey, target, panels }: {
  scope: string; row: Row; originalKey?: string; target?: RowTarget; panels?: RowPanel[];
}) {
  return <CardActions name={row.label}>
    {close => <Actions scope={scope} row={row} target={target} panels={panels} reserved={row.kind === 'income' || row.kind === 'expense'
      ? reservedNames[row.kind].filter(label => categoryKey(label) !== originalKey)
      : []} close={close} />}
  </CardActions>;
}
