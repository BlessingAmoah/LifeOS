import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import ConfirmButton from '../components/ConfirmButton';
import DetailPanel from '../components/DetailPanel';
import CardActions from '../components/CardActions';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { addDays, endOfMonth, endOfQuarter, endOfWeek, endOfYear, format, parseISO, startOfWeek } from 'date-fns';
import api from '../services/api';
import { PREDEFINED_HABITS, HABIT_CATEGORIES, HABIT_STATUS_OPTIONS } from '../data/predefinedHabits';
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
import { useHabits, type Habit } from '../hooks/useHabits';
import { useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { habitCheckIn, habitOccurrence, habitOccurrenceLog, habitStreak, type HabitFrequency, type HabitLog, type HabitSchedule } from '../utils/habitSchedule';
import { isPlannerCalendarDate, plannerHabitHistoryLink } from '../utils/planner';
import './Habits.css';
import './DailyCheckIn.css';

interface HabitForm {
  name: string;
  category: string;
  frequency: HabitFrequency;
  identity_link: string;
  recurring: boolean;
  scheduled_on: string;
}

type HabitStatus = HabitLog['status'];
type HabitFrequencyFilter = HabitFrequency | 'once' | 'all';
const frequencyGroups = [
  { id: 'daily', label: 'Daily', period: 'today', defaultDate: 'Every day' },
  { id: 'weekdays', label: 'Weekdays', period: 'today', defaultDate: 'Monday to Friday' },
  { id: 'weekly', label: 'Weekly', period: 'this week', defaultDate: 'Monday' },
  { id: 'monthly', label: 'Monthly', period: 'this month', defaultDate: 'The 1st of each month' },
  { id: 'quarterly', label: 'Quarterly', period: 'this quarter', defaultDate: 'January 1, April 1, July 1, and October 1' },
  { id: 'yearly', label: 'Yearly', period: 'this year', defaultDate: 'January 1' },
] as const;
const oneTimeGroup = { id: 'once', label: 'One-time', period: 'today' } as const;
const habitGroups = [...frequencyGroups, oneTimeGroup] as const;
const emptyHabit: HabitForm = { name: '', category: '', frequency: 'daily', identity_link: '', recurring: true, scheduled_on: '' };
const apiError = (error: unknown, fallback: string) => {
  const data = (error as { response?: { data?: { error?: string; errors?: { msg: string }[] } } })?.response?.data;
  return data?.error || data?.errors?.[0]?.msg || fallback;
};
const habitGroup = (habit: HabitSchedule) => habit.recurring === false ? oneTimeGroup
  : frequencyGroups.find(group => group.id === habit.frequency) ?? frequencyGroups[0];
const shortDate = (date: string) => format(parseISO(date), 'MMM d');
const weekOptions = { weekStartsOn: 1 } as const;
const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekdayIndex = (day: Date) => (day.getDay() + 6) % 7;

const habitViews = [
  { id: 'today', label: 'Today' }, { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' }, { id: 'quarterly', label: 'Quarterly' }, { id: 'yearly', label: 'Yearly' },
  { id: 'list', label: 'All habits' }, { id: 'calendar', label: 'Calendar' },
] as const;
const periodEnds = { monthly: endOfMonth, quarterly: endOfQuarter, yearly: endOfYear } as const;
const isLongPeriod = (frequency: string): frequency is keyof typeof periodEnds =>
  frequency === 'monthly' || frequency === 'quarterly' || frequency === 'yearly';

const Habits = ({ inPlanner = false }: { inPlanner?: boolean }) => {
  const [params, setParams] = useSearchParams();
  const { hash, key } = useLocation();
  const resultId = params.get('record');
  const year = useHistoryYear()?.year ?? null;
  const dateParam = params.get('date') ?? '';
  const calendarDate = isPlannerCalendarDate(dateParam) && (year === null || dateParam.startsWith(`${year}-`)) ? dateParam : undefined;
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const habitForm = useRef<HTMLFormElement>(null);
  const addHabitTrigger = useRef<HTMLButtonElement>(null);
  const formTrigger = useRef<HTMLElement | null>(null);
  const [urlView, setViewMode] = useUrlView(habitViews, inPlanner ? 'list' : 'today');
  const viewMode = inPlanner ? 'list' : urlView;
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

  const { register, handleSubmit, reset, setValue, watch, formState: { isDirty } } = useForm<HabitForm>({ defaultValues: emptyHabit });
  const recurring = watch('recurring');
  const frequency = watch('frequency');
  const scheduledOn = watch('scheduled_on');
  const weeklySchedule = recurring && frequency === 'weekly';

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
      return editing ? api.put(`/habits/${editing.id}`, payload) : api.post('/habits', payload);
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
    if (hash === '#add-habit') setShowForm(true);
  }, [hash, key]);
  useEffect(() => {
    if (hash === '#add-habit' && showForm) habitForm.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
  }, [hash, key, showForm]);
  const openForm = (habit: Habit | null, trigger: HTMLButtonElement | null = null,
    group: HabitFrequency | 'once' = 'daily', focusField = 'name') => {
    formTrigger.current = trigger;
    saveMutation.reset();
    setEditing(habit);
    reset(habit ? { name: habit.name, category: habit.category ?? '', frequency: habit.frequency ?? 'daily',
      identity_link: habit.identity_link ?? '', recurring: habit.recurring !== false, scheduled_on: habit.scheduled_on ?? '' }
      : { ...emptyHabit, frequency: group === 'once' ? 'daily' : group, recurring: group !== 'once' });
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
  const addFrequency = frequencyFilter !== 'all' && viewMode === 'list'
    ? frequencyFilter : activePeriod ?? (viewMode === 'weekly' ? 'weekly' : null);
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
      </div>
    </li>
  );

  return (
    <div className="habits">
      <div className="page-header history-heading">
        {inPlanner ? <h2>Habits</h2> : <h1>Habits</h1>}
        {(viewMode === 'list' || viewMode === 'calendar') && <HistoryYearPicker />}
      </div>
      {!inPlanner && <nav className="daily-views" aria-label="Habit views">
        {habitViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          onClick={() => setViewMode(view.id)}>{view.label}</button>)}
      </nav>}
      <div className="daily-actions" hidden={viewMode === 'today' && showForm}>
        {inPlanner && <label className="habit-frequency-filter">Frequency <select value={frequencyFilter}
            onChange={event => selectFrequency(event.currentTarget.value)}>
            <option value="all">All habits</option>
            {frequencyGroups.slice(0, 3).map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
            <optgroup label="Other">
              {[...frequencyGroups.slice(3), oneTimeGroup].map(group =>
                <option key={group.id} value={group.id}>{group.label}</option>)}
            </optgroup>
          </select></label>}
        {viewMode === 'today' ? <DetailPanel title="Choose a habit schedule" trigger="Add habit" triggerClassName="btn-primary"
          triggerRef={addHabitTrigger}>
          {close => <div className="habit-schedule-options">
            {habitGroups.map(group => <button key={group.id} type="button" className="btn-secondary"
              onClick={() => { close(); openForm(null, addHabitTrigger.current, group.id); }}>
              {group.id === 'weekdays' ? 'Every weekday (Mon–Fri)' : group.label}
            </button>)}
          </div>}
        </DetailPanel> : <button type="button" ref={addHabitTrigger}
          onClick={event => showForm ? closeForm() : openForm(null, event.currentTarget, addFrequency ?? 'daily')}
          className="btn-primary">
          {showForm ? 'Cancel' : addFrequency ? `Add ${addFrequency === 'once' ? 'one-time' : addFrequency} habit` : 'New Habit'}
        </button>}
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
        {viewMode === 'list' && visibleHabits && visibleHabits.length > 0 &&
          <HabitExport key={`${activeFilter}:${frequencyFilter}`} habits={visibleHabits} today={today} inPlanner={inPlanner} />}
      </div>

      {showForm && (
        <form ref={habitForm} onSubmit={handleSubmit((data) => saveMutation.mutate(data))} className="habit-form"
          aria-labelledby="habit-form-title">
          <h2 id="habit-form-title">{editing ? `Edit ${editing.name}` : 'New habit'}</h2>
          <div className="form-group">
            <label htmlFor="habit-predefined">Select from predefined habits or type custom:</label>
            <select
              id="habit-predefined"
              onChange={(e) => {
                if (e.target.value) {
                  setValue('name', e.target.value, { shouldDirty: true });
                  e.target.value = '';
                }
              }}
              className="predefined-habits-select"
            >
              <option value="">Select a predefined habit...</option>
              {PREDEFINED_HABITS.map((habit) => (
                <option key={habit} value={habit}>
                  {habit}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Habit name"
              placeholder="Or type custom habit name"
              {...register('name', { required: true })}
            />
          </div>
          <label className="habit-repeat-toggle"><input type="checkbox" {...register('recurring')} /> Recurring</label>
          {recurring && <div className="form-group">
            <label htmlFor="habit-frequency">Frequency *</label>
            <select id="habit-frequency" {...register('frequency', { required: true })}>
              {frequencyGroups.map(group => <option key={group.id} value={group.id}>
                {group.id === 'weekdays' ? 'Every weekday (Mon–Fri)' : group.label}
              </option>)}
            </select>
          </div>}
          {weeklySchedule && <div className="form-group">
            <label htmlFor="habit-weekday">Repeat on</label>
            <select id="habit-weekday" value={scheduledOn ? weekdayIndex(parseISO(scheduledOn)) : 0}
              onChange={event => {
                const start = scheduledOn && scheduledOn > today ? parseISO(scheduledOn) : localToday;
                const offset = (Number(event.target.value) - weekdayIndex(start) + 7) % 7;
                setValue('scheduled_on', format(addDays(start, offset), 'yyyy-MM-dd'), { shouldDirty: true });
              }}>
              {daysOfWeek.map((day, index) => <option key={day} value={index}>{day}</option>)}
            </select>
          </div>}
          <div className="form-group">
            <label htmlFor="habit-scheduled-on">{recurring ? 'Start date (optional)' : 'Scheduled date *'}</label>
            <input id="habit-scheduled-on" type="date" min="0001-01-01" max="9998-12-31"
              required={!recurring} aria-describedby="habit-schedule-help" {...register('scheduled_on')} />
            <small id="habit-schedule-help">{weeklySchedule
              ? 'The start date is the first check-in and sets the day this habit repeats each week.'
              : recurring && frequency === 'weekdays'
                ? 'Repeats Monday to Friday on or after the optional start date.'
              : recurring
              ? `Default: ${frequencyGroups.find(group => group.id === frequency)?.defaultDate}. Set a date to start and anchor the repeat pattern. Shorter months use their last day.`
              : 'This habit appears only on the date you choose.'}</small>
          </div>
          <div className="form-group">
            <label htmlFor="habit-category">Category</label>
            <select id="habit-category" {...register('category')}>
              <option value="">Select category (optional)</option>
              {HABIT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="habit-identity">Identity Link (optional)</label>
            <textarea
              id="habit-identity"
              rows={3}
              placeholder="How does this habit connect to your identity?"
              {...register('identity_link')}
            />
          </div>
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
        <div className="habits-list dashboard-compact-grid">
          {resultId && visibleHabits && !visibleHabits.some(habit => habit.id === resultId) &&
            <p className="habit-list-message" role="status">The habit isn’t available in this list.</p>}
          {visibleHabits && visibleHabits.length > 0 ? (
            visibleHabits.map(habit => {
              const status = periodStatus(habit);
              return (
                <HabitCard
                  key={habit.id}
                  habit={habit}
                  year={year}
                  today={today}
                  selected={resultId === habit.id}
                  inPlanner={inPlanner}
                  checkIn={status}
                  currentStatus={status && statusText(status)}
                  calendarSearch={calendarSearch(habit.id)}
                  onLog={(status, date = today) => logMutation.mutate({ habitId: habit.id, status, completedOn: date })}
                  onEdit={trigger => openForm(habit, trigger)}
                  onMove={inPlanner && habit.recurring === false && !habit.calendarDataWithStatus?.length
                    ? trigger => openForm(habit, trigger, 'once', 'scheduled_on') : undefined}
                  onDelete={() => deleteMutation.mutate(habit)}
                  isDeleting={deleteMutation.isPending}
                  isLogging={logMutation.isPending}
                />
              );
            })
          ) : (
            <EmptyState
              icon="✅"
              title={frequencyFilter === 'all' ? 'No habits yet' : 'No habits at this frequency'}
              message={frequencyFilter !== 'all' ? 'Choose another frequency or show all habits.' : filterIdentity
                ? "No habits match your filter. Try adjusting your search criteria."
                : "Start building good habits by creating your first one."}
              actionLabel={frequencyFilter !== 'all' ? 'Show all habits' : filterIdentity ? undefined : "Create Habit"}
              onAction={frequencyFilter !== 'all' ? () => selectFrequency('all') : filterIdentity ? undefined : () => setShowForm(true)}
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
        />
      )}
    </div>
  );
};

// Calendar View Component
const HabitsCalendarView = ({ year, initialDate, habits, selectedHabit, onSelectHabit, onLogHabit }: {
  year: number | null;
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

  const statusLegend = (['completed', 'not_completed', 'partial', 'not_today', null] as const).map(habitStatusDisplay);

  const isCurrentMonth = (date: Date) => {
    return date.getMonth() === currentMonth.getMonth() && date.getFullYear() === currentMonth.getFullYear();
  };

  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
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

  const prevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  return (
    <div className="habits-calendar">
      <div className="calendar-header">
        <button onClick={prevMonth} disabled={year !== null && currentMonth.getMonth() === 0} className="btn-secondary" aria-label="Previous month">← Prev</button>
        <h2 aria-live="polite">{monthNames[currentMonth.getMonth()]} {currentMonth.getFullYear()}</h2>
        <button onClick={nextMonth} disabled={year !== null && currentMonth.getMonth() === 11} className="btn-secondary" aria-label="Next month">Next →</button>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="calendar-habit" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>Select Habit:</label>
        <select
          id="calendar-habit"
          value={activeHabit?.id ?? ''}
          onChange={(e) => onSelectHabit(e.target.value || null)}
          style={{ padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border)', width: '100%', maxWidth: '300px' }}
        >
          {!compact && <option value="">All Habits</option>}
          {habits.map(habit => (
            <option key={habit.id} value={habit.id}>{habit.name}</option>
          ))}
        </select>
      </div>

      <div className="section-help habit-calendar-help">
        <ul className="habit-calendar-legend" role="list" aria-label="Calendar status legend">
          {statusLegend.map(({ bg, color, code, meaning }) => <li key={code} aria-label={`${code}: ${meaning}`}
            style={{ backgroundColor: bg, color }}>{code === '—' ? '— Not logged' : code}</li>)}
        </ul>
        <ShortHelp term="calendar statuses">{`${statusLegend.map(({ code, meaning }) => `${code} = ${meaning}`).join(', ')}. Select a scheduled date to check in. Plain dates have no scheduled check-in. Saved check-ins below the grid show the original dates.`}</ShortHelp>
      </div>

      <div className={compact ? 'habit-calendar-compact' : 'habit-calendar-scroll'}
        role="region" aria-label="Habit calendar dates" tabIndex={compact ? undefined : 0}>
      <div className="calendar-grid">
        {dayNames.map(day => (
          <div key={day} className="habit-calendar-weekday">
            {day}
          </div>
        ))}
        {days.map(date => {
          const dateKey = format(date, 'yyyy-MM-dd');
          const isCurrentMonthDay = isCurrentMonth(date);
          const isTodayDate = dateKey === today;
          if (compact && activeHabit) {
            if (!isCurrentMonthDay) return <div key={dateKey} aria-hidden="true" />;
            const occurrence = habitOccurrence(activeHabit, date);
            if (occurrence?.dueOn !== dateKey) return <div key={dateKey} className="habit-calendar-day habit-calendar-unscheduled"
              aria-current={isTodayDate ? 'date' : undefined}>{date.getDate()}</div>;
            const log = habitOccurrenceLog(activeHabit.calendarDataWithStatus ?? [], occurrence);
            const status = log?.status ?? null;
            const colors = habitStatusDisplay(status);
            return <button key={dateKey} type="button" className="habit-calendar-day"
              aria-current={isTodayDate ? 'date' : undefined} aria-haspopup="dialog"
              aria-label={entryLabel(activeHabit, date, status)}
              onClick={event => openLog(event, activeHabit, dateKey, log)}>
              <span>{date.getDate()}</span>
              <strong aria-hidden="true" style={{ color: colors.color, background: colors.bg }}>{colors.code}</strong>
            </button>;
          }

          return (
            <div
              key={dateKey}
              style={{
                minHeight: '80px',
                padding: '0.5rem',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                background: isCurrentMonthDay ? 'var(--surface)' : 'var(--muted-bg)',
                opacity: isCurrentMonthDay ? 1 : 0.5,
                position: 'relative',
                borderWidth: isTodayDate ? '2px' : '1px',
                borderColor: isTodayDate ? 'var(--primary)' : 'var(--border)',
              }}
            >
              <div style={{ fontSize: '0.875rem', fontWeight: isTodayDate ? 600 : 400, marginBottom: '0.25rem' }}>
                {date.getDate()}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                {displayHabits.map(habit => {
                  const occurrence = habitOccurrence(habit, date);
                  if (occurrence?.dueOn !== dateKey) return null;
                  const log = habitOccurrenceLog(habit.calendarDataWithStatus ?? [], occurrence);
                  const status = log?.status ?? null;
                  const colors = habitStatusDisplay(status);
                  const label = entryLabel(habit, date, status);
                  return (
                    <button
                      key={habit.id}
                      type="button"
                      className="habit-calendar-entry"
                      aria-label={label}
                      aria-haspopup="dialog"
                      style={{
                        background: colors.bg,
                        color: colors.color,
                      }}
                      onClick={event => openLog(event, habit, dateKey, log)}
                      title={label}
                    >
                      <span>{habit.name}</span> <strong>{colors.code}</strong>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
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

function HabitActions({ name, onEdit, onMove, onDelete, isDeleting, checkInActions }: {
  name: string; onEdit: (trigger: HTMLButtonElement | null) => void; onDelete: () => void; isDeleting: boolean;
  onMove?: (trigger: HTMLButtonElement | null) => void;
  checkInActions?: (close: () => void) => ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return <CardActions name={name} triggerClassName="habit-actions-toggle" triggerRef={trigger}>
    {close => <div className="daily-actions">
      {checkInActions?.(close)}
      <button type="button" onClick={() => { close(); onEdit(trigger.current); }} className="btn-secondary">Edit</button>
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
  onLog: (status: string, date?: string) => void;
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

  if (inPlanner) return <article className="habit-card dashboard-compact-card planner-habit-card">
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
      <HabitActions name={habit.name} onEdit={onEdit} onMove={onMove} onDelete={onDelete} isDeleting={isDeleting}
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
    <div className="habit-current-status">
      <span>{habitGroup(habit).label} · {currentStatus ?? 'No check-in due today.'}</span>
      {streak !== null && <span>Streak: {streak}</span>}
    </div>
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
