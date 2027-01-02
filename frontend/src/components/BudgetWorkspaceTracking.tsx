import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents, refreshFinance } from '../utils/finance';
import { categoryKey, groupedContributions, isLongWorkspacePeriod, trackerRowKey, workspaceBounds, workspaceMonths, type Entry, type PlanLine, type Tracker, type TrackerRow, type WorkspacePeriod } from '../utils/budgetWorkspace';
import { budgetTrackerCategories } from '../data/budgetCategories';
import { useBudgetCategoryNames } from '../hooks/useBudgetCategoryNames';
import { useFinanceCategories } from '../hooks/useFinanceCategories';
import { AddFinanceCategory, FinanceCategoryOptions } from './FinanceCategoryCatalog';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import ConfirmButton from './ConfirmButton';
import { columnCells, columnFields, columnHeads, workspaceApi, type WorkspaceColumn } from './BudgetWorkspaceColumns';
import { BudgetHiddenRows, BudgetRowActions, HiddenRowsList, MenuPanels, useBudgetHiddenRows } from './BudgetRowActions';
import { DebtLenders, LinkedMark, PaymentHistory, TotalDebtTerm, lenderKey, linkedAccountPanel, type Lender } from './BudgetDebtLenders';
import ShortHelp from './ShortHelp';
import BudgetMonthTargets, { monthTargetSummary } from './BudgetMonthTargets';
import BudgetRollForward from './BudgetRollForward';
import { AnnualContributions, ContributionsByTarget, type ContributionTools } from './BudgetContributions';

export type WorkspaceSelection = { date: string; currency: string; period: WorkspacePeriod };
const moneyPattern = '(?:0|[1-9][0-9]{0,9})(?:\\.[0-9]{1,2})?';
const titles = { savings: 'Savings', investments: 'Investments', debt: 'Debt', tithe: 'Tithe' };
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const amountValue = (value: string | undefined) => value !== undefined && new RegExp(`^${moneyPattern}$`).test(value);
const allocationCategoryKind = (tracker: Tracker) => tracker === 'savings' ? 'savings'
  : tracker === 'investments' ? 'investment' : null;

const refreshTabAccounts = (client: ReturnType<typeof useQueryClient>) => Promise.all([
  client.invalidateQueries({ queryKey: ['budget-workspace', 'debt-balances'] }), refreshFinance(client, 'accounts')]);

function EntryForm({ tracker, selection, today, entry, target, close, initialDate, row }: {
  tracker: Tracker; selection: WorkspaceSelection; today: string; entry?: Entry; target: boolean; close: () => void; initialDate?: string;
  row?: TrackerRow;
}) {
  const bounds = workspaceBounds(selection.date, selection.period);
  const defaultDate = today >= bounds.from && today <= bounds.to ? today : bounds.from;
  const [date, setDate] = useState(entry?.date ?? initialDate ?? (target ? selection.date : defaultDate));
  const [captureId] = useState(() => crypto.randomUUID());
  const [category, setCategory] = useState(entry?.category ?? row?.category ?? (tracker === 'tithe' ? 'Tithe' : ''));
  const [account, setAccount] = useState(entry?.account ?? row?.account ?? '');
  const [amount, setAmount] = useState(entry?.amount ?? '');
  const [balance, setBalance] = useState(entry?.balance ?? '');
  const [paid, setPaid] = useState(entry?.paid ?? tracker !== 'tithe');
  const [kind, setKind] = useState<Entry['kind']>(entry?.kind ?? (target ? 'target' : tracker === 'savings' || tracker === 'investments' ? 'contribution' : 'payment'));
  const fixedRow = tracker !== 'tithe' && Boolean(row || entry);
  const categoryKind = allocationCategoryKind(tracker);
  const { labels } = useFinanceCategories(!!categoryKind);
  const client = useQueryClient();
  const path = `${workspaceApi}/entries/${tracker}`;
  const save = useMutation({
    mutationFn: () => {
      const data = { date, capture_id: captureId, currency: selection.currency, category: tracker === 'debt' ? account : category,
        account, amount, balance: balance || null, paid, kind, period: kind === 'target' ? entry?.period ?? selection.period : null };
      return entry ? api.put(`${path}/${entry.id}`, data) : api.post(path, data);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['budget-workspace', 'entries', tracker] });
      await client.invalidateQueries({ queryKey: ['budget-workspace', 'rows', tracker] });
      if (tracker === 'savings' || tracker === 'debt') await refreshTabAccounts(client);
      close();
    },
  });
  const contribution = kind === 'contribution' || kind === 'withdrawal';
  const correctingContribution = Boolean(entry && contribution);
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if (amountValue(amount) && (!balance || amountValue(balance))) save.mutate();
  }}>
    {target ? <p>{selection.period} target starting {bounds.from} · {selection.currency}</p>
      : <label>{tracker === 'tithe' && selection.period !== 'weekly' ? 'Month' : 'Date'}
        {tracker === 'tithe' && selection.period !== 'weekly' ?
          <input type="month" required min={bounds.from.slice(0, 7)} max={bounds.to.slice(0, 7)}
            value={date.slice(0, 7)} onChange={event => setDate(`${event.target.value}-01`)} />
          : <input type="date" required min={bounds.from} max={bounds.to} value={date} onChange={event => setDate(event.target.value)} />}
      </label>}
    {contribution && <label>Entry type<select value={kind} onChange={event => setKind(event.target.value as Entry['kind'])}>
      <option value="contribution">Contribution</option><option value="withdrawal">Withdrawal</option>
    </select></label>}
    {tracker !== 'debt' && <label>{tracker === 'tithe' ? 'Purpose or recipient' : 'Category'}
      {categoryKind && !fixedRow ? <select required value={category} onChange={event => setCategory(event.target.value)}>
        <FinanceCategoryOptions labels={labels(categoryKind)} value={category} />
      </select> : <input required readOnly={fixedRow} maxLength={100} value={category} onChange={event => setCategory(event.target.value)} />}
    </label>}
    {categoryKind && !fixedRow && <AddFinanceCategory kind={categoryKind} onAdded={setCategory} />}
    {tracker !== 'tithe' && <label>{tracker === 'debt' ? 'Bank / lender' : 'Bank / account (optional)'}
      <input maxLength={100} readOnly={fixedRow} required={tracker === 'debt'} value={account} onChange={event => setAccount(event.target.value)} />
    </label>}
    {fixedRow && <p className="finance-muted">{tracker === 'debt' ? 'To change the lender, use Rename in the row actions.'
      : 'To change the category or bank, use the row actions.'}</p>}
    <label>Amount ({selection.currency})<input required inputMode="decimal" pattern={moneyPattern} value={amount}
      onChange={event => setAmount(event.target.value)} /></label>
    {tracker === 'debt' && <label>Remaining balance (optional)<input inputMode="decimal" pattern={moneyPattern} value={balance}
      onChange={event => setBalance(event.target.value)} /></label>}
    {tracker === 'tithe' && <label className="budget-tracker-check"><input type="checkbox" checked={paid}
      onChange={event => setPaid(event.target.checked)} /> Paid</label>}
    <div className="budget-tracker-actions">
      <button className="btn-primary" disabled={save.isPending}>{target ? 'Save target' : correctingContribution ? 'Save changes' : 'Save entry'}</button>
      {correctingContribution && <button type="button" className="btn-secondary" disabled={save.isPending}
        onClick={() => setAmount('0')}>Set to zero</button>}
    </div>
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

function TrackerRowsForm({ tracker, close }: { tracker: Tracker; close: () => void }) {
  const categoryKind = allocationCategoryKind(tracker);
  const { labels } = useFinanceCategories(!!categoryKind);
  const client = useQueryClient();
  const [mode, setMode] = useState<'single' | 'paste'>('single');
  const [category, setCategory] = useState('');
  const [account, setAccount] = useState('');
  const [pasted, setPasted] = useState('');
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: (rows: TrackerRow[]) => api.post(`${workspaceApi}/rows/${tracker}`, { rows }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['budget-workspace', 'rows', tracker] });
      close();
    },
  });
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    const lines = mode === 'paste' ? pasted.split(/\r?\n/).filter(line => line.trim()) : [`${category}\t${account}`];
    const rows = lines.map(line => line.split('\t').map(field => field.trim()));
    const valid = rows.length > 0 && rows.length <= 100 && rows.every(fields => fields.length <= (tracker === 'debt' ? mode === 'paste' ? 1 : 2 : 2)
      && fields[0]?.length > 0 && fields.every(field => field.length <= 100));
    setInvalid(!valid);
    if (valid) save.mutate(rows.map(([category, account = '']) => ({ category, account })));
  }}>
    <p>Saved names appear in every period. No amounts or transactions are created.</p>
    <label>Entry method<select value={mode} onChange={event => { setMode(event.target.value === 'paste' ? 'paste' : 'single'); setInvalid(false); }}>
      <option value="single">Add one row</option><option value="paste">Paste a list</option>
    </select></label>
    {mode === 'single' ? <>
      <label>{tracker === 'debt' ? 'Bank / lender' : 'Category'}{categoryKind
        ? <select required value={category} onChange={event => setCategory(event.target.value)}>
          <FinanceCategoryOptions labels={labels(categoryKind)} value={category} />
        </select> : <input value={category} maxLength={100} required onChange={event => setCategory(event.target.value)} />}</label>
      {categoryKind && <AddFinanceCategory kind={categoryKind} onAdded={setCategory} />}
      {tracker !== 'debt' && <label>Bank / account (optional)<input value={account} maxLength={100}
        onChange={event => setAccount(event.target.value)} /></label>}
    </> : <label>{tracker === 'debt' ? 'Paste one lender per line' : 'Paste one category per line, with an optional tab-separated bank or account'}
      <textarea required rows={8} value={pasted} onChange={event => setPasted(event.target.value)} />
    </label>}
    <button className="btn-primary" disabled={save.isPending}>Save rows</button>
    {invalid && <p role="alert">Enter up to 100 rows, without a header, using names of 1–100 characters.</p>}
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

export function BudgetTracker({ tracker, selection, today, columns }: {
  tracker: Tracker; selection: WorkspaceSelection; today: string; columns: WorkspaceColumn[];
}) {
  const client = useQueryClient();
  const [mode, setMode] = useState<'contributions' | 'targets'>('contributions');
  const contributions = tracker === 'savings' || tracker === 'investments';
  const target = contributions && mode === 'targets';
  const tableYear = contributions && selection.period === 'yearly' && !target;
  const rowScope = tracker === 'tithe' ? undefined : tracker;
  const hidden = useBudgetHiddenRows(rowScope);
  const namesQuery = useQuery({
    queryKey: ['budget-workspace', 'rows', tracker], enabled: tracker !== 'tithe',
    queryFn: async ({ signal }) => (await api.get<TrackerRow[]>(`${workspaceApi}/rows/${tracker}`, { signal })).data,
  });
  const names = Array.isArray(namesQuery.data) ? namesQuery.data : [];
  const bounds = workspaceBounds(selection.date, selection.period);
  const queryKey = ['budget-workspace', 'entries', tracker, selection.currency, bounds];
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<Entry[]>(`${workspaceApi}/entries/${tracker}`,
      { params: { ...bounds, currency: selection.currency }, signal })).data,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`${workspaceApi}/entries/${tracker}/${id}`),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['budget-workspace', 'entries', tracker] });
      if (tracker === 'savings' || tracker === 'debt') await refreshTabAccounts(client);
    },
  });
  const debtAsOf = workspaceBounds(selection.date, selection.period).to;
  const debtBalances = useQuery({
    queryKey: ['budget-workspace', 'debt-balances', selection.currency, debtAsOf], enabled: tracker === 'debt',
    queryFn: async ({ signal }) => (await api.get<{ category: string; balance: string; date: string }[]>(`${workspaceApi}/debt-balances`,
      { params: { currency: selection.currency, as_of: debtAsOf }, signal })).data,
  });
  const loaded = Array.isArray(result.data) ? result.data : [];
  const longTarget = target && isLongWorkspacePeriod(selection.period);
  const months = longTarget ? workspaceMonths(selection.date, selection.period) : [];
  const monthTargets = longTarget ? loaded.filter(entry => entry.kind === 'target' && entry.period === 'monthly' && months.includes(entry.date)) : [];
  const legacyTargets = longTarget ? loaded.filter(entry => entry.kind === 'target' && entry.period === selection.period && entry.date === bounds.from) : [];
  const entries = longTarget ? monthTargets : loaded.filter(entry => target ? entry.kind === 'target'
    && entry.period === selection.period && entry.date === bounds.from : entry.kind !== 'target');
  const sum = (predicate: (entry: Entry) => boolean) => entries.reduce((value, entry) =>
    predicate(entry) ? value + financeCents(entry.amount) : value, 0n);
  const added = sum(entry => entry.kind === 'contribution');
  const withdrawn = sum(entry => entry.kind === 'withdrawal');
  const money = (value: bigint) => financeMoneyFromCents(selection.currency, value);
  const totalLabel = tracker === 'savings' ? 'Total saved' : 'Total invested';
  const action = target ? longTarget ? 'Plan months' : 'Add target' : contributions ? 'Add contribution' : 'Add payment';
  const rows = contributions ? groupedContributions(entries, target
    ? [...names, ...entries, ...legacyTargets].map(({ category, account }) => ({ category, account })) : names) : [];
  const records = new Map<string, Entry[]>();
  if (contributions && !target) for (const entry of entries) {
    const key = trackerRowKey(entry);
    const matches = records.get(key);
    if (matches) matches.push(entry);
    else records.set(key, [entry]);
  }
  const refreshEntries = () => client.invalidateQueries({ queryKey: ['budget-workspace', 'entries', tracker] });
  const saveMonth = async (row: TrackerRow, month: string, planned: string | null) => {
    const existing = monthTargets.filter(entry => entry.date === month && trackerRowKey(entry) === trackerRowKey(row));
    const path = `${workspaceApi}/entries/${tracker}`;
    const data = { date: month, currency: selection.currency, category: row.category, account: row.account,
      amount: planned, balance: null, paid: true, kind: 'target', period: 'monthly' };
    if (planned !== null) {
      if (existing[0]) await api.put(`${path}/${existing[0].id}`, data);
      else await api.post(path, { ...data, capture_id: crypto.randomUUID() });
    }
    for (const entry of planned === null ? existing : existing.slice(1)) await api.delete(`${path}/${entry.id}`);
  };
  const monthsForRow = (row: TrackerRow) => <DetailPanel title={`Monthly targets for ${row.category}`} trigger="Edit months"
    triggerLabel={`Edit monthly targets for ${row.category}${row.account ? ` (${row.account})` : ''}`}>
    {close => <BudgetMonthTargets months={months} currency={selection.currency} close={close} onSaved={refreshEntries}
      initial={Object.fromEntries(months.map(month => [month, monthTargets.find(entry => entry.date === month
        && trackerRowKey(entry) === trackerRowKey(row))?.amount]))}
      save={(month, planned) => saveMonth(row, month, planned)}><p>{row.category}{row.account ? ` · ${row.account}` : ''}</p></BudgetMonthTargets>}
  </DetailPanel>;
  const rowSettingsKey = (row: TrackerRow) => `tracker:${trackerRowKey(row)}`;
  const savedRows = new Map(names.map(row => [trackerRowKey(row), row]));
  const linked = (row: TrackerRow) => savedRows.get(trackerRowKey(row)) ?? row;
  const identity = (row: TrackerRow) => tracker === 'debt'
    ? { category: row.account || row.category, account: row.account || row.category } : row;
  const shown = (row: TrackerRow) => !hidden.keys.has(rowSettingsKey(identity(row)));
  const visibleRows = rows.filter(shown);
  const visibleEntries = entries.filter(shown);
  const titheMonths = tracker === 'tithe' && selection.period !== 'weekly' ? Array.from({
    length: selection.period === 'yearly' ? 12 : selection.period === 'quarterly' ? 3 : 1,
  }, (_, index) => `${bounds.from.slice(0, 4)}-${String(Number(bounds.from.slice(5, 7)) + index).padStart(2, '0')}`) : [];
  const tableRows = titheMonths.length ? titheMonths.flatMap<Entry | string>(month => {
    const payments = entries.filter(entry => entry.date.startsWith(month));
    return payments.length ? payments : [month];
  }) : visibleEntries;
  const lenders = new Map<string, Lender>();
  const lenderFor = (name: string) => {
    const key = lenderKey(name);
    const lender = lenders.get(key) ?? { key, name, row: { category: name, account: name } };
    lenders.set(key, lender);
    return lender;
  };
  let totalDebt = 0n;
  if (tracker === 'debt') {
    for (const row of names) lenderFor(row.account || row.category).row = { ...row, category: row.account || row.category, account: row.account || row.category };
    for (const entry of entries) {
      const lender = lenderFor(entry.account || entry.category);
      lender.paid = (lender.paid ?? 0n) + financeCents(entry.amount);
    }
    for (const balance of Array.isArray(debtBalances.data) ? debtBalances.data : []) {
      lenderFor(balance.category).balance = { amount: balance.balance, date: balance.date };
      totalDebt += financeCents(balance.balance);
    }
  }
  const lenderEntries = (lender: Lender) => entries.filter(entry => lenderKey(entry.account || entry.category) === lender.key);
  const amountOrBlank = (value: bigint | undefined) => value === undefined ? '—' : money(value);
  const addForRow = (row: TrackerRow) => <DetailPanel title={`${action} for ${row.category}`} trigger="Add"
    triggerLabel={`${action} for ${row.category}${row.account && contributions ? ` (${row.account})` : ''}`}>
    {close => <EntryForm tracker={tracker} selection={selection} today={today} target={target} row={row} close={close} />}
  </DetailPanel>;
  const categoryColumns = (row: TrackerRow) => columnCells(columns, rowSettingsKey(row), row.category);
  const rowLabel = (row: TrackerRow) => row.account && rowScope !== 'debt' ? `${row.category} (${row.account})` : row.category;
  const rowButtons = (row: TrackerRow, showAdd = true, plan?: Entry) => <div className="budget-row-buttons">
    {showAdd && addForRow(row)}
    {rowScope && <BudgetRowActions scope={rowScope} panels={tracker === 'savings' ? [linkedAccountPanel('savings', linked(row))] : undefined} target={plan && {
      form: close => <EntryForm tracker={tracker} selection={selection} entry={plan} today={today} target close={close} />,
      remove: () => remove.mutate(plan.id), removing: remove.isPending,
    }} row={{ kind: rowScope, category: row.category, account: row.account,
      row_key: rowSettingsKey(row), label: rowLabel(row) }} />}
  </div>;
  const contributionTools: ContributionTools = { tracker, money, records, today, label: rowLabel,
    edit: (entry, close) => <EntryForm tracker={tracker} selection={selection} entry={entry} today={today} target={false} close={close} />,
    add: (row, date, close) => <EntryForm tracker={tracker} selection={selection} today={today} target={false} row={row}
      initialDate={date} close={close} />,
    fields: entry => columnFields(columns, entry.id, entry.category) };
  const entryActions = (entry: Entry) => <div className="budget-tracker-actions">
    <DetailPanel title={`Edit ${entry.category}`} trigger="Edit" triggerLabel={`Edit ${entry.category}`}>
      {close => <EntryForm tracker={tracker} selection={selection} entry={entry} today={today} target={false} close={close} />}
    </DetailPanel>
    <ConfirmButton className="btn-secondary" confirmationTitle={`Delete ${entry.category}?`}
      confirmLabel="Delete entry" consequence="This removes the tracker entry, not any bank transaction."
      onConfirm={() => remove.mutate(entry.id)} disabled={remove.isPending}>Delete</ConfirmButton>
  </div>;
  const entryTable = <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${titles[tracker]} entries`}>
    <table className="budget-tracker-table"><thead><tr>
      <th scope="col">{tracker === 'tithe' ? 'Month' : 'Date'}</th>
      <th scope="col">{tracker === 'debt' ? 'Bank / lender' : tracker === 'tithe' ? 'Purpose' : 'Category'}</th>
      <th scope="col">Amount</th>
      {tracker === 'debt' && <th scope="col">Remaining balance</th>}
      {tracker === 'tithe' && <th scope="col">Paid</th>}
      {columnHeads(columns)}<th scope="col">Actions</th>
    </tr></thead><tbody>{tableRows.map(entry => typeof entry === 'string' ? <tr key={entry}>
      <th scope="row">{monthNames[Number(entry.slice(5, 7)) - 1]} {entry.slice(0, 4)}</th>
      <td>—</td><td>—</td><td>—</td>{columns.map(column => <td key={column.id} />)}
      <td><DetailPanel title={`Add payment for ${entry}`} trigger="Add" triggerLabel={`Add payment for ${entry}`}>
        {close => <EntryForm tracker={tracker} selection={selection} target={false} today={today} initialDate={`${entry}-01`} close={close} />}
      </DetailPanel></td>
    </tr> : <tr key={entry.id}>
      <td><time dateTime={entry.date}>{tracker === 'tithe' ? `${monthNames[Number(entry.date.slice(5, 7)) - 1]} ${entry.date.slice(0, 4)}` : entry.date}</time></td>
      <th scope="row">{entry.category}</th>
      <td>{money(financeCents(entry.amount))}</td>
      {tracker === 'debt' && <td>{entry.balance === null ? '—' : money(financeCents(entry.balance))}</td>}
      {tracker === 'tithe' && <td><span className="budget-paid" data-paid={entry.paid}>{entry.paid ? 'Yes' : 'No'}</span></td>}
      {columnCells(columns, entry.id, entry.category)}
      <td>{entryActions(entry)}</td>
    </tr>)}</tbody></table>
  </div>;
  return <section className="budget-tracker" aria-label={`${titles[tracker]} tracker`}>
    <div className="budget-workspace-heading">
      <h2>{titles[tracker]}{tracker === 'debt' && <ShortHelp term="debt tracker">Payments here do not post expenses or move money. Record a payment in Transactions only if it belongs in spending.</ShortHelp>}</h2>
      {tracker === 'debt' ? <div className="budget-row-buttons">
        <DetailPanel title="Add payment" trigger={<span aria-hidden="true">+</span>} triggerLabel="Add payment"
          triggerClassName="btn-secondary card-actions-trigger">
          {close => <EntryForm tracker={tracker} selection={selection} today={today} target={false} close={close} />}
        </DetailPanel>
        <MenuPanels name="Debt" panels={[
          { label: 'Add lenders', render: close => <TrackerRowsForm tracker={tracker} close={close} /> },
          ...(hidden.rows.length ? [{ label: `Hidden rows (${hidden.rows.length})`, render: () => <HiddenRowsList scope="debt" rows={hidden.rows} /> }] : []),
        ]} />
      </div> : <div className="budget-tracker-actions">
      {rowScope && <BudgetHiddenRows scope={rowScope} rows={hidden.rows} />}
      {tracker !== 'tithe' && <DetailPanel title={`Manage ${titles[tracker]} rows`} trigger="+ Add rows">
        {close => <TrackerRowsForm tracker={tracker} close={close} />}
      </DetailPanel>}
      {!longTarget && <DetailPanel title={action} trigger={`+ ${action}`} triggerClassName="btn-primary">
        {close => <EntryForm tracker={tracker} selection={selection} today={today} target={target} close={close} />}
      </DetailPanel>}
      {contributions && result.isSuccess && <BudgetRollForward selection={selection} scope={{ tracker }} />}
      </div>}
    </div>
    {contributions && <div className="budget-tracker-switch" role="group" aria-label={`${titles[tracker]} view`}>
      <button type="button" className="btn-secondary" aria-pressed={target} onClick={() => setMode('targets')}>Targets</button>
      <button type="button" className="btn-secondary" aria-pressed={!target} onClick={() => setMode('contributions')}>Contributions</button>
    </div>}
    {tracker !== 'debt' && <p className="budget-tracker-note">{longTarget
      ? `${selection.period === 'yearly' ? 'Yearly' : 'Quarterly'} planned amounts add up monthly targets. Use Edit months on a row; add a row first if it is missing.`
      : contributions
      ? 'Track money set aside or invested. These records do not change spending, bank balances, or investment values.'
      : 'This tracker does not post expenses or move money. Record the payment in Transactions only if it belongs in spending.'}</p>}
    {result.isLoading && <LoadingSpinner message={`Loading ${titles[tracker].toLowerCase()}…`} />}
    {result.error && <ErrorMessage message={financeErrorMessage(result.error)} onRetry={() => void result.refetch()} />}
    {debtBalances.error && <ErrorMessage message={financeErrorMessage(debtBalances.error)} onRetry={() => void debtBalances.refetch()} />}
    {namesQuery.error && <ErrorMessage message={financeErrorMessage(namesQuery.error)} onRetry={() => void namesQuery.refetch()} />}
    {hidden.error && <ErrorMessage message={financeErrorMessage(hidden.error)} />}
    {remove.error && (!contributions || target) && <ErrorMessage message={financeErrorMessage(remove.error)} />}
    {result.isSuccess && <>
      <dl className="budget-tracker-totals">
        {target ? <div><dt>Total planned</dt><dd>{money(sum(() => true))}</dd></div> : contributions ? <>
          <div><dt>{totalLabel}</dt><dd>{money(added)}</dd></div>
          <div><dt>Withdrawn</dt><dd>{money(withdrawn)}</dd></div>
          <div><dt>{tracker === 'savings' ? 'Amount left' : 'Net contributions'}</dt><dd>{money(added - withdrawn)}</dd></div>
        </> : tracker === 'tithe' ? <>
          <div><dt>Total scheduled</dt><dd>{money(sum(() => true))}</dd></div>
          <div><dt>Paid</dt><dd>{money(sum(entry => entry.paid))}</dd></div>
          <div><dt>Unpaid</dt><dd>{money(sum(entry => !entry.paid))}</dd></div>
        </> : <>
          <div><dt><TotalDebtTerm /></dt><dd>{debtBalances.isSuccess ? money(totalDebt) : '—'}</dd></div>
          <div><dt>Total payments</dt><dd>{money(sum(() => true))}</dd></div>
        </>}
      </dl>
      {!entries.length && !(longTarget && visibleRows.length) && <p role="status">No {target ? 'targets' : contributions ? 'contributions or withdrawals' : 'payments'} for this period and currency.</p>}
      {!!lenders.size && <DebtLenders money={money}
        lenders={[...lenders.values()].filter(lender => shown(lender.row)).sort((a, b) => a.name.localeCompare(b.name))}
        columns={{ heads: columnHeads(columns), cells: categoryColumns,
          fields: row => columns.length > 0 && <div className="budget-month-card-columns">{columnFields(columns, rowSettingsKey(row), row.category)}</div> }}
        add={(row, close) => <EntryForm tracker={tracker} selection={selection} today={today} target={false} row={row} close={close} />}
        actions={lender => <BudgetRowActions scope="debt" row={{ kind: 'debt', category: lender.name, account: lender.name,
          row_key: rowSettingsKey(lender.row), label: lender.name }} panels={[
          { label: 'Payment history', render: () => <PaymentHistory entries={lenderEntries(lender)} money={money} removing={remove.isPending}
            remove={id => remove.mutate(id)}
            edit={(entry, close) => <EntryForm tracker={tracker} selection={selection} entry={entry} today={today} target={false} close={close} />} /> },
          linkedAccountPanel('debt', lender.row),
        ]} />} />}
      {tableYear ? <AnnualContributions rows={visibleRows} year={bounds.from.slice(0, 4)} tools={contributionTools}
        title={titles[tracker]} totalLabel={totalLabel} total={added} rowActions={row => rowButtons(row, false)}
        columns={{ heads: columnHeads(columns), count: columns.length, cells: categoryColumns,
          fields: row => columns.length > 0 && <div className="budget-month-card-columns">{columnFields(columns, rowSettingsKey(row), row.category)}</div> }} />
        : contributions ? (visibleRows.length > 0 && <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${titles[tracker]} categories`}>
          <table className={`budget-tracker-table${target ? '' : ' budget-contribution-actions'}`}>
            <thead><tr><th scope="col">Category</th><th scope="col">Bank / account</th><th scope="col">{target ? 'Planned' : totalLabel}</th>
              {columnHeads(columns)}<th scope="col">Actions</th></tr></thead>
            <tbody>{visibleRows.map(row => {
              if (longTarget) {
                const planned = monthTargets.filter(entry => trackerRowKey(entry) === row.key);
                const legacy = legacyTargets.filter(entry => trackerRowKey(entry) === row.key);
                const plannedMonths = new Set(planned.map(entry => entry.date)).size;
                return <tr key={row.key}><th scope="row">{row.category}</th><td>{row.account || '—'}</td>
                  <td>{planned.length ? money(planned.reduce((value, entry) => value + financeCents(entry.amount), 0n)) : '—'}
                    {(planned.length > 0 || legacy.length > 0) && <small className="budget-month-source">{monthTargetSummary(plannedMonths, months.length)}</small>}
                    {legacy.map(entry => <span key={entry.id} className="budget-legacy-target">
                      Older {selection.period} target {money(financeCents(entry.amount))} · not added
                      <ConfirmButton className="btn-secondary" confirmationTitle={`Remove older ${selection.period} target for ${row.category}?`}
                        consequence="Monthly targets and contributions are unchanged." confirmLabel="Remove older target"
                        aria-label={`Remove older ${selection.period} target for ${row.category}`}
                        disabled={remove.isPending} onConfirm={() => remove.mutate(entry.id)}>Remove</ConfirmButton>
                    </span>)}</td>
                  {categoryColumns(row)}<td><div className="budget-row-buttons">{monthsForRow(row)}{rowButtons(row, false)}</div></td></tr>;
              }
              const plan = target ? entries.find(entry => trackerRowKey(entry) === row.key) : undefined;
              return <tr key={row.key}><th scope="row">{row.category} {tracker === 'savings' && <LinkedMark row={linked(row)} />}</th><td>{row.account || '—'}</td>
                <td>{plan ? money(financeCents(plan.amount)) : amountOrBlank(row.total)}</td>
                {categoryColumns(row)}<td>{rowButtons(row, !plan, plan)}</td></tr>;
            })}</tbody>
          </table>
        </div>)
        : tracker !== 'debt' && (visibleEntries.length > 0 || titheMonths.length > 0) && entryTable}
      {contributions && !target && <ContributionsByTarget rows={visibleRows} tools={contributionTools} />}
    </>}
  </section>;
}

const expenseViews = {
  family: { title: 'Family', name: 'Family payment', plural: 'Family payments', category: 'Family', action: '+ Add payment', purpose: 'Purpose' },
  car: { title: 'Car maintenance', name: 'Car maintenance expense', plural: 'Car maintenance expenses', category: 'Car Maintainance',
    action: '+ Add expense', purpose: 'Reason / purpose' },
};

export function BudgetTransactionForm({ selection, today, close, capture }: {
  selection: WorkspaceSelection; today: string; close: () => void;
  capture: { type: 'expense'; tracker: keyof typeof expenseViews } | { type: 'income'; categories: string[] };
}) {
  const view = capture.type === 'expense' ? expenseViews[capture.tracker] : undefined;
  const categoryNames = useBudgetCategoryNames(capture.type === 'expense');
  const bounds = workspaceBounds(selection.date, selection.period);
  const [date, setDate] = useState(today >= bounds.from && today <= bounds.to ? today : bounds.from);
  const [category, setCategory] = useState(view?.category ?? (capture.type === 'income' ? capture.categories[0] : ''));
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [captureId] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const accounts = useQuery({
    queryKey: ['financial-accounts', false],
    enabled: capture.type === 'income',
    queryFn: async ({ signal }) => (await api.get<{ id: string; name: string; currency: string }[]>('/financial-accounts', { signal })).data,
  });
  const matchingAccounts = accounts.data?.filter(account => account.currency === selection.currency) ?? [];
  const needsAccount = capture.type === 'income' && selection.currency !== 'USD';
  const validAccount = matchingAccounts.some(account => account.id === accountId);
  const save = useMutation({
    mutationFn: () => api.post('/transactions', { capture_id: captureId, transaction_date: date, description: purpose.trim(),
      category: capture.type === 'expense' ? categoryNames.current('expense', category) : category,
      type: capture.type, amount, ...(validAccount ? { financial_account_id: accountId } : {}) }),
    onSuccess: async () => {
      await refreshFinance(client, 'transactions');
      close();
    },
  });
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if ((!needsAccount || validAccount) && category && purpose.trim() && amountValue(amount) && financeCents(amount) > 0n) save.mutate();
  }}>
    <label>Date<input type="date" required min={bounds.from} max={bounds.to} value={date} onChange={event => setDate(event.target.value)} /></label>
    {capture.type === 'income' && <>
      <label>Category<select value={category} required onChange={event => setCategory(event.target.value)}>
        <FinanceCategoryOptions labels={capture.categories} value={category} />
      </select></label>
      <AddFinanceCategory kind="income" onAdded={setCategory} />
    </>}
    {capture.type === 'income' && <label>Deposit account{!needsAccount && ' (optional)'}
      <select value={validAccount ? accountId : ''} required={needsAccount} onChange={event => setAccountId(event.target.value)}>
        <option value="">{needsAccount ? `Choose a ${selection.currency} account` : 'No linked account (USD)'}</option>
        {matchingAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
      </select>
    </label>}
    {needsAccount && accounts.isLoading && <p role="status">Loading deposit accounts...</p>}
    {needsAccount && accounts.isSuccess && !matchingAccounts.length &&
      <p>Add an active {selection.currency} account in Finance before recording income in this currency.</p>}
    {capture.type === 'income' && accounts.error && <ErrorMessage message={financeErrorMessage(accounts.error)} onRetry={() => void accounts.refetch()} />}
    <label>{view?.purpose ?? 'Description'}<input required maxLength={300} value={purpose} onChange={event => setPurpose(event.target.value)} /></label>
    <label>Amount ({selection.currency})<input required inputMode="decimal" pattern={moneyPattern} value={amount} onChange={event => setAmount(event.target.value)} /></label>
    <button className="btn-primary" disabled={save.isPending || needsAccount && !validAccount}>Save {view?.name.toLowerCase() ?? 'income'}</button>
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

export function BudgetExpenseTracker({ selection, today, columns, tracker }: {
  selection: WorkspaceSelection; today: string; columns: WorkspaceColumn[]; tracker: keyof typeof expenseViews;
}) {
  const view = expenseViews[tracker];
  const { original } = useBudgetCategoryNames();
  const data = useQuery({
    queryKey: ['budget-planner', `${tracker}-records`, selection],
    queryFn: async ({ signal }) => (await api.get<PlanLine[]>('/budgets/planner', { params: selection, signal })).data,
  });
  const records = (Array.isArray(data.data) ? data.data : []).filter(row => row.entry_type === 'expense'
    && (budgetTrackerCategories[tracker] as readonly string[]).includes(original('expense', categoryKey(row.category))))
    .flatMap(row => row.records ?? []).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const money = (value: bigint) => financeMoneyFromCents(selection.currency, value);
  return <section className="budget-tracker" aria-label={view.plural}>
    <div className="budget-workspace-heading"><h2>{view.title}</h2>
      <DetailPanel title={`Add ${view.name.toLowerCase()}`} trigger={view.action} triggerClassName="btn-primary">
        {close => <BudgetTransactionForm selection={selection} today={today} capture={{ type: 'expense', tracker }} close={close} />}
      </DetailPanel>
    </div>
    <p className="budget-tracker-note">These expenses are categorized transactions. Each appears in Budget spending only once.</p>
    {data.isLoading && <LoadingSpinner message={`Loading ${view.plural.toLowerCase()}…`} />}
    {data.error && <ErrorMessage message={financeErrorMessage(data.error)} onRetry={() => void data.refetch()} />}
    {data.isSuccess && <>
      <dl className="budget-tracker-totals"><div><dt>Total {view.plural.toLowerCase()}</dt><dd>
        {money(records.reduce((total, row) => total + financeCents(row.amount), 0n))}</dd></div></dl>
      {!records.length ? <p>No {view.plural.toLowerCase()} for this period and currency.</p>
        : <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${view.name} records`}>
          <table className="budget-tracker-table"><thead><tr><th scope="col">Date</th>
            <th scope="col">Amount</th><th scope="col">{view.purpose}</th>{columnHeads(columns)}<th scope="col">Record</th></tr></thead>
            <tbody>{records.map(record => <tr key={record.id}>
              <td><time dateTime={record.date}>{record.date}</time></td><td>{money(financeCents(record.amount))}</td>
              <th scope="row">{record.description || view.name}</th>{columnCells(columns, record.id, record.description || record.date)}
              <td><Link to={`?view=transactions&transaction=${encodeURIComponent(record.id)}`}>Open transaction</Link></td>
            </tr>)}</tbody>
          </table>
        </div>}
    </>}
  </section>;
}
