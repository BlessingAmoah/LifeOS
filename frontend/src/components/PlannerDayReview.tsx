import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { addDays, format, parseISO } from 'date-fns';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import type { useDailyActivity } from '../hooks/useDailyActivity';
import ErrorMessage from './ErrorMessage';
import { useDraftNavigationWarning } from './DraftNavigationGuard';
import './DetailPanel.css';

type Row = { id: string; title: string; kind: 'task' | 'habit' };
type Choice = 'leave' | 'complete' | 'move' | 'skip';
type Selection = { choice: Choice; to: string };
type Change = Row & Selection;

export default function PlannerDayReview({ today, daily, disabled }: {
  today: string; daily: ReturnType<typeof useDailyActivity>; disabled: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<{ date: string; rows: Row[] }>();
  const [notice, setNotice] = useState('');
  const rows: Row[] = [
    ...daily.todayTasks.filter(({ task }) => !task.completed_at && !task.repeat_ended)
      .map(({ task }) => ({ id: task.id, title: task.title, kind: 'task' as const })),
    ...daily.checkIns.filter(item => !item.done && !item.skipped)
      .map(({ habit }) => ({ id: habit.id, title: habit.name, kind: 'habit' as const })),
  ];
  return <>
    {rows.length > 0 && <button ref={trigger} className="btn-secondary" type="button" aria-haspopup="dialog"
      disabled={disabled || !daily.ready} onClick={() => { setNotice(''); setDraft({ date: today, rows }); }}>Review day</button>}
    {notice && <p tabIndex={-1} ref={element => { if (!trigger.current) element?.focus({ preventScroll: true }); }} role="status">{notice}</p>}
    {draft && <ReviewDialog {...draft} today={today} onClose={notice => {
      setDraft(undefined);
      if (notice) setNotice(notice);
      trigger.current?.focus({ preventScroll: true });
    }} />}
  </>;
}

const rowKey = (row: Row) => `${row.kind}:${row.id}`;
const label = ({ kind, choice, to }: Change) => choice === 'move' ? `Reschedule to ${to}`
  : choice === 'skip' ? 'Skip check-in' : kind === 'habit' ? 'Check in' : 'Complete';

function ReviewDialog({ rows, date, today, onClose }: {
  rows: Row[]; date: string; today: string; onClose: (notice?: string) => void;
}) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [pending, setPending] = useState<Change[]>();
  const [saved, setSaved] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const tomorrow = format(addDays(parseISO(date), 1), 'yyyy-MM-dd');
  const defaultSelection: Selection = { choice: 'leave', to: tomorrow };
  const changes = rows.map(row => ({ ...row, ...(selections[rowKey(row)] ?? defaultSelection) })).filter(row => row.choice !== 'leave');
  const close = (notice?: string) => { dialog.current?.close(); onClose(notice); };
  useDraftNavigationWarning(busy ? 'A day review is saving.' : changes.length ? 'Discard unsaved day review changes?' : null, () => close());
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  const save = async () => {
    if (!pending?.length || running.current || date !== today && !Object.keys(errors).length) return;
    running.current = true;
    setBusy(true);
    const failed: Change[] = [];
    const messages: Record<string, string> = {};
    try {
      for (const change of pending) {
        try {
          if (change.kind === 'habit') await api.post(`/habits/${change.id}/logs`,
            { completed_on: date, status: change.choice === 'skip' ? 'not_today' : 'completed' });
          else if (change.choice === 'move') await api.patch(`/planner-tasks/${change.id}/reschedule`, { from: date, to: change.to });
          else await api.patch(`/planner-tasks/${change.id}/completion`, { completed: true });
        } catch (error) {
          failed.push(change);
          messages[rowKey(change)] = financeErrorMessage(error);
        }
      }
      await Promise.all(['planner-tasks', 'habits'].map(key => client.invalidateQueries({ queryKey: [key] })));
      const count = saved + pending.length - failed.length;
      setSaved(count);
      setErrors(messages);
      setPending(failed);
      if (!failed.length) close(`Day review saved: ${count} ${count === 1 ? 'change' : 'changes'}.`);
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
        <p>{saved > 0 ? `${saved} saved. Only the remaining changes will be retried.`
          : 'Only the changes below will be saved. Rescheduling a repeating task moves just this occurrence.'}</p>
        <ul>{pending.map(change => <li key={rowKey(change)}><strong>{change.title}</strong> · {label(change)}
          {errors[rowKey(change)] && <ErrorMessage message={errors[rowKey(change)]} />}</li>)}</ul>
        <div className="planner-add-actions">
          <button type="button" className="btn-primary" disabled={busy || (date !== today && !Object.keys(errors).length)}
            onClick={() => void save()}>{busy ? 'Saving…' : Object.keys(errors).length ? 'Retry failed changes' : 'Save changes'}</button>
          {!Object.keys(errors).length && <button type="button" className="btn-secondary" disabled={busy}
            onClick={() => setPending(undefined)}>Back</button>}
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => close()}>{Object.keys(errors).length ? 'Close' : 'Cancel'}</button>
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
