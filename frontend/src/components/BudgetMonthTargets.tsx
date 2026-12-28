import { useState, type ReactNode } from 'react';
import { financeCents, financeErrorMessage, financeMoneyFromCents } from '../utils/finance';
import ErrorMessage from './ErrorMessage';

const amountPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;
const monthLabel = (month: string) => new Date(`${month}T00:00:00Z`)
  .toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const same = (a: string, b: string) => a === b || (amountPattern.test(a) && amountPattern.test(b) && financeCents(a) === financeCents(b));

export const monthTargetSummary = (planned: number, months: number) =>
  planned ? `From ${planned} of ${months} month${months === 1 ? '' : 's'}` : 'No monthly targets';

export default function BudgetMonthTargets({ months, initial, currency, save, onSaved, close, ready = true, children }: {
  months: string[]; initial: Record<string, string | null | undefined>; currency: string;
  save: (month: string, planned: string | null) => Promise<unknown>; onSaved: () => Promise<unknown>; close: () => void;
  ready?: boolean; children?: ReactNode;
}) {
  const [baseline, setBaseline] = useState(() => Object.fromEntries(months.map(month => [month, initial[month] ?? ''])));
  const [values, setValues] = useState(baseline);
  const [fill, setFill] = useState('');
  const [fillInvalid, setFillInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const entered = months.map(month => values[month].trim());
  const invalid = entered.some(value => value && !amountPattern.test(value));
  const planned = entered.filter(Boolean);
  const total = invalid ? 0n : planned.reduce((sum, value) => sum + financeCents(value), 0n);
  const fillMonths = (onlyEmpty: boolean) => {
    const amount = fill.trim();
    setFillInvalid(!amountPattern.test(amount));
    if (amountPattern.test(amount)) setValues(current => Object.fromEntries(months.map(month =>
      [month, onlyEmpty && current[month].trim() ? current[month] : amount])));
  };
  return <form className="budget-tracker-form budget-month-targets" onSubmit={async event => {
    event.preventDefault();
    if (invalid || pending || !ready) return;
    const changes = months.filter(month => !same(values[month].trim(), baseline[month]));
    if (!changes.length) return close();
    setPending(true);
    setError('');
    let saved = 0;
    try {
      for (const month of changes) {
        const value = values[month].trim();
        await save(month, value || null);
        saved += 1;
        setBaseline(current => ({ ...current, [month]: value }));
      }
    } catch (failure) {
      setError(`${saved ? `Saved ${saved} of ${changes.length} changed months. ` : ''}Could not save ${monthLabel(changes[saved])}: ${financeErrorMessage(failure)}`);
    } finally {
      await onSaved().catch(() => undefined);
      setPending(false);
    }
    if (saved === changes.length) close();
  }}>
    {children}
    <p>Each month saves as a normal monthly target, so Overview and the Budget planner show the same numbers. Leave a month blank for no target.</p>
    {months.length > 1 && <div className="budget-month-fill">
      <label>Same amount every month ({currency})<input inputMode="decimal" value={fill} aria-invalid={fillInvalid || undefined}
        onChange={event => { setFill(event.target.value); setFillInvalid(false); }} /></label>
      <button type="button" className="btn-secondary" disabled={pending} onClick={() => fillMonths(false)}>Fill all months</button>
      <button type="button" className="btn-secondary" disabled={pending} onClick={() => fillMonths(true)}>Fill empty months only</button>
      {fillInvalid && <p role="alert">Enter an amount like 450 or 450.50.</p>}
    </div>}
    <div className="budget-month-grid">
      {months.map(month => <label key={month}>{monthLabel(month)}
        <input inputMode="decimal" value={values[month]} readOnly={pending} placeholder="No target"
          aria-invalid={(values[month].trim() && !amountPattern.test(values[month].trim())) || undefined}
          onChange={event => setValues(current => ({ ...current, [month]: event.target.value }))} />
      </label>)}
    </div>
    <p role="status">{invalid ? 'Enter amounts like 450 or 450.50.'
      : `Total ${financeMoneyFromCents(currency, total)} · ${planned.length} of ${months.length} months planned`}</p>
    <button className="btn-primary" disabled={invalid || pending || !ready}>{pending ? 'Saving months…' : 'Save months'}</button>
    {error && <ErrorMessage message={error} />}
  </form>;
}
