import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import { habitReviewVersion } from '../utils/habitSchedule';
import type { useDailyActivity } from '../hooks/useDailyActivity';
import type { Task } from '../hooks/usePlannerTasks';
import { isPlannerCalendarDate } from '../utils/planner';
import { reviewEnd, reviewLink, reviewPeriods, reviewStart, shiftReview, type LongerReviewPeriod } from '../utils/plannerReview';
import ErrorMessage from './ErrorMessage';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import './DetailPanel.css';

type Row = { id: string; title: string; kind: 'task' | 'habit'; version?: string; partial?: boolean };
type Choice = 'leave' | 'complete' | 'move' | 'skip';
type Selection = { choice: Choice; to: string };
type Change = Row & Selection;
type Failure = { message: string; stale: boolean };
type SavedReview = { count: number; moves: Map<string, number> };
const reviewDiscardLabels = { cancel: 'Keep reviewing', confirm: 'Discard' };

function ReviewMoves({ moves, period, links = false }: { moves: Map<string, number>; period?: LongerReviewPeriod; links?: boolean }) {
  if (!moves.size) return null;
  const scope = period ?? 'daily';
  const unit = reviewPeriods[scope].toLowerCase();
  return <ul>{[...moves].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => <li key={date}>
    {count} {count === 1 ? 'item' : 'items'} moved to the {unit} of {date}.{' '}
    {links && <Link to={reviewLink(scope, date)}>Open {unit} review for {date}</Link>}
  </li>)}</ul>;
}

export default function PlannerDayReview({ date, today, daily, disabled }: {
  date: string; today: string; daily: ReturnType<typeof useDailyActivity>; disabled: boolean;
}) {
  const rows: Row[] = [
    ...daily.todayTasks.filter(({ task }) => !task.completed_at && !task.repeat_ended)
      .map(({ task }) => ({ id: task.id, title: task.title, kind: 'task' as const, version: task.review_version })),
    ...daily.checkIns.filter(item => item.dueOn === date && !item.done && !item.skipped)
      .map(({ habit, log }) => ({ id: habit.id, title: habit.name, kind: 'habit' as const,
        version: habitReviewVersion(habit, date), partial: log?.status === 'partial' })),
  ];
  return <ReviewActions date={date} today={today} rows={rows} disabled={disabled || !daily.ready} />;
}

export function PlannerPeriodReviewActions({ period, date, tasks, ready }: {
  period: LongerReviewPeriod; date: string; tasks: Task[]; ready: boolean;
}) {
  const rows = tasks.filter(task => !task.completed_at).map(task => ({
    id: task.id, title: task.title, kind: 'task' as const, version: task.review_version,
  }));
  return <ReviewActions date={date} today={date} rows={rows} period={period} disabled={!ready} />;
}

function ReviewActions({ date, today, rows, disabled, period }: {
  date: string; today: string; rows: Row[]; disabled: boolean; period?: LongerReviewPeriod;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<{ date: string; rows: Row[] }>();
  const [notice, setNotice] = useState<SavedReview>();
  return <>
    {rows.length > 0 && (period || date === today) && <button ref={trigger} className="btn-secondary" type="button" aria-haspopup="dialog"
      disabled={disabled} onClick={() => { setNotice(undefined); setDraft({ date, rows }); }}>
      Review {reviewPeriods[period ?? 'daily'].toLowerCase()}
    </button>}
    {notice && <>
      <p tabIndex={-1} ref={element => { if (!trigger.current) element?.focus({ preventScroll: true }); }} role="status">
        {reviewPeriods[period ?? 'daily']} review saved: {notice.count} {notice.count === 1 ? 'change' : 'changes'}.
      </p>
      <ReviewMoves moves={notice.moves} period={period} links />
    </>}
    {draft && <ReviewDialog {...draft} latestRows={draft.date === date ? rows : []} today={today} period={period} onClose={notice => {
      setDraft(undefined);
      if (notice) setNotice(notice);
      trigger.current?.focus({ preventScroll: true });
    }} />}
  </>;
}

const rowKey = (row: Row) => `${row.kind}:${row.id}`;
const label = ({ kind, choice, to }: Change) => choice === 'move' ? `Reschedule to ${to}`
  : choice === 'skip' ? 'Skip check-in' : kind === 'habit' ? 'Check in' : 'Complete';

function ReviewDialog({ rows, latestRows, date, today, onClose, period }: {
  rows: Row[]; latestRows: Row[]; date: string; today: string; onClose: (notice?: SavedReview) => void;
  period?: LongerReviewPeriod;
}) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);
  const attempted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [pending, setPending] = useState<Change[]>();
  const [saved, setSaved] = useState(0);
  const [moved, setMoved] = useState(new Map<string, number>());
  const [errors, setErrors] = useState<Record<string, Failure>>({});
  const [refreshError, setRefreshError] = useState('');
  const unit = reviewPeriods[period ?? 'daily'].toLowerCase();
  const subject = period ? 'plan item' : 'occurrence';
  const nextDate = shiftReview(period ?? 'daily', date, 1);
  const canMove = isPlannerCalendarDate(nextDate);
  const canSave = Boolean(period) || date === today;
  const defaultSelection: Selection = { choice: 'leave', to: nextDate };
  const changes = rows.map(row => ({ ...row, ...(selections[rowKey(row)] ?? defaultSelection) })).filter(row => row.choice !== 'leave');
  const ready = pending?.filter(change => {
    const error = errors[rowKey(change)];
    return !error?.stale && (canSave || error);
  }) ?? [];
  const hasFailures = Object.keys(errors).length > 0;
  const hasStale = Object.values(errors).some(error => error.stale);
  const close = (notice?: SavedReview) => { dialog.current?.close(); onClose(notice); };
  const savedResult = saved ? { count: saved, moves: moved } : undefined;
  useDraftNavigationWarning(busy ? `Wait for the ${unit} review to finish saving.` : (pending ?? changes).length
    ? `Discard unsaved ${unit} review changes? Already saved changes will stay saved.` : null,
  () => close(savedResult), undefined, undefined, reviewDiscardLabels, busy);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  const refresh = (throwOnError = false) => Promise.all((period ? ['planner-tasks'] : ['planner-tasks', 'habits']).map(key =>
    client.invalidateQueries({ queryKey: [key] }, { throwOnError })));
  const refreshReview = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setRefreshError('');
    try { await refresh(true); }
    catch { setRefreshError(`Could not load the latest ${subject}s. Try refreshing again.`); }
    finally { running.current = false; setBusy(false); }
  };
  const resolve = (key: string, latest?: Row) => {
    setPending(rows => rows?.flatMap(row => rowKey(row) !== key ? [row] : latest ? [{ ...row, ...latest }] : []));
    setErrors(({ [key]: _failure, ...remaining }) => remaining);
  };
  const save = async () => {
    if (!pending?.length || !ready.length || running.current) return;
    running.current = true;
    attempted.current = true;
    setBusy(true);
    setRefreshError('');
    const remaining = new Map(pending.map(change => [rowKey(change), change]));
    const messages = { ...errors };
    const moves = new Map(moved);
    try {
      for (const change of ready) {
        const key = rowKey(change);
        try {
          const expected_review = change.version;
          if (!expected_review) {
            messages[key] = { stale: true, message: `Reload this ${subject} before saving it.` };
            continue;
          }
          if (period) await api.patch(`/planner-tasks/${change.id}/period-review`, {
            period, from: date, expected_review, action: change.choice === 'move' ? 'move' : 'complete',
            ...(change.choice === 'move' ? { to: change.to } : {}),
          });
          else if (change.kind === 'habit') await api.post(`/habits/${change.id}/logs`,
            { completed_on: date, status: change.choice === 'skip' ? 'not_today' : 'completed', expected_review });
          else if (change.choice === 'move') await api.patch(`/planner-tasks/${change.id}/reschedule`,
            { from: date, to: change.to, expected_review });
          else await api.patch(`/planner-tasks/${change.id}/completion`, { completed: true, review_on: date, expected_review });
          remaining.delete(key);
          delete messages[key];
          if (change.choice === 'move') moves.set(change.to, (moves.get(change.to) ?? 0) + 1);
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
      setMoved(moves);
      setErrors(messages);
      setPending([...remaining.values()]);
      if (!remaining.size) close({ count, moves });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const preview = (event: FormEvent) => {
    event.preventDefault();
    if (canSave && changes.length && changes.every(change => change.choice !== 'move'
      || (isPlannerCalendarDate(change.to) && change.to >= nextDate))) {
      setPending(changes.map(change => period && change.choice === 'move' ? { ...change, to: reviewStart(period, change.to) } : change));
    }
  };
  const span = (start: string) => period ? `${start} through ${reviewEnd(period, start)}` : start;
  return <dialog ref={dialog} aria-label={`Review ${unit}`} className="detail-panel planner-day-review"
    onCancel={event => { event.preventDefault(); if (!running.current) close(savedResult); }}>
    <header className="detail-panel-heading"><h2>{pending ? 'Review changes' : `Review ${unit}`}</h2></header>
    <div className="detail-panel-content">
      <p>Source plan: {span(date)}</p>
      {!canSave && <p role="status">The day has changed. Close and reopen to review today. Unfinished saves can still be retried for {date}.</p>}
      {pending ? <>
        <p>{saved > 0 ? `${saved} saved. Already saved changes will not be repeated.`
          : period ? 'Only the changes below will be saved. Moving a plan item does not change repeating tasks.'
            : 'Only the changes below will be saved. Rescheduling a repeating task moves just this occurrence.'}</p>
        <ReviewMoves moves={moved} period={period} links={!busy} />
        <ul>{pending.map(change => {
          const key = rowKey(change);
          const error = errors[key];
          const latest = canSave && latestRows.find(row => rowKey(row) === key && row.version && row.version !== change.version);
          return <li key={key}><strong>{change.title}</strong> · {period && change.choice === 'move' ? `Move to ${span(change.to)}` : label(change)}
            {error && <ErrorMessage message={error.message} />}
            {error?.stale && <div>
              {latest ? <p>Latest open {subject}: <strong>{latest.title}</strong>{latest.partial ? ' (partially complete)' : ''}. Review it before saving your action.</p>
                : <p>This {subject} may no longer be open in the reviewed {unit}.</p>}
              {latest && <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => resolve(key, latest)}>Use latest {subject} for {latest.title}</button>}
              <button type="button" className="btn-secondary" disabled={busy}
                onClick={() => resolve(key)}>Remove {change.title} from review</button>
            </div>}
          </li>;
        })}</ul>
        {hasStale && canSave && <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => void refreshReview()}>Refresh latest {subject}s</button>}
        {refreshError && <ErrorMessage message={refreshError} />}
        <div className="planner-add-actions">
          {ready.length > 0 && <button type="button" className="btn-primary" disabled={busy}
            onClick={() => void save()}>{busy ? 'Saving…' : ready.every(change => errors[rowKey(change)]) ? 'Retry failed changes' : 'Save changes'}</button>}
          {!attempted.current && <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => setPending(undefined)}>Back</button>}
          <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => close(savedResult)}>{hasFailures || saved || !pending.length ? 'Close' : 'Cancel'}</button>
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
              {row.kind === 'task' ? canMove && <option value="move">{period ? `Move to a later ${unit}` : 'Reschedule'}</option>
                : <option value="skip">Skip</option>}
            </select></label>
            {current.choice === 'move' && <label>{period ? `Date in destination ${unit}` : 'New date'} <input type="date" min={nextDate} max="9998-12-31" required value={current.to}
              onChange={event => setSelections(values => ({ ...values, [key]: { ...current, to: event.target.value } }))} /></label>}
          </fieldset>;
        })}
        <div className="planner-add-actions">
          <button type="submit" className="btn-primary" disabled={!changes.length || !canSave}>Preview changes</button>
          <button type="button" className="btn-secondary" onClick={() => close()}>Cancel</button>
        </div>
      </form>}
    </div>
  </dialog>;
}
