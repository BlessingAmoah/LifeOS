import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import ConfirmButton from '../components/ConfirmButton';
import DetailPanel from '../components/DetailPanel';
import CardActions from '../components/CardActions';
import { DailyUndo, useDailyActivityActions } from '../components/DailyActivityFeedback';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { addDays, endOfMonth, endOfQuarter, endOfWeek, endOfYear, format, parseISO, startOfWeek } from 'date-fns';
import api from '../services/api';
import { HABIT_STATUS_OPTIONS } from '../data/predefinedHabits';
import HabitFormFields, { emptyHabit, frequencyGroups, type HabitForm } from '../components/HabitFormFields';
import PlannerConversionButton from '../components/PlannerConversionButton';
import PlannerLayoutOptions from '../components/PlannerLayoutOptions';
import PlannerReturnLink from '../components/PlannerReturnLink';
import { HabitQuickCheckIn } from '../components/PlannerQuickActions';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import ExportButtons from '../components/ExportButtons';
import EmptyState from '../components/EmptyState';
import ShortHelp from '../components/ShortHelp';
import { exportHabitsToCSV, exportHabitsToPDF } from '../utils/exportUtils';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { usePlannerLayout } from '../hooks/usePlannerLayout';
import { useHabits, type Habit } from '../hooks/useHabits';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { habitCheckIn, habitOccurrence, habitOccurrenceLog, habitStreak, type HabitFrequency, type HabitLog, type HabitSchedule } from '../utils/habitSchedule';
import { isPlannerCalendarDate, plannerHabitHistoryLink, plannerPaths } from '../utils/planner';
import './Habits.css';
import './DailyCheckIn.css';

type HabitStatus = HabitLog['status'];
type HabitFrequencyFilter = HabitFrequency | 'once' | 'all';
const oneTimeGroup = { id: 'once', label: 'One-time', period: 'today' } as const;
const habitGroups = [...frequencyGroups, oneTimeGroup] as const;
const apiError = (error: unknown, fallback: string) => {
  const data = (error as { response?: { data?: { error?: string; errors?: { msg: string }[] } } })?.response?.data;
  return data?.error || data?.errors?.[0]?.msg || fallback;
};
const habitGroup = (habit: HabitSchedule) => habit.recurring === false ? oneTimeGroup
  : frequencyGroups.find(group => group.id === habit.frequency) ?? frequencyGroups[0];
const shortDate = (date: string) => format(parseISO(date), 'MMM d');
const weekOptions = { weekStartsOn: 1 } as const;

const habitViews = [
  { id: 'today', label: 'Today' }, { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' }, { id: 'quarterly', label: 'Quarterly' }, { id: 'yearly', label: 'Yearly' },
  { id: 'list', label: 'All habits' }, { id: 'calendar', label: 'Calendar' },
] as const;
const periodEnds = { monthly: endOfMonth, quarterly: endOfQuarter, yearly: endOfYear } as const;
const isLongPeriod = (frequency: string): frequency is keyof typeof periodEnds =>
  frequency === 'monthly' || frequency === 'quarterly' || frequency === 'yearly';

export function PlannerHabits() {
  const plannerActions = useDailyActivityActions();
  return <Habits plannerActions={plannerActions} />;
}

const Habits = ({ plannerActions }: { plannerActions?: ReturnType<typeof useDailyActivityActions> }) => {
  const inPlanner = Boolean(plannerActions);
  const activityLayout = usePlannerLayout(inPlanner ? 'habits' : 'standalone-habits', inPlanner ? 'list' : 'grid');
  const [params, setParams] = useSearchParams();
  const { hash, key } = useLocation();
  const resultId = params.get('record');
  const year = useHistoryYear()?.year ?? null;
  const dateParam = params.get('date') ?? '';
  const calendarDate = isPlannerCalendarDate(dateParam) && (year === null || dateParam.startsWith(`${year}-`)) ? dateParam : undefined;
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const habitForm = useRef<HTMLFormElement>(null);
  const plannerHeading = useRef<HTMLHeadingElement>(null);
  const addHabitTrigger = useRef<HTMLButtonElement>(null);
  const formTrigger = useRef<HTMLElement | null>(null);
  const [urlView, setViewMode] = useUrlView(habitViews, inPlanner ? 'list' : 'today');
  const viewMode = inPlanner ? params.get('view') === 'check-ins' ? 'calendar' : 'list' : urlView;
  const requestedFrequency = params.get('frequency') ?? urlView;
  const frequencyFilter: HabitFrequencyFilter = inPlanner
    ? habitGroups.find(group => group.id === requestedFrequency)?.id ?? 'all'
    : 'all';
  const [filterIdentity, setFilterIdentity] = useState('');
  const queryClient = useQueryClient();

  const activeFilter = viewMode === 'list' ? filterIdentity : '';
  const { data: habits, isLoading, error } = useHabits(activeFilter);
  const visibleHabits = frequencyFilter === 'all' ? habits : habits?.filter(habit => habitGroup(habit).id === frequencyFilter);
  const selectFrequency = (filter: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    next.delete('view');
    next.delete('record');
    if (filter === 'all') next.delete('frequency');
    else next.set('frequency', filter);
    return next;
  });

  const form = useForm<HabitForm>({ defaultValues: emptyHabit });
  const { handleSubmit, reset, formState: { isDirty } } = form;

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
    reset(emptyHabit);
    const trigger = formTrigger.current;
    formTrigger.current = null;
    if (trigger) requestAnimationFrame(() => (trigger.isConnected ? trigger : addHabitTrigger.current)?.focus());
  };
  const saveMutation = useMutation({
    mutationFn: (data: HabitForm) => {
      const payload = { ...data, scheduled_on: data.scheduled_on || null };
      return editing ? api.put(`/habits/${editing.id}`, payload) : api.post('/habits', { ...payload, recurring: true });
    },
    onSuccess: (_, saved) => {
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      closeForm();
      if (viewMode !== 'list' && viewMode !== 'calendar' && saved.recurring && isLongPeriod(saved.frequency))
        setViewMode(saved.frequency);
    },
  });
  useDraftNavigationWarning(inPlanner && showForm && isDirty && !saveMutation.isPending
    ? 'Discard unsaved habit changes?' : null, closeForm);
  useEffect(() => {
    if (!inPlanner && hash === '#add-habit') setShowForm(true);
  }, [hash, key, inPlanner]);
  useEffect(() => {
    if (!inPlanner && hash === '#add-habit' && showForm) habitForm.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
  }, [hash, key, inPlanner, showForm]);
  const openForm = (habit: Habit | null, trigger: HTMLButtonElement | null = null,
    group: HabitFrequency = 'daily', focusField = 'name') => {
    formTrigger.current = trigger;
    saveMutation.reset();
    setEditing(habit);
    reset(habit ? { name: habit.name, category: habit.category ?? '', frequency: habit.frequency ?? 'daily',
      identity_link: habit.identity_link ?? '', recurring: habit.recurring !== false, scheduled_on: habit.scheduled_on ?? '' }
      : { ...emptyHabit, frequency: group });
    setShowForm(true);
    requestAnimationFrame(() => {
      habitForm.current?.scrollIntoView({ block: 'start' });
      habitForm.current?.querySelector<HTMLInputElement>(`input[name="${focusField}"]`)?.focus({ preventScroll: true });
    });
  };

  const deleteMutation = useMutation({
    mutationFn: (habit: Habit) => api.delete(`/habits/${habit.id}`),
    onSuccess: (_, habit) => {
      if (editing?.id === habit.id) closeForm();
      return queryClient.invalidateQueries({ queryKey: ['habits'] });
    },
  });

  const logMutation = useMutation({
    mutationFn: ({ habitId, status, completedOn }: { habitId: string; status: string; completedOn?: string }) =>
      api.post(`/habits/${habitId}/logs`, { status, completed_on: completedOn }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['habits'] }),
  });
  const today = useLocalCalendarDate();
  const localToday = parseISO(today);
  const weekStart = startOfWeek(localToday, weekOptions);
  const weekEnd = endOfWeek(localToday, weekOptions);
  const activePeriod = isLongPeriod(viewMode) ? viewMode : null;
  const addFrequency = activePeriod ?? (viewMode === 'weekly' ? 'weekly' : null);
  const upcoming = (frequency: HabitFrequency, end: Date) => (habits ?? []).flatMap(habit => {
    if (habit.recurring === false || habit.frequency !== frequency) return [];
    const occurrence = habitOccurrence(habit, end);
    return occurrence && occurrence.dueOn > today ? [{ habit, dueOn: occurrence.dueOn }] : [];
  }).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.habit.name.localeCompare(b.habit.name));
  const periodStatus = (habit: Habit) => {
    const state = habitCheckIn(habit, habit.calendarDataWithStatus ?? [], today);
    return state && { group: habitGroup(habit), ...state };
  };
  const scheduled = (habits ?? []).flatMap(habit => {
    const state = periodStatus(habit);
    return state ? [{ habit, ...state }] : [];
  });
  const scheduledToday = scheduled.filter(item => !isLongPeriod(item.group.id));
  const sections = habitGroups.map(group => {
    const items = scheduledToday.filter(item => item.group.id === group.id)
      .sort((a, b) => Number(a.done || a.skipped) - Number(b.done || b.skipped) || a.habit.name.localeCompare(b.habit.name));
    const skipped = items.filter(item => item.skipped).length;
    return { ...group, items, skipped, scheduled: items.length - skipped, done: items.filter(item => item.done).length };
  }).filter(group => group.items.length > 0);
  const periodCheckIns = activePeriod ? scheduled.filter(item => item.group.id === activePeriod)
    .sort((a, b) => Number(a.done || a.skipped) - Number(b.done || b.skipped) || a.habit.name.localeCompare(b.habit.name)) : [];
  const futureCheckIns = activePeriod ? upcoming(activePeriod, periodEnds[activePeriod](localToday))
    : viewMode === 'weekly' ? upcoming('weekly', weekEnd) : [];
  const periodGroup = frequencyGroups.find(group => group.id === activePeriod);
  const remaining = sections.reduce((sum, group) => sum + group.scheduled - group.done, 0);
  const statusText = ({ group, dueOn, log, done, skipped }: NonNullable<ReturnType<typeof periodStatus>>) => {
    if (done && log) return group.period === 'today' ? 'Done today' : `Done ${group.period} · ${shortDate(log.date)}`;
    if (skipped) return `Skipped ${group.period}`;
    const status = HABIT_STATUS_OPTIONS.find(option => option.value === log?.status)?.label;
    return dueOn < today ? `Overdue · ${shortDate(dueOn)}${status ? ` · ${status}` : ''}`
      : status ? `${status} today` : 'Not done today';
  };
  const calendarSearch = (id: string) => {
    const next = new URLSearchParams(params);
    if (viewMode !== 'list' && viewMode !== 'calendar') {
      next.delete('year');
      next.delete('previous');
    }
    next.set('view', 'calendar');
    next.set('record', id);
    return next.toString();
  };
  const renderCheckInCard = (habit: Habit, status: string, state?: NonNullable<ReturnType<typeof periodStatus>>) => (
    <li key={habit.id} className={`daily-row${state?.done ? ' is-done' : state?.skipped ? ' is-skipped' : ''}`}>
      <div>
        <strong><Link to={{ search: calendarSearch(habit.id) }}>{habit.name}</Link></strong>
        <small>{state?.done && <span aria-hidden="true">✓ </span>}{status}</small>
      </div>
      <div className="habit-check-in-actions">
        {state && !state.done && <button type="button" className="btn-primary"
          aria-label={`Mark ${habit.name} done`} disabled={logMutation.isPending}
          onClick={() => logMutation.mutate({ habitId: habit.id, status: 'completed', completedOn: today })}>
          {logMutation.isPending && logMutation.variables.habitId === habit.id ? 'Saving...' : 'Mark done'}
        </button>}
        <HabitActions name={habit.name} onEdit={trigger => openForm(habit, trigger)}
          onDelete={() => deleteMutation.mutate(habit)} isDeleting={deleteMutation.isPending} />
        {state && <HabitQuickCheckIn name={habit.name} date={state.log?.date ?? today} status={state.log?.status}
          disabled={logMutation.isPending}
          onSave={status => logMutation.mutate({ habitId: habit.id, status, completedOn: state.log?.date ?? today })} />}
      </div>
    </li>
  );

  const renderHabitCard = (habit: Habit, status = periodStatus(habit)) => {
    const description = status ? statusText(status) : null;
    return <HabitCard
      key={habit.id}
      habit={habit}
      year={year}
      today={today}
      selected={resultId === habit.id}
      inPlanner={inPlanner}
      checkIn={status}
      currentStatus={description}
      calendarSearch={calendarSearch(habit.id)}
      onLog={(status, date = today, replaceStatus) => {
        if (plannerActions) {
          if (status !== 'partial') plannerHeading.current?.focus({ preventScroll: true });
          plannerActions.changeHabit(habit, date, status, replaceStatus);
        } else logMutation.mutate({ habitId: habit.id, status, completedOn: date });
      }}
      onEdit={trigger => openForm(habit, trigger)}
      onMove={inPlanner && habit.recurring === false && !habit.calendarDataWithStatus?.length
        ? trigger => openForm(habit, trigger, 'daily', 'scheduled_on') : undefined}
      onDelete={() => deleteMutation.mutate(habit)}
      isDeleting={deleteMutation.isPending}
      isLogging={plannerActions?.busy ?? logMutation.isPending}
    />;
  };
  const plannerHabits = inPlanner ? (visibleHabits ?? []).map(habit => ({ habit, status: periodStatus(habit) })) : [];
  const due = plannerHabits.filter(({ status }) => status?.dueOn === today && !status.done && !status.skipped);
  const earlier = plannerHabits.filter(({ status }) => status && status.dueOn < today && !status.done && !status.skipped);
  const checkedIn = plannerHabits.filter(({ status }) => status?.done || status?.skipped);
  const notDue = plannerHabits.filter(({ status }) => !status);
  const nextCheckIn = (habit: Habit) => {
    const dueOn = habitOccurrence(habit, habit.scheduled_on && habit.scheduled_on > today
      ? parseISO(habit.scheduled_on) : localToday)?.dueOn;
    return dueOn && dueOn > today ? dueOn : undefined;
  };
  const notDueGroups = [...notDue.reduce((groups, row) => {
    const date = nextCheckIn(row.habit) ?? '';
    groups.set(date, [...(groups.get(date) ?? []), row]);
    return groups;
  }, new Map<string, typeof plannerHabits>())].sort(([a], [b]) => !a ? 1 : !b ? -1 : a.localeCompare(b));
  const tomorrow = format(addDays(localToday, 1), 'yyyy-MM-dd');
  const nextLabel = (date: string) => format(parseISO(date),
    date.slice(0, 4) === today.slice(0, 4) || date < format(addDays(localToday, 180), 'yyyy-MM-dd') ? 'EEE, MMM d' : 'EEE, MMM d, yyyy');
  const firstNext = notDueGroups[0]?.[0];
  const checkedInLabel = checkedIn.some(({ status }) => status?.skipped) ? 'Checked in or skipped'
    : checkedIn.some(({ status }) => status?.log && status.log.date < today) ? 'Checked in this period' : 'Checked in today';
  const renderPlannerCards = (rows: typeof plannerHabits) => <div className="planner-habit-cards">
    {rows.map(({ habit, status }) => renderHabitCard(habit, status))}
  </div>;
  const plannerGroup = (id: string, name: string, rows: typeof plannerHabits, empty?: string) =>
    (rows.length > 0 || empty) && <section className="planner-habits-panel" aria-labelledby={`planner-habits-${id}`} data-habit-group={id}>
      <div className="planner-habits-group-heading">
        <h3 id={`planner-habits-${id}`}>{name}</h3><span className="planner-habits-count">{rows.length}</span>
      </div>
      {rows.length ? renderPlannerCards(rows) : <p>{empty}</p>}
    </section>;
  const notDueGroup = notDue.length > 0 && <section className="planner-habits-panel" aria-labelledby="planner-habits-not-due"
    data-habit-group="not-due">
    <div className="planner-habits-group-heading">
      <h3 id="planner-habits-not-due">Not due today</h3><span className="planner-habits-count">{notDue.length}</span>
    </div>
    {notDueGroups.map(([date, rows]) => <div key={date || 'none'} className="planner-habits-date">
      <h4>{date ? <time dateTime={date}>
        {date === tomorrow ? `Tomorrow · ${nextLabel(date)}` : nextLabel(date)}</time> : 'No upcoming check-in'}</h4>
      {renderPlannerCards(rows)}
    </div>)}
  </section>;

  return (
    <div className={inPlanner ? 'habits planner-habits' : 'habits'} data-activity-layout={activityLayout.layout}>
      <div className={inPlanner ? 'planner-habits-panel planner-habits-intro' : undefined}>
      <div className="page-header history-heading">
        {inPlanner ? <h2 ref={plannerHeading} tabIndex={-1} id="planner-habits-heading">{viewMode === 'calendar' ? 'Habit check-ins' : 'Habits'}</h2> : <h1>Habits</h1>}
        {inPlanner && <time dateTime={today}>{format(localToday, 'EEEE, MMM d')}</time>}
        {!inPlanner && (viewMode === 'list' || viewMode === 'calendar') && <HistoryYearPicker />}
      </div>
      <PlannerReturnLink />
      {!inPlanner && <nav className="daily-views" aria-label="Habit views">
        {habitViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          onClick={() => setViewMode(view.id)}>{view.label}</button>)}
      </nav>}
      <div className="daily-actions" hidden={viewMode === 'today' && showForm}>
        {inPlanner && viewMode === 'list' && <label className="habit-frequency-filter"><span>Frequency</span> <select value={frequencyFilter}
            onChange={event => selectFrequency(event.currentTarget.value)}>
            <option value="all">All habits</option>
            {frequencyGroups.slice(0, 3).map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
            <optgroup label="Other">
              {[...frequencyGroups.slice(3), oneTimeGroup].map(group =>
                <option key={group.id} value={group.id}>{group.label}</option>)}
            </optgroup>
          </select></label>}
        {inPlanner && (viewMode === 'list' || viewMode === 'calendar') && <HistoryYearPicker />}
        {inPlanner && viewMode === 'list' && visibleHabits && visibleHabits.length > 0 &&
          <HabitExport key={`${activeFilter}:${frequencyFilter}`} habits={visibleHabits} today={today} inPlanner={inPlanner} />}
        {!inPlanner && (viewMode === 'today' ? <DetailPanel title="Choose a habit schedule" trigger="Add habit" triggerClassName="btn-primary"
          triggerRef={addHabitTrigger}>
          {close => <div className="habit-schedule-options">
            {frequencyGroups.map(group => <button key={group.id} type="button" className="btn-secondary"
              onClick={() => { close(); openForm(null, addHabitTrigger.current, group.id); }}>
              {group.id === 'weekdays' ? 'Every weekday (Mon–Fri)' : group.label}
            </button>)}
            <Link to={`${plannerPaths.calendar}?date=${calendarDate ?? today}#add-task`} className="btn-secondary" onClick={close}>
              Add a one-time task
            </Link>
          </div>}
        </DetailPanel> : <button type="button" ref={addHabitTrigger}
          onClick={event => showForm ? closeForm() : openForm(null, event.currentTarget, addFrequency ?? 'daily')}
          className="btn-primary">
          {showForm ? 'Cancel' : addFrequency ? `Add ${addFrequency} habit` : 'New Habit'}
        </button>)}
        {viewMode === 'list' && <DetailPanel title="Filter habits" trigger={filterIdentity ? 'Filter · Active' : 'Filter'}
          triggerClassName="btn-secondary habit-filter-toggle">
          {close => <form className="habit-filter-form" onSubmit={event => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get('identity');
            if (typeof value === 'string') setFilterIdentity(value.trim());
            close();
          }}>
            <label>Filter by Identity Link <input type="text" name="identity" defaultValue={filterIdentity} /></label>
            <div className="daily-actions">
              <button type="submit" className="btn-primary">Apply filter</button>
              {filterIdentity && <button type="button" className="btn-secondary" onClick={() => {
                setFilterIdentity('');
                close();
              }}>Clear filter</button>}
            </div>
          </form>}
        </DetailPanel>}
        {!inPlanner && viewMode === 'list' && visibleHabits && visibleHabits.length > 0 &&
          <HabitExport key={`${activeFilter}:${frequencyFilter}`} habits={visibleHabits} today={today} inPlanner={inPlanner} />}
      </div>
      {viewMode !== 'calendar' && <PlannerLayoutOptions label={inPlanner ? 'Habits layout' : 'Standalone habits layout'} {...activityLayout} />}
      {inPlanner && viewMode === 'list' && plannerHabits.length > 0 && <p className="planner-habits-chips">
        <span data-tone="due">{due.length} due today</span>
        {earlier.length > 0 && <span data-tone="earlier">{earlier.length} earlier</span>}
        <span data-tone="done"><span aria-hidden="true">✓ </span>{checkedIn.length} checked in</span>
        <span>{notDue.length} not due</span>
        {firstNext && <span>Next: <time dateTime={firstNext}>{nextLabel(firstNext)}</time></span>}
      </p>}
      </div>
      {plannerActions && <DailyUndo actions={plannerActions} />}

      {showForm && (
        <form ref={habitForm} onSubmit={handleSubmit((data) => saveMutation.mutate(data))} className="habit-form"
          aria-labelledby="habit-form-title">
          <h2 id="habit-form-title">{editing ? `Edit ${editing.name}` : 'New habit'}</h2>
          <HabitFormFields form={form} today={today} existing={Boolean(editing)} />
          <div style={{ display: 'flex', gap: '1rem' }}>
            <button type="submit" className="btn-primary" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving…' : editing ? 'Save changes' : 'Create Habit'}
            </button>
            <button type="button" onClick={closeForm} className="btn-secondary">
              Cancel
            </button>
          </div>
        </form>
      )}

      {saveMutation.isError && <ErrorMessage message={apiError(saveMutation.error, editing ? 'Could not save the habit.' : 'Could not create the habit.')} />}
      {deleteMutation.isError && <ErrorMessage message={apiError(deleteMutation.error, 'Could not delete the habit.')} />}
      <p role="status" className="habit-status-message">{deleteMutation.isSuccess ? `Deleted ${deleteMutation.variables.name}.`
        : saveMutation.isSuccess ? 'Habit saved.' : ''}</p>

      {isLoading ? (
        <LoadingSpinner message="Loading habits..." size="large" />
      ) : error ? (
        <ErrorMessage
          message={error instanceof Error ? error.message : 'Failed to load habits'}
          onRetry={() => queryClient.invalidateQueries({ queryKey: ['habits'] })}
        />
      ) : viewMode === 'today' ? (
        <section className="daily-panel" aria-labelledby="habits-today-title">
          <h2 id="habits-today-title">Today’s habits</h2>
          {habits?.length ? <>
            <p>{remaining ? `${remaining} ${remaining === 1 ? 'habit' : 'habits'} still to check in`
              : scheduledToday.length ? 'All habits are done for now.' : 'No habits are due today.'}</p>
            {sections.length > 0 && <div className="habit-frequency-sections">
              {sections.map(group => <section key={group.id} className="habit-frequency-section"
                aria-labelledby={`habits-${group.id}-title`}>
                <div className="habit-frequency-heading">
                  <h3 id={`habits-${group.id}-title`}>{group.label}</h3>
                  <span>{group.done} of {group.scheduled} done {group.period}
                    {group.skipped > 0 && ` · ${group.skipped} skipped`}</span>
                </div>
                <ul className="dashboard-card-list dashboard-compact-grid" role="list">
                  {group.items.map(({ habit, ...state }) => renderCheckInCard(habit, statusText(state), state))}
                </ul>
              </section>)}
            </div>}
          </> : <p>No habits yet. Choose Add habit to get started.</p>}
        </section>
      ) : viewMode === 'weekly' ? (
        <section className="daily-panel" aria-labelledby="habits-weekly-title">
          <h2 id="habits-weekly-title">Upcoming weekly habits</h2>
          <p>{format(weekStart, 'MMM d')} – {format(weekEnd, 'MMM d, yyyy')}. Check-ins move to Today once they’re due.</p>
          {futureCheckIns.length ? <ul className="dashboard-card-list dashboard-compact-grid" role="list">
            {futureCheckIns.map(({ habit, dueOn }) => renderCheckInCard(habit, `Due ${format(parseISO(dueOn), 'EEEE, MMM d')}`))}
          </ul> : <p>No weekly habits are scheduled for the rest of this week.</p>}
        </section>
      ) : periodGroup ? (
        <section className="daily-panel" aria-labelledby="habits-period-title">
          <h2 id="habits-period-title">{periodGroup.label} habits</h2>
          {periodCheckIns.length > 0 && <>
            <p>{periodCheckIns.filter(item => item.done).length} of {periodCheckIns.filter(item => !item.skipped).length} due check-ins done {periodGroup.period}</p>
            <ul className="dashboard-card-list dashboard-compact-grid" role="list">
              {periodCheckIns.map(({ habit, ...state }) => renderCheckInCard(habit, statusText(state), state))}
            </ul>
          </>}
          {futureCheckIns.length > 0 && <>
            <h3>Upcoming {periodGroup.period}</h3>
            <ul className="dashboard-card-list dashboard-compact-grid" role="list">
              {futureCheckIns.map(({ habit, dueOn }) => renderCheckInCard(habit, `Due ${format(parseISO(dueOn), 'EEEE, MMM d')}`))}
            </ul>
          </>}
          {!periodCheckIns.length && !futureCheckIns.length && <p>No {periodGroup.label.toLowerCase()} habits are scheduled {periodGroup.period}.</p>}
        </section>
      ) : viewMode === 'list' && (
        <div className={inPlanner ? 'planner-habits-groups' : 'habits-list dashboard-compact-grid'}>
          {resultId && visibleHabits && !visibleHabits.some(habit => habit.id === resultId) &&
            <p className="habit-list-message" role="status">The habit isn’t available in this list.</p>}
          {visibleHabits && visibleHabits.length > 0 ? (
            inPlanner ? <>
              {plannerGroup('due', 'Due today', due, 'Nothing due today in this view. 🎉')}
              {plannerGroup('earlier', 'Earlier check-ins', earlier)}
              {checkedIn.length > 0 && <details className="planner-habits-panel" data-habit-group="checked-in"
                open={checkedIn.some(({ habit }) => habit.id === resultId) || undefined}>
                <summary>{checkedInLabel} ({checkedIn.length})</summary>
                {renderPlannerCards(checkedIn)}
              </details>}
              {notDueGroup}
            </> : visibleHabits.map(habit => renderHabitCard(habit))
          ) : (
            <EmptyState
              icon="✅"
              title={frequencyFilter === 'all' ? 'No habits yet' : 'No habits at this frequency'}
              message={frequencyFilter !== 'all' ? 'Choose another frequency or show all habits.' : filterIdentity
                ? "No habits match your filter. Try adjusting your search criteria."
                : "Start building good habits by creating your first one."}
              actionLabel={frequencyFilter !== 'all' ? 'Show all habits' : filterIdentity || inPlanner ? undefined : "Create Habit"}
              onAction={frequencyFilter !== 'all' ? () => selectFrequency('all') : filterIdentity || inPlanner ? undefined : () => setShowForm(true)}
            />
          )}
        </div>
      )}

      {logMutation.isError && <ErrorMessage message="Could not log the habit. Try again." />}
      <div role="status">{logMutation.isSuccess && 'Habit check-in saved.'}</div>
      {viewMode === 'calendar' && !isLoading && !error && (
        <HabitsCalendarView
          key={`${year}:${calendarDate ?? ''}`}
          year={year}
          initialDate={calendarDate}
          habits={habits || []}
          selectedHabit={resultId}
          onSelectHabit={id => setParams(previous => {
            const next = new URLSearchParams(previous);
            if (id) next.set('record', id);
            else next.delete('record');
            return next;
          }, { replace: true })}
          onLogHabit={(habitId: string, status: string, completedOn?: string) => logMutation.mutate({ habitId, status, completedOn })}
          habitSearch={calendarSearch}
        />
      )}
    </div>
  );
};

// Calendar View Component
const HabitsCalendarView = ({ year, initialDate, habits, selectedHabit, onSelectHabit, onLogHabit, habitSearch }: {
  year: number | null;
  habitSearch: (id: string) => string;
  initialDate?: string;
  habits: Habit[];
  selectedHabit: string | null;
  onSelectHabit: (id: string | null) => void;
  onLogHabit: (id: string, status: string, completedOn?: string) => void;
}) => {
  const [checkIn, setCheckIn] = useState<{ habit: Habit; dueOn: string; logDate: string } | null>(null);
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.matchMedia('(width < 900px)').matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = checkIn !== null;
  useEffect(() => {
    const query = window.matchMedia('(width < 900px)');
    const update = () => setCompact(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const element = dialog.current;
    if (!selected || !element) return;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [selected]);
  const [currentMonth, setCurrentMonth] = useState(() => {
    if (initialDate) return parseISO(initialDate);
    const now = new Date();
    return year === null || year === now.getFullYear() ? now : new Date(year, 0, 1);
  });

  if (habits.length === 0) {
    return <p className="empty-state">No habits yet. Create one to see the calendar view.</p>;
  }

  const monthStart = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1);
  const monthEnd = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0);
  const startDate = new Date(monthStart);
  startDate.setDate(startDate.getDate() - startDate.getDay()); // Start from Sunday

  const days = [];
  const currentDate = new Date(startDate);

  while (currentDate <= monthEnd || currentDate.getDay() !== 0) {
    days.push(new Date(currentDate));
    currentDate.setDate(currentDate.getDate() + 1);
    if (days.length >= 42) break; // 6 weeks max
  }

  const isCurrentMonth = (date: Date) => {
    return date.getMonth() === currentMonth.getMonth() && date.getFullYear() === currentMonth.getFullYear();
  };

  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const activeHabit = habits.find(habit => habit.id === selectedHabit) ?? (compact ? habits[0] : null);
  const displayHabits = activeHabit ? [activeHabit] : habits;
  const monthPrefix = format(currentMonth, 'yyyy-MM-');
  const savedCheckIns = displayHabits.flatMap(habit =>
    (habit.calendarDataWithStatus ?? []).filter(log => log.date.startsWith(monthPrefix)).map(log => ({ habit, log }))
  ).sort((a, b) => b.log.date.localeCompare(a.log.date) || a.habit.name.localeCompare(b.habit.name));
  const today = format(new Date(), 'yyyy-MM-dd');
  const entryLabel = (habit: Habit, date: Date, status: HabitStatus | null) =>
    `${habit.name}, ${format(date, 'MMMM d, yyyy')}: ${HABIT_STATUS_OPTIONS.find(option => option.value === status)?.label ?? 'Not logged'}`;
  const openLog = (event: MouseEvent<HTMLButtonElement>, habit: Habit, dueOn: string, log?: HabitLog) => {
    event.currentTarget.focus({ preventScroll: true });
    setCheckIn({ habit, dueOn, logDate: log?.date ?? dueOn });
  };
  const scheduled = (habit: Habit, date: Date) => {
    const dateKey = format(date, 'yyyy-MM-dd');
    const occurrence = habitOccurrence(habit, date);
    if (occurrence?.dueOn !== dateKey) return null;
    const log = habitOccurrenceLog(habit.calendarDataWithStatus ?? [], occurrence);
    return { dateKey, log, status: log?.status ?? null };
  };
  const markOf = (status: HabitStatus | null, dateKey: string) =>
    status ? statusMarks[status] : dateKey > today ? statusMarks.future : statusMarks.open;
  const monthDays = days.filter(isCurrentMonth);
  const tally = (habit: Habit) => {
    const counts = { completed: 0, not_completed: 0, partial: 0, not_today: 0, open: 0, due: 0 };
    for (const date of monthDays) {
      const entry = scheduled(habit, date);
      if (!entry || entry.dateKey > today) continue;
      counts.due++;
      counts[entry.status ?? 'open']++;
    }
    return counts;
  };
  const totals = displayHabits.map(tally).reduce((sum, counts) => {
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += counts[key];
    return sum;
  });
  const countedDays = monthDays.filter(date => format(date, 'yyyy-MM-dd') <= today);
  const lastCounted = countedDays[countedDays.length - 1];
  const showThisMonth = !today.startsWith(monthPrefix) && (year === null || today.startsWith(`${year}-`));
  const halves = [monthDays.slice(0, 16), monthDays.slice(16)];

  const prevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  return (
    <div className="habits-calendar">
      <div className="habit-calendar-toolbar">
        <div className="habit-calendar-bar">
          <button onClick={prevMonth} disabled={year !== null && currentMonth.getMonth() === 0} className="btn-secondary habit-calendar-arrow" aria-label="Previous month">‹</button>
          <h2 aria-live="polite">{format(currentMonth, 'MMMM yyyy')}</h2>
          <button onClick={nextMonth} disabled={year !== null && currentMonth.getMonth() === 11} className="btn-secondary habit-calendar-arrow" aria-label="Next month">›</button>
          {showThisMonth && <button type="button" className="btn-secondary habit-calendar-this-month"
            onClick={() => setCurrentMonth(parseISO(today))}>This month</button>}
          <div className="habit-calendar-picker">
            <label htmlFor="calendar-habit">Habit</label>
            <select id="calendar-habit" value={activeHabit?.id ?? ''} onChange={(e) => onSelectHabit(e.target.value || null)}>
              {!compact && <option value="">All habits</option>}
              {habits.map(habit => (
                <option key={habit.id} value={habit.id}>{habit.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="habit-calendar-help">
          <ul className="habit-calendar-legend" role="list" aria-label="Calendar status legend">
            {legendMarks.map(mark => <li key={mark.label}><span aria-hidden="true" className={`habit-mark habit-mark-${mark.tone}`}>{mark.symbol}</span>{mark.label}</li>)}
          </ul>
          <ShortHelp term="calendar statuses">{`${activeHabit ? 'Each date shows Yes, No, Part or Skip once checked in; — means not logged yet.' : '✓ done, ✕ missed, ◐ partial, S skipped; an empty square is not logged yet.'} Select a scheduled date to check in. Dashed dates and dots have no scheduled check-in. Saved check-ins below the grid show the original dates.`}</ShortHelp>
        </div>
      </div>

      <div className="habit-calendar-panel">
        {totals.due > 0 && <p className="habit-calendar-stats">
          {!activeHabit && <span>{habits.length} {habits.length === 1 ? 'habit' : 'habits'} · {format(monthStart, 'MMM d')}–{format(lastCounted ?? monthEnd, 'd')}</span>}
          <span className="habit-mark-yes">{totals.completed} done</span>
          <span className="habit-mark-part">{totals.partial} partial</span>
          <span className="habit-mark-no">{totals.not_completed} missed</span>
          <span className="habit-mark-skip">{totals.not_today} skipped</span>
          <span>{totals.open} not logged</span>
        </p>}
        <div className={activeHabit ? (compact ? 'habit-calendar-compact' : 'habit-calendar-month') : 'habit-calendar-matrix'}
          role="region" aria-label="Habit calendar dates" tabIndex={activeHabit ? undefined : 0}>
          {activeHabit ? <div className="calendar-grid">
            {dayNames.map(day => <div key={day} className="habit-calendar-weekday">{day}</div>)}
            {days.map(date => {
              const dateKey = format(date, 'yyyy-MM-dd');
              if (!isCurrentMonth(date)) return <div key={dateKey} aria-hidden="true" />;
              const entry = scheduled(activeHabit, date);
              const current = dateKey === today ? 'date' : undefined;
              if (!entry) return <div key={dateKey} className="habit-calendar-day habit-calendar-unscheduled" aria-current={current}>
                <span>{date.getDate()}</span></div>;
              const colors = habitStatusDisplay(entry.status);
              const pending = !entry.status && dateKey > today;
              return <button key={dateKey} type="button" className={`habit-calendar-day${pending ? ' is-future' : ''}`}
                aria-current={current} aria-haspopup="dialog"
                aria-label={entryLabel(activeHabit, date, entry.status)}
                onClick={event => openLog(event, activeHabit, dateKey, entry.log)}>
                <span>{date.getDate()}</span>
                {!pending && <strong aria-hidden="true" className={entry.status ? undefined : 'is-open'}
                  style={entry.status ? { color: colors.color, background: colors.bg } : undefined}>{colors.code}</strong>}
              </button>;
            })}
          </div> : halves.filter(half => half.length).map(half => <table key={half[0].getDate()} className="habit-matrix">
            <caption className="habit-visually-hidden">{format(half[0], 'MMM d')}–{format(half[half.length - 1], 'd')}</caption>
            <thead><tr>
              <th scope="col" className="habit-matrix-name"><span className="habit-visually-hidden">Habit</span></th>
              {half.map(date => {
                const dateKey = format(date, 'yyyy-MM-dd');
                return <th key={dateKey} scope="col" aria-current={dateKey === today ? 'date' : undefined}
                  className={date.getDay() % 6 === 0 ? 'is-weekend' : undefined}>
                  <abbr title={format(date, 'EEEE')}>{format(date, 'EEEEE')}</abbr><b>{date.getDate()}</b>
                </th>;
              })}
            </tr></thead>
            <tbody>{habits.map(habit => {
              const counts = tally(habit);
              return <tr key={habit.id}>
                <th scope="row" className="habit-matrix-name">
                  <Link to={{ search: habitSearch(habit.id) }}>{habit.name}</Link>
                  <small>{[frequencyGroups.find(group => group.id === habit.frequency)?.label ?? 'One-time',
                    counts.due > 0 && `${Math.round(counts.completed / counts.due * 100)}% done`].filter(Boolean).join(' · ')}</small>
                </th>
                {half.map(date => {
                  const dateKey = format(date, 'yyyy-MM-dd');
                  const entry = scheduled(habit, date);
                  const todayClass = dateKey === today ? 'is-today' : undefined;
                  if (!entry) return <td key={dateKey} className={todayClass}><span className="habit-matrix-off" aria-hidden="true" /></td>;
                  const mark = markOf(entry.status, dateKey);
                  const label = entryLabel(habit, date, entry.status);
                  return <td key={dateKey} className={todayClass}>
                    <button type="button" className={`habit-calendar-entry habit-mark habit-mark-${mark.tone}`}
                      aria-label={label} aria-haspopup="dialog" title={label}
                      onClick={event => openLog(event, habit, dateKey, entry.log)}>
                      <span aria-hidden="true">{mark.symbol}</span>
                    </button>
                  </td>;
                })}
              </tr>;
            })}</tbody>
          </table>)}
        </div>
        <p className="habit-calendar-hint">{activeHabit ? 'Select a date to check in.' : 'Select a square to check in, or a habit to see its month.'}</p>
      </div>

      {savedCheckIns.length > 0 && <details className="habit-saved-check-ins">
        <summary>Saved check-ins ({savedCheckIns.length})</summary>
        <ul className="dashboard-card-list dashboard-compact-grid" role="list">
          {savedCheckIns.map(({ habit, log }) => <li key={`${habit.id}:${log.date}`}>
            <strong>{habit.name}</strong>
            <p><time dateTime={log.date}>{format(parseISO(log.date), 'MMM d, yyyy')}</time>
              {' · '}{HABIT_STATUS_OPTIONS.find(option => option.value === log.status)?.label}</p>
          </li>)}
        </ul>
      </details>}

      {/* Status Selection Modal */}
      {checkIn && (
        <dialog ref={dialog} className={`status-modal${compact ? ' status-modal-sheet' : ''}`} aria-labelledby="habit-status-title"
          onClose={() => setCheckIn(null)}>
            <div className="status-modal-header">
              <h3 id="habit-status-title">Log Habit Status</h3>
              <button type="button" onClick={() => dialog.current?.close()} className="btn-secondary">Close</button>
            </div>
            <p>{checkIn.habit.name} · {format(parseISO(checkIn.dueOn), 'MMM d, yyyy')}</p>
            <div className="status-options">
              {HABIT_STATUS_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  onClick={() => {
                    onLogHabit(checkIn.habit.id, option.value, checkIn.logDate);
                    dialog.current?.close();
                  }}
                  className={`status-btn status-${option.value}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
        </dialog>
      )}

    </div>
  );
};

const statusMarks = {
  completed: { tone: 'yes', symbol: '✓', label: 'Done' },
  not_completed: { tone: 'no', symbol: '✕', label: 'Missed' },
  partial: { tone: 'part', symbol: '◐', label: 'Partial' },
  not_today: { tone: 'skip', symbol: 'S', label: 'Skipped' },
  open: { tone: 'open', symbol: '', label: 'Not logged' },
  future: { tone: 'future', symbol: '', label: 'Upcoming' },
} as const;
const legendMarks = [statusMarks.completed, statusMarks.not_completed, statusMarks.partial, statusMarks.not_today, statusMarks.open,
  { tone: 'off', symbol: '', label: 'Not scheduled' }];

// Habit Card Component with Status Selection
const focusHabit = (element: HTMLElement | null) => element?.focus();
const habitStatusDisplay = (status: HabitStatus | null) => {
  switch (status) {
    case 'completed':
      return { bg: 'var(--positive-bg)', color: 'var(--positive)', code: 'Yes', meaning: 'completed' };
    case 'not_completed':
      return { bg: 'var(--negative-bg)', color: 'var(--negative)', code: 'No', meaning: 'not completed' };
    case 'partial':
      return { bg: 'var(--caution-bg)', color: 'var(--caution)', code: 'Part', meaning: 'partially complete' };
    case 'not_today':
      return { bg: 'var(--muted-bg)', color: 'var(--text)', code: 'Skip', meaning: 'skipped' };
    default:
      return { bg: 'var(--muted-bg)', color: 'var(--text-light)', code: '—', meaning: 'not logged' };
  }
};

function HabitExport({ habits, today, inPlanner }: { habits: Habit[]; today: string; inPlanner: boolean }) {
  const buttons = <ExportButtons onCsv={() => exportHabitsToCSV(habits, today)}
    onPdf={() => exportHabitsToPDF(habits, today)} />;
  return inPlanner ? <DetailPanel title="Export habits" trigger={<span aria-hidden="true">⋯</span>}
    triggerLabel="Export habits" triggerClassName="btn-secondary habit-actions-toggle">
    {() => <div className="daily-actions">{buttons}</div>}
  </DetailPanel> : buttons;
}

function HabitActions({ name, onEdit, onMove, onDelete, isDeleting, checkInActions, conversionId }: {
  name: string; onEdit: (trigger: HTMLButtonElement | null) => void; onDelete: () => void; isDeleting: boolean;
  onMove?: (trigger: HTMLButtonElement | null) => void;
  checkInActions?: (close: () => void) => ReactNode;
  conversionId?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return <CardActions name={name} triggerClassName="habit-actions-toggle" triggerRef={trigger}>
    {close => <div className="daily-actions">
      {checkInActions?.(close)}
      <button type="button" onClick={() => { close(); onEdit(trigger.current); }} className="btn-secondary">Edit</button>
      {conversionId && <PlannerConversionButton kind="habit" id={conversionId} closeActions={close} />}
      {onMove && <button type="button" onClick={() => { close(); onMove(trigger.current); }}
        className="btn-secondary">Move scheduled date</button>}
      <ConfirmButton className="btn-secondary" confirmationTitle={`Delete "${name}"?`}
        consequence="This habit and its check-in history will be removed." confirmLabel="Delete habit"
        onConfirm={() => { close(); onDelete(); }} disabled={isDeleting}>Delete</ConfirmButton>
    </div>}
  </CardActions>;
}

const HabitCard = ({
  habit,
  onLog,
  onEdit,
  onMove,
  onDelete,
  isDeleting,
  isLogging,
  selected,
  year,
  today,
  inPlanner,
  checkIn,
  currentStatus,
  calendarSearch,
}: {
  habit: Habit;
  onLog: (status: HabitStatus, date?: string, replaceStatus?: boolean) => void;
  onEdit: (trigger: HTMLButtonElement | null) => void;
  onMove?: (trigger: HTMLButtonElement | null) => void;
  onDelete: () => void;
  isDeleting: boolean;
  isLogging: boolean;
  selected: boolean;
  year: number | null;
  today: string;
  inPlanner: boolean;
  checkIn: ReturnType<typeof habitCheckIn>;
  currentStatus: string | null;
  calendarSearch: string;
}) => {
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const yearStart = year === null ? null : `${year}-01-01`;
  const yearEnd = year === null ? null : `${year}-12-31`;
  const end = yearEnd && yearEnd < today ? yearEnd : today;
  const futureYear = yearStart !== null && yearStart > today;
  const logs = (habit.calendarDataWithStatus ?? []).filter(log => log.date <= end && (!yearStart || log.date >= yearStart));
  const byDate = new Map(logs.map(log => [log.date, log.status]));
  const week = Array.from({ length: 7 }, (_, index) => addDays(parseISO(end), index - 6));
  const streak = habit.recurring === false || futureYear ? null : habitStreak(habit, logs, end);

  const details = <>
    <span className="habit-frequency">{habitGroup(habit).label}</span>
    {habit.category && (
      <div className="habit-category">
        <span className="category-badge">{habit.category}</span>
      </div>
    )}
    {habit.identity_link && (
      <p className="habit-identity">{habit.identity_link}</p>
    )}
    {habit.scheduled_on && <p className="habit-identity">
      {habit.recurring === false ? 'Scheduled: ' : 'Repeats from: '}
      {format(parseISO(habit.scheduled_on), 'MMM d, yyyy')}
    </p>}
    {futureYear ? <p>No check-ins yet for {year}.</p> : <>
      <div className="habit-history-heading">
        <span>7 days through {shortDate(end)}</span>
        {streak !== null && <strong>Streak: {streak} {streak === 1 ? 'check-in' : 'check-ins'}</strong>}
      </div>
      <ul className="habit-history-strip" role="list" aria-label={`Seven-day check-ins for ${habit.name}`}>
        {week.map(day => {
          const date = format(day, 'yyyy-MM-dd');
          const status = byDate.get(date) ?? null;
          const outside = yearStart !== null && date < yearStart;
          const { bg, color, code, meaning } = habitStatusDisplay(status);
          const unscheduled = !status && habitOccurrence(habit, day)?.dueOn !== date;
          const label = outside ? 'outside selected year' : unscheduled ? 'not scheduled' : meaning;
          return <li key={date} aria-label={`${format(day, 'MMMM d, yyyy')}: ${label}`}>
            <time dateTime={date} aria-hidden="true">{format(day, 'd')}</time>
            <span aria-hidden="true" style={{ backgroundColor: bg, color }}>{outside || unscheduled ? '·' : code}</span>
          </li>;
        })}
      </ul>
    </>}
  </>;

  if (inPlanner) return <article className="habit-card planner-habit-card">
    <div className="habit-header" tabIndex={selected ? -1 : undefined} ref={selected ? focusHabit : undefined}>
      {checkIn && <label className="planner-check">
        <input type="checkbox" checked={checkIn.done} disabled={isLogging}
          aria-label={`${checkIn.done ? 'Reopen' : 'Complete'} ${habit.name}`}
          onChange={event => event.target.checked ? onLog('completed') : onLog('not_completed', checkIn.log?.date)} />
      </label>}
      <DetailPanel title={habit.name} trigger={habit.name} triggerClassName="planner-detail">
        {close => <>
          {details}
          <Link className="habit-list-link" to={plannerHabitHistoryLink(habit.id,
            year !== null && !today.startsWith(`${year}-`) ? `${year}-01-01` : today)} onClick={close}>Open habit history</Link>
        </>}
      </DetailPanel>
      <span className="planner-habit-meta">
        <span className="planner-habit-tag">{habitGroup(habit).label}</span>
        {streak !== null && streak > 0 && <span className="planner-habit-streak">
          <span aria-hidden="true">🔥 {streak}</span><span className="habit-visually-hidden">Streak: {streak}</span>
        </span>}
      </span>
      <HabitActions name={habit.name} onEdit={onEdit} onMove={onMove} onDelete={onDelete} isDeleting={isDeleting}
        conversionId={habit.id}
        checkInActions={checkIn && !checkIn.done ? close => <>
          <button type="button" className="btn-secondary" disabled={isLogging} onClick={() => { close(); onLog('partial'); }}>
            Log partial
          </button>
          <button type="button" className="btn-secondary" disabled={isLogging} onClick={() => {
            close();
            if (checkIn.skipped) onLog('not_completed', checkIn.log?.date);
            else onLog('not_today');
          }}>{checkIn.skipped ? 'Undo skip' : 'Skip check-in'}</button>
        </> : undefined} />
    </div>
    {currentStatus && <p className="habit-current-status">{currentStatus}</p>}
    {checkIn && <HabitQuickCheckIn name={habit.name} date={checkIn.log?.date ?? today} status={checkIn.log?.status}
      disabled={isLogging} onSave={status => onLog(status, checkIn.log?.date ?? today, true)} />}
  </article>;

  return (
    <div className="habit-card dashboard-compact-card">
      <div className="habit-header">
        <h3 tabIndex={selected ? -1 : undefined} ref={selected ? focusHabit : undefined}>{habit.name}</h3>
        <HabitActions name={habit.name} onEdit={onEdit} onDelete={onDelete} isDeleting={isDeleting} />
      </div>
      {details}
      <div className="habit-log-section">
        <div className="habit-current-status">
          <span>{currentStatus ?? 'No check-in due today.'}</span>
          <Link to={{ search: calendarSearch }} aria-label={`Calendar for ${habit.name}`}>Calendar</Link>
        </div>
        {currentStatus !== null && (showStatusMenu ? (
          <div className="status-menu">
            <div className="status-menu-header">
              <span>Log Status:</span>
              <button
                onClick={() => setShowStatusMenu(false)}
                className="close-status-menu"
              >
                ×
              </button>
            </div>
            <div className="status-options">
              {HABIT_STATUS_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  onClick={() => {
                    onLog(option.value);
                    setShowStatusMenu(false);
                  }}
                  className={`status-btn status-${option.value}`}
                  disabled={isLogging}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <button
            onClick={() => setShowStatusMenu(true)}
            className="btn-primary habit-log-button"
            disabled={isLogging}
          >
            Log Today
          </button>
        ))}
      </div>
    </div>
  );
};

export default Habits;
