import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import {
  liveNetWorthPath as path, useLiveNetWorth, type CurrencyTotal, type LiveNetWorthReport,
  type NetWorthLine, type NetWorthSource,
} from '../hooks/useLiveNetWorth';
import { financeCents, financeErrorMessage, financeMoney as money, financeMoneyFromCents, refreshFinance } from '../utils/finance';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';
import FinanceRecordCard from './FinanceRecordCard';
import ShortHelp from './ShortHelp';

const choices = [
  ['', 'Use account total if recorded'],
  ['balance', 'Use recorded account total'],
  ['holdings', 'Use linked holdings only'],
  ['cash_and_holdings', 'Use linked holdings + recorded cash'],
] as const;
const labels: Record<NetWorthLine['source'], string> = {
  balance: 'Recorded balance', amount_owed: 'Recorded amount owed', holdings: 'Tracked through holdings',
  estimated_balance: 'Estimated from activity after recorded balance dated',
  brokerage_cash: 'Recorded brokerage cash', market_close: 'U.S. market close', manual_price: 'Manual valuation',
  missing_price: 'No dated price', insurance_cash_value: 'Insurance cash value',
};

type Change = { id: string; kind: 'account'; source: NetWorthSource | null } |
  { id: string; kind: 'holding'; standalone: boolean | null };

function Totals({ totals, live = false }: { totals: CurrencyTotal[]; live?: boolean }) {
  return <>{totals.map(total => <section key={total.currency} className="finance-currency">
    {!live && <h3>{total.currency}</h3>}
    <dl className="finance-metrics net-worth-metrics" aria-label={`${total.currency} net worth totals`}>
      <div><dt>Total assets</dt><dd>{money(total.currency, total.assets, '—')}</dd></div>
      <div><dt>Total liabilities</dt><dd>{money(total.currency, total.liabilities, '—')}</dd></div>
      <div data-net-tone={total.net === null ? 'neutral' : financeCents(total.net) < 0n ? 'negative' : 'positive'}>
        <dt>{total.missing || total.review ? 'Known net worth' : 'Net worth'}</dt><dd>{money(total.currency, total.net, 'Awaiting values')}</dd>
      </div>
    </dl>
    {!!total.estimated && <p className="finance-muted">Includes estimated cash balances. Amounts owed and investment balances are not adjusted by transactions.</p>}
    {(total.missing > 0 || total.review > 0 || total.stale > 0) && <p className="finance-muted">
      {[
        total.missing > 0 && `${total.missing} missing ${total.missing === 1 ? 'value' : 'values'}`,
        total.review > 0 && `${total.review} to review`,
        total.stale > 0 && `${total.stale} ${total.stale === 1 ? 'value is' : 'values are'} outdated`,
      ].filter(Boolean).join(' · ')}
    </p>}
  </section>)}</>;
}

function BalanceBreakdown({ lines, currency }: { lines: NetWorthLine[]; currency: string }) {
  const assets = new Map<string, bigint>();
  const liabilities = new Map<string, bigint>();
  for (const line of lines) {
    if (line.status !== 'included' || line.value === null) continue;
    const value = financeCents(line.value);
    const label = line.kind === 'insurance' ? 'Life insurance cash value'
      : line.kind === 'holding' || line.account_mode || line.account_type === 'investment' ? 'Investments'
        : line.account_type === 'savings' ? 'Savings accounts'
          : line.account_type === 'credit_card' ? 'Credit cards'
            : line.account_type === 'loan' ? 'Loans'
              : line.source === 'amount_owed' ? 'Amounts owed' : 'Other cash accounts';
    const groups = value < 0n ? liabilities : assets;
    groups.set(label, (groups.get(label) ?? 0n) + (value < 0n ? -value : value));
  }
  return <section className="net-worth-breakdown" aria-labelledby="net-worth-breakdown-heading">
    <div className="section-help">
      <h3 id="net-worth-breakdown-heading">Balance breakdown</h3>
      <ShortHelp term="how savings are counted">Savings account balances count as cash assets, not investments. Savings goals and Budget entries are not counted separately.</ShortHelp>
    </div>
    <div className="net-worth-breakdown-grid">
      {([['Assets', assets], ['Liabilities', liabilities]] as const).map(([title, groups]) => <div key={title}>
        <h4>{title}</h4>
        {groups.size ? <dl>{[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{financeMoneyFromCents(currency, value)}</dd></div>
        ))}</dl> : <p className="finance-muted">No recorded {title.toLowerCase()} counted.</p>}
      </div>)}
    </div>
  </section>;
}

function NetWorthLine({ line, onChange, pending }: {
  line: NetWorthLine; onChange: (change: Change) => void; pending: boolean;
}) {
  const status = line.status === 'review'
    ? line.kind === 'holding' ? 'Check whether this holding is already in a brokerage balance' : 'No linked holdings to count'
    : line.status === 'covered'
      ? line.kind === 'holding' ? 'Not counted separately' : 'Recorded balance not counted'
      : line.status === 'archived' ? 'Archived account — not counted'
      : line.value === null ? 'Missing value' : line.stale ? 'Counted · outdated' : 'Counted';
  return <li className="finance-source-row">
    <div>
      <strong>{line.name}</strong>
      <p className="finance-muted">{labels[line.source]}{line.value_date && <> · <time dateTime={line.value_date}>{line.value_date}</time></>}</p>
      <p className="finance-muted">{status}</p>
    </div>
    <div className="finance-value">
      <strong>{money(line.currency, line.value, '—')}</strong>
      {line.account_mode && <select aria-label={`How to count ${line.name}`} value={line.account_choice ?? ''} disabled={pending}
        onChange={event => {
          const value = choices.find(([key]) => key === event.target.value)?.[0];
          if (value !== undefined) onChange({ id: line.id, kind: 'account', source: value || null });
        }}>
        {choices.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>}
      {line.unlinked && <select aria-label={`How to count ${line.name}`} disabled={pending}
        value={line.standalone === null ? '' : line.standalone ? 'standalone' : 'covered'}
        onChange={event => onChange({ id: line.id, kind: 'holding', standalone: event.target.value === '' ? null : event.target.value === 'standalone' })}>
        <option value="">Check for possible overlap</option>
        <option value="standalone">Count separately</option>
        <option value="covered">Already covered — exclude</option>
      </select>}
    </div>
  </li>;
}

export default function LiveNetWorth({ reportingDate }: { reportingDate: string }) {
  const client = useQueryClient();
  const [currency, setCurrency] = useState('');
  const [breakdownOpen, setBreakdownOpen] = useState<boolean>();
  const live = useLiveNetWorth(reportingDate);
  const snapshots = useQuery<{ snapshot_date: string; report: LiveNetWorthReport }[]>({
    queryKey: ['live-net-worth-snapshots'],
    queryFn: () => api.get(`${path}/snapshots`).then(response => response.data),
  });
  const change = useMutation({
    mutationFn: async (input: Change) => {
      if (input.kind === 'account') await api.patch(`${path}/accounts/${input.id}`, { source: input.source });
      else await api.patch(`${path}/holdings/${input.id}`, { standalone: input.standalone });
    },
    onSuccess: () => refreshFinance(client, 'liveNetWorth'),
  });
  const save = useMutation({
    mutationFn: () => api.post(`${path}/snapshots`),
    onSuccess: () => client.invalidateQueries({ queryKey: ['live-net-worth-snapshots'] }),
  });
  const report = live.data;
  const total = report?.currencies.find(row => row.currency === currency)
    ?? report?.currencies.find(row => row.currency === 'USD') ?? report?.currencies[0];
  const showBreakdown = breakdownOpen ?? report?.currencies.some(total => total.review > 0) ?? false;
  const canSave = report?.currencies.some(total => total.net !== null) && report.currencies.every(total => !total.missing && !total.review);
  const savedToday = snapshots.data?.some(item => item.snapshot_date === report?.as_of);

  return <section className="finance-panel net-worth-live" aria-label="Live net worth">
    <div className="finance-panel-heading">
      <div>
        <div className="section-help"><h3>Live net worth</h3>
          <ShortHelp term="what live net worth counts">Live net worth uses recorded account balances, investments, and insurance cash values, minus amounts owed. No re-entry is needed.</ShortHelp>
        </div>
        {report && <p className="finance-muted">As of <time dateTime={report.as_of}>{report.as_of}</time> (UTC) · Currencies are shown separately.</p>}
      </div>
      {canSave && <button className="btn-primary" type="button" disabled={save.isPending || change.isPending || savedToday}
        onClick={() => save.mutate()}>{savedToday ? 'Saved for today' : save.isPending ? 'Saving…' : 'Save as snapshot'}</button>}
    </div>
    {live.isPending ? <LoadingSpinner message="Calculating live net worth..." /> :
      live.isError ? <ErrorMessage message={financeErrorMessage(live.error)} onRetry={() => { void live.refetch(); }} /> :
      report?.lines.length ? <>
        <div className="net-worth-currencies" role="group" aria-label="Live net worth currency">
          {report.currencies.map(row => <button type="button" key={row.currency} className="btn-secondary"
            aria-pressed={row.currency === total?.currency} onClick={() => setCurrency(row.currency)}>{row.currency}</button>)}
        </div>
        {total && <>
          <Totals totals={[total]} live />
          <BalanceBreakdown currency={total.currency} lines={report.lines.filter(line => line.currency === total.currency)} />
        </>}
        <details open={showBreakdown} onToggle={event => {
          if (event.currentTarget.open !== showBreakdown) setBreakdownOpen(event.currentTarget.open);
        }}>
          <summary>Sources and counting settings</summary>
          <p className="finance-muted">A brokerage total can already include the holdings. Only choose cash plus holdings if the recorded balance is cash alone.</p>
          <ul className="finance-sources">{report.lines.map(line => (
            <NetWorthLine key={`${line.kind}-${line.id}`} line={line} pending={change.isPending} onChange={input => {
              setBreakdownOpen(true);
              change.mutate(input);
            }} />
          ))}</ul>
        </details>
      </> : <p>Add an account balance, investment, or insurance cash value to see your live net worth.</p>}
    {(change.error || save.error) && <ErrorMessage message={financeErrorMessage(change.error || save.error)} />}
    {snapshots.isError && <ErrorMessage message={financeErrorMessage(snapshots.error)} onRetry={() => { void snapshots.refetch(); }} />}
    {snapshots.data && snapshots.data.length > 0 && <details>
      <summary>Saved live snapshots ({snapshots.data.length})</summary>
      <div className="networth-list">
        {snapshots.data.map(item => <FinanceRecordCard key={item.snapshot_date}
          title={`Live snapshot · ${item.snapshot_date}`}
          summary={<span>{item.report.currencies.map(total =>
            `${money(total.currency, total.net, `${total.currency} awaiting values`)}${total.missing || total.review ? ' (partial)' : ''}`
          ).join(' · ')}</span>}>
          {() => <Totals totals={item.report.currencies} />}
        </FinanceRecordCard>)}
      </div>
    </details>}
  </section>;
}
