import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { taskRepeatRules, type Task, type TaskRepeat } from '../hooks/usePlannerTasks';
import { financeErrorMessage } from '../utils/finance';
import { isPlannerCalendarDate, plannerConversionHistoryLink } from '../utils/planner';
import { frequencyGroups } from './HabitFormFields';
import ErrorMessage from './ErrorMessage';
import PlannerActivityMatches, { usePlannerActivityMatches } from './PlannerActivityMatches';
import './DetailPanel.css';

export type ConversionKind = 'task' | 'series' | 'habit';
export type ActivityRef = { kind: ConversionKind; id: string };
export type ConversionLog = { day: string; status: 'completed' | 'not_completed' | 'partial' | 'not_today' };
export const conversionLogStatus = { completed: 'Completed', not_completed: 'Not completed', partial: 'Partial', not_today: 'Skipped' };
type Source = {
  title: string; day: string | null; completed_at: string | null; revision: string;
  notes?: string; category?: string; identity_link?: string; logs?: ConversionLog[]; recurring?: boolean; frequency?: string;
  occurrences?: { day: string; scheduled: string; completed_at: string | null; deleted: boolean }[];
};
type Draft = { title: string; revision: string; frequency?: string; start?: string; repeat?: TaskRepeat };
const previewPath = ({ kind, id }: ActivityRef) => `/planner-activities/conversion/${kind}/${id}`;
const useRefreshActivities = () => {
  const client = useQueryClient();
  return () => {
    for (const key of ['planner-tasks', 'habits', 'planner-conversions', 'planner-overlaps', 'global-search']) {
      void client.invalidateQueries({ queryKey: [key] });
    }
  };
};

export function MoveTaskButton({ task, closeActions }: { task: Task; closeActions: () => void }) {
  return !task.repeat_ended && <PlannerConversionButton kind={task.repeat_rule ? 'series' : 'task'}
    id={task.id.split('.')[0]} closeActions={closeActions} />;
}

export default function PlannerConversionButton({ kind, id, closeActions, keep, choice, manual = false, onWritten, keepBoth }: ActivityRef & {
  closeActions?: () => void; keep?: ActivityRef; choice?: string; manual?: boolean; onWritten?: () => void;
  keepBoth?: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = () => { setOpen(false); trigger.current?.focus(); };
  return <>
    <button ref={trigger} type="button" className="btn-secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {choice ?? (keep ? `Keep ${keep.kind === 'habit' ? 'habit' : 'task'}` : kind === 'habit' ? 'Move to Tasks' : 'Move to Habits')}
    </button>
    {open && <ConversionDialog kind={kind} id={id} keep={keep} manual={manual} keepBoth={keepBoth} onCancel={dismiss}
      onDone={() => { (closeActions ?? dismiss)(); onWritten?.(); }} />}
  </>;
}

function ConversionDialog({ kind, id, keep, manual, keepBoth, onCancel, onDone }: ActivityRef & {
  keep?: ActivityRef; manual: boolean; onCancel: () => void; onDone: () => void;
  keepBoth?: () => Promise<unknown>;
}) {
  const userId = useAuthStore(auth => auth.user?.id);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const path = previewPath({ kind, id });
  const preview = useQuery({ queryKey: ['planner-conversion-preview', kind, id, userId, keep?.kind, keep?.id],
    staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const [source, target] = await Promise.all([
        api.get<Source>(path, { signal }), keep ? api.get<Source>(previewPath(keep), { signal }) : undefined,
      ]);
      return { source: source.data, target: target?.data };
    },
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  const cancel = () => { if (!busy) { dialog.current?.close(); onCancel(); } };
  const done = () => { dialog.current?.close(); onDone(); };
  const title = keep ? manual ? 'Compare selected activities' : 'Compare suggested overlap' : kind === 'habit' ? 'Move habit to Tasks'
    : kind === 'series' ? 'Move repeating task to Habits' : 'Move task to Habits';
  return <dialog ref={dialog} className="detail-panel detail-panel-centered planner-conversion" aria-label={keep ? title : 'Preview move'}
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <header className="detail-panel-heading">
      <h2>{title}</h2>
      <button type="button" className="btn-secondary" disabled={busy} onClick={cancel}>Close</button>
    </header>
    <div className="detail-panel-content">
      {preview.isFetching ? <p role="status">Loading preview…</p>
        : preview.isError || !preview.data ? <ErrorMessage message={financeErrorMessage(preview.error)}
          onRetry={() => void preview.refetch()} />
        : keep && preview.data.target ? <CombineForm kind={kind} id={id} keep={keep} source={preview.data.source}
          target={preview.data.target} manual={manual} keepBoth={keepBoth} onCancel={cancel} onSaving={setBusy} onDone={done} />
        : <ConversionForm kind={kind} id={id} path={path} source={preview.data.source} onCancel={cancel} onSaving={setBusy}
          onDone={done} />}
    </div>
  </dialog>;
}

function ActivitySummary({ activity, kind }: { activity: Source; kind: ConversionKind }) {
  return <>
    <p><strong>{activity.title}</strong> · {kind === 'habit' ? 'Habit' : 'Task'}
      {activity.frequency && ` · ${activity.frequency}`}
      {activity.day && <> · <time dateTime={activity.day}>{activity.day}</time></>}
      {activity.completed_at && ' · Completed'}</p>
    {activity.notes && <p>Notes: {activity.notes}</p>}
    {activity.category && <p>Category: {activity.category}</p>}
    {activity.logs && <details><summary>{activity.logs.length} saved check-ins</summary>
      <ul>{activity.logs.map(log => <li key={log.day}>{log.day} · {conversionLogStatus[log.status]}</li>)}</ul>
    </details>}
    {activity.occurrences && <details><summary>{activity.occurrences.length} saved occurrences</summary>
      <ul>{activity.occurrences.map(item => <li key={item.scheduled}>
        {item.day}{item.day !== item.scheduled && ` (originally ${item.scheduled})`}
        {' · '}{item.deleted ? 'Removed' : item.completed_at ? 'Completed' : 'Open'}
      </li>)}</ul>
    </details>}
  </>;
}

function CombineForm({ kind, id, keep, source, target, manual, keepBoth, onCancel, onDone, onSaving }: ActivityRef & {
  keep: ActivityRef; source: Source; target: Source; manual: boolean; onCancel: () => void; onDone: () => void; onSaving: (busy: boolean) => void;
  keepBoth?: () => Promise<unknown>;
}) {
  const navigate = useNavigate();
  const refresh = useRefreshActivities();
  const [choice, setChoice] = useState<'first' | 'second'>();
  const archived = choice === 'first' ? keep : { kind, id };
  const kept = choice === 'first' ? { kind, id } : keep;
  const save = useMutation({
    mutationFn: () => api.post(`/planner-activities/combine/${archived.kind}/${archived.id}`, {
      revision: choice === 'first' ? target.revision : source.revision,
      keep: { kind: kept.kind, id: kept.id, revision: choice === 'first' ? source.revision : target.revision },
      ...(manual && { manual: true }),
    }),
    onMutate: () => onSaving(true),
    onSuccess: () => {
      refresh();
      onDone();
      navigate(plannerConversionHistoryLink(archived.id), { state: { combined: true } });
    },
    onSettled: () => onSaving(false),
  });
  const retain = useMutation({
    mutationFn: async () => keepBoth?.(),
    onMutate: () => onSaving(true),
    onSuccess: onDone,
    onSettled: () => onSaving(false),
  });
  const busy = save.isPending || retain.isPending;
  return <form className="planner-conversion-form" onSubmit={event => {
    event.preventDefault();
    if (!busy && choice) save.mutate();
  }}>
      <h3>First activity</h3><ActivitySummary activity={source} kind={kind} />
      <h3>Second activity</h3><ActivitySummary activity={target} kind={keep.kind} />
      <fieldset>
        <legend>Which activity should stay active?</legend>
        <label><input type="radio" name="keep" checked={choice === 'first'} disabled={busy}
          onChange={() => setChoice('first')} /> Keep first: {source.title}</label>
        <label><input type="radio" name="keep" checked={choice === 'second'} disabled={busy}
          onChange={() => setChoice('second')} /> Keep second: {target.title}</label>
      </fieldset>
      {choice && <p>Archive <strong>{choice === 'first' ? target.title : source.title}</strong>.</p>}
    <p>The record you keep stays unchanged. The other record and its history stay available in Conversion history.</p>
    {(save.isError || retain.isError) && <ErrorMessage message={financeErrorMessage(retain.error ?? save.error)} />}
    <div className="planner-add-actions">
      <button type="submit" className="btn-primary" disabled={busy || !choice}>{save.isPending ? 'Saving…' : 'Confirm archive'}</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => keepBoth ? retain.mutate() : onCancel()}>
        {retain.isPending ? 'Saving…' : 'Keep both'}
      </button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function ConversionForm({ kind, id, path, source, onCancel, onDone, onSaving }: {
  kind: ConversionKind; id: string; path: string; source: Source;
  onCancel: () => void; onDone: () => void; onSaving: (value: boolean) => void;
}) {
  const today = useLocalCalendarDate();
  const navigate = useNavigate();
  const refresh = useRefreshActivities();
  const [title, setTitle] = useState(source.title);
  const [frequency, setFrequency] = useState(source.frequency ?? 'daily');
  const [repeat, setRepeat] = useState<TaskRepeat | ''>(() => source.recurring && source.frequency
    && Object.prototype.hasOwnProperty.call(taskRepeatRules, source.frequency) ? source.frequency as TaskRepeat : '');
  const [start, setStart] = useState(source.day && source.day > today ? source.day : today);
  const save = useMutation({
    mutationFn: (draft: Draft) => api.post(path, draft),
    onMutate: () => onSaving(true),
    onSuccess: () => {
      refresh();
      onDone();
      navigate(plannerConversionHistoryLink(id), { state: { converted: true } });
    },
    onSettled: () => onSaving(false),
  });
  const match = usePlannerActivityMatches<Draft>(draft => save.mutate(draft));
  const habitTarget = kind !== 'habit';
  const needsStart = habitTarget || Boolean(source.recurring);
  const valid = title.trim().length > 0 && title.trim().length <= 160 && (!needsStart || isPlannerCalendarDate(start));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || match.checking || match.review || save.isPending) return;
    const draft = { title: title.trim(), revision: source.revision, ...(habitTarget ? { frequency, start }
      : source.recurring ? { start, ...(repeat ? { repeat } : {}) } : {}) };
    match.check({ title: draft.title, submission: draft, exclude: id });
  };
  return <form className="planner-conversion-form" onSubmit={submit}>
    <p><strong>{source.title}</strong>{source.day && <> · Original date: <time dateTime={source.day}>{source.day}</time></>}
      {source.completed_at && ' · Completed'}</p>
    {source.notes && <p>Original notes: {source.notes}</p>}
    {source.category && <p>Original category: {source.category}</p>}
    {source.identity_link && <p>Original identity: {source.identity_link}</p>}
    {source.frequency && (kind === 'series' || source.recurring) && <p>Original repeat: {source.frequency}</p>}
    {kind === 'series' && <p>This moves the entire task series, not just this occurrence.</p>}
    {source.logs && (source.logs.length ? <ul aria-label="Original check-ins">{source.logs.map(log =>
      <li key={log.day}><time dateTime={log.day}>{log.day}</time> · {conversionLogStatus[log.status]}</li>)}</ul>
      : <p>No original check-ins.</p>)}
    <p>{habitTarget
      ? 'The task and its completions stay in Conversion history. The new habit starts without check-ins or a streak.'
      : source.recurring ? 'The habit and its check-ins stay in Conversion history. The new task starts open.'
        : 'The habit and its check-ins stay in Conversion history. The task keeps the scheduled date and is complete only if the scheduled check-in was completed.'}</p>
    <fieldset className="planner-add-fields" disabled={save.isPending || match.checking || Boolean(match.review)}>
      <label className="form-group">New {habitTarget ? 'habit' : 'task'} name
        <input required maxLength={160} value={title} onChange={event => setTitle(event.currentTarget.value)} />
      </label>
      {habitTarget &&
        <label className="form-group">Habit frequency
          <select value={frequency} onChange={event => setFrequency(event.currentTarget.value)}>
            {frequencyGroups.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>}
      {source.recurring && <label className="form-group">Task repeat
        <select value={repeat} onChange={event => setRepeat(event.currentTarget.value as TaskRepeat | '')}>
          <option value="">Does not repeat</option>
          {Object.entries(taskRepeatRules).map(([rule, label]) => <option key={rule} value={rule}>{label}</option>)}
        </select>
      </label>}
      {needsStart &&
        <label className="form-group">{habitTarget ? 'Habit start date' : repeat === 'weekdays' ? 'Task start date' : repeat ? 'First task due date' : 'Task due date'}
          <input type="date" min="1900-01-01" max="9998-12-31" required value={start}
            onChange={event => setStart(event.currentTarget.value)} />
        </label>}
    </fieldset>
    {save.isError && <ErrorMessage message={financeErrorMessage(save.error)} />}
    {match.review && <PlannerActivityMatches {...match.review} action="Convert" onConfirm={match.confirm} onBack={match.clear} onRetry={match.retry} />}
    <div className="planner-add-actions">
      {!match.review && <button type="submit" className="btn-primary" disabled={!valid || save.isPending || match.checking}>
        {save.isPending ? 'Moving…' : match.checking ? 'Checking for matches…' : 'Confirm move'}
      </button>}
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
