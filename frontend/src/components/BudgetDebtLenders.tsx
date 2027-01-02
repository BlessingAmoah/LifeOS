import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { categoryKey, type Entry, type TrackerRow } from '../utils/budgetWorkspace';
import { financeCents, financeErrorMessage, refreshFinance } from '../utils/finance';
import CardActions from './CardActions';
import ConfirmButton from './ConfirmButton';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import ShortHelp from './ShortHelp';
import FinanceLayoutToggle from './FinanceLayoutToggle';
import { workspaceApi } from './BudgetWorkspaceColumns';
import type { RowPanel } from './BudgetRowActions';

type LinkAccount = { id: string; name: string; currency: string; account_type: string; is_retirement: boolean; is_archived: boolean };
export type LinkTracker = 'savings' | 'debt';
const linkTypes: Record<LinkTracker, string[]> = { savings: ['savings'], debt: ['loan', 'credit_card'] };

export function LinkedAccountForm({ tracker, row, close }: { tracker: LinkTracker; row: TrackerRow; close: () => void }) {
  const client = useQueryClient();
  const [value, setValue] = useState(row.financial_account_id ?? '');
  const accounts = useQuery({
    queryKey: ['financial-accounts', 'budget-link'],
    queryFn: async ({ signal }) => (await api.get<LinkAccount[]>('/financial-accounts', { signal })).data,
  });
  const options = (Array.isArray(accounts.data) ? accounts.data : []).filter(account => !account.is_archived
    && linkTypes[tracker].includes(account.account_type) && !account.is_retirement);
  const save = useMutation({
    mutationFn: () => api.put(`${workspaceApi}/rows/${tracker}/account`,
      { category: row.category, account: row.account, financial_account_id: value || null }),
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ['budget-workspace', 'rows', tracker] }), refreshFinance(client, 'accounts')]);
      close();
    },
  });
  return <form className="budget-tracker-form" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    <label>Linked account
      <select value={value} disabled={accounts.isLoading} onChange={event => setValue(event.target.value)}>
        <option value="">Not linked</option>
        {options.map(account => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}
      </select>
    </label>
    {accounts.error && <ErrorMessage message={financeErrorMessage(accounts.error)} />}
    <button className="btn-primary" disabled={save.isPending || accounts.isLoading}>Save link</button>
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

export const linkedAccountPanel = (tracker: LinkTracker, row: TrackerRow): RowPanel =>
  ({ label: 'Linked account', render: close => <LinkedAccountForm tracker={tracker} row={row} close={close} /> });

export function LinkedMark({ row }: { row: TrackerRow }) {
  return row.financial_account_name
    ? <span className="budget-linked-mark" role="img" aria-label={`Linked to ${row.financial_account_name}`}
      title={`Linked to ${row.financial_account_name}`}>🔗</span> : null;
}

function RecordActions({ entry, money, edit, remove, removing }: {
  entry: Entry; money: (cents: bigint) => string; edit: (entry: Entry, close: () => void) => ReactNode;
  remove: (id: string) => void; removing: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const label = `${entry.category} payment on ${entry.date} of ${money(financeCents(entry.amount))}`;
  return <CardActions name={label}>{close => editing ? <>
    {edit(entry, close)}
    <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>Back</button>
  </> : <>
    <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>Edit</button>
    <ConfirmButton className="btn-secondary" confirmationTitle={`Delete ${entry.category} payment?`}
      confirmLabel="Delete entry" consequence="This removes the tracker entry, not any bank transaction."
      disabled={removing} onConfirm={() => { close(); remove(entry.id); }}>Delete</ConfirmButton>
  </>}</CardActions>;
}

export function PaymentHistory({ entries, money, edit, remove, removing }: {
  entries: Entry[]; money: (cents: bigint) => string; edit: (entry: Entry, close: () => void) => ReactNode;
  remove: (id: string) => void; removing: boolean;
}) {
  if (!entries.length) return <p role="status">No payments in this period.</p>;
  return <table className="budget-tracker-table" aria-label="Payment history">
    <thead><tr><th scope="col">Date</th><th scope="col">Paid</th><th scope="col">Balance</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
    <tbody>{[...entries].sort((a, b) => b.date.localeCompare(a.date)).map(entry => <tr key={entry.id}>
      <th scope="row"><time dateTime={entry.date}>{entry.date}</time></th>
      <td>{money(financeCents(entry.amount))}</td>
      <td>{entry.balance === null ? '—' : money(financeCents(entry.balance))}</td>
      <td><RecordActions entry={entry} money={money} edit={edit} remove={remove} removing={removing} /></td>
    </tr>)}</tbody>
  </table>;
}

export type Lender = { key: string; name: string; row: TrackerRow; paid?: bigint; balance?: { amount: string; date: string } };

export function DebtLenders({ lenders, money, columns, add, actions }: {
  lenders: Lender[]; money: (cents: bigint) => string;
  columns: { heads: ReactNode; cells: (row: TrackerRow) => ReactNode; fields: (row: TrackerRow) => ReactNode };
  add: (row: TrackerRow, close: () => void) => ReactNode; actions: (lender: Lender) => ReactNode;
}) {
  const [grid, setGrid] = useState(false);
  const addButton = (lender: Lender) => <DetailPanel title={`Add payment for ${lender.name}`} trigger={<span aria-hidden="true">+</span>}
    triggerLabel={`Add payment for ${lender.name}`} triggerClassName="btn-secondary card-actions-trigger">
    {close => add(lender.row, close)}
  </DetailPanel>;
  const balance = (lender: Lender) => lender.balance ? money(financeCents(lender.balance.amount)) : '—';
  const updated = (lender: Lender) => lender.balance ? <time dateTime={lender.balance.date}>{lender.balance.date}</time> : '—';
  return <div className="budget-lenders">
    <div className="budget-lenders-bar"><FinanceLayoutToggle grid={grid} onToggle={() => setGrid(value => !value)} /></div>
    {grid ? <ul className="budget-lender-grid" aria-label="Debt by lender">{lenders.map(lender => <li key={lender.key} className="budget-lender-card">
      <div className="budget-lender-card-head">
        <h3>{lender.name} <LinkedMark row={lender.row} /></h3>
        <div className="budget-row-buttons">{addButton(lender)}{actions(lender)}</div>
      </div>
      <p className="budget-lender-balance">{balance(lender)}</p>
      <dl><div><dt>Paid</dt><dd>{lender.paid === undefined ? '—' : money(lender.paid)}</dd></div>
        <div><dt>Updated</dt><dd>{updated(lender)}</dd></div></dl>
      {columns.fields(lender.row)}
    </li>)}</ul>
      : <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label="Debt by lender">
        <table className="budget-tracker-table">
          <thead><tr><th scope="col">Bank / lender</th><th scope="col">Paid</th><th scope="col">Balance</th><th scope="col">Updated</th>
            {columns.heads}<th scope="col">Actions</th></tr></thead>
          <tbody>{lenders.map(lender => <tr key={lender.key}>
            <th scope="row">{lender.name} <LinkedMark row={lender.row} /></th>
            <td>{lender.paid === undefined ? '—' : money(lender.paid)}</td>
            <td>{balance(lender)}</td><td>{updated(lender)}</td>
            {columns.cells(lender.row)}
            <td><div className="budget-row-buttons">{addButton(lender)}{actions(lender)}</div></td>
          </tr>)}</tbody>
        </table>
      </div>}
  </div>;
}

export function TotalDebtTerm() {
  return <>Total debt <ShortHelp term="total debt">Latest balance for each lender, up to the end of this period.</ShortHelp></>;
}

export const lenderKey = (name: string) => categoryKey(name);
