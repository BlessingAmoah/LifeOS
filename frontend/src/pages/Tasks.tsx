import { useState, type FormEvent } from 'react';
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
  const [selection, setSelection] = useState<{ year: number | null; date: string }>();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const anchor = selection?.year === year ? selection.date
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
  const busy = create.isPending || update.isPending;
  const moveTo = (next: string) => {
    if (next < '1900-01-01' || next > '9998-12-31' || !Number.isFinite(parseISO(next).getTime())) return;
    const nextYear = Number(next.slice(0, 4));
    if (year !== null && year !== nextYear) scope?.selectYear(nextYear);
    setSelection({ year: year === null ? null : nextYear, date: next });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() && !busy) create.mutate();
  };
  const open = list.data?.filter(task => !task.completed_at) ?? [];
  const completed = list.data?.filter(task => task.completed_at) ?? [];
  const renderTasks = (tasks: Task[]) => <ul className="dashboard-card-list task-list" role="list">
    {tasks.map(task => <li key={task.id}>
      <label className="task-check">
        <input type="checkbox" checked={Boolean(task.completed_at)} disabled={busy}
          aria-label={task.completed_at ? `Reopen ${task.title}` : `Complete ${task.title}`}
          onChange={event => update.mutate({ id: task.id, completed: event.target.checked })} />
        <strong>{task.title}</strong>
      </label>
      {task.notes && <details><summary>Notes</summary><p>{task.notes}</p></details>}
    </li>)}
  </ul>;

  return <div className="tasks-page">
    <header><h1>Tasks</h1><p>Plan your next steps and check them off as you go.</p></header>
    <nav className="task-actions" aria-label="Task periods">
      {views.map(view => <button type="button" key={view.id} disabled={busy} aria-pressed={period === view.id}
        className={period === view.id ? 'btn-primary' : 'btn-secondary'}
        onClick={() => { create.reset(); update.reset(); selectPeriod(view.id); }}>{view.label}</button>)}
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
    {create.isError && <ErrorMessage message={financeErrorMessage(create.error)} />}
    {update.isError && <ErrorMessage message={financeErrorMessage(update.error)} />}
    {list.isPending ? <p role="status">Loading tasks…</p> :
      list.isError ? <ErrorMessage message={financeErrorMessage(list.error)} onRetry={() => void list.refetch()} /> : <>
        <section aria-labelledby="open-tasks"><h2 id="open-tasks">Open ({open.length})</h2>
          {open.length ? renderTasks(open) : <p>{resolution ? 'No open resolutions.' : 'No open tasks in this period.'}</p>}
        </section>
        {completed.length > 0 && <section aria-labelledby="completed-tasks">
          <h2 id="completed-tasks">Completed ({completed.length})</h2>
          {renderTasks(completed)}
        </section>}
      </>}
    <p role="status">{update.isSuccess ? update.variables.completed ? 'Marked complete.' : 'Reopened.'
      : create.isSuccess ? 'Added.' : ''}</p>
  </div>;
}
