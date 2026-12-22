import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { financeErrorMessage, financeMoney, refreshFinance } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import DetailPanel from './DetailPanel';
import type { BudgetSelection } from './BudgetPlanner';

type CashAccount = { id: string; name: string; account_type: string; currency: string; is_archived: boolean };
type Reading = { id: number; balance: string; balance_as_of: string; recorded_at: string };
type Balances = {
  start_date: string;
  opening_date: string;
  period_end: string;
  end_date: string | null;
  missing_opening: number;
  missing_closing: number;
  beginning_balance: string | null;
  money_in: string;
  money_out: string;
  net_change: string;
  ending_balance: string | null;
  recorded_ending: string | null;
  difference: string | null;
};

function RecordBalance({ accountId, result, currency }: { accountId: string; result: Balances; currency: string }) {
  const [expanded, setExpanded] = useState(false);
  const [boundary, setBoundary] = useState('opening');
  const [amount, setAmount] = useState('');
  const client = useQueryClient();
  const date = boundary === 'opening' ? result.opening_date : result.end_date;
  const history = useQuery({
    queryKey: ['financial-account', accountId],
    queryFn: async ({ signal }) => (await api.get<{ balance_history: Reading[] }>(`/financial-accounts/${accountId}`, { signal })).data,
    enabled: expanded,
  });
  const readings = history.data?.balance_history;
  const save = useMutation({
    mutationFn: async ({ balance_as_of, balance }: { balance_as_of: string; balance: string }) =>
      api.post(`/financial-accounts/${accountId}/balances`, { balance_as_of, balance }),
    onSuccess: async () => {
      await refreshFinance(client, 'accounts');
      setAmount('');
    },
  });
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Record a statement balance</summary>
    <form className="budget-planner-controls" onSubmit={event => {
      event.preventDefault();
      if (date && !save.isPending) save.mutate({ balance_as_of: date, balance: amount });
    }}>
      <label>Statement date <select value={boundary} disabled={save.isPending} onChange={event => { setBoundary(event.target.value); save.reset(); }}>
        <option value="opening">Day before period ({result.opening_date})</option>
        <option value="closing">Closing date ({result.end_date})</option>
      </select></label>
      <label>End-of-day statement balance ({currency}) <input required inputMode="decimal" pattern="-?(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?"
        disabled={save.isPending} value={amount} onChange={event => { setAmount(event.target.value); save.reset(); }} /></label>
      <button className="btn-secondary" type="submit" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save statement balance'}</button>
    </form>
    {!history.isSuccess || readings?.some(reading => reading.balance_as_of === date)
      ? <p>{history.isSuccess ? 'Adds a reading; keeps the previous one.' : 'If this date already has a reading, saving keeps the previous one.'}</p> : null}
    {history.error && <ErrorMessage message={financeErrorMessage(history.error)} onRetry={() => void history.refetch()} />}
    <DetailPanel title="Statement balance history" trigger="View balance history">{() => <>
      <p>Newest dates first. When a date has multiple readings, the most recently added comes first and is used in the balance calculation.</p>
      {history.isLoading && <LoadingSpinner message="Loading balance history..." />}
      {history.error && <ErrorMessage message={financeErrorMessage(history.error)} onRetry={() => void history.refetch()} />}
      {readings?.length ? <ul className="dashboard-card-list" role="list">
        {readings.map(reading => <li key={reading.id}>
          <strong><time dateTime={reading.balance_as_of}>{reading.balance_as_of}</time> · {financeMoney(currency, reading.balance)}</strong>
          <br />Added <time dateTime={reading.recorded_at}>{new Date(reading.recorded_at).toLocaleString()}</time>
        </li>)}
      </ul> : history.isSuccess && <p>No statement balances recorded.</p>}
    </>}</DetailPanel>
    {save.isError && <p role="alert">{financeErrorMessage(save.error)}</p>}
    {save.isSuccess && <p role="status">Statement balance saved.</p>}
  </details>;
}

export default function BudgetBalances({ selection, today }: { selection: BudgetSelection; today: string }) {
  const [selected, setSelected] = useState<string[] | null>(null);
  const [showAccounts, setShowAccounts] = useState(false);
  const accountsListId = useId();
  const accounts = useQuery({
    queryKey: ['financial-accounts', true],
    queryFn: async () => (await api.get<CashAccount[]>('/financial-accounts?include_archived=true')).data,
  });
  const available = (accounts.data ?? []).filter(account =>
    account.currency === selection.currency && ['checking', 'savings', 'cash'].includes(account.account_type));
  const ids = available.filter(account => selected === null ? !account.is_archived : selected.includes(account.id))
    .map(account => account.id).sort();
  const balance = useQuery({
    queryKey: ['budget-balances', selection, today, ids],
    queryFn: async ({ signal }) => (await api.get<Balances>('/budgets/planner/balances', {
      params: { ...selection, accounts: ids.join(',') }, signal,
    })).data,
    enabled: accounts.isSuccess && ids.length > 0,
  });
  const result = balance.data;
  const money = (value: string | null) => financeMoney(selection.currency, value);

  return <section className="budget-balance-panel" aria-labelledby="budget-balances-title">
    <h4 id="budget-balances-title">Beginning and ending balances</h4>
    {accounts.isLoading && <LoadingSpinner message="Loading cash accounts..." />}
    {accounts.error && <ErrorMessage message={financeErrorMessage(accounts.error)} onRetry={() => void accounts.refetch()} />}
    {accounts.isSuccess && (available.length === 0 ? <p>No checking, savings, or cash accounts in {selection.currency}. Add one in Finance → Accounts.</p> :
      <>
        <button type="button" className="btn-secondary" aria-expanded={showAccounts} aria-controls={accountsListId}
          onClick={() => setShowAccounts(value => !value)}>
          {showAccounts ? 'Hide' : 'Show'} cash accounts ({ids.length} selected)
        </button>
        <div id={accountsListId} hidden={!showAccounts}>
          <fieldset className="budget-balance-accounts">
            <legend>Cash accounts</legend>
            {available.map(account => <label key={account.id}>
              <input type="checkbox" checked={ids.includes(account.id)} onChange={event => {
                setSelected(event.target.checked ? [...ids, account.id] : ids.filter(id => id !== account.id));
              }} /> {account.name}{account.is_archived && ' (archived)'}
            </label>)}
          </fieldset>
        </div>
      </>)}
    {!!available.length && !ids.length && <p>Select at least one account to show balances.</p>}
    {balance.isLoading && <LoadingSpinner message="Calculating balances..." />}
    {balance.error && <ErrorMessage message={financeErrorMessage(balance.error)} onRetry={() => void balance.refetch()} />}
    {result && !balance.error && (result.end_date === null ? <p>This period hasn’t started. Actual balances aren’t available yet.</p> : <>
      <p>{result.start_date} to {result.end_date}{result.end_date < result.period_end && ` · To date (period ends ${result.period_end})`}</p>
      <dl className="finance-metrics">
        <div><dt>Beginning balance</dt><dd>{money(result.beginning_balance)}</dd></div>
        <div><dt>Money added</dt><dd>{money(result.money_in)}</dd></div>
        <div><dt>Money used</dt><dd>{money(result.money_out)}</dd></div>
        <div><dt>Net change</dt><dd>{money(result.net_change)}</dd></div>
        <div><dt>Calculated ending balance</dt><dd>{money(result.ending_balance)}</dd></div>
        <div><dt>Recorded closing balance</dt><dd>{money(result.recorded_ending)}</dd></div>
        <div><dt>Difference (recorded minus calculated)</dt><dd>{money(result.difference)}</dd></div>
      </dl>
      {result.missing_opening > 0 && <p>An opening balance is missing for {result.missing_opening} selected {result.missing_opening === 1 ? 'account' : 'accounts'}. Record a statement balance on {result.opening_date} or earlier to calculate the ending balance.</p>}
      {result.missing_closing > 0 && <p>For a closing comparison, record a balance dated {result.end_date} for every selected account.</p>}
      {ids.length === 1 && <RecordBalance key={`${ids[0]}:${result.opening_date}:${result.end_date}`} accountId={ids[0]} result={result} currency={selection.currency} />}
      <details>
        <summary>How balances are calculated</summary>
        <p>Opening balances use the latest reading on or before {result.opening_date}, plus subsequent linked activity before this period.
          Only linked transactions count. Transfers within the selected {selection.currency} accounts cancel out.</p>
      </details>
    </>)}
  </section>;
}
