import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import CardActions from '../components/CardActions';
import ConfirmButton from '../components/ConfirmButton';
import ErrorMessage from '../components/ErrorMessage';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import api from '../services/api';
import { financeMoney } from '../utils/finance';
import type { PromotionLayout } from './CareerPromotion';

type Compensation = { id: string; cycle: string; effective_date: string; currency: string; level: string;
  base_salary: string | null; merit_increase_percent: string | null; cash_reward: string | null; stock_reward: string | null;
  reward_rating: string; notes: string };
type Draft = Omit<Compensation, 'id'>;
const key = ['promotion', 'compensation'] as const;
const amountFields = [['base_salary', 'Base salary'], ['cash_reward', 'Cash reward (bonus)'], ['stock_reward', 'Stock reward (RSU value)']] as const;
const money = (row: Compensation, value: string | null) => value == null ? '—' : financeMoney(row.currency, value);
const percent = (value: string | null) => value == null ? '—' : `${Number(value)}%`;
const cashTotal = (row: Compensation) => [row.base_salary, row.cash_reward].reduce((sum, value) => sum + Number(value ?? 0), 0);

function CompensationForm({ row, today, level, onDone }: { row?: Compensation; today: string; level: string; onDone: () => void }) {
  const client = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(row ?? { cycle: '', effective_date: today, currency: 'USD', level, base_salary: null,
    merit_increase_percent: null, cash_reward: null, stock_reward: null, reward_rating: '', notes: '' });
  const save = useMutation({
    mutationFn: (value: Draft) => row ? api.put(`/promotion/compensation/${row.id}`, value) : api.post('/promotion/compensation', value),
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
      <div><label htmlFor={`${id}-currency`}>Currency</label><input {...text('currency')} required maxLength={3} pattern="[A-Za-z]{3}" /></div>
      {amountFields.map(([field, label]) => <div key={field}><label htmlFor={`${id}-${field}`}>{label}</label><input {...number(field)} min="0" /></div>)}
      <div><label htmlFor={`${id}-merit_increase_percent`}>Merit increase (%)</label><input {...number('merit_increase_percent')} min="-100" max="1000" /></div>
      <div><label htmlFor={`${id}-reward_rating`}>Reward rating</label><input {...text('reward_rating')} maxLength={60} placeholder="e.g. 140%, Exceeded" /></div>
    </div>
    <label htmlFor={`${id}-notes`}>Notes</label>
    <input {...text('notes')} maxLength={1000} placeholder="Vesting schedule, promo adjustment, or manager comments" />
    <div className="promotion-actions">
      <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : row ? 'Save changes' : 'Save record'}</button>
      <button type="button" className="btn-secondary" onClick={onDone}>Cancel</button>
      {save.isError && <p role="alert">Could not save this record. Check the cycle, date, currency, and amounts.</p>}
    </div>
  </form>;
}

export default function PromotionCompensation({ level, layout = 'list' }: { level: string; layout?: PromotionLayout }) {
  const today = useLocalCalendarDate();
  const client = useQueryClient();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const records = useQuery({ queryKey: key,
    queryFn: ({ signal }) => api.get<Compensation[]>('/promotion/compensation', { signal }).then(response => response.data) });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/promotion/compensation/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: key }) });
  const [current, previous] = records.data ?? [];
  const baseChange = current?.base_salary && previous?.base_salary && previous.currency === current.currency
    ? Number(current.base_salary) - Number(previous.base_salary) : null;
  const rowActions = (row: Compensation) => <CardActions name={row.cycle} triggerId={`promotion-compensation-actions-${row.id}`}>{close => <>
    <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => { close(); setEditing(row.id); }}>Edit</button>
    <ConfirmButton className="btn-danger" disabled={remove.isPending} confirmationTitle={`Delete ${row.cycle}?`}
      consequence="This removes this compensation record." confirmLabel="Delete record"
      onConfirm={() => { close(); remove.mutate(row.id); }}>Delete</ConfirmButton>
  </>}</CardActions>;
  const finishEditing = (id: string | 'new') => {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(id === 'new' ? 'promotion-add-cycle' : `promotion-compensation-actions-${id}`)?.focus());
  };
  return <section className="dashboard-section promotion-compensation" aria-labelledby="promotion-compensation">
    <header className="promotion-section-head"><h2 id="promotion-compensation">Compensation</h2>
      {editing !== 'new' && records.isSuccess && <button type="button" id="promotion-add-cycle" className="btn-primary" onClick={() => setEditing('new')}>Add review cycle</button>}</header>
    <p className="promotion-muted">Record each review cycle. The latest effective record is your current package.</p>
    {records.isPending && <p role="status">Loading compensation…</p>}
    {records.isError && <ErrorMessage message="Could not load compensation." onRetry={() => void records.refetch()} />}
    {editing === 'new' && <CompensationForm today={today} level={level} onDone={() => finishEditing('new')} />}
    {current && <div className="promotion-package" aria-label="Current package">
      <h3>Current package · {current.cycle}</h3>
      <dl>
        <div><dt>Base salary</dt><dd>{money(current, current.base_salary)}
          {baseChange != null && <span className="promotion-muted"> ({baseChange >= 0 ? '+' : '−'}{financeMoney(current.currency, String(Math.abs(baseChange)))} vs {previous.cycle})</span>}</dd></div>
        <div><dt>Merit increase</dt><dd>{percent(current.merit_increase_percent)}</dd></div>
        <div><dt>Cash reward</dt><dd>{money(current, current.cash_reward)}</dd></div>
        <div><dt>Stock award (RSU grant)</dt><dd>{money(current, current.stock_reward)}</dd></div>
        <div><dt>Reward rating</dt><dd>{current.reward_rating || '—'}</dd></div>
        <div><dt>Base + cash this cycle</dt><dd>{financeMoney(current.currency, String(cashTotal(current)))}</dd></div>
      </dl>
      {current.stock_reward != null && <p className="promotion-muted">Stock award is a grant value that vests over time, so it is not added to base + cash.</p>}
      <p className="promotion-muted">Effective {format(parseISO(current.effective_date), 'PP')}{current.level ? ` · Level ${current.level}` : ''}</p>
    </div>}
    {records.isSuccess && !records.data.length && editing !== 'new' && <p className="promotion-muted">No compensation recorded yet.</p>}
    {!!records.data?.length && layout === 'list' && <div className="promotion-table-wrap"><table className="promotion-table">
      <caption>Compensation history</caption>
      <thead><tr><th scope="col">Cycle</th><th scope="col">Effective</th><th scope="col">Level</th><th scope="col">Base salary</th>
        <th scope="col">Merit</th><th scope="col">Cash reward</th><th scope="col">Stock reward</th><th scope="col">Rating</th><th scope="col">Actions</th></tr></thead>
      <tbody>{records.data.map(row => editing === row.id
        ? <tr key={row.id}><td colSpan={9}><CompensationForm row={row} today={today} level={level} onDone={() => finishEditing(row.id)} /></td></tr>
        : <tr key={row.id}>
          <th scope="row">{row.cycle}</th><td>{format(parseISO(row.effective_date), 'PP')}</td><td>{row.level || '—'}</td>
          <td>{money(row, row.base_salary)}</td><td>{percent(row.merit_increase_percent)}</td><td>{money(row, row.cash_reward)}</td>
          <td>{money(row, row.stock_reward)}</td><td>{row.reward_rating || '—'}</td>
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
            <div><dt>Base salary</dt><dd>{money(row, row.base_salary)}</dd></div>
            <div><dt>Merit</dt><dd>{percent(row.merit_increase_percent)}</dd></div>
            <div><dt>Cash reward</dt><dd>{money(row, row.cash_reward)}</dd></div>
            <div><dt>Stock reward</dt><dd>{money(row, row.stock_reward)}</dd></div>
            <div><dt>Rating</dt><dd>{row.reward_rating || '—'}</dd></div>
          </dl>
        </>}
      </li>)}</ul>
    </section>}
    {remove.isError && <p role="alert">Could not delete this record.</p>}
  </section>;
}
