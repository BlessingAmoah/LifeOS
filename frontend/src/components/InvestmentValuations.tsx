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

const money = (currency: string, value: string | null) => value === null
  ? 'Not available' : `${currency === 'USD' ? '$' : `${currency} `}${value}`;

export function InvestmentSummary({ totals }: { totals: InvestmentTotals[] }) {
  if (!totals.length) return null;
  return <section className="investment-card">
    <h3>Investment Summary</h3>
    <p>All holdings, grouped by currency. Uses dated manual prices or automatic U.S. closes; gain/loss is not investment performance.</p>
    {totals.map(total => <section key={total.currency}>
      <h4>{total.currency}: {total.total_investments} holdings</h4>
      <p>{total.missing_valuations ? 'Partial value' : 'Market value'}: {money(total.currency, total.market_value)}
        {total.missing_valuations > 0 && ` (${total.missing_valuations} without a dated valuation)`}
        {total.stale_valuations > 0 && ` (${total.stale_valuations} stale valuations)`}
        {total.manual_fallbacks > 0 && ` (${total.manual_fallbacks} using manual fallback)`}</p>
      <p>{total.missing_cost_basis ? 'Partial cost basis' : 'Cost basis'}: {money(total.currency, total.cost_basis)}
        {total.missing_cost_basis > 0 && ` (${total.missing_cost_basis} missing cost basis)`}</p>
      <p>Unrealized gain/loss: {money(total.currency, total.gain_loss)}</p>
    </section>)}
  </section>;
}

export function InvestmentHoldings({ investments, onEdit, onDelete }: {
  investments: Investment[]; onEdit: (holding: Investment) => void; onDelete: (id: string) => void;
}) {
  const groups = new Map<string | null, Investment[]>();
  for (const holding of investments) {
    const group = groups.get(holding.financial_account_id);
    if (group) group.push(holding);
    else groups.set(holding.financial_account_id, [holding]);
  }
  return <>{Array.from(groups, ([id, group]) => <section key={id ?? 'unlinked'}>
    <h3>{id ? `${group[0].account_name} (${group[0].currency})${group[0].account_archived ? ' — archived' : ''}` : 'Unlinked holdings'}</h3>
    <div className="investments-list">{group.map(holding => <article className="investment-card" key={holding.id}>
      <div className="investment-header">
        <div><h4>{holding.name}</h4>
          <span>{holding.type.replace('_', ' ')}{holding.symbol ? ` • ${holding.symbol}` : ''}</span></div>
        <div>
          <p><strong>Market value:</strong> {money(holding.currency, holding.market_value)}</p>
          <p>Unrealized gain/loss: {money(holding.currency, holding.gain_loss)}</p>
        </div>
      </div>
      <p>Quantity: {holding.quantity}</p>
      <p>Cost basis: {money(holding.currency, holding.cost_basis)}</p>
      {holding.purchase_price !== null && <p>Purchase price per unit: {money(holding.currency, holding.purchase_price)}</p>}
      <p>Purchase date: <time dateTime={holding.purchase_date}>{holding.purchase_date}</time></p>
      {holding.automatic_pricing && holding.automatic_price_date && <p>
        Automatic close: {money(holding.currency, holding.automatic_price)} on{' '}
        <time dateTime={holding.automatic_price_date}>{holding.automatic_price_date}</time> (Massive)
        {holding.automatic_price_stale && ' — stale, newer close unavailable'}
      </p>}
      {holding.automatic_pricing && !holding.automatic_price_date && <p>
        {holding.valuation_date ? 'Automatic close unavailable; using manual fallback.' : 'Waiting for an automatic close.'}
      </p>}
      {(!holding.automatic_pricing || !holding.automatic_price_date) && (holding.valuation_date ? <p>Manual price: {money(holding.currency, holding.current_price)} as of{' '}
        <time dateTime={holding.valuation_date}>{holding.valuation_date}</time>
        {holding.valuation_stale && ' (older than 30 days)'}</p>
        : <p>{holding.current_price === null ? 'No manual valuation entered' : `Undated price: ${money(holding.currency, holding.current_price)} (not included in market value)`}</p>)}
      {holding.notes && <p>{holding.notes}</p>}
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button onClick={() => onEdit(holding)} className="btn-secondary">Edit</button>
        <button onClick={() => onDelete(holding.id)} className="btn-secondary">Delete</button>
      </div>
    </article>)}</div>
  </section>)}</>;
}
