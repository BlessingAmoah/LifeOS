import { useSearchParams } from 'react-router-dom';
import { financialCurrencies } from '../utils/finance';
import ManualFinancialReview from './ManualFinancialReview';
import './FinancialReview.css';

const periods = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'quarterly', label: 'Quarterly' },
  { key: 'yearly', label: 'Yearly' },
] as const;
type Period = typeof periods[number]['key'];
const readable = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

function reviewDates(value: string, period: Period) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const start = new Date(`${value}T00:00:00Z`);
  const dateString = (date: Date) => date.toISOString().slice(0, 10);
  if (!Number.isFinite(start.getTime()) || dateString(start) !== value) return null;
  if (period === 'weekly') start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  else {
    const month = start.getUTCMonth();
    start.setUTCMonth(period === 'yearly' ? 0 : period === 'quarterly' ? month - month % 3 : month, 1);
  }
  const end = new Date(start);
  if (period === 'weekly') end.setUTCDate(end.getUTCDate() + 6);
  else end.setUTCMonth(end.getUTCMonth() + (period === 'yearly' ? 12 : period === 'quarterly' ? 3 : 1), 0);
  const first = dateString(start);
  const last = dateString(end);
  return /^\d{4}-\d{2}-\d{2}$/.test(first) && !first.startsWith('0000-') && /^\d{4}-\d{2}-\d{2}$/.test(last)
    ? { first, last } : null;
}

export default function FinancialReview({ initialDate }: { initialDate: string }) {
  const [params, setParams] = useSearchParams();
  const period = periods.find(item => item.key === params.get('review_period'))?.key ?? 'monthly';
  const currency = financialCurrencies.find(code => code === params.get('review_currency')) ?? 'USD';
  const date = params.get('review_date') ?? initialDate;
  const bounds = reviewDates(date, period);
  const set = (key: string, value: string) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set(key, value);
      return next;
    }, { replace: true });
  };
  return <section className="financial-review" aria-label="Financial Review">
    <header className="review-header">
      <div className="finance-overview-title">
        <h2>Manual Financial Review</h2>
        <p className="finance-muted">Manual worksheet · Not linked to transactions</p>
      </div>
      <div className="review-controls">
        <label>Period <select aria-label="Review period" value={period} onChange={event => set('review_period', event.target.value)}>
          {periods.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select></label>
        <label>Day in period <input aria-label="Day in the period" type="date" value={date} onChange={event => set('review_date', event.target.value)} /></label>
        <label>Currency <select aria-label="Review currency" value={currency} onChange={event => set('review_currency', event.target.value)}>
          {financialCurrencies.map(code => <option key={code}>{code}</option>)}
        </select></label>
        {bounds && <p className="finance-muted review-range"><time dateTime={bounds.first}>{readable.format(new Date(bounds.first))}</time>
          {' – '}<time dateTime={bounds.last}>{readable.format(new Date(bounds.last))}</time></p>}
      </div>
    </header>
    {!bounds ? <p role="status">Choose a valid date to see the review.</p>
      : <ManualFinancialReview key={`${period}:${bounds.first}:${currency}`} selection={{ period, date: bounds.first, currency }} />}
  </section>;
}
