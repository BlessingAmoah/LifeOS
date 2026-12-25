import { financeMoney } from '../utils/finance';

type Details = {
  date: string | null;
  amount: string | null;
  currency: string | null;
  account: string | null;
  description: string | null;
};

export default function TransactionMatchComparison({ incoming, saved, label }: {
  incoming: Details; saved: Details; label: 'Receipt' | 'Incoming';
}) {
  const amount = (details: Details) => details.amount && (details.currency ? financeMoney(details.currency, details.amount) : details.amount);
  const rows = [
    ['Date', incoming.date, saved.date],
    ['Amount', amount(incoming), amount(saved)],
    ['Currency', incoming.currency, saved.currency],
    ['Account', incoming.account, saved.account],
    ['Description', incoming.description, saved.description],
  ];
  return <div className="finance-match-comparison">
    <dl aria-label={`${label} and saved transaction comparison`}>
      {rows.map(([field, left, right]) => <div key={field}>
        <dt>{field} <small>{left && right ? left === right ? 'Matches' : 'Differs' : 'Not comparable'}</small></dt>
        <dd><strong>{label}:</strong> {left || 'Not recorded'}</dd>
        <dd><strong>Saved:</strong> {right || 'Not recorded'}</dd>
      </div>)}
    </dl>
  </div>;
}
