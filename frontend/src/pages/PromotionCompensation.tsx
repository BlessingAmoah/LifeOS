import { useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { format, parseISO, subYears } from 'date-fns';
import CardActions from '../components/CardActions';
import DetailPanel from '../components/DetailPanel';
import ConfirmButton from '../components/ConfirmButton';
import ConfirmationDialog from '../components/ConfirmationDialog';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ErrorMessage from '../components/ErrorMessage';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import api from '../services/api';
import { financeMoney } from '../utils/finance';
import CurrencySelect from '../components/CurrencySelect';
import ShortHelp from '../components/ShortHelp';
import VestScheduleFields, { draftVests, validVests, type VestDraft } from '../components/VestScheduleFields';
import { fiscalYear, scheduledVests, vestedBetween, vestProgress, type SavedVest } from '../utils/stockVesting';
import type { PromotionLayout } from './CareerPromotion';
import StockGrants, { grantKey, grantVests, type StockGrant } from './PromotionStockGrants';

type Compensation = { id: string; cycle: string; effective_date: string; currency: string; level: string;
  base_salary: string | null; merit_increase_percent: string | null; cash_reward: string | null; stock_reward: string | null;
  reward_rating: string; notes: string; stock_first_vest_months: number; stock_vest_every_months: number; stock_vest_count: number;
  stock_vests?: SavedVest[] | null };
type Draft = Omit<Compensation, 'id'>;
const key = ['promotion', 'compensation'] as const;
const amountFields = [['base_salary', 'Base salary'], ['cash_reward', 'Cash reward (bonus)'], ['stock_reward', 'Stock reward (RSU value)']] as const;
const money = (row: Compensation, value: string | null) => value == null ? '—' : financeMoney(row.currency, value);
const percent = (value: string | null) => value == null ? '—' : `${Number(value)}%`;
// Optional history columns; Stock reward always shows because it holds the vesting button.
const historyColumns = [
  ['level', 'Level', (row: Compensation) => row.level || null],
  ['base_salary', 'Base salary', (row: Compensation) => row.base_salary == null ? null : money(row, row.base_salary)],
  ['merit', 'Merit', (row: Compensation) => row.merit_increase_percent == null ? null : percent(row.merit_increase_percent)],
  ['cash_reward', 'Cash reward', (row: Compensation) => row.cash_reward == null ? null : money(row, row.cash_reward)],
] as const;
const cashTotal = (row: Compensation) => [row.base_salary, row.cash_reward].reduce((sum, value) => sum + Number(value ?? 0), 0);

type Bonus = { id: string; bonus_type: BonusType; received_on: string; currency: string; amount: string; notes: string };
type BonusType = 'sign_on' | 'spot' | 'referral' | 'retention' | 'performance' | 'other';
const bonusKey = ['promotion', 'bonuses'] as const;
const bonusTypes: Record<BonusType, string> = { sign_on: 'Sign-on', spot: 'Spot', referral: 'Referral', retention: 'Retention',
  performance: 'Performance', other: 'Other' };
// One-off bonuses (including a sign-on paid before the current review) count toward the package for 12 months after they are received.
const recentBonuses = (row: Compensation, bonuses: Bonus[], today: string) => {
  const since = format(subYears(parseISO(today), 1), 'yyyy-MM-dd');
  return bonuses.filter(bonus => bonus.currency === row.currency && bonus.received_on > since && bonus.received_on <= today);
};
const sumBonuses = (bonuses: Bonus[]) => bonuses.reduce((sum, bonus) => sum + Number(bonus.amount), 0);
const reviewSchedule = (row: Compensation, draft?: VestingDraft) => ({ start: row.effective_date,
  amount: draft ? draft.stock_reward : row.stock_reward ?? '',
  firstMonths: Number(draft?.stock_first_vest_months ?? row.stock_first_vest_months),
  everyMonths: Number(draft?.stock_vest_every_months ?? row.stock_vest_every_months),
  count: Number(draft?.stock_vest_count ?? row.stock_vest_count) });
const reviewVests = (row: Compensation) => row.stock_reward == null ? [] : scheduledVests(reviewSchedule(row), row.stock_vests);
type VestingDraft = { stock_reward: string; stock_first_vest_months: string; stock_vest_every_months: string; stock_vest_count: string };
const vestingFields = [['stock_first_vest_months', 'First vest after (months)', 0, 120], ['stock_vest_every_months', 'Then every (months)', 1, 60],
  ['stock_vest_count', 'Number of vests', 1, 60]] as const;

const discardLabels = { cancel: 'Keep editing', confirm: 'Discard' };
// Cancel and leaving the page both ask before dropping edits to an open form.
function useDiscardGuard(dirty: boolean, onDone: () => void, term: string): { cancel: () => void; dialog: ReactNode } {
  const [asking, setAsking] = useState(false);
  useDraftNavigationWarning(dirty ? `Discard your changes to this ${term}?` : null, undefined, undefined, undefined, discardLabels);
  return {
    cancel: () => dirty ? setAsking(true) : onDone(),
    dialog: asking && <ConfirmationDialog title="Discard changes?" cancelLabel="Keep editing" confirmLabel="Discard"
      help={<ShortHelp term="discarding changes">{`Your changes to this ${term} have not been saved.`}</ShortHelp>}
      onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); onDone(); }} />,
  };
}

const CalendarIcon = () => <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
  strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h2M14 14h2M8 18h2" /></svg>;

function VestingEditor({ row, close }: { row: Compensation; close: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<VestingDraft>({ stock_reward: row.stock_reward ?? '', stock_first_vest_months: String(row.stock_first_vest_months),
    stock_vest_every_months: String(row.stock_vest_every_months), stock_vest_count: String(row.stock_vest_count) });
  const scheduleValid = (value: VestingDraft) => vestingFields.every(([field, , min, max]) => value[field] !== ''
    && Number.isInteger(Number(value[field])) && Number(value[field]) >= min && Number(value[field]) <= max);
  const [vests, setVests] = useState<VestDraft[]>(() => scheduleValid(draft) ? draftVests(reviewSchedule(row, draft), row.stock_vests) : []);
  const update = (field: keyof VestingDraft, value: string) => {
    const next = { ...draft, [field]: value };
    setDraft(next);
    setVests(scheduleValid(next) ? draftVests(reviewSchedule(row, next)) : []);
  };
  const noStock = draft.stock_reward === '';
  const save = useMutation({
    mutationFn: () => api.put(`/promotion/compensation/${row.id}`, { ...row, stock_reward: noStock ? null : draft.stock_reward,
      stock_first_vest_months: Number(draft.stock_first_vest_months), stock_vest_every_months: Number(draft.stock_vest_every_months),
      stock_vest_count: Number(draft.stock_vest_count), stock_vests: noStock ? null : vests }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }); close(); },
  });
  const valid = scheduleValid(draft) && (noStock || validVests(vests));
  return <form className="promotion-vesting-form" aria-label={`Stock vesting for ${row.cycle}`} onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    <p className="promotion-muted">From {format(parseISO(row.effective_date), 'PP')}
      <ShortHelp term="the vesting start">The schedule counts from this review's effective date. Set each actual vest date and value below.</ShortHelp></p>
    <div className="promotion-vesting-fields">
      <div><label htmlFor={`${id}-stock_reward`}>Stock award (grant value)</label>
        <input id={`${id}-stock_reward`} type="number" inputMode="decimal" step="0.01" min="0" value={draft.stock_reward}
          onChange={event => update('stock_reward', event.target.value)} /></div>
      {vestingFields.map(([field, label, min, max]) => <div key={field}><label htmlFor={`${id}-${field}`}>{label}</label>
        <input id={`${id}-${field}`} type="number" inputMode="numeric" step="1" min={min} max={max} required value={draft[field]}
          onChange={event => update(field, event.target.value)} /></div>)}
    </div>
    {!noStock && <VestScheduleFields vests={vests} currency={row.currency} onChange={setVests} />}
    <div className="promotion-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !valid}>{save.isPending ? 'Saving…' : 'Save vesting'}</button>
      <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
      {save.isError && <p role="alert">Could not save the vesting schedule.</p>}
    </div>
  </form>;
}

const vestingButton = (row: Compensation) => <DetailPanel title={`Stock vesting · ${row.cycle}`}
  triggerLabel={`${row.stock_reward == null ? 'Add' : 'Edit'} stock vesting for ${row.cycle}`} trigger={<CalendarIcon />}
  triggerClassName="btn-secondary promotion-vesting-trigger">{close => <VestingEditor row={row} close={close} />}</DetailPanel>;

function BonusForm({ row, today, currency, onDone }: { row?: Bonus; today: string; currency: string; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const [initial] = useState<Omit<Bonus, 'id'>>(() => row ? { bonus_type: row.bonus_type, received_on: row.received_on, currency: row.currency,
    amount: row.amount, notes: row.notes } : { bonus_type: 'spot', received_on: today, currency, amount: '', notes: '' });
  const [draft, setDraft] = useState(initial);
  const guard = useDiscardGuard(JSON.stringify(draft) !== JSON.stringify(initial), onDone, 'bonus');
  const save = useMutation({
    mutationFn: (value: Omit<Bonus, 'id'>) => row ? api.put(`/promotion/bonuses/${row.id}`, value) : api.post('/promotion/bonuses', value),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: bonusKey }); onDone(); },
  });
  const field = (name: keyof Omit<Bonus, 'id'>) => ({
    id: `${id}-${name}`, value: draft[name], onChange: (event: { target: { value: string } }) => setDraft(value => ({ ...value, [name]: event.target.value })),
  });
  return <form className="promotion-competency promotion-compensation-form" aria-label={row ? `Edit ${bonusTypes[row.bonus_type]} bonus` : 'New cash bonus'}
    onSubmit={event => { event.preventDefault(); save.mutate({ ...draft, currency: draft.currency.trim().toUpperCase(), notes: draft.notes.trim() }); }}>
    <div className="promotion-plan-fields">
      <div><label htmlFor={`${id}-bonus_type`}>Bonus type</label>
        <select {...field('bonus_type')}>{Object.entries(bonusTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <div><label htmlFor={`${id}-received_on`}>Date received</label><input type="date" required {...field('received_on')} /></div>
      <div><label htmlFor={`${id}-amount`}>Amount</label><input type="number" inputMode="decimal" step="0.01" min="0" required {...field('amount')} /></div>
      <div><label htmlFor={`${id}-currency`}>Currency</label>
        <CurrencySelect id={`${id}-currency`} value={draft.currency} onChange={value => setDraft(current => ({ ...current, currency: value }))} /></div>
    </div>
    <label htmlFor={`${id}-notes`}>Notes</label>
    <input maxLength={1000} placeholder="What it was for, or tax withheld" {...field('notes')} />
    <div className="promotion-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : row ? 'Save changes' : 'Save bonus'}</button>
      <button type="button" className="btn-secondary" onClick={guard.cancel}>Cancel</button>
      {save.isError && <p role="alert">Could not save this bonus. Check the date, currency, and amount.</p>}
    </div>
    {guard.dialog}
  </form>;
}

function CashBonuses({ bonuses, today, currency, layout }: { bonuses: UseQueryResult<Bonus[]>; today: string; currency: string; layout: PromotionLayout }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/promotion/bonuses/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: bonusKey }) });
  const year = today.slice(0, 4);
  const totals = new Map<string, number>();
  for (const bonus of bonuses.data ?? []) if (bonus.received_on.startsWith(year)) totals.set(bonus.currency, (totals.get(bonus.currency) ?? 0) + Number(bonus.amount));
  const finish = (id: string | 'new') => {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(id === 'new' ? 'promotion-add-bonus' : `promotion-bonus-actions-${id}`)?.focus());
  };
  return <section className="promotion-history promotion-bonuses" aria-labelledby="promotion-bonuses">
    <div className="promotion-section-head"><h3 id="promotion-bonuses">Cash bonuses <ShortHelp term="cash bonuses">Sign-on, spot, referral, and retention bonuses paid outside a review cycle. Bonuses received in the last 12 months count toward the current package total.</ShortHelp></h3>
      {editing !== 'new' && bonuses.isSuccess && <button type="button" id="promotion-add-bonus" className="btn-secondary card-actions-trigger" aria-label="Add bonus" onClick={() => setEditing('new')}><span aria-hidden="true">+</span></button>}</div>
    {bonuses.isPending && <p role="status">Loading bonuses…</p>}
    {bonuses.isError && <ErrorMessage message="Could not load cash bonuses." onRetry={() => void bonuses.refetch()} />}
    {editing === 'new' && <BonusForm today={today} currency={currency} onDone={() => finish('new')} />}
    {totals.size > 0 && <p className="promotion-bonus-total"><strong>{year} bonuses:</strong> {[...totals].map(([code, total]) => financeMoney(code, String(total))).join(' · ')}</p>}
    {bonuses.isSuccess && !bonuses.data.length && editing !== 'new' && <p className="promotion-muted">No cash bonuses recorded yet.</p>}
    {!!bonuses.data?.length && <ul className={layout === 'grid' ? 'promotion-history-grid' : 'promotion-bonus-list'} aria-label="Cash bonus history">
      {bonuses.data.map(bonus => <li key={bonus.id} className={layout === 'grid' ? 'promotion-package' : 'promotion-bonus-row'}>
        {editing === bonus.id ? <BonusForm row={bonus} today={today} currency={currency} onDone={() => finish(bonus.id)} /> : <>
          <div className="promotion-bonus-main">
            <h4>{bonusTypes[bonus.bonus_type]} bonus · {financeMoney(bonus.currency, bonus.amount)}</h4>
            <p className="promotion-muted">Received {format(parseISO(bonus.received_on), 'PP')}
              {bonus.notes && <ShortHelp term={`${bonusTypes[bonus.bonus_type]} bonus notes`}>{bonus.notes}</ShortHelp>}</p>
          </div>
          <CardActions name={`${bonusTypes[bonus.bonus_type]} bonus`} triggerId={`promotion-bonus-actions-${bonus.id}`}>{close => <>
            <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => { close(); setEditing(bonus.id); }}>Edit</button>
            <ConfirmButton className="btn-danger" disabled={remove.isPending} confirmationTitle={`Delete this ${bonusTypes[bonus.bonus_type].toLowerCase()} bonus?`}
              consequence="This removes this bonus and its amount from your totals." confirmLabel="Delete bonus"
              onConfirm={() => { close(); remove.mutate(bonus.id); }}>Delete</ConfirmButton>
          </>}</CardActions>
        </>}
      </li>)}
    </ul>}
    {remove.isError && <p role="alert">Could not delete this bonus.</p>}
  </section>;
}

function CompensationForm({ row, today, level, onDone }: { row?: Compensation; today: string; level: string; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const [initial] = useState<Draft>(() => {
    if (!row) return { cycle: '', effective_date: today, currency: 'USD', level, base_salary: null,
      merit_increase_percent: null, cash_reward: null, stock_reward: null, reward_rating: '', notes: '',
      stock_first_vest_months: 6, stock_vest_every_months: 6, stock_vest_count: 8 };
    const { id: _id, ...saved } = row;
    return saved;
  });
  const [draft, setDraft] = useState<Draft>(initial);
  const guard = useDiscardGuard(JSON.stringify(draft) !== JSON.stringify(initial), onDone, 'review cycle');
  const save = useMutation({
    // A new stock value or start date makes saved vests stale, so they return to the schedule.
    mutationFn: (value: Draft) => row ? api.put(`/promotion/compensation/${row.id}`, value.stock_reward !== row.stock_reward
      || value.effective_date !== row.effective_date ? { ...value, stock_vests: null } : value) : api.post('/promotion/compensation', value),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: key }); onDone(); },
  });
  const text = (field: 'cycle' | 'effective_date' | 'currency' | 'level' | 'reward_rating' | 'notes') => ({
    id: `${id}-${field}`, value: draft[field], onChange: (event: { target: { value: string } }) => setDraft(value => ({ ...value, [field]: event.target.value })),
  });
  const number = (field: typeof amountFields[number][0] | 'merit_increase_percent') => ({
    id: `${id}-${field}`, type: 'number', inputMode: 'decimal' as const, step: '0.01', value: draft[field] ?? '',
    onChange: (event: { target: { value: string } }) => setDraft(value => ({ ...value, [field]: event.target.value === '' ? null : event.target.value })),
  });
  return <form className="promotion-competency promotion-compensation-form" aria-label={row ? `Edit ${row.cycle}` : 'New compensation record'}
    onSubmit={event => { event.preventDefault(); save.mutate({ ...draft, currency: draft.currency.trim().toUpperCase() }); }}>
    <div className="promotion-plan-fields">
      <div><label htmlFor={`${id}-cycle`}>Review cycle</label><input {...text('cycle')} required maxLength={60} placeholder="e.g. FY26 annual review" /></div>
      <div><label htmlFor={`${id}-effective_date`}>Effective date</label><input type="date" required {...text('effective_date')} /></div>
      <div><label htmlFor={`${id}-level`}>Level</label><input {...text('level')} maxLength={60} placeholder="e.g. 60" /></div>
      <div><label htmlFor={`${id}-currency`}>Currency</label>
        <CurrencySelect id={`${id}-currency`} value={draft.currency} onChange={value => setDraft(current => ({ ...current, currency: value }))} /></div>
      {amountFields.map(([field, label]) => <div key={field}><label htmlFor={`${id}-${field}`}>{label}</label><input {...number(field)} min="0" /></div>)}
      <div><label htmlFor={`${id}-merit_increase_percent`}>Merit increase (%)</label><input {...number('merit_increase_percent')} min="-100" max="1000" /></div>
      <div><label htmlFor={`${id}-reward_rating`}>Reward rating</label><input {...text('reward_rating')} maxLength={60} placeholder="e.g. 140%, Exceeded" /></div>
    </div>
    <label htmlFor={`${id}-notes`}>Notes</label>
    <input {...text('notes')} maxLength={1000} placeholder="Promo adjustment or manager comments" />
    <div className="promotion-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : row ? 'Save changes' : 'Save record'}</button>
      <button type="button" className="btn-secondary" onClick={guard.cancel}>Cancel</button>
      {save.isError && <p role="alert">Could not save this record. Check the cycle, date, currency, and amounts.</p>}
    </div>
    {guard.dialog}
  </form>;
}

export default function PromotionCompensation({ level, layout = 'list' }: { level: string; layout?: PromotionLayout }) {
  const today = useLocalCalendarDate();
  const client = useQueryClient();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const records = useQuery({ queryKey: key,
    queryFn: ({ signal }) => api.get<Compensation[]>('/promotion/compensation', { signal }).then(response => response.data) });
  const bonuses = useQuery({ queryKey: bonusKey,
    queryFn: ({ signal }) => api.get<Bonus[]>('/promotion/bonuses', { signal }).then(response => response.data) });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/promotion/compensation/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: key }) });
  // A record takes over as the current package on its effective date; later ones wait as upcoming.
  const [current, previous] = (records.data ?? []).filter(row => row.effective_date <= today);
  const upcoming = (records.data ?? []).filter(row => row.effective_date > today).reverse();
  const grants = useQuery({ queryKey: grantKey,
    queryFn: ({ signal }) => api.get<StockGrant[]>('/promotion/stock-grants', { signal }).then(response => response.data) });
  const currentBonuses = current ? recentBonuses(current, bonuses.data ?? [], today) : [];
  const fy = fiscalYear(today);
  const fyVesting = current ? [
    ...(records.data ?? []).filter(row => row.currency === current.currency).flatMap(reviewVests),
    ...(grants.data ?? []).filter(grant => grant.currency === current.currency).flatMap(grantVests),
  ] : [];
  const fyVested = vestedBetween(fyVesting, fy.start, fy.end);
  const stock = vestProgress(fyVesting.sort((a, b) => a.date.localeCompare(b.date)), today);
  const baseChange = current?.base_salary && previous?.base_salary && previous.currency === current.currency
    ? Number(current.base_salary) - Number(previous.base_salary) : null;
  const rowActions = (row: Compensation) => <CardActions name={row.cycle} triggerId={`promotion-compensation-actions-${row.id}`}>{close => <>
    <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => { close(); setEditing(row.id); }}>Edit</button>
    <ConfirmButton className="btn-danger" disabled={remove.isPending} confirmationTitle={`Delete ${row.cycle}?`}
      consequence="This removes this compensation record." confirmLabel="Delete record"
      onConfirm={() => { close(); remove.mutate(row.id); }}>Delete</ConfirmButton>
  </>}</CardActions>;
  const tableColumns = historyColumns.filter(([, , value]) => (records.data ?? []).some(row => value(row) != null));
  const showRating = (records.data ?? []).some(row => row.reward_rating);
  const finishEditing = (id: string | 'new') => {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(id === 'new' ? 'promotion-add-cycle' : `promotion-compensation-actions-${id}`)?.focus());
  };
  return <section className="dashboard-section promotion-compensation" aria-labelledby="promotion-compensation">
    <header className="promotion-section-head"><h2 id="promotion-compensation">Compensation <ShortHelp term="compensation">Record each review cycle. The latest effective record is your current package.</ShortHelp></h2>
      {editing !== 'new' && records.isSuccess && <button type="button" id="promotion-add-cycle" className="btn-secondary card-actions-trigger" aria-label="Add review cycle" onClick={() => setEditing('new')}><span aria-hidden="true">+</span></button>}</header>
    {records.isPending && <p role="status">Loading compensation…</p>}
    {records.isError && <ErrorMessage message="Could not load compensation." onRetry={() => void records.refetch()} />}
    {editing === 'new' && <CompensationForm today={today} level={level} onDone={() => finishEditing('new')} />}
    {upcoming.map(row => editing === row.id ? null : <div key={row.id} className="promotion-package promotion-upcoming" aria-label={`Upcoming ${row.cycle}`}>
      <div className="promotion-card-head"><h3>Upcoming · {row.cycle}</h3>{rowActions(row)}</div>
      <p className="promotion-muted">Takes effect {format(parseISO(row.effective_date), 'PP')}{row.level ? ` · Level ${row.level}` : ''}</p>
    </div>)}
    {current && <div className="promotion-package" aria-label="Current package">
      <h3>Current package · {current.cycle}</h3>
      <dl>
        <div><dt>Base salary</dt><dd>{money(current, current.base_salary)}
          {baseChange != null && <span className="promotion-muted"> ({baseChange >= 0 ? '+' : '−'}{financeMoney(current.currency, String(Math.abs(baseChange)))} vs {previous.cycle})</span>}</dd></div>
        <div><dt>Merit increase</dt><dd>{percent(current.merit_increase_percent)}</dd></div>
        <div><dt>Cash reward</dt><dd>{money(current, current.cash_reward)}</dd></div>
        <div><dt>Stock award (RSU grant)</dt><dd className="promotion-stock-cell">{money(current, current.stock_reward)}{vestingButton(current)}</dd></div>
        <div><dt>Reward rating</dt><dd>{current.reward_rating || '—'}</dd></div>
        <div><dt>Cash bonuses, last 12 months</dt><dd>{currentBonuses.length ? financeMoney(current.currency, String(sumBonuses(currentBonuses))) : '—'}</dd></div>
        <div><dt>Stock vesting in {fy.label}</dt><dd>{fyVested ? financeMoney(current.currency, String(fyVested)) : '—'}</dd></div>
        <div><dt>Stock vested to date</dt><dd>{stock.vested ? financeMoney(current.currency, stock.vested.toFixed(2)) : '—'}</dd></div>
        <div><dt>Stock left to vest</dt><dd>{stock.left ? financeMoney(current.currency, stock.left.toFixed(2)) : '—'}</dd></div>
        <div><dt><span>Total compensation</span> <ShortHelp term="total compensation">{`Base + cash reward + cash bonuses from the last 12 months + stock vesting in ${fy.label} (${format(parseISO(fy.start), 'PP')} – ${format(parseISO(fy.end), 'PP')}). Grant values are not added; only what vests.`}</ShortHelp></dt><dd>{current.base_salary == null && current.cash_reward == null && !currentBonuses.length && !fyVested ? '—'
          : financeMoney(current.currency, String(cashTotal(current) + sumBonuses(currentBonuses) + fyVested))}</dd></div>
      </dl>
      <p className="promotion-muted">Effective {format(parseISO(current.effective_date), 'PP')}{current.level ? ` · Level ${current.level}` : ''}</p>
    </div>}
    {records.isSuccess && !records.data.length && editing !== 'new' && <p className="promotion-muted">No compensation recorded yet.</p>}
    {!!records.data?.length && layout === 'list' && <div className="promotion-table-wrap"><table className="promotion-table">
      <caption>Compensation history</caption>
      <thead><tr><th scope="col">Cycle</th><th scope="col">Effective</th>
        {tableColumns.map(([field, label]) => <th key={field} scope="col">{label}</th>)}
        <th scope="col">Stock reward</th>{showRating && <th scope="col">Rating</th>}<th scope="col">Actions</th></tr></thead>
      <tbody>{records.data.map(row => editing === row.id
        ? <tr key={row.id}><td colSpan={5 + tableColumns.length + (showRating ? 1 : 0)}><CompensationForm row={row} today={today} level={level} onDone={() => finishEditing(row.id)} /></td></tr>
        : <tr key={row.id}>
          <th scope="row">{row.cycle}</th><td>{format(parseISO(row.effective_date), 'PP')}</td>
          {tableColumns.map(([field, , value]) => <td key={field}>{value(row) ?? '—'}</td>)}
          <td><span className="promotion-stock-cell">{money(row, row.stock_reward)}{vestingButton(row)}</span></td>
          {showRating && <td>{row.reward_rating || '—'}</td>}
          <td className="promotion-row-actions">{rowActions(row)}</td>
        </tr>)}</tbody>
    </table></div>}
    {!!records.data?.length && layout === 'grid' && <section className="promotion-history" aria-labelledby="promotion-history">
      <h3 id="promotion-history">Compensation history</h3>
      <ul className="promotion-history-grid">{records.data.map(row => <li key={row.id} className="promotion-package">
        {editing === row.id ? <CompensationForm row={row} today={today} level={level} onDone={() => finishEditing(row.id)} /> : <>
          <div className="promotion-card-head"><h4>{row.cycle}</h4>{rowActions(row)}</div>
          <p className="promotion-muted">Effective {format(parseISO(row.effective_date), 'PP')}{row.level ? ` · Level ${row.level}` : ''}</p>
          <dl>
            {historyColumns.slice(1).map(([field, label, value]) => value(row) != null && <div key={field}><dt>{label}</dt><dd>{value(row)}</dd></div>)}
            <div><dt>Stock reward</dt><dd className="promotion-stock-cell">{money(row, row.stock_reward)}{vestingButton(row)}</dd></div>
            {row.stock_reward != null && <div><dt>Stock vesting</dt><dd>{row.stock_vest_count} vests, every {row.stock_vest_every_months} mo</dd></div>}
            {row.reward_rating && <div><dt>Rating</dt><dd>{row.reward_rating}</dd></div>}
          </dl>
        </>}
      </li>)}</ul>
    </section>}
    {remove.isError && <p role="alert">Could not delete this record.</p>}
    <CashBonuses bonuses={bonuses} today={today} currency={current?.currency ?? 'USD'} layout={layout} />
    <StockGrants grants={grants} today={today} currency={current?.currency ?? 'USD'} layout={layout} />
  </section>;
}
