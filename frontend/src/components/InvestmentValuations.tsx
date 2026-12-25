import { useId, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { financialCurrencies, financeErrorMessage, financeMoney as money } from '../utils/finance';
import EmptyState from './EmptyState';
import ErrorMessage from './ErrorMessage';
import CardActions from './CardActions';
import FinanceLayoutToggle from './FinanceLayoutToggle';
import DetailPanel from './DetailPanel';
import LoadingSpinner from './LoadingSpinner';
import ShortHelp from './ShortHelp';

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

export function InvestmentPriceCheck({ report, expanded }: { report: InvestmentPriceCheckReport; expanded?: boolean }) {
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
    <details open={expanded}>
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
  if (change > 0) return <span className="investment-gain"><span aria-hidden="true">↑</span> +{formatted}</span>;
  if (change < 0) return <span className="investment-loss"><span aria-hidden="true">↓</span> {formatted}</span>;
  return formatted;
}

export function InvestmentSummary({ totals }: { totals: InvestmentTotals[] }) {
  if (!totals.length) return null;
  return <section className="investment-portfolio-summary" aria-labelledby="portfolio-overview-title">
    <div className="investment-summary-heading">
      <h2 id="portfolio-overview-title">Portfolio overview</h2>
      <ShortHelp term="unrealized gain / loss">The current value of holdings minus their recorded purchase cost.
        This does not include realized gains, dividends, fees, or cash flows and is not total return.</ShortHelp>
    </div>
    <div className="investment-portfolio-currencies">
      {totals.map(total => <section key={total.currency} className="investment-currency-card">
      <h3>{total.currency} portfolio <span className="finance-muted">· {total.total_investments} {total.total_investments === 1 ? 'holding' : 'holdings'}</span></h3>
      <dl className="finance-metrics">
        <div><dt>{total.missing_valuations && total.market_value !== null ? 'Known value' : 'Market value'}</dt>
          <dd>{money(total.currency, total.market_value, 'Awaiting prices')}</dd></div>
        <div><dt>{total.missing_cost_basis && total.cost_basis !== null ? 'Known purchase cost' : 'Purchase cost'}</dt>
          <dd>{money(total.currency, total.cost_basis, 'Not recorded')}</dd></div>
        <div><dt>Unrealized gain / loss</dt><dd><GainLossAmount currency={total.currency} value={total.gain_loss} fallback="Not available" /></dd></div>
      </dl>
      {total.missing_valuations > 0 && <p className="investment-data-warning">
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

interface InvestmentCashReport {
  start_date: string;
  end_date: string;
  flows: { currency: string; contributions: string | null; withdrawals: string | null; dividends: string | null }[];
  brokerage_cash: { id: string; name: string; currency: string; balance: string | null; balance_date: string | null }[];
}

export function InvestmentCashActivity({ reportingDate, ownerId, scope, currency }: {
  reportingDate: string; ownerId?: string; scope?: { start_date: string; end_date: string }; currency?: string;
}) {
  const report = useQuery({
    queryKey: ['investment-cash-activity', reportingDate, ownerId, scope, currency],
    queryFn: async ({ signal }) => (await api.get<InvestmentCashReport>('/investments/cash-activity', { signal, params: { ...scope, currency } })).data,
  });
  return <section className="finance-panel finance-panel-compact investment-cash-activity" aria-labelledby="investment-activity-title">
    <h3 id="investment-activity-title">Investment cash activity</h3>
    <div className="section-help">
      <h3>Recorded cash movements</h3>
      <ShortHelp term="investment cash activity">Contributions and withdrawals are recorded transfers between an investment account and a non-investment account. Dividends are income categorized as Dividend or Dividends in an investment account. Transfers between investment accounts and preview-only trades are excluded.</ShortHelp>
    </div>
    {report.isPending ? <LoadingSpinner message="Loading investment cash activity..." />
      : report.isError ? <ErrorMessage message={financeErrorMessage(report.error)} onRetry={() => void report.refetch()} />
      : <>
        <p className="finance-muted">{scope ? 'Selected period' : 'Year to date'}: {report.data.start_date} – {report.data.end_date} (UTC){currency && ` · ${currency}`}</p>
        {report.data.flows.length ? <div className="finance-tile-grid investment-currency-grid">
          {report.data.flows.map(flow => <section key={flow.currency} className="finance-source-row" aria-label={`${flow.currency} investment cash activity`}>
            <h3>{flow.currency}</h3>
            <dl className="finance-metrics">
              <div><dt>Contributions</dt><dd>{money(flow.currency, flow.contributions, 'Not recorded')}</dd></div>
              <div><dt>Withdrawals</dt><dd>{money(flow.currency, flow.withdrawals, 'Not recorded')}</dd></div>
              <div><dt>Dividends</dt><dd>{money(flow.currency, flow.dividends, 'Not recorded')}</dd></div>
            </dl>
          </section>)}
        </div> : <p>No linked investment transfers or categorized dividends recorded for this period.</p>}
        <div className="section-help">
          <h3>Brokerage cash</h3>
          <ShortHelp term="brokerage cash">Only accounts set to Cash and holdings are shown. Each amount is the last recorded cash balance, not the full brokerage account value or an estimate from transactions.</ShortHelp>
        </div>
        {report.data.brokerage_cash.length ? <dl className="finance-metrics">
          {report.data.brokerage_cash.map(account => <div key={account.id}>
            <dt>{account.name} · {account.currency}</dt>
            <dd>{money(account.currency, account.balance, 'Not recorded')}
              {account.balance_date && <small> · as of <time dateTime={account.balance_date}>{account.balance_date}</time></small>}
            </dd>
          </div>)}
        </dl> : <p>No investment accounts are set to track cash separately from holdings.</p>}
      </>}
  </section>;
}

const holdingSortOptions = [
  { value: 'account', label: 'Account name' },
  { value: 'market_value', label: 'Market value (highest first)' },
  { value: 'gain_loss', label: 'Unrealized gain / loss (highest first)' },
  { value: 'largest_loss', label: 'Unrealized gain / loss (largest loss first)' },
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
  onEdit: (holding: Investment) => void; renderDelete: (holding: Investment) => ReactNode;
};

interface PriceHistoryPeriod {
  days: number;
  comparison: { from_date: string; to_date: string; from_price: number; to_price: number; change: number } | null;
}

const historyPercent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const historyPrice = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });

function HoldingPriceHistory({ id, symbol }: { id: string; symbol: string }) {
  const periodId = useId();
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState('30');
  const history = useQuery({
    queryKey: ['investment-price-history', id, symbol],
    queryFn: async ({ signal }) => (await api.get<PriceHistoryPeriod[]>(`/investments/${id}/price-history`, { signal })).data,
    enabled: open,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const comparison = history.data?.find(row => String(row.days) === period)?.comparison;
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Price history</summary>
    <p>Split-adjusted closing prices for {symbol}. This is the change in the ticker’s price, not your holding’s gain or total return. Dividends are excluded.</p>
    <label htmlFor={periodId}>Period</label>{' '}
      <select id={periodId} value={period} onChange={event => setPeriod(event.target.value)}>
        <option value="30">30 days</option>
        <option value="90">90 days</option>
        <option value="365">365 days</option>
      </select>
    {open && (history.isPending ? <LoadingSpinner message="Loading price history..." />
      : history.isError ? <ErrorMessage message={financeErrorMessage(history.error)} onRetry={() => void history.refetch()} />
      : comparison ? <p>
        <strong>{historyPercent.format(comparison.change)} price change</strong>
        <br />{historyPrice.format(comparison.from_price)} on <time dateTime={comparison.from_date}>{comparison.from_date}</time>
        {' to '}{historyPrice.format(comparison.to_price)} on <time dateTime={comparison.to_date}>{comparison.to_date}</time>
      </p> : <p>Not enough comparable closing prices for this period.</p>)}
  </details>;
}

export function InvestmentBrowser({ reportingDate, currency, onCurrency, onEdit, renderDelete, grid, onToggleLayout }: HoldingActions & {
  reportingDate: string; currency: string; onCurrency: (currency: string) => void; grid: boolean; onToggleLayout: () => void;
}) {
  const [type, setType] = useState<typeof holdingTypes[number]['value']>('all');
  const [account, setAccount] = useState('all');
  const [sort, setSort] = useState<HoldingSort>('account');
  const [offset, setOffset] = useState(0);
  const page = useQuery<InvestmentPage>({
    queryKey: ['investments', type, account, sort, offset, reportingDate, currency],
    queryFn: ({ signal }) => api.get<InvestmentPage>('/investments/page', {
      signal,
      params: { type: type === 'all' ? undefined : type, account: account === 'all' ? undefined : account,
        currency: currency === 'all' ? undefined : currency, sort, offset, limit: holdingsPerPage },
    }).then(response => response.data),
    placeholderData: keepPreviousData,
    refetchInterval: 5 * 60 * 1000,
  });
  const loading = page.isPending || page.isPlaceholderData;
  const data = page.data;
  const accountOptions = data?.accounts ?? [];
  const clearFilters = () => { setType('all'); setAccount('all'); setOffset(0); };
  return <section className="finance-holdings" aria-labelledby="investment-holdings-heading">
    <div className="investment-holdings-heading">
      <h2 id="investment-holdings-heading">{currency === 'all' ? 'Holdings' : `${currency} holdings`}</h2>
      <FinanceLayoutToggle grid={grid} onToggle={onToggleLayout} />
    </div>
    <div className="investment-holding-controls">
      <label>Holding currency <select value={currency} onChange={event => onCurrency(event.target.value)}>
        <option value="all">All currencies</option>
        {financialCurrencies.map(code => <option key={code}>{code}</option>)}
      </select></label>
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
      : data && data.total > 0 ? <InvestmentHoldings grid={grid} investments={data.holdings} onEdit={onEdit} renderDelete={renderDelete} />
      : page.isSuccess && (type !== 'all' || account !== 'all' || currency !== 'all'
        ? <p role="status">No holdings match these filters.</p>
        : <EmptyState icon="📈" title="No investments yet" message="Start tracking your investment portfolio." />)}
  </section>;
}

export function InvestmentHoldings({ investments, onEdit, renderDelete, grid = false }: HoldingActions & {
  investments: Investment[]; grid?: boolean;
}) {
  return <>
    <table className="investment-ledger" data-grid={grid || undefined} role="table" aria-label="Investment holdings">
      <thead role="rowgroup"><tr role="row">
        {['Holding', 'Account', 'Market value', 'Gain / loss', 'Price status', 'Actions'].map(column =>
          <th key={column} scope="col" role="columnheader">{column}</th>)}
      </tr></thead>
      <tbody role="rowgroup">{investments.map(holding => {
        const closeDate = holding.automatic_pricing ? holding.automatic_price_date : null;
        const valueDate = closeDate ?? holding.valuation_date;
        const priceStatus = holding.market_value == null ? 'Awaiting price'
          : closeDate ? holding.automatic_price_stale ? 'Older close' : 'Daily close'
            : holding.valuation_stale ? 'Stale manual price' : 'Manual price';
        return <tr key={holding.id} role="row">
          <th scope="row" role="rowheader" className="investment-ledger-holding">
            <DetailPanel title={holding.name} centered triggerLabel={holding.name}
              triggerClassName="investment-holding-trigger" trigger={<>
                <strong>{holding.name}</strong>
                <small>{[holding.symbol, holdingTypes.find(({ value }) => holding.type === value)?.label].filter(Boolean).join(' · ')}</small>
              </>}>{() => <HoldingDetails holding={holding} />}</DetailPanel>
          </th>
          <td role="cell" className="investment-ledger-account">
            {grid && <small aria-hidden="true">Account</small>}{holdingAccountLabel(holding)}</td>
          <td role="cell" className="investment-ledger-value"><small className="investment-mobile-label" aria-hidden="true">Market value</small>
            <strong>{money(holding.currency, holding.market_value, '—')}</strong>
            <small>{holding.currency}</small></td>
          <td role="cell" className="investment-ledger-gain">
            <small className="investment-mobile-label" aria-hidden="true">Gain / loss</small>
            <GainLossAmount currency={holding.currency} value={holding.gain_loss} fallback="—" />
          </td>
          <td role="cell" className="investment-ledger-price">
            <span className="investment-price-badge" data-warning={holding.market_value == null || (closeDate ? holding.automatic_price_stale : holding.valuation_stale)}>{priceStatus}</span>
            {holding.market_value != null && valueDate && <small><time dateTime={valueDate}>{valueDate}</time></small>}
          </td>
          <td role="cell" className="investment-ledger-actions">
            <CardActions name={holding.name}>{close => <>
              <button type="button" onClick={() => { close(); onEdit(holding); }} className="btn-secondary" aria-label={`Edit ${holding.name}`}>Edit</button>
              {renderDelete(holding)}
            </>}</CardActions>
          </td>
        </tr>;
      })}</tbody>
    </table>
    <p className="finance-muted">Recorded prices, not live quotes.</p>
  </>;
}

function HoldingDetails({ holding }: { holding: Investment }) {
  const closeDate = holding.automatic_pricing ? holding.automatic_price_date : null;
  return <article className="investment-card">
    <div className="finance-panel-heading">
      <div>
        <p className="finance-muted">{[holding.symbol, holding.type.replace('_', ' '),
          `${holding.quantity.replace(/(?:\.0+|(\.\d*?)0+)$/, '$1')} units`].filter(Boolean).join(' · ')}</p>
        <p>{holdingAccountLabel(holding)}</p>
      </div>
      <div className="finance-value">
        <small>Market value</small>
        <strong>{money(holding.currency, holding.market_value, 'Awaiting price')}</strong>
      </div>
    </div>
    {closeDate ? <p>
      <span className="finance-badge">{holding.automatic_price_stale ? 'Older close' : 'Daily close'}</span>{' '}
      {money(holding.currency, holding.automatic_price)} · <time dateTime={closeDate}>{closeDate}</time> · Massive
    </p> : holding.valuation_date ? <p>Manual price: {money(holding.currency, holding.current_price)} as of{' '}
      <time dateTime={holding.valuation_date}>{holding.valuation_date}</time>
      {holding.valuation_stale && ' (older than 30 days)'}
      {holding.automatic_pricing && ' · Used until a daily close is available'}</p>
      : <p className="finance-muted">{holding.automatic_pricing
        ? holding.automatic_price_missing ? `No close found for ${holding.symbol}. Check the U.S. ticker.` : 'Checking for the latest U.S. close.'
        : 'Add a dated price to calculate this holding’s value.'}
      {holding.current_price !== null && ` Saved price: ${money(holding.currency, holding.current_price)} (add a date to use it).`}</p>}
    {holding.automatic_pricing && holding.symbol && <HoldingPriceHistory id={holding.id} symbol={holding.symbol} />}
    <div className="finance-card-footer">
      <h4>Holding details</h4>
      <p>Purchase cost: {money(holding.currency, holding.cost_basis, 'Not recorded')}</p>
      <p>Unrealized gain / loss: <GainLossAmount currency={holding.currency} value={holding.gain_loss} /></p>
      {holding.purchase_price !== null && <p>Purchase price per unit: {money(holding.currency, holding.purchase_price)}</p>}
      <p>Purchase date: <time dateTime={holding.purchase_date}>{holding.purchase_date}</time></p>
      {holding.notes && <p>{holding.notes}</p>}
    </div>
  </article>;
}
