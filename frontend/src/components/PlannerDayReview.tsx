import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { addDays, format, parseISO } from 'date-fns';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import { habitReviewVersion } from '../utils/habitSchedule';
import type { useDailyActivity } from '../hooks/useDailyActivity';
import ErrorMessage from './ErrorMessage';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import './DetailPanel.css';

type Row = { id: string; title: string; kind: 'task' | 'habit'; version?: string; partial?: boolean };
type Choice = 'leave' | 'complete' | 'move' | 'skip';
type Selection = { choice: Choice; to: string };
type Change = Row & Selection;
type Failure = { message: string; stale: boolean };

export default function PlannerDayReview({ today, daily, disabled }: {
  today: string; daily: ReturnType<typeof useDailyActivity>; disabled: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<{ date: string; rows: Row[] }>();
  const [notice, setNotice] = useState('');
  const rows: Row[] = [
    ...daily.todayTasks.filter(({ task }) => !task.completed_at && !task.repeat_ended)
      .map(({ task }) => ({ id: task.id, title: task.title, kind: 'task' as const, version: task.review_version })),
    ...daily.checkIns.filter(item => item.dueOn === today && !item.done && !item.skipped)
      .map(({ habit, log }) => ({ id: habit.id, title: habit.name, kind: 'habit' as const,
        version: habitReviewVersion(habit, today), partial: log?.status === 'partial' })),
  ];
  return <>
    {rows.length > 0 && <button ref={trigger} className="btn-secondary" type="button" aria-haspopup="dialog"
      disabled={disabled || !daily.ready} onClick={() => { setNotice(''); setDraft({ date: today, rows }); }}>Review day</button>}
    {notice && <p tabIndex={-1} ref={element => { if (!trigger.current) element?.focus({ preventScroll: true }); }} role="status">{notice}</p>}
    {draft && <ReviewDialog {...draft} latestRows={rows} today={today} onClose={notice => {
      setDraft(undefined);
      if (notice) setNotice(notice);
      trigger.current?.focus({ preventScroll: true });
    }} />}
  </>;
}

const rowKey = (row: Row) => `${row.kind}:${row.id}`;
const label = ({ kind, choice, to }: Change) => choice === 'move' ? `Reschedule to ${to}`
  : choice === 'skip' ? 'Skip check-in' : kind === 'habit' ? 'Check in' : 'Complete';

function ReviewDialog({ rows, latestRows, date, today, onClose }: {
  rows: Row[]; latestRows: Row[]; date: string; today: string; onClose: (notice?: string) => void;
}) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);
  const attempted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [pending, setPending] = useState<Change[]>();
  const [saved, setSaved] = useState(0);
  const [errors, setErrors] = useState<Record<string, Failure>>({});
  const [refreshError, setRefreshError] = useState('');
  const tomorrow = format(addDays(parseISO(date), 1), 'yyyy-MM-dd');
  const defaultSelection: Selection = { choice: 'leave', to: tomorrow };
  const changes = rows.map(row => ({ ...row, ...(selections[rowKey(row)] ?? defaultSelection) })).filter(row => row.choice !== 'leave');
  const ready = pending?.filter(change => {
    const error = errors[rowKey(change)];
    return !error?.stale && (date === today || error);
  }) ?? [];
  const hasFailures = Object.keys(errors).length > 0;
  const hasStale = Object.values(errors).some(error => error.stale);
  const close = (notice?: string) => { dialog.current?.close(); onClose(notice); };
  useDraftNavigationWarning(busy ? 'A day review is saving.' : (pending ?? changes).length ? 'Discard unsaved day review changes?' : null, () => close());
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  const refresh = (throwOnError = false) => Promise.all(['planner-tasks', 'habits'].map(key =>
    client.invalidateQueries({ queryKey: [key] }, { throwOnError })));
  const refreshReview = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setRefreshError('');
    try { await refresh(true); }
    catch { setRefreshError('Could not load the latest occurrences. Try refreshing again.'); }
    finally { running.current = false; setBusy(false); }
  };
  const resolve = (key: string, latest?: Row) => {
    setPending(rows => rows?.flatMap(row => rowKey(row) !== key ? [row] : latest ? [{ ...row, ...latest }] : []));
    setErrors(({ [key]: _failure, ...remaining }) => remaining);
  };
  const savedNotice = (count: number) => `Day review saved: ${count} ${count === 1 ? 'change' : 'changes'}.`;
  const save = async () => {
    if (!pending?.length || !ready.length || running.current) return;
    running.current = true;
    attempted.current = true;
    setBusy(true);
    setRefreshError('');
    const remaining = new Map(pending.map(change => [rowKey(change), change]));
    const messages = { ...errors };
    try {
      for (const change of ready) {
        const key = rowKey(change);
        try {
          const expected_review = change.version;
          if (!expected_review) {
            messages[key] = { stale: true, message: 'Reload this occurrence before saving it.' };
            continue;
          }
          if (change.kind === 'habit') await api.post(`/habits/${change.id}/logs`,
            { completed_on: date, status: change.choice === 'skip' ? 'not_today' : 'completed', expected_review });
          else if (change.choice === 'move') await api.patch(`/planner-tasks/${change.id}/reschedule`,
            { from: date, to: change.to, expected_review });
          else await api.patch(`/planner-tasks/${change.id}/completion`, { completed: true, review_on: date, expected_review });
          remaining.delete(key);
          delete messages[key];
        } catch (error) {
          messages[key] = {
            stale: isAxiosError<{ code?: string }>(error) && error.response?.status === 409 && error.response.data?.code === 'stale_review',
            message: financeErrorMessage(error),
          };
        }
      }
      await refresh();
      const count = saved + pending.length - remaining.size;
      setSaved(count);
      setErrors(messages);
      setPending([...remaining.values()]);
      if (!remaining.size) close(savedNotice(count));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const preview = (event: FormEvent) => {
    event.preventDefault();
    if (date === today && changes.length) setPending(changes);
  };
  return <dialog ref={dialog} aria-label="Review day" className="detail-panel planner-day-review"
    onCancel={event => { event.preventDefault(); if (!running.current) close(); }}>
    <header className="detail-panel-heading"><h2>{pending ? 'Review changes' : 'Review day'}</h2></header>
    <div className="detail-panel-content">
      <p>Plan for <time dateTime={date}>{date}</time></p>
      {date !== today && <p role="status">The day has changed. Close and reopen to review today. Unfinished saves can still be retried for {date}.</p>}
      {pending ? <>
        <p>{saved > 0 ? `${saved} saved. Already saved changes will not be repeated.`
          : 'Only the changes below will be saved. Rescheduling a repeating task moves just this occurrence.'}</p>
        <ul>{pending.map(change => {
          const key = rowKey(change);
          const error = errors[key];
          const latest = date === today && latestRows.find(row => rowKey(row) === key && row.version && row.version !== change.version);
          return <li key={key}><strong>{change.title}</strong> · {label(change)}
            {error && <ErrorMessage message={error.message} />}
            {error?.stale && <div>
              {latest ? <p>Latest open occurrence: <strong>{latest.title}</strong>{latest.partial ? ' (partially complete)' : ''}. Review it before saving your action.</p>
                : <p>This occurrence may no longer be open on {date}.</p>}
              {latest && <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => resolve(key, latest)}>Use latest occurrence for {latest.title}</button>}
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => resolve(key)}>Remove {change.title} from review</button>
            </div>}
          </li>;
        })}</ul>
        {hasStale && date === today && <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => void refreshReview()}>Refresh latest occurrences</button>}
        {refreshError && <ErrorMessage message={refreshError} />}
        <div className="planner-add-actions">
          {ready.length > 0 && <button type="button" className="btn-primary" disabled={busy}
            onClick={() => void save()}>{busy ? 'Saving…' : ready.every(change => errors[rowKey(change)]) ? 'Retry failed changes' : 'Save changes'}</button>}
          {!attempted.current && <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => setPending(undefined)}>Back</button>}
          <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => close(saved ? savedNotice(saved) : undefined)}>{hasFailures || saved || !pending.length ? 'Close' : 'Cancel'}</button>
        </div>
      </> : <form onSubmit={preview}>
        {rows.map(row => {
          const key = rowKey(row);
          const current = selections[key] ?? defaultSelection;
          return <fieldset key={key} className="planner-add-fields">
            <legend>{row.title}</legend>
            <label>Action <select value={current.choice}
              onChange={event => setSelections(values => ({ ...values, [key]: { ...current, choice: event.target.value as Choice } }))}>
              <option value="leave">Leave open</option>
              <option value="complete">{row.kind === 'task' ? 'Complete' : 'Check in'}</option>
              {row.kind === 'task' ? <option value="move">Reschedule</option> : <option value="skip">Skip</option>}
            </select></label>
            {current.choice === 'move' && <label>New date <input type="date" min={tomorrow} max="9998-12-31" required value={current.to}
              onChange={event => setSelections(values => ({ ...values, [key]: { ...current, to: event.target.value } }))} /></label>}
          </fieldset>;
        })}
        <div className="planner-add-actions">
          <button type="submit" className="btn-primary" disabled={!changes.length || date !== today}>Preview changes</button>
          <button type="button" className="btn-secondary" onClick={() => close()}>Cancel</button>
        </div>
      </form>}
    </div>
  </dialog>;
}
