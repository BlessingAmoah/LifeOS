import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { financeErrorMessage } from '../utils/finance';
import { isPlannerCalendarDate, plannerConversionHistoryLink } from '../utils/planner';
import { frequencyGroups } from './HabitFormFields';
import ErrorMessage from './ErrorMessage';
import PlannerActivityMatches, { usePlannerActivityMatches } from './PlannerActivityMatches';
import './DetailPanel.css';

export type ConversionKind = 'task' | 'habit';
export type ConversionLog = { day: string; status: 'completed' | 'not_completed' | 'partial' | 'not_today' };
export const conversionLogStatus = { completed: 'Completed', not_completed: 'Not completed', partial: 'Partial', not_today: 'Skipped' };
type Source = {
  title: string; day: string | null; completed_at: string | null; revision: string;
  notes?: string; category?: string; identity_link?: string; logs?: ConversionLog[];
};
type Draft = { title: string; revision: string; frequency?: string; start?: string };

export default function PlannerConversionButton({ kind, id, closeActions }: {
  kind: ConversionKind; id: string; closeActions: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = () => { setOpen(false); trigger.current?.focus(); };
  return <>
    <button ref={trigger} type="button" className="btn-secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {kind === 'task' ? 'Convert to habit' : 'Convert to task'}
    </button>
    {open && <ConversionDialog kind={kind} id={id} onCancel={dismiss} onDone={closeActions} />}
  </>;
}

function ConversionDialog({ kind, id, onCancel, onDone }: {
  kind: ConversionKind; id: string; onCancel: () => void; onDone: () => void;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const path = `/planner-activities/conversion/${kind}/${id}`;
  const preview = useQuery({ queryKey: ['planner-conversion-preview', kind, id, userId],
    staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => (await api.get<Source>(path, { signal })).data,
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  const cancel = () => { if (!busy) { dialog.current?.close(); onCancel(); } };
  return <dialog ref={dialog} className="detail-panel detail-panel-centered planner-conversion" aria-label="Preview conversion"
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <header className="detail-panel-heading">
      <h2>Convert {kind === 'task' ? 'task to habit' : 'habit to task'}</h2>
      <button type="button" className="btn-secondary" disabled={busy} onClick={cancel}>Close</button>
    </header>
    <div className="detail-panel-content">
      {preview.isFetching ? <p role="status">Loading conversion preview…</p>
        : preview.isError || !preview.data ? <ErrorMessage message={financeErrorMessage(preview.error)}
          onRetry={() => void preview.refetch()} />
        : <ConversionForm kind={kind} id={id} path={path} source={preview.data} onCancel={cancel} onSaving={setBusy}
          onDone={() => { dialog.current?.close(); onDone(); }} />}
    </div>
  </dialog>;
}

function ConversionForm({ kind, id, path, source, onCancel, onDone, onSaving }: {
  kind: ConversionKind; id: string; path: string; source: Source;
  onCancel: () => void; onDone: () => void; onSaving: (value: boolean) => void;
}) {
  const today = useLocalCalendarDate();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [title, setTitle] = useState(source.title);
  const [frequency, setFrequency] = useState<string>('daily');
  const [start, setStart] = useState(source.day && source.day > today ? source.day : today);
  const save = useMutation({
    mutationFn: (draft: Draft) => api.post(path, draft),
    onMutate: () => onSaving(true),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['planner-tasks'] });
      void client.invalidateQueries({ queryKey: ['habits'] });
      void client.invalidateQueries({ queryKey: ['planner-conversions'] });
      onDone();
      navigate(plannerConversionHistoryLink(id), { state: { converted: true } });
    },
    onSettled: () => onSaving(false),
  });
  const match = usePlannerActivityMatches<Draft>(draft => save.mutate(draft));
  const habitTarget = kind === 'task';
  const valid = title.trim().length > 0 && title.trim().length <= 160 && (!habitTarget || isPlannerCalendarDate(start));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || match.checking || match.review || save.isPending) return;
    const draft = { title: title.trim(), revision: source.revision, ...(habitTarget ? { frequency, start } : {}) };
    match.check({ title: draft.title, submission: draft, exclude: id });
  };
  return <form className="planner-conversion-form" onSubmit={submit}>
    <p><strong>{source.title}</strong>{source.day && <> · Original date: <time dateTime={source.day}>{source.day}</time></>}
      {source.completed_at && ' · Completed'}</p>
    {source.notes && <p>Original notes: {source.notes}</p>}
    {source.category && <p>Original category: {source.category}</p>}
    {source.identity_link && <p>Original identity: {source.identity_link}</p>}
    {source.logs && (source.logs.length ? <ul aria-label="Original check-ins">{source.logs.map(log =>
      <li key={log.day}><time dateTime={log.day}>{log.day}</time> · {conversionLogStatus[log.status]}</li>)}</ul>
      : <p>No original check-ins.</p>)}
    <p>{habitTarget
      ? 'The task and its completion stay in Conversion history. The new habit starts without check-ins or a streak.'
      : 'The habit and its check-ins stay in Conversion history. The task keeps the scheduled date and is complete only if the scheduled check-in was completed.'}</p>
    <fieldset className="planner-add-fields" disabled={save.isPending || match.checking || Boolean(match.review)}>
      <label className="form-group">New {habitTarget ? 'habit' : 'task'} name
        <input required maxLength={160} value={title} onChange={event => setTitle(event.currentTarget.value)} />
      </label>
      {habitTarget && <>
        <label className="form-group">Habit frequency
          <select value={frequency} onChange={event => setFrequency(event.currentTarget.value)}>
            {frequencyGroups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>
        <label className="form-group">Habit start date
          <input type="date" min="1900-01-01" max="9998-12-31" required value={start}
            onChange={event => setStart(event.currentTarget.value)} />
        </label>
      </>}
    </fieldset>
    {save.isError && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {match.review && <PlannerActivityMatches {...match.review} action="Convert" onConfirm={match.confirm} onBack={match.clear} onRetry={match.retry} />}
    <div className="planner-add-actions">
      {!match.review && <button type="submit" className="btn-primary" disabled={!valid || save.isPending || match.checking}>
        {save.isPending ? 'Converting…' : match.checking ? 'Checking for matches…' : 'Confirm conversion'}
      </button>}
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
