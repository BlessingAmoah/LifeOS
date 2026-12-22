import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, addMonths, addWeeks, addYears, endOfWeek, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import api from '../services/api';
import { isAxiosError } from 'axios';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from '../components/ErrorMessage';
import { confirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import './DailyCheckIn.css';
import './Tasks.css';

const views = [
  { id: 'daily', label: 'Daily', unit: 'day' }, { id: 'weekly', label: 'Weekly', unit: 'week' },
  { id: 'monthly', label: 'Monthly', unit: 'month' }, { id: 'quarterly', label: 'Quarterly', unit: 'quarter' },
  { id: 'yearly', label: 'Yearly', unit: 'year' }, { id: 'resolution', label: 'Resolutions', unit: '' },
] as const;
type Period = (typeof views)[number]['id'];
type Task = { id: string; title: string; notes: string; completed_at: string | null };
const path = '/planner-tasks';
const calendarDate = (date: Date) => format(date, 'yyyy-MM-dd');
const weekOptions = { weekStartsOn: 1 } as const;
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' && date <= '9998-12-31'
  && Number.isFinite(parseISO(date).getTime());

function periodDate(period: Period, date: Date) {
  switch (period) {
    case 'weekly': return startOfWeek(date, weekOptions);
    case 'monthly': return startOfMonth(date);
    case 'quarterly': return startOfQuarter(date);
    case 'yearly': return startOfYear(date);
    default: return date;
  }
}

function shiftPeriod(period: Period, date: Date, amount: number) {
  switch (period) {
    case 'weekly': return addWeeks(date, amount);
    case 'monthly': return addMonths(date, amount);
    case 'quarterly': return addMonths(date, amount * 3);
    case 'yearly': return addYears(date, amount);
    default: return addDays(date, amount);
  }
}

function periodLabel(period: Period, start: Date) {
  switch (period) {
    case 'weekly': return `${format(start, 'MMM d')} – ${format(endOfWeek(start, weekOptions), 'MMM d, yyyy')}`;
    case 'monthly': return format(start, 'MMMM yyyy');
    case 'quarterly': return format(start, "'Q'Q yyyy");
    case 'yearly': return format(start, 'yyyy');
    default: return format(start, 'EEEE, MMMM d, yyyy');
  }
}

export default function Tasks() {
  const [period, selectPeriod] = useUrlView(views, 'daily');
  const scope = useHistoryYear();
  const year = scope?.year ?? null;
  const today = useLocalCalendarDate();
  const [params, setParams] = useSearchParams();
  const selectedDate = params.get('date') ?? '';
  const taskId = params.get('task');
  const focusTask = useCallback((element: HTMLLIElement | null) => { element?.focus(); }, []);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [editor, setEditor] = useState<{ mode: 'edit' | 'move'; id: string; title: string; notes: string; period: Period; date: string }>();
  useEffect(() => { setEditor(undefined); }, [period, selectedDate, year]);
  const anchor = validDate(selectedDate) && (taskId || year === null || selectedDate.startsWith(String(year))) ? selectedDate
    : year !== null && !today.startsWith(String(year)) ? `${year}-01-01` : today;
  const start = periodDate(period, parseISO(anchor));
  const resolution = period === 'resolution';
  const date = resolution ? today : calendarDate(start);
  const unit = views.find(view => view.id === period)?.unit;
  const key = ['planner-tasks', period, resolution ? null : date];
  const client = useQueryClient();
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Task[]>(path, { signal, params: { period, date } }).then(res => res.data),
  });
  const create = useMutation({
    mutationFn: () => api.post(path, { period, date, title: title.trim(), notes: notes.trim() }),
    onSuccess: async () => {
      setTitle('');
      setNotes('');
      await client.invalidateQueries({ queryKey: ['planner-tasks'] });
    },
  });
  const update = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) => api.patch(`${path}/${id}/completion`, { completed }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['planner-tasks'] }),
  });
  const manage = useMutation({
    mutationFn: (action: { kind: 'edit'; draft: NonNullable<typeof editor> } | { kind: 'delete'; id: string }) =>
      action.kind === 'edit' ? api.put(`${path}/${action.draft.id}`, action.draft) : api.delete(`${path}/${action.id}`),
    onSuccess: async () => {
      setEditor(undefined);
      await client.invalidateQueries({ queryKey: ['planner-tasks'] });
    },
    onError: (error) => {
      if (isAxiosError(error) && error.response?.status === 404
        && error.response.data?.error === 'Task not found.') {
        return client.invalidateQueries({ queryKey: ['planner-tasks'] });
      }
    },
  });
  const taskActionError = manage.isError && isAxiosError(manage.error) && manage.error.response?.status === 404
    ? manage.error.response.data?.error === 'Task not found.'
      ? 'This task is no longer available. The plan was refreshed.'
      : 'The task action is not available on the server. Try again after refreshing the app.'
    : financeErrorMessage(manage.error);
  const busy = create.isPending || update.isPending || manage.isPending;
  const original = editor && list.data?.find(task => task.id === editor.id);
  const editorWarning = editor && (editor.period !== period || editor.date !== anchor
    || editor.title !== original?.title || editor.notes !== (original?.notes ?? '')) ? 'Discard unsaved task edits?' : null;
  const clearEditor = () => { manage.reset(); setEditor(undefined); };
  useDraftNavigationWarning(title.trim() || notes.trim() || editorWarning ? 'Discard unsaved task changes?' : null, () => {
    setTitle(''); setNotes(''); clearEditor(); create.reset(); update.reset();
  });
  const moveTo = (next: string) => {
    if (!validDate(next)) return;
    const nextYear = Number(next.slice(0, 4));
    setParams(previous => {
      const current = new URLSearchParams(previous);
      current.set('date', next);
      current.delete('task');
      if (year !== null && year !== nextYear) {
        current.set('year', String(nextYear));
        current.delete('previous');
      }
      return current;
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() && !busy) create.mutate();
  };
  const open = list.data?.filter(task => !task.completed_at) ?? [];
  const completed = list.data?.filter(task => task.completed_at) ?? [];
  const moved = manage.isSuccess && manage.variables.kind === 'edit' && manage.variables.draft.mode === 'move'
    ? manage.variables.draft : null;
  const removedTaskId = manage.isSuccess && manage.variables.kind === 'delete' ? manage.variables.id : moved?.id;
  const destination = moved && new URLSearchParams({
    view: moved.period, task: moved.id,
    ...(moved.period === 'resolution' ? {} : { date: moved.date }),
  });
  const editorForm = (draft: NonNullable<typeof editor>) => {
    const dated = draft.period !== 'resolution';
    const valid = !dated || validDate(draft.date);
    const targetStart = dated && valid ? periodDate(draft.period, parseISO(draft.date)) : null;
    const samePlan = draft.period === period && (!dated || (targetStart && calendarDate(targetStart) === date));
    const moving = draft.mode === 'move';
    return <form className="task-form" aria-label={moving ? 'Move task' : 'Edit task'} onSubmit={event => {
      event.preventDefault();
      if (!busy && valid && draft.title.trim() && (!moving || !samePlan)) {
        manage.mutate({ kind: 'edit', draft: { ...draft, date: dated ? draft.date : today } });
      }
    }}>
      <h3>{moving ? `Move ${draft.title}` : 'Edit task'}</h3>
      {moving ? <>
        <label>Destination plan <select autoFocus value={draft.period} disabled={busy} onChange={event => {
          const view = views.find(view => view.id === event.target.value);
          if (view) setEditor({ ...draft, period: view.id });
        }}>{views.map(view => <option key={view.id} value={view.id}>{view.label}</option>)}</select></label>
        {dated && <label>Destination date <input type="date" required min="1900-01-01" max="9998-12-31"
          value={draft.date} disabled={busy} onChange={event => setEditor({ ...draft, date: event.target.value })} /></label>}
        {samePlan ? <p>Choose a different date or plan.</p> : targetStart ? <p>Destination: {periodLabel(draft.period, targetStart)}</p> : null}
      </> : <>
        <label>Task name <input required autoFocus maxLength={160} value={draft.title} disabled={busy}
          onChange={event => setEditor({ ...draft, title: event.target.value })} /></label>
        <label>Notes <textarea rows={2} maxLength={2000} value={draft.notes} disabled={busy}
          onChange={event => setEditor({ ...draft, notes: event.target.value })} /></label>
      </>}
      {manage.isError && <ErrorMessage message={taskActionError} />}
      <div className="task-actions">
        <button type="submit" className="btn-primary" disabled={busy || !valid || !draft.title.trim() || Boolean(moving && samePlan)}>
          {moving ? 'Move task' : 'Save changes'}
        </button>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => { if (confirmDraftDiscard(editorWarning)) clearEditor(); }}>Cancel</button>
      </div>
    </form>;
  };
  const renderTasks = (tasks: Task[]) => <ul className="dashboard-card-list task-list" role="list">
    {tasks.map(task => <li key={task.id} tabIndex={taskId === task.id ? -1 : undefined}
      ref={taskId === task.id ? focusTask : undefined}>
      <label className="task-check">
        <input type="checkbox" checked={Boolean(task.completed_at)} disabled={busy}
          aria-label={task.completed_at ? `Reopen ${task.title}` : `Complete ${task.title}`}
          onChange={event => update.mutate({ id: task.id, completed: event.target.checked })} />
        <strong>{task.title}</strong>
      </label>
      {taskId === task.id && <small>Selected task</small>}
      {task.notes && <details open={taskId === task.id || undefined}><summary>Notes</summary><p>{task.notes}</p></details>}
      <div className="task-actions task-card-actions">
        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit ${task.title}`} onClick={() => {
          if ((editor?.id === task.id && editor.mode === 'edit') || !confirmDraftDiscard(editorWarning)) return;
          manage.reset();
          setEditor({ ...task, period, date: anchor, mode: 'edit' });
        }}>Edit</button>
        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Move ${task.title}`} onClick={() => {
          if ((editor?.id === task.id && editor.mode === 'move') || !confirmDraftDiscard(editorWarning)) return;
          manage.reset();
          setEditor({ ...task, period, date: anchor, mode: 'move' });
        }}>Move</button>
        {period === 'daily' && date < today && !task.completed_at &&
          <button type="button" className="btn-secondary" disabled={busy} aria-label={`Move ${task.title} to today`}
            onClick={() => {
              if (!confirmDraftDiscard(editorWarning)) return;
              setEditor(undefined);
              manage.mutate({ kind: 'edit', draft: { ...task, period, date: today, mode: 'move' } });
            }}>Move to today</button>}
        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Delete ${task.title}`} onClick={() => {
          if (confirmDraftDiscard(editorWarning) && window.confirm(`Delete "${task.title}"? This cannot be undone.`)) {
            manage.mutate({ kind: 'delete', id: task.id });
          }
        }}>Delete</button>
      </div>
      {editor?.id === task.id && editorForm(editor)}
    </li>)}
  </ul>;

  return <div className="tasks-page">
    <header><h1>Tasks</h1></header>
    <nav className="daily-views task-periods" aria-label="Task periods">
      {views.map(view => <button type="button" key={view.id} disabled={busy} aria-pressed={period === view.id}
        onClick={() => {
          if (view.id === period) return;
          if (taskId && view.id !== period) {
            const next = new URLSearchParams(params);
            next.delete('task');
            next.set('view', view.id);
            setParams(next);
          } else selectPeriod(view.id);
        }}>{view.label}</button>)}
    </nav>
    {resolution ? <p>Long-term commitments without a daily due date.</p> : <section aria-label="Plan date">
      <h2>{periodLabel(period, start)}</h2>
      <div className="task-date-toolbar">
        <div className="daily-views task-date-actions">
          <button type="button" disabled={busy} aria-label={`Previous ${unit}`} title={`Previous ${unit}`}
            onClick={() => moveTo(calendarDate(shiftPeriod(period, start, -1)))}>‹</button>
          <input type="date" min="1900-01-01" max="9998-12-31" disabled={busy} value={anchor} aria-label="Go to date"
            onChange={event => { if (event.target.validity.valid) moveTo(event.target.value); }} />
          <button type="button" disabled={busy} aria-label={`Next ${unit}`} title={`Next ${unit}`}
            onClick={() => moveTo(calendarDate(shiftPeriod(period, start, 1)))}>›</button>
        </div>
        {calendarDate(periodDate(period, parseISO(today))) !== date && <button type="button" className="btn-secondary"
          disabled={busy} onClick={() => moveTo(today)}>Current {unit}</button>}
      </div>
    </section>}
    <form className="task-quick-add" onSubmit={submit}>
      <div className="task-quick-add-row">
        <input aria-label={resolution ? 'New resolution' : 'New task'} placeholder={resolution ? 'New resolution' : 'New task'}
          type="text" required maxLength={160} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} />
        <button type="submit" className="btn-primary" disabled={busy || !title.trim()}>{create.isPending ? 'Adding…' : resolution ? 'Add resolution' : 'Add task'}</button>
      </div>
      <details>
        <summary>{notes ? 'Notes added' : 'Add notes'}</summary>
        <textarea aria-label="Notes (optional)" rows={2} maxLength={2000} value={notes} disabled={busy}
          onChange={event => setNotes(event.target.value)} />
      </details>
    </form>
    {create.isError && <ErrorMessage message={financeErrorMessage(create.error)} />}
    {update.isError && <ErrorMessage message={financeErrorMessage(update.error)} />}
    {manage.isError && (manage.variables.kind === 'delete' || !list.data?.some(task => task.id === editor?.id))
      && <ErrorMessage message={taskActionError} />}
    <div role="status">{moved && destination ? <>Moved to {moved.period === 'resolution' ? 'Resolutions' :
      periodLabel(moved.period, periodDate(moved.period, parseISO(moved.date)))}.{' '}
      <Link to={{ search: destination.toString() }} onClick={() => manage.reset()}>Open plan</Link></>
      : manage.isSuccess ? manage.variables.kind === 'edit' ? 'Task updated.' : 'Task deleted.'
      : update.isSuccess ? update.variables.completed ? 'Marked complete.' : 'Reopened.'
      : create.isSuccess ? 'Added.' : ''}</div>
    {list.isPending ? <p role="status">Loading tasks…</p> :
      list.isError ? <ErrorMessage message={financeErrorMessage(list.error)} onRetry={() => void list.refetch()} /> : <>
        {taskId && taskId !== removedTaskId && !list.data?.some(task => task.id === taskId) &&
          <p role="status">This task is no longer in this plan.</p>}
        <section aria-labelledby="open-tasks"><h2 id="open-tasks">Open ({open.length})</h2>
          {open.length ? renderTasks(open) : <p>{resolution ? 'No open resolutions.' : 'No open tasks in this period.'}</p>}
        </section>
        {completed.length > 0 && <details open={completed.some(task => task.id === taskId) || undefined}>
          <summary>Completed ({completed.length})</summary>
          {renderTasks(completed)}
        </details>}
      </>}
  </div>;
}
