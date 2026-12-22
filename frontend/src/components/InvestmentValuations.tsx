import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { financeMoney as money } from '../utils/finance';
import EmptyState from './EmptyState';
import ErrorMessage from './ErrorMessage';
import FinanceRecordCard from './FinanceRecordCard';
import LoadingSpinner from './LoadingSpinner';

export interface Investment {
  id: string;
  name: string;
  type: 'stock' | 'bond' | 'mutual_fund' | 'etf' | 'crypto' | 'real_estate' | 'other';
  symbol: string | null;
  quantity: string;
  purchase_price: string | null;
  current_price: string | null;
  purchase_date: string;
  valuation_date: string | null;
  valuation_stale: boolean;
  automatic_pricing: boolean;
  automatic_price: string | null;
  automatic_price_date: string | null;
  automatic_price_stale: boolean;
  automatic_price_missing: boolean;
  currency: string;
  financial_account_id: string | null;
  account_name: string | null;
  account_archived: boolean | null;
  market_value: string | null;
  cost_basis: string | null;
  gain_loss: string | null;
  notes: string | null;
}

export interface InvestmentTotals {
  currency: string;
  total_investments: number;
  market_value: string | null;
  cost_basis: string | null;
  gain_loss: string | null;
  missing_valuations: number;
  missing_cost_basis: number;
  stale_valuations: number;
  manual_fallbacks: number;
}

export interface InvestmentPriceCheckReport {
  price_date: string;
  started_at: string;
  status: 'checking' | 'finished' | 'provider_error' | 'interrupted';
  tickers: {
    symbol: string;
    close: string | null;
    status: 'updated' | 'checking' | 'not_found' | 'awaiting' | 'unavailable';
    older_close_date: string | null;
    has_manual_price: boolean;
  }[];
}

export function InvestmentPriceCheck({ report }: { report: InvestmentPriceCheckReport }) {
  const updated = report.tickers.filter(ticker => ticker.status === 'updated').length;
  const remaining = report.tickers.length - updated;
  const checking = report.status === 'checking';
  const failed = report.status === 'provider_error' || report.status === 'interrupted';
  const labels = {
    checking: 'Checking',
    not_found: 'No close returned yet',
    awaiting: 'Awaiting price',
    unavailable: 'Could not verify price',
  };
  return <section className="finance-panel" aria-label="Investment price check">
    {checking && <div role="status"><LoadingSpinner size="small" message="Checking closing prices…" /></div>}
    <details>
      <summary>Price check for <time dateTime={report.price_date}>{report.price_date}</time>: {updated} updated
        {remaining > 0 && ` · ${remaining} ${checking ? 'checking' : failed ? 'could not verify' : 'awaiting prices'}`}
      </summary>
      <p className="finance-muted">Last attempt started <time dateTime={report.started_at}>{new Date(report.started_at).toLocaleString()}</time>.</p>
      {report.status === 'provider_error' && <p>The price provider did not return usable data for this attempt.</p>}
      {report.status === 'interrupted' && <p>The price check did not finish.</p>}
      <ul className="dashboard-card-list" role="list">{report.tickers.map(ticker => <li key={ticker.symbol}>
        <strong className="dashboard-card-title">{ticker.symbol}</strong>
        <span className="dashboard-card-value">{ticker.status === 'updated' ? `${money('USD', ticker.close)} closing price` : <>
          {labels[ticker.status]}
          {ticker.older_close_date
            ? <> · Using close from <time dateTime={ticker.older_close_date}>{ticker.older_close_date}</time></>
            : ticker.has_manual_price ? ' · Saved manual price available' : ' · No saved price'}
        </>}</span>
      </li>)}</ul>
    </details>
  </section>;
}

function GainLossAmount({ currency, value, fallback }: { currency: string; value: string | null; fallback?: string }) {
  const formatted = money(currency, value, fallback);
  const change = Number(value);
  if (change > 0) return <span className="investment-gain">+{formatted}</span>;
  if (change < 0) return <span className="investment-loss">{formatted}</span>;
  return formatted;
}

export function InvestmentSummary({ totals }: { totals: InvestmentTotals[] }) {
  if (!totals.length) return null;
  return <section className="finance-panel finance-panel-compact">
    <h2>Portfolio overview</h2>
    <details>
      <summary>How to read gain / loss</summary>
      <p>Gain / loss compares a holding’s value with its recorded cost, not total return.
        Contributions and withdrawals move cash; they are not price gains or losses.
        Dividends and brokerage cash are separate from price changes.</p>
    </details>
    <div className="finance-tile-grid investment-currency-grid">
      {totals.map(total => <section key={total.currency} className="finance-source-row">
      <h3>{total.currency} <span className="finance-muted">· {total.total_investments} {total.total_investments === 1 ? 'holding' : 'holdings'}</span></h3>
      <dl className="finance-metrics">
        <div><dt>{total.missing_valuations && total.market_value !== null ? 'Known value' : 'Market value'}</dt>
          <dd>{money(total.currency, total.market_value, 'Awaiting prices')}</dd></div>
        <div><dt>{total.missing_cost_basis && total.cost_basis !== null ? 'Known amount invested' : 'Amount invested'}</dt>
          <dd>{money(total.currency, total.cost_basis, 'Not recorded')}</dd></div>
        <div><dt>Gain / loss</dt><dd><GainLossAmount currency={total.currency} value={total.gain_loss} fallback="Not available" /></dd></div>
      </dl>
      {total.missing_valuations > 0 && <p className="finance-muted">
        {total.missing_valuations === 1 ? '1 holding is' : `${total.missing_valuations} holdings are`} waiting for a price.
      </p>}
      {total.missing_cost_basis > 0 && <p className="finance-muted">
        Missing purchase cost: {total.missing_cost_basis} of {total.total_investments} holdings.
      </p>}
      {total.stale_valuations > 0 && <p className="finance-muted">Older prices: {total.stale_valuations}</p>}
      {total.manual_fallbacks > 0 && <p className="finance-muted">Using saved manual prices: {total.manual_fallbacks}</p>}
      </section>)}
    </div>
  </section>;
}

const holdingSortOptions = [
  { value: 'account', label: 'Account name' },
  { value: 'market_value', label: 'Market value (highest first)' },
  { value: 'gain_loss', label: 'Gain / loss (highest first)' },
  { value: 'largest_loss', label: 'Gain / loss (largest loss first)' },
] as const;
type HoldingSort = typeof holdingSortOptions[number]['value'];
const holdingTypes = [
  { value: 'all', label: 'All holdings' }, { value: 'stock', label: 'Stock' },
  { value: 'bond', label: 'Bond' }, { value: 'mutual_fund', label: 'Mutual Fund' },
  { value: 'etf', label: 'ETF' }, { value: 'crypto', label: 'Cryptocurrency' },
  { value: 'real_estate', label: 'Real Estate' }, { value: 'other', label: 'Other' },
] as const;
const holdingsPerPage = 25;

interface InvestmentPage {
  holdings: Investment[];
  total: number;
  offset: number;
  accounts: { id: string; name: string | null; currency: string | null; is_archived: boolean | null }[];
}

function holdingAccountLabel(holding: Investment) {
  return holding.financial_account_id
    ? `${holding.account_name} (${holding.currency})${holding.account_archived ? ' — archived' : ''}`
    : 'Holdings without an account';
}

type HoldingActions = {
  onEdit: (holding: Investment) => void; onDelete: (id: string) => void;
};

export function InvestmentBrowser({ reportingDate, onAdd, onEdit, onDelete }: HoldingActions & {
  reportingDate: string; onAdd: () => void;
}) {
  const [type, setType] = useState<typeof holdingTypes[number]['value']>('all');
  const [account, setAccount] = useState('all');
  const [sort, setSort] = useState<HoldingSort>('account');
  const [offset, setOffset] = useState(0);
  const page = useQuery<InvestmentPage>({
    queryKey: ['investments', type, account, sort, offset, reportingDate],
    queryFn: ({ signal }) => api.get<InvestmentPage>('/investments/page', {
      signal,
      params: { type: type === 'all' ? undefined : type, account: account === 'all' ? undefined : account,
        sort, offset, limit: holdingsPerPage },
    }).then(response => response.data),
    placeholderData: keepPreviousData,
    refetchInterval: 5 * 60 * 1000,
  });
  const loading = page.isPending || page.isPlaceholderData;
  const data = page.data;
  const accountOptions = data?.accounts ?? [];
  const clearFilters = () => { setType('all'); setAccount('all'); setOffset(0); };
  return <section className="finance-holdings" aria-labelledby="investment-holdings-heading">
    <h2 id="investment-holdings-heading">Holdings</h2>
    <div className="investment-holding-controls">
      <div>
        <label htmlFor="investment-type-filter">Show</label>
        <select id="investment-type-filter" value={type} onChange={event => {
          const option = holdingTypes.find(item => item.value === event.target.value);
          if (option) { setType(option.value); setOffset(0); }
        }}>
          {holdingTypes.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="holding-account-filter">Account</label>
        <select id="holding-account-filter" value={account} onChange={event => { setAccount(event.target.value); setOffset(0); }}
          disabled={loading}>
          <option value="all">All accounts</option>
          {account !== 'all' && !accountOptions.some(option => option.id === account) &&
            <option value={account}>Selected account (no matching holdings)</option>}
          {accountOptions.map(option =>
            <option key={option.id} value={option.id}>{option.id === 'unlinked' ? 'Holdings without an account'
              : `${option.name} (${option.currency})${option.is_archived ? ' — archived' : ''}`}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="holding-sort">Sort by</label>
        <select id="holding-sort" value={sort} onChange={event => {
          const option = holdingSortOptions.find(item => item.value === event.target.value);
          if (option) { setSort(option.value); setOffset(0); }
        }}>
          {holdingSortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      {(type !== 'all' || account !== 'all') &&
        <button type="button" className="btn-secondary" onClick={clearFilters}>Clear filters</button>}
    </div>
    {sort !== 'account' && <p className="finance-muted">Amounts are sorted within each currency, without conversion.</p>}
    {page.isError && <ErrorMessage message={data
      ? 'Could not refresh investment holdings. Showing the last loaded results.' : 'Could not load investment holdings.'}
      onRetry={() => void page.refetch()} retrying={page.isFetching} />}
    {data && data.total > 0 && <div className="finance-actions">
      {!loading && <p role="status">Showing {data.offset + 1}–{data.offset + data.holdings.length} of {data.total} matching holdings</p>}
      {data.total > holdingsPerPage && <nav aria-label="Holdings pages" className="finance-actions">
        <button type="button" className="btn-secondary" disabled={data.offset === 0}
          aria-disabled={loading || data.offset === 0}
          onClick={() => { if (!loading) setOffset(Math.max(0, data.offset - holdingsPerPage)); }}>Previous</button>
        <button type="button" className="btn-secondary" disabled={data.offset + data.holdings.length >= data.total}
          aria-disabled={loading || data.offset + data.holdings.length >= data.total}
          onClick={() => { if (!loading) setOffset(data.offset + holdingsPerPage); }}>Next</button>
      </nav>}
    </div>}
    {loading ? <LoadingSpinner message="Loading investments..." size="large" />
      : data && data.total > 0 ? <InvestmentHoldings investments={data.holdings} sort={sort} onEdit={onEdit} onDelete={onDelete} />
      : page.isSuccess && (type !== 'all' || account !== 'all'
        ? <p role="status">No holdings match these filters.</p>
        : <EmptyState icon="📈" title="No investments yet" message="Start tracking your investment portfolio."
            actionLabel="Add Investment" onAction={onAdd} />)}
  </section>;
}

export function InvestmentHoldings({ investments, sort = 'account', onEdit, onDelete }: HoldingActions & {
  investments: Investment[]; sort?: HoldingSort;
}) {
  return <div className="investments-list">{investments.map(holding => <FinanceRecordCard key={holding.id} title={holding.name}
      summary={<>
        <span>{money(holding.currency, holding.market_value, 'Awaiting price')}</span>
        <small>{[holding.symbol, holding.automatic_price_date
          ? holding.automatic_price_stale ? 'Older close' : 'Daily close'
          : holding.valuation_stale && holding.valuation_date ? 'Stale manual price' : holding.valuation_date ? 'Manual price' : null]
          .filter(Boolean).join(' · ') || holding.type.replace('_', ' ')}</small>
        <small className="holding-account">{holdingAccountLabel(holding)}</small>
        {(sort === 'gain_loss' || sort === 'largest_loss') && <small>
          Gain / loss: <GainLossAmount currency={holding.currency} value={holding.gain_loss} fallback="Not available" />
        </small>}
      </>}>{close => <article className="investment-card">
      <div className="finance-panel-heading">
        <div><h4>{holding.name}</h4>
          <p className="finance-muted">{[holding.symbol, holding.type.replace('_', ' '), `${holding.quantity.replace(/(?:\.0+|(\.\d*?)0+)$/, '$1')} units`].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="finance-value">
          <small>Market value</small>
          <strong>{money(holding.currency, holding.market_value, 'Awaiting price')}</strong>
        </div>
      </div>
      {holding.automatic_pricing && holding.automatic_price_date && <p>
        <span className="finance-badge">{holding.automatic_price_stale ? 'Older close' : 'Daily close'}</span>{' '}
        {money(holding.currency, holding.automatic_price)} · <time dateTime={holding.automatic_price_date}>{holding.automatic_price_date}</time> · Massive
      </p>}
      {(!holding.automatic_pricing || !holding.automatic_price_date) && (holding.valuation_date ? <p>Manual price: {money(holding.currency, holding.current_price)} as of{' '}
        <time dateTime={holding.valuation_date}>{holding.valuation_date}</time>
        {holding.valuation_stale && ' (older than 30 days)'}
        {holding.automatic_pricing && ' · Used until a daily close is available'}</p>
        : <p className="finance-muted">{holding.automatic_pricing
          ? holding.automatic_price_missing ? `No close found for ${holding.symbol}. Check the U.S. ticker.` : 'Checking for the latest U.S. close.'
          : 'Add a dated price to calculate this holding’s value.'}
        {holding.current_price !== null && ` Saved price: ${money(holding.currency, holding.current_price)} (add a date to use it).`}</p>)}
      <div className="finance-card-footer">
        <div>
          <h4>Holding details</h4>
          <p>Amount invested: {money(holding.currency, holding.cost_basis, 'Not recorded')}</p>
          <p>Gain / loss: <GainLossAmount currency={holding.currency} value={holding.gain_loss} /></p>
          {holding.purchase_price !== null && <p>Purchase price per unit: {money(holding.currency, holding.purchase_price)}</p>}
          <p>Purchase date: <time dateTime={holding.purchase_date}>{holding.purchase_date}</time></p>
          {holding.notes && <p>{holding.notes}</p>}
        </div>
        <div className="finance-actions">
          <button onClick={() => { close(); onEdit(holding); }} className="btn-secondary" aria-label={`Edit ${holding.name}`}>Edit</button>
          <button onClick={() => onDelete(holding.id)} className="btn-secondary" aria-label={`Delete ${holding.name}`}>Delete</button>
        </div>
      </div>
    </article>}</FinanceRecordCard>)}</div>;
}
