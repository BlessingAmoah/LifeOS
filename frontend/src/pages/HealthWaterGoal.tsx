import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ErrorMessage from '../components/ErrorMessage';
import RecordDialog from '../components/RecordDialog';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import api from '../services/api';
import { healthGoalPeriods, type HealthGoalPeriod } from '../utils/healthGoalPeriods';
import { formatWaterLiters } from './HealthLogDetails';

type WaterGoal = { target_liters: string | number | null };
type PeriodGoal = WaterGoal & { period: HealthGoalPeriod; logged_liters: string | number | null };
const dailyEndpoint = '/health/water-goal';
const periodsEndpoint = '/health/water-goals';

export default function HealthWaterGoal({ today, intake }: { today?: boolean; intake?: string | number | null }) {
  const heading = useId();
  const input = useId();
  const selector = useId();
  const client = useQueryClient();
  const date = useLocalCalendarDate();
  const userId = useAuthStore(state => state.user?.id);
  const [period, setPeriod] = useState<HealthGoalPeriod>('daily');
  const label = healthGoalPeriods[period];
  const periodName = label.toLowerCase();
  const max = period === 'daily' ? 99.99 : 99999.99;
  const dailyKey = ['health-water-goal', userId];
  const periodsKey = ['health-water-goals', userId, date];
  const daily = useQuery({
    queryKey: dailyKey, enabled: !!today,
    queryFn: ({ signal }) => api.get<WaterGoal>(dailyEndpoint, { signal }).then(response => response.data),
  });
  const periods = useQuery({
    queryKey: periodsKey, enabled: !today,
    queryFn: ({ signal }) => api.get<PeriodGoal[]>(periodsEndpoint, { signal, params: { date } }).then(response => response.data),
  });
  const query = today ? daily : periods;
  const selected = periods.data?.find(goal => goal.period === period);
  const rawTarget = today ? daily.data?.target_liters : selected?.target_liters;
  const rawIntake = today ? intake : selected?.logged_liters;
  const target = rawTarget == null ? null : Number(rawTarget);
  const logged = rawIntake == null ? null : Number(rawIntake);
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const save = useMutation({
    mutationFn: (liters: number | null) =>
      api.put<WaterGoal>(today ? dailyEndpoint : `${periodsEndpoint}/${period}`, { target_liters: liters }).then(response => response.data),
    onSuccess: async (saved, liters) => {
      if (period === 'daily') {
        await client.cancelQueries({ queryKey: dailyKey });
        client.setQueryData(dailyKey, saved);
      }
      await client.invalidateQueries({ queryKey: ['health-water-goals', userId] });
      setDraft(null);
      setNotice(`${label} water goal ${liters === null ? 'cleared' : 'saved'}.`);
    },
  });
  const amount = Number(draft);
  const valid = draft !== null && amount >= 0.01 && amount <= max && Number(amount.toFixed(2)) === amount;
  const dirty = draft !== null && (draft === '' ? target !== null : amount !== target);
  const warning = dirty ? 'Discard unsaved water goal changes?' : null;
  const confirmDiscard = useConfirmDraftDiscard();
  const discard = () => { setDraft(null); save.reset(); };
  useDraftNavigationWarning(save.isPending ? 'Wait for the water goal to finish saving.' : warning, discard,
    undefined, undefined, undefined, save.isPending);
  const cancel = () => { if (!save.isPending) confirmDiscard(warning, discard); };

  return <section className="health-water-goal" aria-labelledby={heading}>
    {today ? <h3 id={heading}>Daily water goal</h3> : <h2 id={heading}>Water goals</h2>}
    {!today && <div className="form-group health-water-period">
      <label htmlFor={selector}>Water goal period</label>
      <select id={selector} value={period} onChange={event => {
        setNotice('');
        setPeriod(event.target.value as HealthGoalPeriod);
      }}>
        {Object.entries(healthGoalPeriods).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
      <p>Set a separate target for each calendar period. Weeks start on Monday.</p>
    </div>}
    {query.isPending ? <p role="status">Loading water goal…</p> : query.isError && query.data === undefined
      ? <ErrorMessage message="Could not load your water goal." onRetry={() => void query.refetch()} />
      : <>
        <div className="health-water-goal-row">
          <div>
            {target === null ? <p>{today ? 'Set a personal goal to track how much water you drink each day.' : `No ${periodName} target set.`}</p>
              : logged === null ? <p>No water logged {today ? 'today' : 'this period'}. Goal: <strong>{formatWaterLiters(target)}</strong>.</p>
              : <p><strong>{formatWaterLiters(logged)}</strong> of {formatWaterLiters(target)} {today ? 'today' : 'this period'}.
                {' '}{logged >= target ? 'Goal reached.' : `${formatWaterLiters(target - logged)} remaining.`}</p>}
          </div>
          <button type="button" className="btn-secondary" aria-haspopup="dialog" onClick={() => {
            setNotice('');
            save.reset();
            setDraft(target === null ? '' : String(target));
          }}>{target === null ? 'Set water goal' : 'Edit water goal'}</button>
        </div>
        {target !== null && logged !== null && <progress aria-label={today ? 'Today’s water goal progress' : `${label} water goal progress`}
          value={Math.min(logged, target)} max={target} />}
      </>}
    {notice && <p role="status">{notice}</p>}
    {draft !== null && <RecordDialog title={`${target === null ? 'Set' : 'Edit'} ${periodName} water goal`} close={cancel} className="health-water-dialog">
      <form className="form-group" onSubmit={event => {
        event.preventDefault();
        if (valid && dirty && !save.isPending) save.mutate(amount);
      }}>
        <label htmlFor={input}>{label} target (L)</label>
        <input id={input} type="number" step="0.01" min="0.01" max={max} inputMode="decimal" required
          value={draft} disabled={save.isPending} onChange={event => { save.reset(); setDraft(event.target.value); }} />
        <p>Choose your own {periodName} target. Changing or clearing it won’t edit past water logs.</p>
        {save.isError && <ErrorMessage message="Could not save your water goal. Try again." />}
        <div className="daily-actions">
          <button type="submit" className="btn-primary" disabled={!valid || !dirty || save.isPending}>{save.isPending ? 'Saving…' : 'Save water goal'}</button>
          {target !== null && <button type="button" className="btn-secondary" disabled={save.isPending}
            onClick={() => confirmDiscard(`Clear your ${periodName} water goal? Your logs will stay unchanged.`, () => save.mutate(null))}>Clear goal</button>}
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={cancel}>Cancel</button>
        </div>
      </form>
    </RecordDialog>}
  </section>;
}
