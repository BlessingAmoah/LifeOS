import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ErrorMessage from '../components/ErrorMessage';
import HabitFormFields, { emptyHabit, frequencyGroups, type HabitForm } from '../components/HabitFormFields';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { plannerTasksPath, type TaskPeriod } from '../hooks/usePlannerTasks';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import { isPlannerCalendarDate, plannerPaths } from '../utils/planner';
import '../components/DetailPanel.css';

type Activity = 'task' | 'habit';
type Plan = Exclude<TaskPeriod, 'todo'>;
type Defaults = { type: Activity; date: string; plan?: Plan; frequency: HabitForm['frequency']; recurring: boolean };
type NewTask = { period: TaskPeriod; date: string; title: string; notes: string; due_on?: string | null };
type Submission = { type: 'task'; data: NewTask } | { type: 'habit'; data: HabitForm };
const plans = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'resolution'] as const;

export default function PlannerAdd() {
  const { pathname, search, hash, key } = useLocation();
  const navigate = useNavigate();
  const today = useLocalCalendarDate();
  const year = useHistoryYear()?.year ?? null;
  const trigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<{ key: string; defaults: Defaults }>();
  const [notice, setNotice] = useState('');
  const defaults = useMemo<Defaults>(() => {
    const params = new URLSearchParams(search);
    const path = pathname.replace(/\/$/, '');
    const view = params.get('view');
    const dateParam = params.get('date') ?? '';
    const dated = isPlannerCalendarDate(dateParam);
    const plan = path === plannerPaths.tasks
      ? plans.find(period => period === view) ?? (view === null && (dated || year !== null) ? 'daily' : undefined)
      : undefined;
    const habitView = path === plannerPaths.habits || (path === plannerPaths.calendar && (view === 'habits' || params.get('mode') === 'history'));
    const frequency = path === plannerPaths.habits ? params.get('frequency') ?? view : null;
    const type = hash === '#add-habit' ? 'habit' : hash === '#add-task' ? 'task' : habitView ? 'habit' : 'task';
    const anchor = dated ? dateParam : year !== null && !today.startsWith(`${year}-`) ? `${year}-01-01` : today;
    return {
      type, plan, recurring: frequency !== 'once',
      frequency: frequencyGroups.find(group => group.id === frequency)?.id ?? 'daily',
      date: plan === 'resolution' ? '' : dated || plan || path === plannerPaths.today || path === plannerPaths.calendar ? anchor : '',
    };
  }, [hash, pathname, search, today, year]);

  useEffect(() => {
    if (hash === '#add-task' || hash === '#add-habit') {
      setOpened(current => current?.key === key ? current : { key, defaults });
    }
  }, [hash, key, defaults]);
  const clear = () => {
    setOpened(undefined);
    trigger.current?.focus();
  };
  const close = (saved?: Activity) => {
    clear();
    if (saved) setNotice(saved === 'task' ? 'Task added.' : 'Habit added.');
    if (hash === '#add-task' || hash === '#add-habit') navigate({ pathname, search, hash: '' }, { replace: true });
  };

  return <>
    <button ref={trigger} type="button" className="btn-primary" aria-haspopup="dialog" onClick={() => {
      setNotice('');
      setOpened({ key, defaults });
    }}>Add</button>
    <p className="planner-add-status" role="status">{notice}</p>
    {opened?.key === key && <AddDialog defaults={opened.defaults} today={today} onClose={close} onDiscard={clear} />}
  </>;
}

function AddDialog({ defaults, today, onClose, onDiscard }: {
  defaults: Defaults; today: string; onClose: (saved?: Activity) => void; onDiscard: () => void;
}) {
  const [type, setType] = useState(defaults.type);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(defaults.date);
  const [notes, setNotes] = useState('');
  const form = useForm<HabitForm>({
    defaultValues: { ...emptyHabit, frequency: defaults.frequency, recurring: defaults.recurring, scheduled_on: defaults.date },
  });
  const habitDirty = form.formState.isDirty;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (submission: Submission) => submission.type === 'task'
      ? api.post(plannerTasksPath, submission.data)
      : api.post('/habits', { ...submission.data, scheduled_on: submission.data.scheduled_on || null }),
    onSuccess: (_, submission) => {
      void client.invalidateQueries({ queryKey: [submission.type === 'task' ? 'planner-tasks' : 'habits'] });
      dialog.current?.close();
      onClose(submission.type);
    },
  });
  useDraftNavigationWarning(!save.isPending && (title.trim() || notes.trim() || date !== defaults.date || habitDirty)
    ? 'Discard unsaved activity changes?' : null, () => {
    dialog.current?.close();
    onDiscard();
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLInputElement>('input[name="title"], input[name="name"]')?.focus();
    return () => { if (element?.open) element.close(); };
  }, []);

  const cancel = () => {
    if (save.isPending) return;
    dialog.current?.close();
    onClose();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    if (type === 'habit') {
      void form.handleSubmit(data => {
        if (!data.name.trim()) {
          form.setError('name', { message: 'Enter a habit name.' }, { shouldFocus: true });
          return;
        }
        save.mutate({ type, data: { ...data, name: data.name.trim() } });
      })(event);
    } else if (title.trim() && (!date || isPlannerCalendarDate(date))) {
      const period = date ? (defaults.plan && defaults.plan !== 'resolution' ? defaults.plan : 'todo')
        : defaults.plan === 'resolution' ? 'resolution' : 'todo';
      save.mutate({ type, data: {
        title: title.trim(), notes: notes.trim(), period, date: date || today,
        ...(period === 'todo' ? { due_on: date || null } : {}),
      } });
    }
  };
  const dateHelp = defaults.plan === 'resolution' ? 'Leave blank to add this to Resolutions.'
    : defaults.plan ? `Uses the ${defaults.plan} plan for the selected date. Leave blank for an undated task.`
      : 'Leave blank for an undated task.';

  return <dialog ref={dialog} className="detail-panel planner-add-dialog" aria-labelledby={`${id}-title`} onCancel={event => {
    event.preventDefault();
    cancel();
  }}>
    <header className="detail-panel-heading">
      <h2 id={`${id}-title`}>Add an activity</h2>
      <button type="button" className="btn-secondary" disabled={save.isPending} onClick={cancel}>Close</button>
    </header>
    <div className="detail-panel-content">
      <form aria-labelledby={`${id}-title`} onSubmit={submit}>
        <fieldset className="planner-add-fields" disabled={save.isPending}>
          <div className="form-group">
            <label htmlFor={`${id}-type`}>Activity type</label>
            <select id={`${id}-type`} value={type} onChange={event => {
              save.reset();
              setType(event.currentTarget.value === 'habit' ? 'habit' : 'task');
            }}>
              <option value="task">Task</option>
              <option value="habit">Habit</option>
            </select>
          </div>
          {type === 'habit' ? <HabitFormFields form={form} today={today} /> : <>
            <div className="form-group">
              <label htmlFor={`${id}-task`}>Task name</label>
              <input id={`${id}-task`} name="title" value={title} onChange={event => setTitle(event.currentTarget.value)}
                required maxLength={160} />
            </div>
            <div className="form-group">
              <label htmlFor={`${id}-date`}>Date (optional)</label>
              <input id={`${id}-date`} type="date" min="1900-01-01" max="9998-12-31" aria-describedby={`${id}-help`}
                value={date} onChange={event => setDate(event.currentTarget.value)} />
              <small id={`${id}-help`}>{dateHelp}</small>
            </div>
            <div className="form-group">
              <label htmlFor={`${id}-notes`}>Notes (optional)</label>
              <textarea id={`${id}-notes`} value={notes} onChange={event => setNotes(event.currentTarget.value)}
                maxLength={2000} rows={2} />
            </div>
          </>}
        </fieldset>
        {type === 'habit' && form.formState.errors.name?.message && <ErrorMessage message={form.formState.errors.name.message} />}
        {save.isError && <ErrorMessage message={financeErrorMessage(save.error)} />}
        <div className="planner-add-actions">
          <button type="submit" className="btn-primary" disabled={save.isPending || (type === 'task' && !title.trim())}>
            {save.isPending ? 'Adding…' : type === 'task' ? 'Add task' : 'Add habit'}
          </button>
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={cancel}>Cancel</button>
        </div>
      </form>
    </div>
  </dialog>;
}
