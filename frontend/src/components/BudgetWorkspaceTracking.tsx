import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import { categoryKey, groupedContributions, workspaceBounds, type Entry, type PlanLine, type Tracker, type WorkspacePeriod } from '../utils/budgetWorkspace';
import { budgetTrackerCategories } from '../data/budgetCategories';
import DetailPanel from './DetailPanel';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import ConfirmButton from './ConfirmButton';
import { columnCells, columnHeads, workspaceApi, type WorkspaceColumn } from './BudgetWorkspaceColumns';

export type WorkspaceSelection = { date: string; currency: string; period: WorkspacePeriod };
const moneyPattern = '(?:0|[1-9][0-9]{0,9})(?:\\.[0-9]{1,2})?';
const titles = { savings: 'Savings', investments: 'Investments', debt: 'Debt', tithe: 'Tithe' };
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const amountValue = (value: string | undefined) => value !== undefined && new RegExp(`^${moneyPattern}$`).test(value);

function EntryForm({ tracker, selection, today, entry, target, close, initialDate }: {
  tracker: Tracker; selection: WorkspaceSelection; today: string; entry?: Entry; target: boolean; close: () => void; initialDate?: string;
}) {
  const bounds = workspaceBounds(selection.date, selection.period);
  const defaultDate = today >= bounds.from && today <= bounds.to ? today : bounds.from;
  const [date, setDate] = useState(entry?.date ?? initialDate ?? (target ? selection.date : defaultDate));
  const [captureId] = useState(() => crypto.randomUUID());
  const [category, setCategory] = useState(entry?.category ?? (tracker === 'tithe' ? 'Tithe' : ''));
  const [account, setAccount] = useState(entry?.account ?? '');
  const [amount, setAmount] = useState(entry?.amount ?? '');
  const [balance, setBalance] = useState(entry?.balance ?? '');
  const [paid, setPaid] = useState(entry?.paid ?? tracker !== 'tithe');
  const [kind, setKind] = useState<Entry['kind']>(entry?.kind ?? (target ? 'target' : tracker === 'savings' || tracker === 'investments' ? 'contribution' : 'payment'));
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
      close();
    },
  });
  const contribution = kind === 'contribution' || kind === 'withdrawal';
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
      <input required maxLength={100} value={category} onChange={event => setCategory(event.target.value)} />
    </label>}
    {tracker !== 'tithe' && <label>{tracker === 'debt' ? 'Bank / lender' : 'Bank / account (optional)'}
      <input maxLength={100} required={tracker === 'debt'} value={account} onChange={event => setAccount(event.target.value)} />
    </label>}
    <label>Amount ({selection.currency})<input required inputMode="decimal" pattern={moneyPattern} value={amount}
      onChange={event => setAmount(event.target.value)} /></label>
    {tracker === 'debt' && <label>Remaining balance (optional)<input inputMode="decimal" pattern={moneyPattern} value={balance}
      onChange={event => setBalance(event.target.value)} /></label>}
    {tracker === 'tithe' && <label className="budget-tracker-check"><input type="checkbox" checked={paid}
      onChange={event => setPaid(event.target.checked)} /> Paid</label>}
    <button className="btn-primary" disabled={save.isPending}>{target ? 'Save target' : 'Save entry'}</button>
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
  const bounds = workspaceBounds(selection.date, selection.period);
  const queryKey = ['budget-workspace', 'entries', tracker, selection.currency, bounds];
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<Entry[]>(`${workspaceApi}/entries/${tracker}`,
      { params: { ...bounds, currency: selection.currency }, signal })).data,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`${workspaceApi}/entries/${tracker}/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['budget-workspace', 'entries', tracker] }),
  });
  const entries = (Array.isArray(result.data) ? result.data : []).filter(entry => target ? entry.kind === 'target'
    && entry.period === selection.period && entry.date === bounds.from : entry.kind !== 'target');
  const sum = (predicate: (entry: Entry) => boolean) => entries.reduce((value, entry) =>
    predicate(entry) ? value + financeCents(entry.amount) : value, 0n);
  const added = sum(entry => entry.kind === 'contribution');
  const withdrawn = sum(entry => entry.kind === 'withdrawal');
  const money = (value: bigint) => financeMoneyFromCents(selection.currency, value);
  const totalLabel = tracker === 'savings' ? 'Total saved' : 'Total invested';
  const action = target ? 'Add target' : contributions ? 'Add contribution' : 'Add payment';
  const rows = tableYear ? groupedContributions(entries) : [];
  const titheMonths = tracker === 'tithe' && selection.period !== 'weekly' ? Array.from({
    length: selection.period === 'yearly' ? 12 : selection.period === 'quarterly' ? 3 : 1,
  }, (_, index) => `${bounds.from.slice(0, 4)}-${String(Number(bounds.from.slice(5, 7)) + index).padStart(2, '0')}`) : [];
  const tableRows = titheMonths.length ? titheMonths.flatMap<Entry | string>(month => {
    const payments = entries.filter(entry => entry.date.startsWith(month));
    return payments.length ? payments : [month];
  }) : entries;
  const lenders = new Map<string, { name: string; total: bigint; latest?: Entry }>();
  if (tracker === 'debt') {
    for (const entry of entries) {
      const key = categoryKey(entry.account || entry.category);
      const lender = lenders.get(key) ?? { name: entry.account || entry.category, total: 0n };
      lender.total += financeCents(entry.amount);
      if (entry.balance !== null && (!lender.latest || lender.latest.date <= entry.date)) lender.latest = entry;
      lenders.set(key, lender);
    }
  }
  const entryTable = <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${titles[tracker]} ${target ? 'targets' : 'entries'}`}>
    <table className="budget-tracker-table"><thead><tr>
      {!target && <th scope="col">{tracker === 'tithe' ? 'Month' : 'Date'}</th>}
      <th scope="col">{tracker === 'debt' ? 'Bank / lender' : tracker === 'tithe' ? 'Purpose' : 'Category'}</th>
      {contributions && <th scope="col">Bank / account</th>}
      {contributions && !target && <th scope="col">Type</th>}
      <th scope="col">{target ? 'Planned' : 'Amount'}</th>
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
      {!target && <td><time dateTime={entry.date}>{tracker === 'tithe' ? `${monthNames[Number(entry.date.slice(5, 7)) - 1]} ${entry.date.slice(0, 4)}` : entry.date}</time></td>}
      <th scope="row">{entry.category}</th>{contributions && <td>{entry.account || '—'}</td>}
      {contributions && !target && <td>{entry.kind === 'withdrawal' ? 'Withdrawal' : 'Contribution'}</td>}
      <td>{money(financeCents(entry.amount))}</td>
      {tracker === 'debt' && <td>{entry.balance === null ? '—' : money(financeCents(entry.balance))}</td>}
      {tracker === 'tithe' && <td><span className="budget-paid" data-paid={entry.paid}>{entry.paid ? 'Yes' : 'No'}</span></td>}
      {columnCells(columns, entry.id, entry.category)}
      <td><div className="budget-tracker-actions">
        <DetailPanel title={`Edit ${entry.category}`} trigger="Edit" triggerLabel={`Edit ${entry.category}`}>
          {close => <EntryForm tracker={tracker} selection={selection} entry={entry} today={today} target={target} close={close} />}
        </DetailPanel>
        <ConfirmButton className="btn-secondary" confirmationTitle={`Delete ${entry.category}?`}
          confirmLabel="Delete entry" consequence="This removes the tracker entry, not any bank transaction."
          onConfirm={() => remove.mutate(entry.id)} disabled={remove.isPending}>Delete</ConfirmButton>
      </div></td>
    </tr>)}</tbody></table>
  </div>;
  return <section className="budget-tracker" aria-label={`${titles[tracker]} tracker`}>
    <div className="budget-workspace-heading">
      <h2>{titles[tracker]}</h2>
      <DetailPanel title={action} trigger={`+ ${action}`} triggerClassName="btn-primary">
        {close => <EntryForm tracker={tracker} selection={selection} today={today} target={target} close={close} />}
      </DetailPanel>
    </div>
    {contributions && <div className="budget-tracker-switch" role="group" aria-label={`${titles[tracker]} view`}>
      <button type="button" className="btn-secondary" aria-pressed={target} onClick={() => setMode('targets')}>Targets</button>
      <button type="button" className="btn-secondary" aria-pressed={!target} onClick={() => setMode('contributions')}>Contributions</button>
    </div>}
    <p className="budget-tracker-note">{contributions
      ? 'Track money set aside or invested. These records do not change spending, bank balances, or investment values.'
      : 'This tracker does not post expenses or move money. Record the payment in Transactions only if it belongs in spending.'}</p>
    {result.isLoading && <LoadingSpinner message={`Loading ${titles[tracker].toLowerCase()}…`} />}
    {result.error && <ErrorMessage message={financeErrorMessage(result.error)} onRetry={() => void result.refetch()} />}
    {remove.error && <ErrorMessage message={financeErrorMessage(remove.error)} />}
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
        </> : <div><dt>Total payments</dt><dd>{money(sum(() => true))}</dd></div>}
      </dl>
      {!entries.length && <p role="status">No {target ? 'targets' : contributions ? 'contributions or withdrawals' : 'payments'} for this period and currency.</p>}
      {!!lenders.size && <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label="Debt by lender">
        <table className="budget-tracker-table">
          <thead><tr><th scope="col">Bank / lender</th><th scope="col">Total paid</th><th scope="col">Latest reported balance in period</th></tr></thead>
          <tbody>{[...lenders].sort(([, a], [, b]) => a.name.localeCompare(b.name)).map(([key, lender]) =>
            <tr key={key}><th scope="row">{lender.name}</th><td>{money(lender.total)}</td>
              <td>{lender.latest ? `${money(financeCents(lender.latest.balance!))} (${lender.latest.date})` : '—'}</td></tr>)}</tbody>
        </table>
      </div>}
      {tableYear ? <>
        <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label={`${titles[tracker]} by month`}>
          <table className="budget-tracker-table budget-annual-tracker">
            <thead><tr><th scope="col">Category</th><th scope="col">Bank / account</th>{monthNames.map(month => <th key={month} scope="col">{month}</th>)}
              <th scope="col">{totalLabel}</th>{columnHeads(columns)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.key}><th scope="row">{row.category}</th><td>{row.account || '—'}</td>
              {monthNames.map((month, index) => <td key={month}>{row.months[index] === undefined ? '—' : money(row.months[index])}</td>)}
              <td><strong>{money(row.total)}</strong></td>
              {columnCells(columns, `${selection.currency}:annual:${selection.date.slice(0, 4)}:${row.key}`, row.category)}
            </tr>)}</tbody>
            <tfoot><tr><th colSpan={2} scope="row">Total</th>{monthNames.map((month, index) => <td key={month}>
              {money(rows.reduce((sum, row) => sum + (row.months[index] ?? 0n), 0n))}</td>)}<td>{money(added)}</td>
              {columns.map(column => <td key={column.id} />)}</tr></tfoot>
          </table>
        </div>
        {!!entries.length && <details className="budget-tracker-ledger"><summary>Contribution and withdrawal records</summary>{entryTable}</details>}
      </> : tracker === 'debt' && entries.length ? <details className="budget-tracker-ledger" open>
        <summary>Debt payment records</summary>{entryTable}
      </details> : (entries.length > 0 || titheMonths.length > 0) && entryTable}
    </>}
  </section>;
}

function FamilyPayment({ selection, today, close }: { selection: WorkspaceSelection; today: string; close: () => void }) {
  const bounds = workspaceBounds(selection.date, selection.period);
  const [date, setDate] = useState(today >= bounds.from && today <= bounds.to ? today : bounds.from);
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('');
  const [captureId] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () => api.post('/transactions', { capture_id: captureId, transaction_date: date, description: purpose.trim(),
      currency: selection.currency, category: 'Family', type: 'expense', amount }),
    onSuccess: async () => {
      await Promise.all(['budget-planner', 'budget-activity', 'transactions', 'financial-dashboard'].map(key =>
        client.invalidateQueries({ queryKey: [key] })));
      close();
    },
  });
  return <form className="budget-tracker-form" onSubmit={event => {
    event.preventDefault();
    if (purpose.trim() && amountValue(amount) && financeCents(amount) > 0n) save.mutate();
  }}>
    <label>Date<input type="date" required min={bounds.from} max={bounds.to} value={date} onChange={event => setDate(event.target.value)} /></label>
    <label>Purpose<input required maxLength={300} value={purpose} onChange={event => setPurpose(event.target.value)} /></label>
    <label>Amount ({selection.currency})<input required inputMode="decimal" pattern={moneyPattern} value={amount} onChange={event => setAmount(event.target.value)} /></label>
    <button className="btn-primary" disabled={save.isPending}>Save family payment</button>
    {save.error && <ErrorMessage message={financeErrorMessage(save.error)} />}
  </form>;
}

export function BudgetFamily({ selection, today, columns }: { selection: WorkspaceSelection; today: string; columns: WorkspaceColumn[] }) {
  const data = useQuery({
    queryKey: ['budget-planner', 'family-records', selection],
    queryFn: async ({ signal }) => (await api.get<PlanLine[]>('/budgets/planner', { params: selection, signal })).data,
  });
  const records = (Array.isArray(data.data) ? data.data : []).filter(row => row.entry_type === 'expense'
    && (budgetTrackerCategories.family as readonly string[]).includes(categoryKey(row.category)))
    .flatMap(row => row.records ?? []).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const money = (value: bigint) => financeMoneyFromCents(selection.currency, value);
  return <section className="budget-tracker" aria-label="Family payments">
    <div className="budget-workspace-heading"><h2>Family</h2>
      <DetailPanel title="Add family payment" trigger="+ Add payment" triggerClassName="btn-primary">
        {close => <FamilyPayment selection={selection} today={today} close={close} />}
      </DetailPanel>
    </div>
    <p className="budget-tracker-note">Family payments are categorized transactions. The same payment appears in Budget spending only once.</p>
    {data.isLoading && <LoadingSpinner message="Loading family payments…" />}
    {data.error && <ErrorMessage message={financeErrorMessage(data.error)} onRetry={() => void data.refetch()} />}
    {data.isSuccess && <>
      <dl className="budget-tracker-totals"><div><dt>Total family payments</dt><dd>
        {money(records.reduce((total, row) => total + financeCents(row.amount), 0n))}</dd></div></dl>
      {!records.length ? <p>No family payments for this period and currency.</p>
        : <div className="budget-tracker-scroll" tabIndex={0} role="region" aria-label="Family payment records">
          <table className="budget-tracker-table"><thead><tr><th scope="col">Date</th><th scope="col">Purpose</th>
            <th scope="col">Amount</th>{columnHeads(columns)}<th scope="col">Record</th></tr></thead>
            <tbody>{records.map(record => <tr key={record.id}>
              <td><time dateTime={record.date}>{record.date}</time></td><th scope="row">{record.description || 'Family payment'}</th>
              <td>{money(financeCents(record.amount))}</td>{columnCells(columns, record.id, record.description || record.date)}
              <td><Link to={`?view=transactions&transaction=${encodeURIComponent(record.id)}`}>Open transaction</Link></td>
            </tr>)}</tbody>
          </table>
        </div>}
    </>}
  </section>;
}
