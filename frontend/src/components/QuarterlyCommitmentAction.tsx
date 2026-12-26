import { useState, type MouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { isAxiosError } from 'axios';
import api from '../services/api';
import { financialCurrencies, financeMoney } from '../utils/finance';
import { plannerPaths } from '../utils/planner';
import ErrorMessage from './ErrorMessage';
import RecordDialog from './RecordDialog';

const destinations = {
  task: 'Planner task', habit: 'Planner habit', career_goal: 'Career goal', savings_goal: 'Savings goal',
} as const;
type Destination = keyof typeof destinations;
export type CommitmentAction = {
  id: string; pillar: string; pillar_name?: string | null; commitment: string; destination: Destination; record_id: string;
  title: string | null; progress: string | null; task_period: string | null; task_date: string | null; frequency: string | null;
  currency: string | null; current_amount: string | null; target_amount: string | null;
};
type Option = { id: string; title: string; detail: string | null };
export const commitmentPath = '/stewardship/commitment-actions';

export function commitmentRecordPath(action: CommitmentAction) {
  const record = encodeURIComponent(action.record_id);
  const taskView = action.task_period ?? 'todo';
  return {
    task: `${plannerPaths.tasks}?view=${taskView}&task=${record}${action.task_date ? `&date=${action.task_date}` : ''}`,
    habit: `${plannerPaths.habits}?record=${record}&frequency=${action.frequency ?? 'daily'}`,
    career_goal: `/dashboard/employment?view=goals&record=${record}`,
    savings_goal: `/dashboard/finance?view=goals&goal=${record}`,
  }[action.destination];
}

export function CommitmentResult({ action, progress = false, onOpen, returnKey }: {
  action: CommitmentAction; progress?: boolean; onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void; returnKey?: string;
}) {
  if (!action.title) return <p>Linked {destinations[action.destination].toLowerCase()} is no longer available.</p>;
  return <p>Linked · <Link id={`audit-linked-${action.id}`} to={commitmentRecordPath(action)}
    state={returnKey ? { auditReturnKey: returnKey } : undefined} onClick={onOpen}>{action.title}</Link>
    {progress && action.progress && <> · {action.progress}
      {action.destination === 'savings_goal' && action.currency && action.target_amount != null &&
        ` · ${financeMoney(action.currency, action.current_amount)} of ${financeMoney(action.currency, action.target_amount)}`}</>}
  </p>;
}

export default function QuarterlyCommitmentAction({ commitment, pillar, period, done }: {
  commitment: string; pillar: string; period: string; done: (saved: boolean) => void;
}) {
  const client = useQueryClient();
  const [destination, setDestination] = useState<Destination>('task');
  const [mode, setMode] = useState('create');
  const [title, setTitle] = useState(commitment.slice(0, 160));
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState('');
  const [frequency, setFrequency] = useState('daily');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>('USD');
  const [record, setRecord] = useState('');
  const options = useQuery({
    queryKey: ['commitment-options', destination],
    queryFn: ({ signal }) => api.get<Option[]>(`${commitmentPath}/options`, { params: { destination }, signal }).then(response => response.data),
    enabled: mode === 'link',
  });
  const save = useMutation({
    mutationFn: () => api.post(`${commitmentPath}/${period}/${pillar}`, {
      commitment, destination, ...(mode === 'link' ? { record_id: record } :
        { title, notes, date: date || undefined, frequency, amount, currency }),
    }),
    onSuccess: async () => {
      const keys = ['commitment-actions', 'commitment-options',
        { task: 'planner-tasks', habit: 'habits', career_goal: 'career-goals', savings_goal: 'savings-goals' }[destination]];
      await Promise.all(keys.map(key => client.invalidateQueries({ queryKey: [key] })));
      done(true);
    },
  });
  const error = isAxiosError<{ error?: string }>(save.error) && save.error.response?.data?.error;
  return <RecordDialog title="Set up action" className="audit-action-dialog" close={() => {
    if (!save.isPending) done(false);
  }}>
  <p>{commitment}</p>
  <form className="audit-action-form" onSubmit={event => {
    event.preventDefault();
    if (!save.isPending && (mode === 'create' ? title.trim() : record)) save.mutate();
  }}>
    <fieldset disabled={save.isPending}>
      <legend>Review action details</legend>
      <div className="audit-fields">
        <label>Destination <select aria-label="Destination" autoFocus value={destination} onChange={event => {
          setDestination(event.target.value as Destination); setRecord(''); save.reset();
        }}>
          {Object.entries(destinations).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
        </select></label>
        <label>Action <select value={mode} onChange={event => { setMode(event.target.value); setRecord(''); save.reset(); }}>
          <option value="create">Create new</option><option value="link">Link existing</option>
        </select></label>
        {mode === 'link' ? <label>Existing record <select required disabled={options.isPending || options.isError}
          value={record} onChange={event => setRecord(event.target.value)}>
          <option value="">{options.isPending ? 'Loading records…' : 'Choose a record'}</option>
          {options.data?.map(item => <option key={item.id} value={item.id}>{item.title}{item.detail ? ` · ${item.detail}` : ''}</option>)}
        </select></label> : <>
          <label>Title <input required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
          {destination === 'habit' ? <label>Frequency <select aria-label="Frequency" value={frequency} onChange={event => setFrequency(event.target.value)}>
            {['daily', 'weekdays', 'weekly', 'monthly', 'quarterly', 'yearly'].map(value => <option key={value}>{value}</option>)}
          </select></label> : <label>{destination === 'task' ? 'Due date' : 'Target date'}
            <input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>}
          {destination === 'savings_goal' && <>
            <label>Target amount <input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={15}
              value={amount} onChange={event => setAmount(event.target.value)} /></label>
            <label>Currency <select value={currency} onChange={event => setCurrency(event.target.value)}>
              {financialCurrencies.map(code => <option key={code}>{code}</option>)}
            </select></label>
          </>}
          <label>{destination === 'habit' ? 'Identity link' : 'Notes'} <textarea maxLength={2000}
            rows={2} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        </>}
      </div>
    </fieldset>
    {mode === 'link' && options.isError && <ErrorMessage message="Could not load eligible records." onRetry={() => void options.refetch()} />}
    {mode === 'link' && options.isSuccess && !options.data.length && <p>No existing records for this destination.</p>}
    {save.isError && <ErrorMessage message={error || 'Could not save this linked action. Try again.'} />}
    <div className="audit-actions">
      <button className="btn-primary" disabled={save.isPending || (mode === 'link' && !record)}>
        {save.isPending ? 'Saving…' : save.isError && mode === 'link' ? 'Retry linking' : mode === 'link' ? 'Link record' : 'Create and link'}
      </button>
      <button className="btn-secondary" type="button" disabled={save.isPending} onClick={() => done(false)}>Cancel</button>
    </div>
  </form>
  </RecordDialog>;
}
