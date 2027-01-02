import CurrencySelect from '../components/CurrencySelect';
import { useId, useState } from 'react';
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import api from '../services/api';
import { financeMoney } from '../utils/finance';
import ShortHelp from '../components/ShortHelp';
import VestScheduleFields, { draftVests, validVests, type VestDraft } from '../components/VestScheduleFields';
import { scheduledVests, vestProgress, type SavedVest } from '../utils/stockVesting';
import type { PromotionLayout } from './CareerPromotion';

export type GrantType = 'sign_on' | 'promotion' | 'refresh' | 'retention' | 'other';
export type StockGrant = { id: string; grant_type: GrantType; granted_on: string; currency: string; amount: string;
  first_vest_months: number; vest_every_months: number; vest_count: number; notes: string; vests?: SavedVest[] | null };
type GrantDraft = Omit<StockGrant, 'id' | 'first_vest_months' | 'vest_every_months' | 'vest_count' | 'vests'> &
  { first_vest_months: string; vest_every_months: string; vest_count: string };
export const grantKey = ['promotion', 'stock-grants'] as const;
const grantTypes: Record<GrantType, string> = { sign_on: 'Sign-on', promotion: 'Promotion', refresh: 'Refresh', retention: 'Retention', other: 'Other' };
const grantName = (grant: StockGrant) => `${grantTypes[grant.grant_type]} stock`;
const grantSchedule = (grant: Pick<GrantDraft, 'granted_on' | 'amount'> & Record<'first_vest_months' | 'vest_every_months' | 'vest_count', string | number>) =>
  ({ start: grant.granted_on, amount: grant.amount, firstMonths: Number(grant.first_vest_months), everyMonths: Number(grant.vest_every_months),
    count: Number(grant.vest_count) });
export const grantVests = (grant: StockGrant) => scheduledVests(grantSchedule(grant), grant.vests);
const scheduleFields = ['granted_on', 'amount', 'first_vest_months', 'vest_every_months', 'vest_count'] as const;
const scheduleReady = (draft: GrantDraft) => /^\d{4}-\d{2}-\d{2}$/.test(draft.granted_on) && draft.amount !== ''
  && [['first_vest_months', 0, 120], ['vest_every_months', 1, 60], ['vest_count', 1, 60]].every(([field, min, max]) => {
    const value = Number(draft[field as keyof GrantDraft]);
    return draft[field as keyof GrantDraft] !== '' && Number.isInteger(value) && value >= Number(min) && value <= Number(max);
  });

function GrantForm({ row, today, currency, onDone }: { row?: StockGrant; today: string; currency: string; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<GrantDraft>(row
    ? { ...row, first_vest_months: String(row.first_vest_months), vest_every_months: String(row.vest_every_months), vest_count: String(row.vest_count) }
    : { grant_type: 'sign_on', granted_on: today, currency, amount: '', first_vest_months: '6', vest_every_months: '12', vest_count: '4', notes: '' });
  const [vests, setVests] = useState<VestDraft[]>(() => scheduleReady(draft) ? draftVests(grantSchedule(draft), row?.vests) : []);
  const save = useMutation({
    mutationFn: (value: GrantDraft) => {
      const payload = { ...value, first_vest_months: Number(value.first_vest_months), vest_every_months: Number(value.vest_every_months),
        vest_count: Number(value.vest_count), vests };
      return row ? api.put(`/promotion/stock-grants/${row.id}`, payload) : api.post('/promotion/stock-grants', payload);
    },
    onSuccess: async () => { await client.invalidateQueries({ queryKey: grantKey }); onDone(); },
  });
  const field = (name: keyof GrantDraft) => ({
    id: `${id}-${name}`, value: draft[name], onChange: (event: { target: { value: string } }) => {
      const next = { ...draft, [name]: event.target.value };
      setDraft(next);
      if ((scheduleFields as readonly string[]).includes(name)) setVests(scheduleReady(next) ? draftVests(grantSchedule(next)) : []);
    },
  });
  return <form className="promotion-competency promotion-compensation-form" aria-label={row ? `Edit ${grantName(row)}` : 'New stock grant'}
    onSubmit={event => { event.preventDefault(); save.mutate({ ...draft, currency: draft.currency.trim().toUpperCase(), notes: draft.notes.trim() }); }}>
    <div className="promotion-plan-fields">
      <div><label htmlFor={`${id}-grant_type`}>Grant type</label>
        <select {...field('grant_type')}>{Object.entries(grantTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      <div><label htmlFor={`${id}-granted_on`}>Grant date</label><input type="date" required {...field('granted_on')} /></div>
      <div><label htmlFor={`${id}-amount`}>Grant value</label><input type="number" inputMode="decimal" step="0.01" min="0" required {...field('amount')} /></div>
      <div><label htmlFor={`${id}-currency`}>Currency</label>
        <CurrencySelect id={`${id}-currency`} value={draft.currency} onChange={value => setDraft(current => ({ ...current, currency: value }))} /></div>
      <div><label htmlFor={`${id}-first_vest_months`}>First vest after (months)</label>
        <input type="number" inputMode="numeric" min="0" max="120" step="1" required {...field('first_vest_months')} /></div>
      <div><label htmlFor={`${id}-vest_every_months`}>Then every (months)</label>
        <input type="number" inputMode="numeric" min="1" max="60" step="1" required {...field('vest_every_months')} /></div>
      <div><label htmlFor={`${id}-vest_count`}>Number of vests</label>
        <input type="number" inputMode="numeric" min="1" max="60" step="1" required {...field('vest_count')} /></div>
    </div>
    <VestScheduleFields vests={vests} currency={draft.currency.trim().toUpperCase() || currency} onChange={setVests} />
    <label htmlFor={`${id}-notes`}>Notes</label>
    <input maxLength={1000} placeholder="Shares granted, grant price, or plan name" {...field('notes')} />
    <div className="promotion-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending || !validVests(vests)}>{save.isPending ? 'Saving…' : row ? 'Save changes' : 'Save grant'}</button>
      <button type="button" className="btn-secondary" onClick={onDone}>Cancel</button>
      {save.isError && <p role="alert">Could not save this grant. Check the date, currency, amount, and vesting schedule.</p>}
    </div>
  </form>;
}

export default function StockGrants({ grants, today, currency, layout }: { grants: UseQueryResult<StockGrant[]>; today: string; currency: string;
  layout: PromotionLayout }) {
  const client = useQueryClient();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/promotion/stock-grants/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: grantKey }) });
  const finish = (id: string | 'new') => {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(id === 'new' ? 'promotion-add-grant' : `promotion-grant-actions-${id}`)?.focus());
  };
  return <section className="promotion-history promotion-bonuses" aria-labelledby="promotion-stock-grants">
    <div className="promotion-section-head"><h3 id="promotion-stock-grants">Stock grants <ShortHelp term="stock grants">Sign-on and other one-off stock grants. Review stock awards vest from each review cycle's settings above.</ShortHelp></h3>
      {editing !== 'new' && grants.isSuccess && <button type="button" id="promotion-add-grant" className="btn-secondary card-actions-trigger" aria-label="Add grant" onClick={() => setEditing('new')}><span aria-hidden="true">+</span></button>}</div>
    {grants.isPending && <p role="status">Loading stock grants…</p>}
    {grants.isError && <ErrorMessage message="Could not load stock grants." onRetry={() => void grants.refetch()} />}
    {editing === 'new' && <GrantForm today={today} currency={currency} onDone={() => finish('new')} />}
    {grants.isSuccess && !grants.data.length && editing !== 'new' && <p className="promotion-muted">No stock grants recorded yet.</p>}
    {!!grants.data?.length && <ul className={layout === 'grid' ? 'promotion-history-grid' : 'promotion-bonus-list'} aria-label="Stock grant history">
      {grants.data.map(grant => {
        const vests = grantVests(grant);
        const { next, vestedCount, vested, left } = vestProgress(vests, today);
        const amount = (value: number) => financeMoney(grant.currency, value.toFixed(2));
        return <li key={grant.id} className={layout === 'grid' ? 'promotion-package' : 'promotion-bonus-row'}>
          {editing === grant.id ? <GrantForm row={grant} today={today} currency={currency} onDone={() => finish(grant.id)} /> : <>
            <div className="promotion-bonus-main">
              <h4>{grantName(grant)} · {financeMoney(grant.currency, grant.amount)}</h4>
              <p className="promotion-grant-progress"><span>Vested {amount(vested)}</span><span>Left {amount(left)}</span></p>
              <p className="promotion-muted">{vestedCount} of {vests.length} vested
                {next ? ` · Next ${format(parseISO(next.date), 'PP')}` : ' · Fully vested'}
                <ShortHelp term={`${grantName(grant)} details`}>{[`Granted ${format(parseISO(grant.granted_on), 'PP')}.`,
                  next ? `Next vest ${format(parseISO(next.date), 'PP')}: ${amount(next.amount)}.` : 'Fully vested.', grant.notes]
                  .filter(Boolean).join(' ')}</ShortHelp></p>
            </div>
            <CardActions name={grantName(grant)} triggerId={`promotion-grant-actions-${grant.id}`}>{close => <>
              <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => { close(); setEditing(grant.id); }}>Edit</button>
              <ConfirmButton className="btn-danger" disabled={remove.isPending} confirmationTitle={`Delete this ${grantName(grant).toLowerCase()} grant?`}
                consequence="This removes the grant and its vesting from your totals." confirmLabel="Delete grant"
                onConfirm={() => { close(); remove.mutate(grant.id); }}>Delete</ConfirmButton>
            </>}</CardActions>
          </>}
        </li>;
      })}
    </ul>}
    {remove.isError && <p role="alert">Could not delete this grant.</p>}
  </section>;
}
