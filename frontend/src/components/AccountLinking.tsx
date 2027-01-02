import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeCents, financeDecimalFromCents, financeErrorMessage, financeMoney, refreshFinance } from '../utils/finance';
import type { TrackerRow } from '../utils/budgetWorkspace';
import DetailPanel from './DetailPanel';
import CardActions from './CardActions';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import ShortHelp from './ShortHelp';
import { workspaceApi } from './BudgetWorkspaceColumns';
import './AccountLinking.css';

export type LinkableAccount = {
  id: string; name: string; account_type: string; currency: string; is_retirement: boolean; is_archived: boolean;
  institution_name: string | null; balance: string | null; balance_as_of: string | null;
  manual_balance?: boolean; net_worth_source?: string | null; holdings_count?: number; tab_linked?: boolean;
};
type Holding = { id: string; name: string; symbol: string | null; currency: string; market_value: string | null;
  financial_account_id: string | null; account_name: string | null };
export type LinkState = 'savings_tab' | 'debt_tab' | 'holdings' | 'manual' | 'unlinked';

const tabTracker = (account: LinkableAccount) => account.account_type === 'savings' ? 'savings'
  : account.account_type === 'loan' || account.account_type === 'credit_card' ? 'debt' : null;

/** How an account's balance is kept current; "unlinked" means the user has not chosen yet. */
export function linkState(account: LinkableAccount): LinkState {
  if (account.account_type === 'investment') {
    if (account.net_worth_source === 'balance') return 'manual';
    return (account.holdings_count ?? 0) > 0 ? 'holdings' : 'unlinked';
  }
  const tracker = tabTracker(account);
  if (!tracker) return 'manual';
  if (account.tab_linked) return tracker === 'savings' ? 'savings_tab' : 'debt_tab';
  return account.manual_balance ? 'manual' : 'unlinked';
}
export const choseManual = (account: LinkableAccount) => linkState(account) === 'manual'
  && (account.account_type === 'investment' || tabTracker(account) !== null);

export function useActiveAccounts() {
  const query = useQuery({
    queryKey: ['financial-accounts', 'active'],
    queryFn: async ({ signal }) => (await api.get<LinkableAccount[]>('/financial-accounts', { signal })).data,
  });
  return { ...query, accounts: Array.isArray(query.data) ? query.data : [] };
}

async function refreshLinks(client: ReturnType<typeof useQueryClient>) {
  await Promise.all([refreshFinance(client, 'accounts'), refreshFinance(client, 'holdings'),
    client.invalidateQueries({ queryKey: ['budget-workspace'] })]);
}

const rowName = (row: TrackerRow) => row.account && row.account !== row.category ? `${row.category} (${row.account})` : row.category;

function TabLinkForm({ account, tracker, close }: { account: LinkableAccount; tracker: 'savings' | 'debt'; close: () => void }) {
  const client = useQueryClient();
  const rows = useQuery({
    queryKey: ['budget-workspace', 'rows', tracker],
    queryFn: async ({ signal }) => (await api.get<TrackerRow[]>(`${workspaceApi}/rows/${tracker}`, { signal })).data,
  });
  const options = Array.isArray(rows.data) ? rows.data : [];
  const linkable = !(tracker === 'savings' && account.is_retirement);
  const exists = options.some(row => row.category.trim().toLowerCase() === account.name.trim().toLowerCase()
    && (tracker === 'debt' || !row.account));
  const current = options.findIndex(row => row.financial_account_id === account.id);
  const [choice, setChoice] = useState<string>(() => current >= 0 ? String(current) : linkable && !exists ? 'new' : 'manual');
  const tab = tracker === 'savings' ? 'Savings' : 'Debt';
  const save = useMutation({
    mutationFn: async () => {
      if (choice === 'manual') return api.put(`/financial-accounts/${account.id}/balance-updates`, { manual: true });
      const row = choice === 'new' ? { category: account.name, account: tracker === 'debt' ? account.name : '' } : options[Number(choice)];
      return api.put(`${workspaceApi}/rows/${tracker}/account`,
        { category: row.category, account: row.account, financial_account_id: account.id, create: choice === 'new' });
    },
    onSuccess: async () => { await refreshLinks(client); close(); },
  });
  if (rows.isLoading) return <LoadingSpinner message={`Loading ${tab} rows…`} />;
  return <form className="budget-tracker-form account-link-form" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    <fieldset>
      <legend>Which {tab} row holds this money?</legend>
      {linkable && options.map((row, index) => <label key={`${row.category}:${row.account}`} className="account-link-option">
        <input type="radio" name="link-row" value={index} checked={choice === String(index)} onChange={() => setChoice(String(index))} />
        <span>{rowName(row)}{row.financial_account_name && row.financial_account_id !== account.id
          && <small> (linked to {row.financial_account_name} — will move)</small>}</span>
      </label>)}
      {linkable && !exists && <label className="account-link-option">
        <input type="radio" name="link-row" value="new" checked={choice === 'new'} onChange={() => setChoice('new')} />
        <span>New {tab} row “{account.name}”</span>
      </label>}
      <label className="account-link-option">
        <input type="radio" name="link-row" value="manual" checked={choice === 'manual'} onChange={() => setChoice('manual')} />
        <span>I update this balance myself</span>
      </label>
    </fieldset>
    {choice !== 'manual' && <p className="finance-muted">
      Starting balance {financeMoney(account.currency, account.balance, '—')}{account.balance_as_of && ` (${account.balance_as_of})`}.
      {tracker === 'savings' ? ' Contributions and withdrawals' : ' Payments with a remaining balance'} after that date update it automatically.</p>}
    {rows.error && <ErrorMessage message={financeErrorMessage(rows.error)} />}
    <button className="btn-primary" disabled={save.isPending}>{choice === 'manual' ? 'Save' : 'Link'}</button>
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

const holdingTypes = [['stock', 'Stock'], ['etf', 'ETF'], ['mutual_fund', 'Mutual fund'], ['bond', 'Bond'], ['crypto', 'Crypto'],
  ['real_estate', 'Real estate'], ['other', 'Other']] as const;
const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

function AddHoldingForm({ account, onAdded }: { account: LinkableAccount; onAdded: () => Promise<void> }) {
  const [form, setForm] = useState({ name: '', symbol: '', type: 'stock', quantity: '', price: '', date: localToday() });
  const add = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<{ id: string }>('/investments', {
        name: form.name.trim(), symbol: form.symbol.trim() || null, type: form.type, quantity: form.quantity,
        purchase_date: form.date, current_price: form.price, valuation_date: form.date, financial_account_id: account.id,
      });
      await api.put(`/financial-accounts/${account.id}/holdings`, { investment_ids: [data.id] });
    },
    onSuccess: onAdded,
  });
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [field]: event.target.value });
  return <fieldset className="account-link-add" disabled={add.isPending}>
    <legend>Add holding to {account.name}</legend>
    <label>Name<input required maxLength={255} value={form.name} onChange={set('name')} /></label>
    <label>Symbol (optional)<input maxLength={50} value={form.symbol} onChange={set('symbol')} /></label>
    <label>Type<select value={form.type} onChange={set('type')}>
      {holdingTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label>Quantity<input required type="number" min="0.0001" step="0.0001" value={form.quantity} onChange={set('quantity')} /></label>
    <label>Price ({account.currency})<input required type="number" min="0" step="0.01" value={form.price} onChange={set('price')} /></label>
    <label>Date<input required type="date" max={localToday()} value={form.date} onChange={set('date')} /></label>
    <button type="button" className="btn-primary" disabled={!form.name.trim() || !form.quantity || !form.price || !form.date}
      onClick={() => add.mutate()}>Add holding</button>
    {add.error && <ErrorMessage message={financeErrorMessage(add.error)} />}
  </fieldset>;
}

function HoldingsLinkForm({ account, close }: { account: LinkableAccount; close: () => void }) {
  const client = useQueryClient();
  const holdings = useQuery({
    queryKey: ['investments', 'link', account.currency],
    queryFn: async ({ signal }) => (await api.get<Holding[]>('/investments', { params: { limit: 1000 }, signal })).data,
  });
  const options = (Array.isArray(holdings.data) ? holdings.data : []).filter(holding => holding.currency === account.currency);
  const mine = options.filter(holding => holding.financial_account_id === account.id);
  const others = options.filter(holding => holding.financial_account_id !== account.id);
  const [mode, setMode] = useState<'holdings' | 'manual'>(account.net_worth_source === 'balance' ? 'manual' : 'holdings');
  const [picked, setPicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const total = [...mine, ...others.filter(holding => picked.includes(holding.id))]
    .reduce((sum, holding) => sum + (holding.market_value == null ? 0n : financeCents(holding.market_value)), 0n);
  const save = useMutation({
    mutationFn: async () => {
      if (mode === 'manual') await api.put(`/financial-accounts/${account.id}/balance-updates`, { manual: true });
      else if (picked.length) await api.put(`/financial-accounts/${account.id}/holdings`, { investment_ids: picked });
      else await api.put(`/financial-accounts/${account.id}/balance-updates`, { manual: false });
    },
    onSuccess: async () => { await refreshLinks(client); close(); },
  });
  const count = mine.length + picked.length;
  return <form className="budget-tracker-form account-link-form" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    <fieldset>
      <legend>How is {account.name} updated?</legend>
      <label className="account-link-option"><input type="radio" name="link-mode" checked={mode === 'holdings'}
        onChange={() => setMode('holdings')} /><span>Use holdings from the Investments tab</span></label>
      <label className="account-link-option"><input type="radio" name="link-mode" checked={mode === 'manual'}
        onChange={() => setMode('manual')} /><span>I update this balance myself</span></label>
    </fieldset>
    {mode === 'holdings' && <>
      {holdings.isLoading ? <LoadingSpinner message="Loading holdings…" /> : <fieldset>
        <legend>Tick the holdings in this account ({account.currency} only)</legend>
        {mine.map(holding => <label key={holding.id} className="account-link-option">
          <input type="checkbox" checked disabled /><span>{holding.symbol ?? holding.name} · {financeMoney(holding.currency, holding.market_value, '—')}
            <small> (already in this account)</small></span></label>)}
        {others.map(holding => <label key={holding.id} className="account-link-option">
          <input type="checkbox" checked={picked.includes(holding.id)} onChange={event => setPicked(event.target.checked
            ? [...picked, holding.id] : picked.filter(id => id !== holding.id))} />
          <span>{holding.symbol ?? holding.name} · {financeMoney(holding.currency, holding.market_value, '—')}
            <small>{holding.account_name ? ` (in ${holding.account_name} — will move)` : ' (no account)'}</small></span>
        </label>)}
        {!options.length && <p role="status">No {account.currency} holdings yet.</p>}
      </fieldset>}
      {count > 0 && <p className="finance-muted">New balance {financeMoney(account.currency, financeDecimalFromCents(total))} from {count} {count === 1 ? 'holding' : 'holdings'}.</p>}
      {adding ? <AddHoldingForm account={account} onAdded={async () => { await refreshLinks(client); close(); }} />
        : <button type="button" className="btn-secondary" onClick={() => setAdding(true)}>+ Add holding</button>}
    </>}
    {holdings.error && <ErrorMessage message={financeErrorMessage(holdings.error)} />}
    {!adding && <button className="btn-primary" disabled={save.isPending || (mode === 'holdings' && count === 0)}>
      {mode === 'manual' ? 'Save' : 'Link holdings'}</button>}
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

/** Links an account to the tab that keeps it current, or marks it as updated by hand. */
export function LinkAccountForm({ account, close }: { account: LinkableAccount; close: () => void }) {
  const tracker = tabTracker(account);
  if (account.account_type === 'investment') return <HoldingsLinkForm account={account} close={close} />;
  return tracker ? <TabLinkForm account={account} tracker={tracker} close={close} /> : null;
}
export const canLink = (account: LinkableAccount) => !account.is_archived
  && (account.account_type === 'investment' || tabTracker(account) !== null);

/** "Not linked" accounts of one kind, each opening the Link dialog; hidden once every account has a choice. */
export function NotLinkedStrip({ kind, children }: { kind: 'savings' | 'investment'; children?: ReactNode }) {
  const { accounts } = useActiveAccounts();
  const pending = accounts.filter(account => account.account_type === kind && linkState(account) === 'unlinked');
  if (!pending.length && !children) return null;
  return <div className="account-link-strip" role="group" aria-label={`${kind === 'savings' ? 'Savings' : 'Investment'} accounts not linked`}>
    {pending.length > 0 && <>
      <strong>⚠ Not linked</strong>
      {pending.map(account => <DetailPanel key={account.id} title={`Link ${account.name}`} triggerLabel={`Link ${account.name}`}
        triggerClassName="account-link-pill" trigger={<>{account.name} · {financeMoney(account.currency, account.balance, '—')} <span aria-hidden="true">🔗</span></>}>
        {close => <LinkAccountForm account={account} close={close} />}
      </DetailPanel>)}
      <ShortHelp term="not linked accounts">{kind === 'savings'
        ? 'These savings accounts are not linked to a Savings row yet. Link one so contributions update its balance, or choose I update this balance myself.'
        : 'No holding is assigned to these investment accounts yet. Link holdings so the balance follows their value, or choose I update this balance myself.'}</ShortHelp>
    </>}
    {children}
  </div>;
}

/** "Holdings without an account" entry with ⋯ → Assign to account. */
export function UnassignedHoldings() {
  const { accounts } = useActiveAccounts();
  const holdings = useQuery({
    queryKey: ['investments', 'unassigned'],
    queryFn: async ({ signal }) => (await api.get<Holding[]>('/investments', { params: { limit: 1000 }, signal })).data,
  });
  const loose = (Array.isArray(holdings.data) ? holdings.data : []).filter(holding => !holding.financial_account_id);
  const [target, setTarget] = useState<LinkableAccount>();
  const targets = accounts.filter(account => account.account_type === 'investment'
    && loose.some(holding => holding.currency === account.currency));
  if (!loose.length) return null;
  return <span className="account-link-unassigned">
    Holdings without an account ({loose.length})
    <CardActions name="holdings without an account" onOpen={() => setTarget(undefined)}>{close => target
      ? <><LinkAccountForm account={target} close={() => { setTarget(undefined); close(); }} />
        <button type="button" className="btn-secondary" onClick={() => setTarget(undefined)}>Back</button></>
      : <>
        <p>Assign to account…</p>
        {targets.map(account => <button key={account.id} type="button" className="btn-secondary"
          onClick={() => setTarget(account)}>{account.name} ({account.currency})</button>)}
        {!targets.length && <p role="status">Add an investment account in the same currency first.</p>}
      </>}</CardActions>
  </span>;
}

/** Moves one holding to another investment account in its currency, or to no account. */
export function MoveHoldingForm({ holding, close }: {
  holding: Pick<Holding, 'id' | 'name' | 'currency' | 'financial_account_id'>; close: () => void;
}) {
  const client = useQueryClient();
  const { accounts, isLoading } = useActiveAccounts();
  const options = accounts.filter(account => account.account_type === 'investment' && account.currency === holding.currency);
  const [value, setValue] = useState(holding.financial_account_id ?? '');
  const move = useMutation({
    mutationFn: async () => {
      if (value) await api.put(`/financial-accounts/${value}/holdings`, { investment_ids: [holding.id] });
      else await api.put(`/investments/${holding.id}`, { financial_account_id: null });
    },
    onSuccess: async () => { await refreshLinks(client); close(); },
  });
  return <form className="budget-tracker-form" onSubmit={event => { event.preventDefault(); move.mutate(); }}>
    <label>Account for {holding.name}
      <select value={value} disabled={isLoading} onChange={event => setValue(event.target.value)}>
        <option value="">No account</option>
        {options.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
      </select>
    </label>
    <button className="btn-primary" disabled={move.isPending || value === (holding.financial_account_id ?? '')}>Move holding</button>
    {move.error && <ErrorMessage message={financeErrorMessage(move.error)} />}
  </form>;
}

type DeleteImpact = { balances: number; transactions: number; holdings: number; tab_rows: number; goal_allocations: number;
  contributions: number; blocked_reason: string | null };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Shows exactly what deleting an account removes, then deletes it. */
export function DeleteAccountForm({ account, onDeleted }: { account: { id: string; name: string }; onDeleted: () => void }) {
  const client = useQueryClient();
  const impact = useQuery({
    queryKey: ['financial-account', account.id, 'delete-impact'],
    queryFn: async ({ signal }) => (await api.get<DeleteImpact>(`/financial-accounts/${account.id}/delete-impact`, { signal })).data,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/financial-accounts/${account.id}`),
    onSuccess: async () => { onDeleted(); await refreshLinks(client); },
  });
  const data = impact.data;
  const kept = data ? [data.transactions && plural(data.transactions, 'transaction'), data.holdings && plural(data.holdings, 'holding')]
    .filter(Boolean).join(' and ') : '';
  return <div className="account-delete">
    <h4>Delete {account.name}?</h4>
    {impact.isLoading && <LoadingSpinner message="Checking what will be removed…" />}
    {impact.error && <ErrorMessage message={financeErrorMessage(impact.error)} />}
    {data && (data.blocked_reason ? <p role="alert">{data.blocked_reason}</p> : <>
      <p>Removes the account and its {plural(data.balances, 'balance update')}. Net worth stops counting it.</p>
      {kept && <p>{kept} that used it {data.transactions + data.holdings === 1 ? 'is' : 'are'} kept and show “No account”.</p>}
      {(data.goal_allocations > 0 || data.contributions > 0) && <p>Its goal allocations and upcoming contributions are removed.</p>}
      {data.tab_rows > 0 && <p>Linked tab rows keep their entries and become Not linked.</p>}
      <p>Use Archive instead to keep history.</p>
      <button type="button" className="btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>Delete account</button>
    </>)}
    {remove.error && <ErrorMessage message={financeErrorMessage(remove.error)} />}
  </div>;
}
