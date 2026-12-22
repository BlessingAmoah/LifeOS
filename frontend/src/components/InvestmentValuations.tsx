import { useState } from 'react';
import { financeMoney as money } from '../utils/finance';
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
    <div className="finance-tile-grid investment-currency-grid">
      {totals.map(total => <section key={total.currency} className="finance-source-row">
      <h3>{total.currency} <span className="finance-muted">· {total.total_investments} {total.total_investments === 1 ? 'holding' : 'holdings'}</span></h3>
      <dl className="finance-metrics">
        <div><dt>{total.missing_valuations && total.market_value !== null ? 'Known value' : 'Market value'}</dt>
          <dd>{money(total.currency, total.market_value, 'Awaiting prices')}</dd></div>
        <div><dt>{total.missing_cost_basis && total.cost_basis !== null ? 'Known amount invested' : 'Amount invested'}</dt>
          <dd>{money(total.currency, total.cost_basis, 'Not recorded')}</dd></div>
        <div><dt>Gain / loss</dt><dd><GainLossAmount currency={total.currency} value={total.gain_loss} fallback="—" /></dd></div>
      </dl>
      {total.missing_valuations > 0 && <p className="finance-muted">
        {total.missing_valuations === 1 ? '1 holding is' : `${total.missing_valuations} holdings are`} waiting for a price.
      </p>}
      {total.stale_valuations > 0 && <p className="finance-muted">Older prices: {total.stale_valuations}</p>}
      {total.manual_fallbacks > 0 && <p className="finance-muted">Using saved manual prices: {total.manual_fallbacks}</p>}
      </section>)}
    </div>
  </section>;
}

const holdingSortOptions = [
  { value: 'account', label: 'Account order' },
  { value: 'market_value', label: 'Market value (highest first)' },
  { value: 'gain_loss', label: 'Gain / loss (highest first)' },
  { value: 'largest_loss', label: 'Gain / loss (largest loss first)' },
] as const;
type HoldingSort = typeof holdingSortOptions[number]['value'];

export function sortHoldings(holdings: Investment[], sort: HoldingSort) {
  if (sort === 'account') return holdings;
  const field = sort === 'market_value' ? 'market_value' : 'gain_loss';
  return [...holdings].sort((a, b) => {
    const currencyOrder = a.currency.localeCompare(b.currency);
    if (currencyOrder) return currencyOrder;
    const left = a[field];
    const right = b[field];
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    return sort === 'largest_loss' ? Number(left) - Number(right) : Number(right) - Number(left);
  });
}

function holdingAccountLabel(holding: Investment) {
  return holding.financial_account_id
    ? `${holding.account_name} (${holding.currency})${holding.account_archived ? ' — archived' : ''}`
    : 'Holdings without an account';
}

export function InvestmentHoldings({ investments, onEdit, onDelete }: {
  investments: Investment[]; onEdit: (holding: Investment) => void; onDelete: (id: string) => void;
}) {
  const [account, setAccount] = useState('all');
  const [sort, setSort] = useState<HoldingSort>('account');
  const groups = new Map<string, Investment[]>();
  for (const holding of investments) {
    const key = holding.financial_account_id ?? 'unlinked';
    const group = groups.get(key);
    if (group) group.push(holding);
    else groups.set(key, [holding]);
  }
  const visible = sortHoldings(account === 'all' ? Array.from(groups.values()).flat() : groups.get(account) ?? [], sort);
  return <section className="finance-holdings" aria-labelledby="investment-holdings-heading">
    <h2 id="investment-holdings-heading">Holdings</h2>
    <div className="investment-holding-controls">
      <div>
        <label htmlFor="holding-account">Account</label>
        <select id="holding-account" value={account} onChange={event => setAccount(event.target.value)}>
          <option value="all">All accounts</option>
          {account !== 'all' && !groups.has(account) && <option value={account}>Selected account (no holdings)</option>}
          {Array.from(groups, ([id, [holding]]) =>
            <option key={id} value={id}>{holdingAccountLabel(holding)}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="holding-sort">Sort by</label>
        <select id="holding-sort" value={sort} onChange={event => {
          const option = holdingSortOptions.find(item => item.value === event.target.value);
          if (option) setSort(option.value);
        }}>
          {holdingSortOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
    </div>
    {sort !== 'account' && new Set(visible.map(holding => holding.currency)).size > 1 &&
      <p className="finance-muted">Amounts are sorted within each currency, without conversion.</p>}
    {visible.length === 0 && <p role="status">No holdings match this account. Choose All accounts to see other holdings.</p>}
    <div className="investments-list">{visible.map(holding => <FinanceRecordCard key={holding.id} title={holding.name}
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
    </article>}</FinanceRecordCard>)}</div>
  </section>;
}
