import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { isAxiosError } from 'axios';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import ErrorMessage from '../components/ErrorMessage';
import HabitFormFields, { emptyHabit, frequencyGroups, type HabitForm } from '../components/HabitFormFields';
import PlannerActivityMatches, { usePlannerActivityMatches } from '../components/PlannerActivityMatches';
import { PLANNER_REPEAT_PRESETS, PLANNER_TASK_PRESETS } from '../data/predefinedHabits';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { plannerTasksPath, taskRepeatRules, type TaskPeriod, type TaskRepeat } from '../hooks/usePlannerTasks';
import { isLifeArea, lifeAreas, type LifeArea } from '../utils/lifeAreas';
import api from '../services/api';
import { financeErrorMessage } from '../utils/finance';
import { isPlannerCalendarDate, plannerPaths } from '../utils/planner';
import '../components/DetailPanel.css';
import CloseButton from '../components/CloseButton';

type Activity = 'task' | 'repeat' | 'habit' | 'goal';
type Plan = Exclude<TaskPeriod, 'todo' | 'resolution'>;
type Defaults = { type: Activity; date: string; plan?: Plan; frequency: HabitForm['frequency'] };
type NewTask = { period: TaskPeriod; date: string; title: string; notes: string; due_on?: string | null;
  life_area?: LifeArea | null; goal_year?: number | null; annual_target?: string | null };
type Submission = { type: 'task' | 'goal'; data: NewTask } | { type: 'habit'; data: HabitForm }
  | { type: 'repeat'; data: Pick<NewTask, 'date' | 'title' | 'notes'> & { repeat_rule: TaskRepeat } };
const plans = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'] as const;
const addedNotice = { task: 'Task added.', repeat: 'Task added.', habit: 'Habit added.', goal: 'Goal added to My goals.' };

export default function PlannerAdd({ goalOnly, onGoalAdded }: { goalOnly?: boolean; onGoalAdded?: () => void }) {
  const { pathname, search, hash, key } = useLocation();
  const navigate = useNavigate();
  const today = useLocalCalendarDate();
  const year = useHistoryYear()?.year ?? null;
  const trigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<{ key: string; defaults: Defaults }>();
  const [notice, setNotice] = useState('');
  const goalsView = pathname.replace(/\/$/, '') === plannerPaths.today && new URLSearchParams(search).get('view') === 'goals';
  const defaults = useMemo<Defaults>(() => {
    const params = new URLSearchParams(search);
    const path = pathname.replace(/\/$/, '');
    const view = params.get('view');
    const dateParam = params.get('date') ?? '';
    const dated = isPlannerCalendarDate(dateParam);
    const plan = path === plannerPaths.tasks
      ? plans.find(period => period === view) ?? (view === null && (dated || year !== null) ? 'daily' : undefined)
      : undefined;
    const resolutions = path === plannerPaths.tasks && view === 'resolution';
    const habitView = path === plannerPaths.habits || (path === plannerPaths.calendar && (view === 'habits' || params.get('mode') === 'history'));
    const frequency = path === plannerPaths.habits ? params.get('frequency') ?? view : null;
    const type = goalOnly ? 'goal' : hash === '#add-habit' ? 'habit' : hash === '#add-task' ? 'task'
      : goalsView || resolutions ? 'goal' : habitView && frequency !== 'once' ? 'habit' : 'task';
    const anchor = dated ? dateParam : year !== null && !today.startsWith(`${year}-`) ? `${year}-01-01` : today;
    return {
      type, plan,
      frequency: frequencyGroups.find(group => group.id === frequency)?.id ?? 'daily',
      date: resolutions ? '' : dated || plan || path === plannerPaths.today || path === plannerPaths.calendar ? anchor : '',
    };
  }, [goalOnly, goalsView, hash, pathname, search, today, year]);

  const hashOpensDialog = !goalOnly && (hash === '#add-task' || hash === '#add-habit');
  useEffect(() => {
    if (hashOpensDialog) {
      setOpened(current => current?.key === key ? current : { key, defaults });
    }
  }, [hashOpensDialog, key, defaults]);
  const clear = () => {
    setOpened(undefined);
    trigger.current?.focus();
  };
  const close = (saved?: Activity) => {
    clear();
    if (saved) setNotice(addedNotice[saved]);
    if (saved === 'goal') onGoalAdded?.();
    if (hashOpensDialog) navigate({ pathname, search, hash: '' }, { replace: true });
  };

  return <>
    <button ref={trigger} type="button" className="btn-primary" aria-haspopup="dialog" onClick={() => {
      setNotice('');
      setOpened({ key, defaults });
    }}>{goalOnly ? <><span className="planner-add-plus" aria-hidden="true">+</span>Add goal</> : 'Add'}</button>
    <p className="planner-add-status" role="status">{notice}
      {notice === addedNotice.goal && !goalsView && <> <Link to={`${plannerPaths.today}?view=goals`}>View My goals</Link></>}
    </p>
    {opened?.key === key && <AddDialog defaults={opened.defaults} today={today} onClose={close} onDiscard={clear} goalOnly={goalOnly} />}
  </>;
}

export function QuickTaskDialog({ onClose }: { onClose: (saved?: string) => void }) {
  const today = useLocalCalendarDate();
  return <AddDialog defaults={{ type: 'task', date: '', frequency: 'daily' }} today={today} quick
    onClose={saved => onClose(saved && addedNotice[saved])} onDiscard={() => onClose()} />;
}

function AddDialog({ defaults, today, onClose, onDiscard, quick, goalOnly }: {
  defaults: Defaults; today: string; onClose: (saved?: Activity) => void; onDiscard: () => void; quick?: boolean; goalOnly?: boolean;
}) {
  const [type, setType] = useState(defaults.type);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(defaults.date);
  const [notes, setNotes] = useState('');
  const [repeat, setRepeat] = useState<TaskRepeat>('weekly');
  const currentYear = today.slice(0, 4);
  const [lifeArea, setLifeArea] = useState<LifeArea | ''>('');
  const [goalYear, setGoalYear] = useState(currentYear);
  const [annualTarget, setAnnualTarget] = useState('');
  const [captureId] = useState(() => quick ? crypto.randomUUID() : undefined);
  const form = useForm<HabitForm>({
    defaultValues: { ...emptyHabit, frequency: defaults.frequency, scheduled_on: defaults.date },
  });
  const habitDirty = form.formState.isDirty;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async (submission: Submission) => {
      if (submission.type === 'habit') await api.post('/habits', { ...submission.data, scheduled_on: submission.data.scheduled_on || null });
      else await api.post(submission.type === 'repeat' ? `${plannerTasksPath}/recurring` : plannerTasksPath,
        { ...submission.data, ...(captureId && { capture_id: captureId }) });
    },
    onSuccess: (_, submission) => {
      void client.invalidateQueries({ queryKey: [submission.type === 'habit' ? 'habits' : 'planner-tasks'] });
      dialog.current?.close();
      onClose(submission.type);
    },
  });
  const match = usePlannerActivityMatches<Submission>(submission => save.mutate(submission));
  const checkMatches = (submission: Submission) =>
    match.check({ submission, title: submission.type === 'habit' ? submission.data.name : submission.data.title, exclude: captureId });
  const goalPlanDirty = type === 'goal' && (lifeArea || goalYear !== currentYear || annualTarget.trim());
  useDraftNavigationWarning(!save.isPending && (title.trim() || notes.trim() || date !== defaults.date || repeat !== 'weekly' || habitDirty
    || goalPlanDirty)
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
    if (save.isPending || match.checking || match.review) return;
    if (type === 'habit') {
      void form.handleSubmit(data => {
        if (!data.name.trim()) {
          form.setError('name', { message: 'Enter a habit name.' }, { shouldFocus: true });
          return;
        }
        checkMatches({ type, data: { ...data, name: data.name.trim() } });
      })(event);
    } else if (type === 'repeat' && title.trim() && isPlannerCalendarDate(date)) {
      checkMatches({ type, data: { date, title: title.trim(), notes: notes.trim(), repeat_rule: repeat } });
    } else if (type === 'goal' && title.trim()) {
      checkMatches({ type, data: {
        title: title.trim(), notes: notes.trim(), period: 'resolution', date: today,
        life_area: lifeArea || null, goal_year: goalYear ? Number(goalYear) : null, annual_target: annualTarget.trim() || null,
      } });
    } else if (type === 'task' && title.trim() && (!date || isPlannerCalendarDate(date))) {
      const period = (date && defaults.plan) || 'todo';
      checkMatches({ type, data: {
        title: title.trim(), notes: notes.trim(), period, date: date || today,
        ...(period === 'todo' ? { due_on: date || null } : {}),
      } });
    }
  };
  const dateHelp = type === 'repeat' ? 'This date anchors the repeat schedule. Shorter months use their last day. Occurrences appear in Tasks and Calendar.'
    : defaults.plan ? `Uses the ${defaults.plan} plan for the selected date. Leave blank for an undated task.`
      : 'Leave blank for an undated task.';

  return <dialog ref={dialog} className="detail-panel planner-add-dialog" aria-labelledby={`${id}-title`} onCancel={event => {
    event.preventDefault();
    cancel();
  }}>
    <header className="detail-panel-heading">
      <h2 id={`${id}-title`}>{goalOnly || type === 'goal' ? 'Add a goal' : 'Add an activity'}</h2>
      <CloseButton disabled={save.isPending} onClick={cancel} />
    </header>
    <div className="detail-panel-content">
      <form aria-labelledby={`${id}-title`} onSubmit={submit}>
        <fieldset className="planner-add-fields" disabled={save.isPending || match.checking || Boolean(match.review)}>
          {!goalOnly && <div className="form-group">
            <label htmlFor={`${id}-type`}>Activity type</label>
            <select id={`${id}-type`} value={type} disabled={quick && save.isError} onChange={event => {
              save.reset();
              setType(event.currentTarget.value as Activity);
            }}>
              <option value="task">Task</option>
              <option value="repeat">Recurring task</option>
              {!quick && <><option value="habit">Habit</option><option value="goal">Goal</option></>}
            </select>
          </div>}
          {type === 'habit' ? <HabitFormFields form={form} today={today} /> : <>
            {type !== 'goal' && <label className="form-group">Task suggestions (optional)
              <select value="" onChange={event => {
                const suggestion = event.currentTarget.value;
                if (!suggestion) return;
                setTitle(suggestion);
                const preset = PLANNER_REPEAT_PRESETS.find(item => item.title === suggestion);
                if (type === 'repeat' && preset) setRepeat(preset.repeat);
              }}>
                <option value="">Choose a suggestion</option>
                {(type === 'repeat' ? PLANNER_REPEAT_PRESETS.map(item => item.title) : PLANNER_TASK_PRESETS)
                  .map(item => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>}
            <div className="form-group">
              <label htmlFor={`${id}-task`}>{type === 'goal' ? 'Goal name' : 'Task name'}</label>
              <input id={`${id}-task`} name="title" value={title} onChange={event => setTitle(event.currentTarget.value)}
                required maxLength={160} />
            </div>
            {type === 'goal' ? <>
              <p>This goal will appear in My goals without being added to your daily schedule.</p>
              <div className="planner-add-goal-plan">
                <div className="form-group">
                  <label htmlFor={`${id}-area`}>Life area</label>
                  <select id={`${id}-area`} value={lifeArea}
                    onChange={event => setLifeArea(isLifeArea(event.currentTarget.value) ? event.currentTarget.value : '')}>
                    <option value="">No life area</option>
                    {Object.entries(lifeAreas).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor={`${id}-year`}>Year</label>
                  <input id={`${id}-year`} type="number" inputMode="numeric" min={1900} max={9998} step={1} value={goalYear}
                    onChange={event => setGoalYear(event.currentTarget.value)} />
                </div>
              </div>
              <div className="form-group">
                <label htmlFor={`${id}-target`}>Annual target (optional)</label>
                <input id={`${id}-target`} value={annualTarget} maxLength={200}
                  onChange={event => setAnnualTarget(event.currentTarget.value)} />
              </div>
            </> : <div className="form-group">
              <label htmlFor={`${id}-date`}>{type === 'repeat' ? repeat === 'weekdays' ? 'Start date' : 'First due date' : 'Date (optional)'}</label>
              <input id={`${id}-date`} type="date" min="1900-01-01" max="9998-12-31" aria-describedby={`${id}-help`}
                required={type === 'repeat'} value={date} onChange={event => setDate(event.currentTarget.value)} />
              <small id={`${id}-help`}>{type === 'repeat' && repeat === 'weekdays'
                ? 'Runs Monday through Friday, starting on or after this date.' : dateHelp}</small>
            </div>}
            {type === 'repeat' && <div className="form-group">
              <label htmlFor={`${id}-repeat`}>Repeat</label>
              <select id={`${id}-repeat`} value={repeat} onChange={event => setRepeat(event.currentTarget.value as TaskRepeat)}>
                {Object.entries(taskRepeatRules).map(([rule, name]) => <option key={rule} value={rule}>{name}</option>)}
              </select>
            </div>}
            <div className="form-group">
              <label htmlFor={`${id}-notes`}>Notes (optional)</label>
              <textarea id={`${id}-notes`} value={notes} onChange={event => setNotes(event.currentTarget.value)}
                maxLength={2000} rows={2} />
            </div>
          </>}
        </fieldset>
        {type === 'habit' && form.formState.errors.name?.message && <ErrorMessage message={form.formState.errors.name.message} />}
        {save.isError && <ErrorMessage message={type === 'repeat' && isAxiosError(save.error) && save.error.response?.status === 404
          ? 'Recurring tasks are not available on the server yet. Try again after refreshing the app.'
          : financeErrorMessage(save.error)} />}
        {match.review && <PlannerActivityMatches {...match.review} action="Save" onConfirm={match.confirm} onBack={match.clear} onRetry={match.retry} />}
        <div className="planner-add-actions">
          {!match.review && <button type="submit" className="btn-primary"
            disabled={save.isPending || match.checking || (type !== 'habit' && !title.trim()) || (type === 'repeat' && !date)}>
            {save.isPending ? 'Adding…' : match.checking ? 'Checking for matches…' :
              type === 'habit' ? 'Add habit' : type === 'repeat' ? 'Add recurring task' : type === 'goal' ? 'Save goal' : 'Add task'}
          </button>}
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={cancel}>Cancel</button>
        </div>
      </form>
    </div>
  </dialog>;
}
