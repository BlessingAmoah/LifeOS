import { useCallback, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, addMonths, addWeeks, addYears, endOfWeek, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import api from '../services/api';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { financeErrorMessage } from '../utils/finance';
import ErrorMessage from '../components/ErrorMessage';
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
  const today = calendarDate(new Date());
  const [params, setParams] = useSearchParams();
  const selectedDate = params.get('date') ?? '';
  const taskId = params.get('task');
  const focusTask = useCallback((element: HTMLLIElement | null) => { element?.focus(); }, []);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [editor, setEditor] = useState<{ id: string; title: string; notes: string; period: Period; date: string }>();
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
  });
  const busy = create.isPending || update.isPending || manage.isPending;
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
        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit or move ${task.title}`} onClick={() => {
          manage.reset();
          setEditor({ ...task, period, date: anchor });
        }}>Edit or move</button>
        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Delete ${task.title}`} onClick={() => {
          if (window.confirm(`Delete "${task.title}"? This cannot be undone.`)) manage.mutate({ kind: 'delete', id: task.id });
        }}>Delete</button>
      </div>
    </li>)}
  </ul>;

  return <div className="tasks-page">
    <header><h1>Tasks</h1><p>Plan your next steps and check them off as you go.</p></header>
    <nav className="task-actions" aria-label="Task periods">
      {views.map(view => <button type="button" key={view.id} disabled={busy} aria-pressed={period === view.id}
        className={period === view.id ? 'btn-primary' : 'btn-secondary'}
        onClick={() => {
          create.reset(); update.reset(); manage.reset(); setEditor(undefined);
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
      <div className="task-actions">
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => moveTo(calendarDate(shiftPeriod(period, start, -1)))}>Previous {unit}</button>
        <label>Go to date <input type="date" min="1900-01-01" max="9998-12-31" disabled={busy} value={anchor}
          onChange={event => { if (event.target.validity.valid) moveTo(event.target.value); }} /></label>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => moveTo(calendarDate(shiftPeriod(period, start, 1)))}>Next {unit}</button>
        {calendarDate(periodDate(period, parseISO(today))) !== date && <button type="button" className="btn-secondary"
          disabled={busy} onClick={() => moveTo(today)}>Current {unit}</button>}
      </div>
    </section>}
    <form className="task-form" onSubmit={submit}>
      <label>{resolution ? 'New resolution' : 'New task'}
        <input type="text" required maxLength={160} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} />
      </label>
      <label>Notes (optional)
        <textarea rows={2} maxLength={2000} value={notes} disabled={busy} onChange={event => setNotes(event.target.value)} />
      </label>
      <button type="submit" className="btn-primary" disabled={busy || !title.trim()}>{create.isPending ? 'Adding…' : resolution ? 'Add resolution' : 'Add task'}</button>
    </form>
    {editor && <form className="task-form" aria-label="Edit task" onSubmit={event => {
      event.preventDefault();
      if (!busy && editor.title.trim() && (editor.period === 'resolution' || validDate(editor.date))) {
        manage.mutate({ kind: 'edit', draft: { ...editor, date: editor.period === 'resolution' ? today : editor.date } });
      }
    }}>
      <h2>Edit or move task</h2>
      <label>Task name <input required autoFocus maxLength={160} value={editor.title} disabled={busy}
        onChange={event => setEditor({ ...editor, title: event.target.value })} /></label>
      <label>Notes <textarea rows={2} maxLength={2000} value={editor.notes} disabled={busy}
        onChange={event => setEditor({ ...editor, notes: event.target.value })} /></label>
      <label>Move to plan <select value={editor.period} disabled={busy} onChange={event => {
        const view = views.find(view => view.id === event.target.value);
        if (view) setEditor({ ...editor, period: view.id });
      }}>{views.map(view => <option key={view.id} value={view.id}>{view.label}</option>)}</select></label>
      {editor.period !== 'resolution' && <label>Plan date <input type="date" required min="1900-01-01" max="9998-12-31"
        value={editor.date} disabled={busy} onChange={event => setEditor({ ...editor, date: event.target.value })} /></label>}
      <div className="task-actions">
        <button type="submit" className="btn-primary" disabled={busy || !editor.title.trim()}>Save changes</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { manage.reset(); setEditor(undefined); }}>Cancel</button>
      </div>
    </form>}
    {create.isError && <ErrorMessage message={financeErrorMessage(create.error)} />}
    {update.isError && <ErrorMessage message={financeErrorMessage(update.error)} />}
    {manage.isError && <ErrorMessage message={financeErrorMessage(manage.error)} />}
    {list.isPending ? <p role="status">Loading tasks…</p> :
      list.isError ? <ErrorMessage message={financeErrorMessage(list.error)} onRetry={() => void list.refetch()} /> : <>
        {taskId && !list.data?.some(task => task.id === taskId) && <p role="status">This task is no longer in this plan.</p>}
        <section aria-labelledby="open-tasks"><h2 id="open-tasks">Open ({open.length})</h2>
          {open.length ? renderTasks(open) : <p>{resolution ? 'No open resolutions.' : 'No open tasks in this period.'}</p>}
        </section>
        {completed.length > 0 && <section aria-labelledby="completed-tasks">
          <h2 id="completed-tasks">Completed ({completed.length})</h2>
          {renderTasks(completed)}
        </section>}
      </>}
    <p role="status">{manage.isSuccess ? manage.variables.kind === 'edit' ? 'Task updated.' : 'Task deleted.'
      : update.isSuccess ? update.variables.completed ? 'Marked complete.' : 'Reopened.'
      : create.isSuccess ? 'Added.' : ''}</p>
  </div>;
}
