import { marketRefreshWindow } from '../jobs/usMarketPrices';

export const investmentMarketDate = (now = new Date()) => marketRefreshWindow(now).marketDate;
export const investmentMarketValue = 'i.quantity * valuation.price';
export const staleInvestmentQuote = `(q.session_date < market.latest OR q.session_date < $2::date - 7)`;
export const staleInvestmentValue = `CASE WHEN q.close IS NOT NULL THEN ${staleInvestmentQuote}
  ELSE i.valuation_date < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - 30 END`;
export const effectiveInvestmentPricing = `
  CROSS JOIN (SELECT MAX(session_date) AS latest FROM us_market_sessions WHERE status <> 'closed' AND session_date <= $2::date) market
  LEFT JOIN LATERAL (
    SELECT c.close, c.session_date FROM us_market_closes c
    WHERE i.automatic_pricing AND c.symbol = i.symbol AND c.close IS NOT NULL AND c.session_date <= $2::date
    ORDER BY c.session_date DESC LIMIT 1
  ) q ON TRUE
  CROSS JOIN LATERAL (
    SELECT COALESCE(q.close, CASE WHEN i.valuation_date IS NOT NULL THEN i.current_price END) AS price
  ) valuation`;
