import { useId } from 'react';
import ShortHelp from './ShortHelp';
import { financeMoney } from '../utils/finance';
import { vestEvents, type SavedVest, type VestingSchedule } from '../utils/stockVesting';

export type VestDraft = SavedVest;

export const draftVests = (schedule: VestingSchedule, saved?: SavedVest[] | null): VestDraft[] => saved?.length
  ? saved.map(vest => ({ date: vest.date, amount: vest.amount }))
  : schedule.amount !== '' && Number(schedule.count) >= 1
    ? vestEvents(schedule).map(vest => ({ date: vest.date, amount: vest.amount.toFixed(2) }))
    : [];

export const validVests = (vests: VestDraft[]) => vests.length > 0
  && vests.every(vest => /^\d{4}-\d{2}-\d{2}$/.test(vest.date) && /^\d{1,12}(\.\d{1,2})?$/.test(vest.amount))
  && new Set(vests.map(vest => vest.date)).size === vests.length;

export default function VestScheduleFields({ vests, currency, onChange }: {
  vests: VestDraft[]; currency: string; onChange: (vests: VestDraft[]) => void;
}) {
  const id = useId();
  if (!vests.length) return null;
  const total = vests.reduce((sum, vest) => sum + Number(vest.amount || 0), 0);
  const set = (index: number, field: keyof VestDraft, value: string) =>
    onChange(vests.map((vest, at) => at === index ? { ...vest, [field]: value } : vest));
  return <fieldset className="promotion-vest-rows">
    <legend>Vest dates and values <ShortHelp term="vest dates and values">Each vest starts from the schedule. Change a date to the actual vest day and a value to what vested (shares × that day’s price). Changing the schedule resets these.</ShortHelp></legend>
    <ol>{vests.map((vest, index) => <li key={index}>
      <label htmlFor={`${id}-date-${index}`} className="visually-hidden">Vest {index + 1} date</label>
      <input id={`${id}-date-${index}`} type="date" required value={vest.date} onChange={event => set(index, 'date', event.target.value)} />
      <label htmlFor={`${id}-amount-${index}`} className="visually-hidden">Vest {index + 1} value</label>
      <input id={`${id}-amount-${index}`} type="number" inputMode="decimal" step="0.01" min="0" required value={vest.amount}
        onChange={event => set(index, 'amount', event.target.value)} />
    </li>)}</ol>
    <p className="promotion-muted">Total {financeMoney(currency, total.toFixed(2))}</p>
  </fieldset>;
}
