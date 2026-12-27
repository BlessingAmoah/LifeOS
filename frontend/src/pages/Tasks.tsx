import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import PlannerLayoutOptions from '../components/PlannerLayoutOptions';
import PlannerReturnLink from '../components/PlannerReturnLink';
import { TaskReschedule } from '../components/PlannerQuickActions';
import { usePlannerLayout } from '../hooks/usePlannerLayout';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addDays, addMonths, addWeeks, addYears, endOfWeek, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import api from '../services/api';
import { isAxiosError } from 'axios';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { openTodosDueOn, plannerTasksPath as path, taskRepeatRules, usePlannerTasks, useTaskCompletion, type Task } from '../hooks/usePlannerTasks';
import { financeErrorMessage } from '../utils/finance';
import { plannerPaths } from '../utils/planner';
import ErrorMessage from '../components/ErrorMessage';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import { MoveTaskButton } from '../components/PlannerConversionButton';
import ShortHelp from '../components/ShortHelp';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import './DailyCheckIn.css';
import './Tasks.css';

const plans = [
  { id: 'daily', label: 'Daily', unit: 'day' }, { id: 'weekly', label: 'Weekly', unit: 'week' },
  { id: 'monthly', label: 'Monthly', unit: 'month' }, { id: 'quarterly', label: 'Quarterly', unit: 'quarter' },
  { id: 'yearly', label: 'Yearly', unit: 'year' }, { id: 'resolution', label: 'Resolutions', unit: '' },
] as const;
const views = [...plans, { id: 'todo', label: 'To-do' }, { id: 'overdue', label: 'Overdue' }] as const;
type Period = (typeof plans)[number]['id'] | 'todo';
type TaskView = (typeof views)[number]['id'];
const dueSoonMs = 48 * 60 * 60 * 1000;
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

function TodoDueDate({ value, disabled, onChange, required = false }: {
  value: string; disabled: boolean; onChange: (value: string) => void; required?: boolean;
}) {
  const id = useId();
  return <div className="task-due-date">
    <div className="section-help">
      <label htmlFor={id}>{required ? 'Due date' : 'Due date (optional)'}</label>
      <ShortHelp term="due date">{required ? 'Move just this occurrence to another day.'
        : 'A to-do is due at the end of the selected day in your local time. Leave the date blank for an undated to-do.'}</ShortHelp>
    </div>
    <input id={id} type="date" min="1900-01-01" max="9998-12-31" value={value}
      required={required} disabled={disabled} onChange={event => onChange(event.target.value)} />
  </div>;
}

export default function Tasks({ inPlanner = false }: { inPlanner?: boolean }) {
  const [view] = useUrlView(views, 'daily');
  const overdueView = view === 'overdue';
  const period = overdueView ? 'todo' : view;
  const todo = period === 'todo';
  const scope = useHistoryYear();
  const year = scope?.year ?? null;
  const today = useLocalCalendarDate();
  const [params, setParams] = useSearchParams();
  const { hash, key } = useLocation();
  const newTaskInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!inPlanner && hash === '#add-task') newTaskInput.current?.focus();
  }, [hash, key, inPlanner]);
  const selectedDate = params.get('date') ?? '';
  const taskId = params.get('task');
  const layout = usePlannerLayout(inPlanner ? 'task-plan' : 'standalone-tasks', 'grid');
  const [rescheduleNotice, setRescheduleNotice] = useState('');
  const rescheduleStatus = useRef<HTMLDivElement>(null);
  useEffect(() => { if (rescheduleNotice) rescheduleStatus.current?.focus({ preventScroll: true }); }, [rescheduleNotice]);
  const planDisclosure = useRef<HTMLDetailsElement>(null);
  const planToggle = useRef<HTMLElement>(null);
  const focusTask = useCallback((element: HTMLLIElement | null) => { element?.focus(); }, []);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [now, setNow] = useState(Date.now);
  const [editor, setEditor] = useState<{ mode: 'edit' | 'move'; id: string; title: string; notes: string; period: Period;
    date: string; due_on?: string | null; scope?: 'this' | 'future'; repeat_ended?: boolean }>();
  useEffect(() => { setEditor(undefined); setRescheduleNotice(''); }, [view, selectedDate, year]);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  const anchor = validDate(selectedDate) ? selectedDate
    : year !== null && !today.startsWith(String(year)) ? `${year}-01-01` : today;
  const start = periodDate(period, parseISO(anchor));
  const resolution = period === 'resolution';
  const date = resolution || todo ? today : calendarDate(start);
  const unit = plans.find(plan => plan.id === period)?.unit;
  const client = useQueryClient();
  const planList = usePlannerTasks(period, date, !todo);
  const todoList = usePlannerTasks('todo', today, true, taskId);
  const list = todo ? todoList : planList;
  const isToday = period === 'daily' && date === today;
  const dueToday = openTodosDueOn(todoList.data, today);
  const create = useMutation({
    mutationFn: () => api.post(path, { period, date, title: title.trim(), notes: notes.trim(), ...(todo ? { due_on: dueOn || null } : {}) }),
    onSuccess: async () => {
      setTitle('');
      setNotes('');
      setDueOn('');
      await client.invalidateQueries({ queryKey: ['planner-tasks'] });
    },
  });
  const update = useTaskCompletion();
  const manage = useMutation({
    mutationFn: (action: { kind: 'edit'; draft: NonNullable<typeof editor> } | { kind: 'delete'; id: string; end?: boolean }) =>
      action.kind === 'edit' ? api.put(`${path}/${action.draft.id}`, action.draft)
        : api.delete(`${path}/${action.id}`, { params: action.end ? { scope: 'future' } : undefined }),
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
  const originalTodo = editor?.period === 'todo' ? todoList.data?.find(task => task.id === editor.id) : undefined;
  const original = editor?.period === 'todo' ? originalTodo : list.data?.find(task => task.id === editor?.id);
  const editorWarning = editor && (editor.period !== (originalTodo ? 'todo' : period) || editor.date !== anchor
    || editor.title !== original?.title || editor.notes !== (original?.notes ?? '')
    || editor.scope === 'future' || (editor.due_on || null) !== (original?.due_on || null)) ? 'Discard unsaved task edits?' : null;
  const clearEditor = () => { manage.reset(); setEditor(undefined); };
  const confirmDraftDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(title.trim() || notes.trim() || dueOn || editorWarning ? 'Discard unsaved task changes?' : null, () => {
    setTitle(''); setNotes(''); setDueOn(''); clearEditor(); create.reset(); update.reset();
  });
  const moveTo = (next: string) => {
    if (!validDate(next)) return;
    setParams(previous => {
      const current = new URLSearchParams(previous);
      current.set('date', next);
      current.delete('task');
      current.delete('year');
      current.delete('previous');
      return current;
    });
  };
  const closePlans = () => {
    if (planDisclosure.current?.open) {
      planDisclosure.current.open = false;
      planToggle.current?.focus();
    }
  };
  const selectView = (nextView: TaskView) => {
    closePlans();
    if (nextView === view && (nextView !== 'daily' || (anchor === today && !taskId))) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('view', nextView);
      next.delete('task');
      if (nextView === 'daily') {
        next.delete('date');
        next.delete('year');
        next.delete('previous');
      }
      return next;
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() && !busy && (!todo || !dueOn || validDate(dueOn))) create.mutate();
  };
  const deadlines = (todoList.data ?? []).flatMap(task => task.completed_at || !task.due_on ? [] :
    [{ task, boundary: addDays(parseISO(task.due_on), 1).getTime() }]).sort((a, b) => a.boundary - b.boundary);
  const overdue = deadlines.filter(item => item.boundary <= now).map(item => item.task);
  const dueSoon = deadlines.filter(item => (item.task.due_on !== today || (todo && item.task.id === editor?.id))
    && item.boundary > now && item.boundary - now <= dueSoonMs).map(item => item.task);
  const groupedIds = new Set([...overdue, ...dueSoon, ...dueToday].map(task => task.id));
  const open = list.data?.filter(task => !task.completed_at && (!todo || !groupedIds.has(task.id)
    || (inPlanner && task.id === taskId && task.due_on && task.due_on < today))) ?? [];
  const completed = list.data?.filter(task => task.completed_at) ?? [];
  const moved = manage.isSuccess && manage.variables.kind === 'edit' && manage.variables.draft.mode === 'move'
    ? manage.variables.draft : null;
  const removedTaskId = manage.isSuccess && manage.variables.kind === 'delete' ? manage.variables.id : moved?.id;
  const destination = moved && new URLSearchParams({
    view: moved.period, task: moved.id,
    ...(moved.period === 'resolution' ? {} : { date: moved.date }),
  });
  const editorForm = (draft: NonNullable<typeof editor>) => {
    const dated = draft.period !== 'resolution' && draft.period !== 'todo';
    const valid = (!dated || validDate(draft.date)) && (draft.scope === 'future'
      || ((!draft.due_on && !draft.scope) || validDate(draft.due_on ?? '')));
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
          const view = plans.find(view => view.id === event.target.value);
          if (view) setEditor({ ...draft, period: view.id });
        }}>{plans.map(view => <option key={view.id} value={view.id}>{view.label}</option>)}</select></label>
        {dated && <label>Destination date <input type="date" required min="1900-01-01" max="9998-12-31"
          value={draft.date} disabled={busy} onChange={event => setEditor({ ...draft, date: event.target.value })} /></label>}
        {samePlan ? <p>Choose a different date or plan.</p> : targetStart ? <p>Destination: {periodLabel(draft.period, targetStart)}</p> : null}
      </> : <>
        <label>Task name <input required autoFocus maxLength={160} value={draft.title} disabled={busy}
          onChange={event => setEditor({ ...draft, title: event.target.value })} /></label>
        <label>Notes <textarea rows={2} maxLength={2000} value={draft.notes} disabled={busy}
          onChange={event => setEditor({ ...draft, notes: event.target.value })} /></label>
        {draft.scope && !draft.repeat_ended && <label>Apply changes to <select value={draft.scope} disabled={busy}
          onChange={event => setEditor({ ...draft, scope: event.target.value === 'future' ? 'future' : 'this' })}>
          <option value="this">This occurrence</option>
          <option value="future">This and future occurrences</option>
        </select></label>}
        {draft.scope === 'future' && <p>Changes the name and notes of this occurrence and future open occurrences. The repeat dates stay the same.</p>}
        {draft.period === 'todo' && draft.scope !== 'future' && <TodoDueDate value={draft.due_on ?? ''} disabled={busy} required={Boolean(draft.scope)}
          onChange={value => setEditor({ ...draft, due_on: value || null })} />}
      </>}
      {manage.isError && <ErrorMessage message={taskActionError} />}
      <div className="task-actions">
        <button type="submit" className="btn-primary" disabled={busy || !valid || !draft.title.trim() || Boolean(moving && samePlan)}>
          {moving ? 'Move task' : 'Save changes'}
        </button>
        <button type="button" className="btn-secondary" disabled={busy}
          onClick={() => confirmDraftDiscard(editorWarning, clearEditor)}>Cancel</button>
      </div>
    </form>;
  };
  const renderTasks = (tasks: Task[], taskPeriod = period) => <ul className="dashboard-card-list dashboard-compact-grid task-list" role="list">
    {tasks.map(task => <li key={task.id} tabIndex={taskId === task.id ? -1 : undefined}
      ref={taskId === task.id ? focusTask : undefined}>
      <div className="task-card-heading">
        <label className="task-check">
          <input type="checkbox" checked={Boolean(task.completed_at)} disabled={busy || task.repeat_ended}
            aria-label={task.completed_at ? `Reopen ${task.title}` : `Complete ${task.title}`}
            onChange={event => update.mutate({ id: task.id, completed: event.target.checked })} />
          <strong>{task.title}</strong>
        </label>
        <CardActions name={task.title} triggerClassName="task-actions-toggle">
          {close => <div className="task-actions">
            <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit ${task.title}`} onClick={() => {
              close();
              if (editor?.id === task.id && editor.mode === 'edit') return;
              confirmDraftDiscard(editorWarning, () => {
                manage.reset();
                setEditor({ ...task, period: taskPeriod, date: anchor, mode: 'edit', ...(task.repeat_rule ? { scope: 'this' } : {}) });
              });
            }}>Edit</button>
            {inPlanner && <MoveTaskButton task={task} closeActions={close} />}
            {taskPeriod !== 'todo' && <button type="button" className="btn-secondary" disabled={busy} aria-label={`Move ${task.title}`} onClick={() => {
              close();
              if (editor?.id === task.id && editor.mode === 'move') return;
              confirmDraftDiscard(editorWarning, () => {
                manage.reset();
                setEditor({ ...task, period, date: anchor, mode: 'move' });
              });
            }}>Move</button>}
            {taskPeriod === 'daily' && date < today && !task.completed_at &&
              <button type="button" className="btn-secondary" disabled={busy} aria-label={`Move ${task.title} to today`}
                onClick={() => {
                  close();
                  confirmDraftDiscard(editorWarning, () => {
                    setEditor(undefined);
                    manage.mutate({ kind: 'edit', draft: { ...task, period, date: today, mode: 'move' } });
                  });
                }}>Move to today</button>}
            <ConfirmButton className="btn-secondary" disabled={busy} aria-label={`Delete ${task.title}`}
              confirmationTitle={`Delete "${task.title}"?`}
              consequence={`${task.repeat_rule ? 'Only this occurrence will be deleted.' : 'This cannot be undone.'}${editorWarning ? ' Your unsaved task edits will also be discarded.' : ''}`}
              confirmLabel="Delete task" onConfirm={() => {
                close();
                manage.mutate({ kind: 'delete', id: task.id });
              }}>Delete</ConfirmButton>
            {task.repeat_rule && !task.repeat_ended && <ConfirmButton className="btn-secondary" disabled={busy}
              aria-label={`End repeat for ${task.title}`} confirmationTitle={`End repeat for "${task.title}"?`}
              consequence="Stops this and future open occurrences. Completed occurrences stay in your history."
              confirmLabel="End repeat" onConfirm={() => {
                close();
                manage.mutate({ kind: 'delete', id: task.id, end: true });
              }}>End repeat</ConfirmButton>}
          </div>}
        </CardActions>
      </div>
      {taskId === task.id && <small>Selected task</small>}
      {task.due_on && <small>Due <time dateTime={task.due_on}>{format(parseISO(task.due_on), 'MMM d, yyyy')}</time></small>}
      {task.repeat_rule && <small>{task.repeat_ended ? 'Repeat ended' : `Repeats ${taskRepeatRules[task.repeat_rule].toLowerCase()}`}</small>}
      {inPlanner && taskId === task.id && task.completed_at &&
        <small>Done <time dateTime={task.completed_at}>{format(parseISO(task.completed_at), 'MMM d, yyyy')}</time></small>}
      {task.notes && <details open={taskId === task.id || undefined}><summary>Notes</summary><p>{task.notes}</p></details>}
      {editor?.id === task.id && editorForm(editor)}
      {(taskPeriod === 'daily' || taskPeriod === 'todo') && (taskPeriod === 'daily' || task.due_on) && <TaskReschedule
        task={task} date={taskPeriod === 'daily' ? date : task.due_on!} disabled={busy || Boolean(editor)}
        onSaved={setRescheduleNotice} />}
    </li>)}
  </ul>;

  const upcomingSection = !todo && dueSoon.length > 0 && <section aria-labelledby="upcoming-todos">
    <h2 id="upcoming-todos">To-dos due in the next 48 hours ({dueSoon.length})</h2>
    <ul className="dashboard-card-list dashboard-compact-grid task-list" role="list">
      {dueSoon.map(task => <li key={task.id}>
        <Link to={{ search: new URLSearchParams({ view: 'todo', task: task.id }).toString() }}>{task.title}</Link>
      </li>)}
    </ul>
  </section>;
  // Keep a due-date edit visible if midnight passes while its form is open.
  const todayRows = isToday ? inPlanner ? dueToday.filter(task => task.id === taskId) : dueToday : [];
  const todayEditing = !todo && originalTodo && !todayRows.some(task => task.id === originalTodo.id) ? originalTodo : null;
  const selectedDueToday = dueToday.find(task => task.id === taskId);
  const plannerPlan = inPlanner && !overdueView && !todo && period !== 'daily';

  return <div className={`tasks-page${plannerPlan ? ' planner-period-plan planner-view-stack' : ''}`}
    data-task-layout={layout.layout}>
    {!inPlanner && <header><h1>Tasks</h1></header>}
    <PlannerReturnLink />
    {!inPlanner && <nav className="daily-views task-periods" aria-label="Task views">
      <button type="button" disabled={busy} aria-pressed={isToday}
        onClick={() => selectView('daily')}>Today</button>
      <button type="button" disabled={busy} aria-pressed={view === 'todo'} onClick={() => selectView('todo')}>To-do</button>
      <button type="button" disabled={busy} aria-pressed={overdueView} onClick={() => selectView('overdue')}>
        Overdue{overdue.length > 0 ? ` (${overdue.length})` : ''}
      </button>
      <details ref={planDisclosure} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault();
          closePlans();
        }
      }}>
        <summary ref={planToggle}>Plans <span aria-hidden="true">▾</span></summary>
        <div className="task-plan-options">
          {plans.filter(plan => plan.id !== 'daily').map(plan => <button type="button" key={plan.id} disabled={busy}
            aria-pressed={view === plan.id} onClick={() => selectView(plan.id)}>{plan.label}</button>)}
        </div>
      </details>
    </nav>}
    <PlannerLayoutOptions label={inPlanner ? 'Tasks layout' : 'Standalone tasks layout'} {...layout} />
    {!todo && todoList.isError && <ErrorMessage message="Could not load upcoming to-dos." onRetry={() => void todoList.refetch()} />}
    {!isToday && !plannerPlan && upcomingSection}
    {overdueView || todo ? null
      : resolution ? plannerPlan ? <header className="planner-panel">
        <h2>Resolutions</h2><p>Long-term commitments without a daily due date.</p>
      </header> : <p>Long-term commitments without a daily due date.</p>
      : <section aria-label="Plan date" className={plannerPlan ? 'planner-panel' : undefined}>
      {plannerPlan ? <h2>{plans.find(plan => plan.id === period)?.label} plan</h2> : <h2>{periodLabel(period, start)}</h2>}
      <div className={`task-date-toolbar${plannerPlan ? ' planner-period-banner' : ''}`}>
        {plannerPlan && <strong>{periodLabel(period, start)}</strong>}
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
    {!inPlanner && !overdueView && <form className="task-quick-add" onSubmit={submit}>
      <div className="task-quick-add-row">
        <input ref={newTaskInput} aria-label={resolution ? 'New resolution' : 'New task'} placeholder={resolution ? 'New resolution' : 'New task'}
          type="text" required maxLength={160} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} />
        <button type="submit" className="btn-primary" disabled={busy || !title.trim()}>{create.isPending ? 'Adding…' : resolution ? 'Add resolution' : 'Add task'}</button>
      </div>
      {todo && <TodoDueDate value={dueOn} disabled={busy} onChange={setDueOn} />}
      <details>
        <summary>{notes ? 'Notes added' : 'Add notes'}</summary>
        <textarea aria-label="Notes (optional)" rows={2} maxLength={2000} value={notes} disabled={busy}
          onChange={event => setNotes(event.target.value)} />
      </details>
    </form>}
    {create.isError && <ErrorMessage message={financeErrorMessage(create.error)} />}
    {update.isError && <ErrorMessage message={financeErrorMessage(update.error)} />}
    {manage.isError && (manage.variables.kind === 'delete' || !original)
      && <ErrorMessage message={taskActionError} />}
    <div role="status" tabIndex={-1} ref={rescheduleStatus} hidden={!rescheduleNotice}>{rescheduleNotice}</div>
    <div role="status">{moved && destination ? <>Moved to {moved.period === 'resolution' ? 'Resolutions' :
      periodLabel(moved.period, periodDate(moved.period, parseISO(moved.date)))}.{' '}
      <Link to={{ search: destination.toString() }} onClick={() => manage.reset()}>Open plan</Link></>
      : manage.isSuccess ? manage.variables.kind === 'edit' ? 'Task updated.' : manage.variables.end ? 'Repeat ended.' : 'Task deleted.'
      : update.isSuccess ? update.variables.completed ? 'Marked complete.' : 'Reopened.'
      : create.isSuccess ? 'Added.' : ''}</div>
    {todayRows.length > 0 && <section aria-labelledby="due-today-tasks">
      <h2 id="due-today-tasks">To-dos due today ({todayRows.length})</h2>
      {renderTasks(todayRows, 'todo')}
    </section>}
    {todayEditing && renderTasks([todayEditing], 'todo')}
    {list.isPending ? <p role="status">Loading tasks…</p> :
      list.isError ? <ErrorMessage message={financeErrorMessage(list.error)} onRetry={() => void list.refetch()} /> : <>
        {taskId && taskId !== removedTaskId && !list.data?.some(task => task.id === taskId)
          && (!isToday || (!todoList.isPending && !todoList.data?.some(task => task.id === taskId && task.due_on === today))) &&
          <p role="status">This task is no longer in this plan.</p>}
        {overdueView ? <section aria-labelledby="overdue-tasks"><h2 id="overdue-tasks">Overdue to-dos ({overdue.length})</h2>
          {overdue.length ? renderTasks(overdue) : <p>No overdue to-dos.</p>}
        </section> : <>
          {todo && <>
            {dueToday.length > 0 && <p><Link to={{ ...(inPlanner ? { pathname: plannerPaths.today } : {}),
              search: new URLSearchParams({
                ...(!inPlanner ? { view: 'daily' } : {}), ...(selectedDueToday ? { task: selectedDueToday.id } : {}),
              }).toString() }}>Due today in Today ({dueToday.length})</Link></p>}
            <section aria-labelledby="due-soon-tasks"><h2 id="due-soon-tasks">Due in the next 48 hours ({dueSoon.length})</h2>
              {dueSoon.length ? renderTasks(dueSoon) : <p>No other to-dos due in the next 48 hours.</p>}
            </section>
          </>}
          {(!todo || open.length > 0) && <section aria-labelledby="open-tasks"
            className={plannerPlan ? 'planner-panel planner-panel-accent' : undefined}><h2 id="open-tasks">{todo ? 'Other open to-dos' : 'Open'} ({open.length})</h2>
            {open.length ? renderTasks(open) : <p>{resolution ? 'No open resolutions.' : 'No open tasks in this period.'}</p>}
          </section>}
        </>}
    {isToday && upcomingSection}
        {!overdueView && completed.length > 0 && <details className={`task-completed${plannerPlan ? ' planner-panel planner-disclosure' : ''}`}
          open={completed.some(task => task.id === taskId) || undefined}>
          <summary>Completed ({completed.length})</summary>
          {renderTasks(completed)}
        </details>}
      </>}
    {plannerPlan && upcomingSection}
  </div>;
}
