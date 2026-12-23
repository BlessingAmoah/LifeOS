import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import ConfirmButton from '../components/ConfirmButton';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { format, parseISO } from 'date-fns';
import api from '../services/api';
import { PREDEFINED_HABITS, HABIT_CATEGORIES, HABIT_STATUS_OPTIONS } from '../data/predefinedHabits';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import ShortHelp from '../components/ShortHelp';
import { exportHabitsToCSV, exportToPDF } from '../utils/exportUtils';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { habitOccurrence, habitOccurrenceLog, type HabitFrequency, type HabitLog, type HabitSchedule } from '../utils/habitSchedule';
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
type Habit = Omit<HabitForm, keyof HabitSchedule> & HabitSchedule & {
  id: string;
  calendarDataWithStatus: HabitLog[];
};
const frequencyGroups = [
  { id: 'daily', label: 'Daily', period: 'today', defaultDate: 'Every day' },
  { id: 'weekly', label: 'Weekly', period: 'this week', defaultDate: 'Monday' },
  { id: 'monthly', label: 'Monthly', period: 'this month', defaultDate: 'The 1st of each month' },
  { id: 'quarterly', label: 'Quarterly', period: 'this quarter', defaultDate: 'January 1, April 1, July 1, and October 1' },
  { id: 'yearly', label: 'Yearly', period: 'this year', defaultDate: 'January 1' },
] as const;
const oneTimeGroup = { id: 'once', label: 'One-time', period: 'today' } as const;
const emptyHabit: HabitForm = { name: '', category: '', frequency: 'daily', identity_link: '', recurring: true, scheduled_on: '' };
const apiError = (error: unknown, fallback: string) => {
  const data = (error as { response?: { data?: { error?: string; errors?: { msg: string }[] } } })?.response?.data;
  return data?.error || data?.errors?.[0]?.msg || fallback;
};
const habitGroup = (habit: HabitSchedule) => habit.recurring === false ? oneTimeGroup
  : frequencyGroups.find(group => group.id === habit.frequency) ?? frequencyGroups[0];
const shortDate = (date: string) => format(parseISO(date), 'MMM d');

const habitViews = [
  { id: 'today', label: 'Today' }, { id: 'list', label: 'All habits' }, { id: 'calendar', label: 'Calendar' },
] as const;

const Habits = () => {
  const [params] = useSearchParams();
  const resultId = params.get('record');
  const year = useHistoryYear()?.year ?? null;
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const habitForm = useRef<HTMLFormElement>(null);
  const [viewMode, setViewMode] = useUrlView(habitViews, 'today');
  const [selectedHabit, setSelectedHabit] = useState<string | null>(null);
  const [filterIdentity, setFilterIdentity] = useState('');
  const queryClient = useQueryClient();

  const activeFilter = viewMode === 'list' ? filterIdentity : '';
  const { data: habits, isLoading, error } = useQuery<Habit[]>({
    queryKey: ['habits', activeFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (activeFilter) params.append('identity_link', activeFilter);
      return api.get(`/habits?${params.toString()}`).then(res => res.data);
    },
  });

  const { register, handleSubmit, reset, setValue, watch } = useForm<HabitForm>({ defaultValues: emptyHabit });
  const recurring = watch('recurring');
  const frequency = watch('frequency');

  const closeForm = () => { setShowForm(false); setEditing(null); reset(emptyHabit); };
  const saveMutation = useMutation({
    mutationFn: (data: HabitForm) => {
      const payload = { ...data, scheduled_on: data.scheduled_on || null };
      return editing ? api.put(`/habits/${editing.id}`, payload) : api.post('/habits', payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      closeForm();
    },
  });
  const openForm = (habit: Habit | null, group: HabitFrequency | 'once' = 'daily') => {
    saveMutation.reset();
    setEditing(habit);
    reset(habit ? { name: habit.name, category: habit.category ?? '', frequency: habit.frequency ?? 'daily',
      identity_link: habit.identity_link ?? '', recurring: habit.recurring !== false, scheduled_on: habit.scheduled_on ?? '' }
      : { ...emptyHabit, frequency: group === 'once' ? 'daily' : group, recurring: group !== 'once' });
    setShowForm(true);
    requestAnimationFrame(() => {
      habitForm.current?.scrollIntoView({ block: 'start' });
      habitForm.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus({ preventScroll: true });
    });
  };

  const deleteMutation = useMutation({
    mutationFn: (habit: Habit) => api.delete(`/habits/${habit.id}`),
    onSuccess: (_, habit) => {
      setConfirmDelete(null);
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
  const now = parseISO(today);
  const periodStatus = (habit: Habit) => {
    const occurrence = habitOccurrence(habit, now);
    if (!occurrence || occurrence.dueOn > today) return null;
    const log = habitOccurrenceLog(habit.calendarDataWithStatus ?? [], occurrence, today);
    return { group: habitGroup(habit), dueOn: occurrence.dueOn, log, done: log?.status === 'completed', skipped: log?.status === 'not_today' };
  };
  const scheduledToday = (habits ?? []).flatMap(habit => {
    const state = periodStatus(habit);
    return state ? [{ habit, ...state }] : [];
  });
  const sections = [...frequencyGroups, oneTimeGroup].map(group => {
    const items = scheduledToday.filter(item => item.group.id === group.id)
      .sort((a, b) => Number(a.done || a.skipped) - Number(b.done || b.skipped) || a.habit.name.localeCompare(b.habit.name));
    const skipped = items.filter(item => item.skipped).length;
    return { ...group, items, skipped, scheduled: items.length - skipped, done: items.filter(item => item.done).length };
  }).filter(group => group.id !== 'once' || group.items.length > 0);
  const remaining = sections.reduce((sum, group) => sum + group.scheduled - group.done, 0);
  const statusText = ({ group, dueOn, log, done, skipped }: NonNullable<ReturnType<typeof periodStatus>>) => {
    if (done && log) return group.period === 'today' ? 'Done today' : `Done ${group.period} · ${shortDate(log.date)}`;
    if (skipped) return `Skipped ${group.period}`;
    const status = HABIT_STATUS_OPTIONS.find(option => option.value === log?.status)?.label;
    return dueOn < today ? `Overdue · ${shortDate(dueOn)}${status ? ` · ${status}` : ''}`
      : status ? `${status} today` : 'Not done today';
  };
  const renderTodayCard = ({ habit, ...state }: typeof scheduledToday[number]) => (
    <li key={habit.id} className={`daily-row${state.done ? ' is-done' : state.skipped ? ' is-skipped' : ''}`}>
      <div>
        <strong>{habit.name}</strong>
        <small>{state.done && <span aria-hidden="true">✓ </span>}{statusText(state)}</small>
      </div>
      {confirmDelete === habit.id ? <div className="daily-row-confirm" role="group" aria-label={`Delete ${habit.name}`}>
        <p>Delete {habit.name} and its check-in history?</p>
        <button type="button" className="btn-danger" disabled={deleteMutation.isPending}
          onClick={() => deleteMutation.mutate(habit)}>{deleteMutation.isPending ? 'Deleting…' : 'Delete'}</button>
        <button type="button" className="btn-secondary" disabled={deleteMutation.isPending}
          onClick={() => setConfirmDelete(null)}>Cancel</button>
      </div> : <>
        {!state.done && <button type="button" className="btn-primary"
          aria-label={`Mark ${habit.name} done`} disabled={logMutation.isPending}
          onClick={() => logMutation.mutate({ habitId: habit.id, status: 'completed', completedOn: today })}>
          {logMutation.isPending && logMutation.variables.habitId === habit.id ? 'Saving...' : 'Mark done'}
        </button>}
        <div className="daily-row-actions">
          <button type="button" className="btn-secondary" aria-label={`Edit ${habit.name}`} title="Edit"
            onClick={() => openForm(habit)}><span aria-hidden="true">✎</span><span className="daily-row-action-text"> Edit</span></button>
          <button type="button" className="btn-secondary" aria-label={`Delete ${habit.name}`} title="Delete"
            onClick={() => { deleteMutation.reset(); setConfirmDelete(habit.id); }}>
            <span aria-hidden="true">🗑</span><span className="daily-row-action-text"> Delete</span></button>
        </div>
      </>}
    </li>
  );

  return (
    <div className="habits">
      <div className="page-header history-heading">
        <h1>Habits</h1>
        {viewMode !== 'today' && <HistoryYearPicker />}
      </div>
      <nav className="daily-views" aria-label="Habit views">
        {habitViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          onClick={() => setViewMode(view.id)}>{view.label}</button>)}
      </nav>
          <div className="daily-actions">
            <button type="button" onClick={() => showForm ? closeForm() : openForm(null)} className="btn-primary">
              {showForm ? 'Cancel' : 'New Habit'}
            </button>
            {viewMode === 'list' && habits && habits.length > 0 && (
              <>
                <button 
                  onClick={() => exportHabitsToCSV(habits)} 
                  className="btn-secondary"
                  title="Export to CSV"
                >
                  📥 CSV
                </button>
                <button 
                  onClick={() => exportToPDF(
                    'Habits',
                    habits,
                    [
                      { key: 'name', label: 'Name' },
                      { key: 'category', label: 'Category' },
                      { key: 'frequency', label: 'Frequency' },
                    ],
                    'habits-export'
                  )} 
                  className="btn-secondary"
                  title="Export to PDF"
                >
                  📄 PDF
                </button>
              </>
            )}
      </div>

      {/* Identity Filter */}
      {viewMode === 'list' && (
        <div className="stat-tile" style={{ marginBottom: '1.5rem', padding: '1rem', background: 'var(--surface)', borderRadius: '8px' }}>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem', fontWeight: '500' }}>
            Filter by Identity Link:
          </label>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Enter identity link to filter habits..."
              value={filterIdentity}
              onChange={(e) => setFilterIdentity(e.target.value)}
              style={{
                flex: 1,
                maxWidth: '400px',
                padding: '0.5rem',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                fontSize: '0.875rem'
              }}
            />
            {filterIdentity && (
              <button
                onClick={() => setFilterIdentity('')}
                style={{
                  padding: '0.5rem 1rem',
                  background: 'var(--border)',
                  border: 'none',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '0.875rem'
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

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
                  setValue('name', e.target.value);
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
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>}
          <div className="form-group">
            <label htmlFor="habit-scheduled-on">{recurring ? 'Start date (optional)' : 'Scheduled date *'}</label>
            <input id="habit-scheduled-on" type="date" min="0001-01-01" max="9998-12-31"
              required={!recurring} aria-describedby="habit-schedule-help" {...register('scheduled_on')} />
            <small id="habit-schedule-help">{recurring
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
            <div className="habit-frequency-sections">
              {sections.map(group => <section key={group.id} className="habit-frequency-section"
                aria-labelledby={`habits-${group.id}-title`}>
                <div className="habit-frequency-heading">
                  <h3 id={`habits-${group.id}-title`}>{group.label}</h3>
                  {group.items.length > 0 && <span>{group.done} of {group.scheduled} done {group.period}
                    {group.skipped > 0 && ` · ${group.skipped} skipped`}</span>}
                </div>
                {group.items.length ? <ul className="daily-list dashboard-card-list" role="list">{group.items.map(renderTodayCard)}</ul>
                  : <div className="habit-frequency-empty">
                    <p>{habits.some(habit => habitGroup(habit).id === group.id)
                      ? `No ${group.label.toLowerCase()} habits due today.` : `No ${group.label.toLowerCase()} habits yet.`}</p>
                    <button type="button" className="btn-secondary" onClick={() => openForm(null, group.id)}>
                      + Add {group.label.toLowerCase()} habit
                    </button>
                  </div>}
              </section>)}
            </div>
          </> : <p>No habits yet. Choose New Habit to get started.</p>}
        </section>
      ) : viewMode === 'list' && (
        <div className="habits-list">
          {resultId && habits && !habits.some(habit => habit.id === resultId) &&
            <p role="status">The habit isn’t available in this list.</p>}
          {habits && habits.length > 0 ? (
            habits.map(habit => (
              <HabitCard
                key={habit.id}
                habit={habit}
                year={year}
                selected={resultId === habit.id}
                canCheckIn={periodStatus(habit) !== null}
                onLog={(status: string) => logMutation.mutate({ habitId: habit.id, status, completedOn: today })}
                onEdit={() => openForm(habit)}
                onDelete={() => deleteMutation.mutate(habit)}
                isDeleting={deleteMutation.isPending}
                isLogging={logMutation.isPending}
              />
            ))
          ) : (
            <EmptyState
              icon="✅"
              title="No habits yet"
              message={filterIdentity 
                ? "No habits match your filter. Try adjusting your search criteria."
                : "Start building good habits by creating your first one."}
              actionLabel={filterIdentity ? undefined : "Create Habit"}
              onAction={filterIdentity ? undefined : () => setShowForm(true)}
            />
          )}
        </div>
      )}

      {logMutation.isError && <ErrorMessage message="Could not log the habit. Try again." />}
      <div role="status">{logMutation.isSuccess && 'Habit check-in saved.'}</div>
      {viewMode === 'calendar' && !isLoading && !error && (
        <HabitsCalendarView
          key={year}
          year={year}
          habits={habits || []}
          selectedHabit={selectedHabit}
          onSelectHabit={setSelectedHabit}
          onLogHabit={(habitId: string, status: string, completedOn?: string) => logMutation.mutate({ habitId, status, completedOn })}
        />
      )}
    </div>
  );
};

// Calendar View Component
const HabitsCalendarView = ({ year, habits, selectedHabit, onSelectHabit, onLogHabit }: {
  year: number | null;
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

  const getStatusColor = (status: string | null) => {
    switch (status) {
      case 'completed':
        return { bg: 'var(--positive-bg)', color: 'var(--positive)', code: 'Yes' };
      case 'not_completed':
        return { bg: 'var(--negative-bg)', color: 'var(--negative)', code: 'No' };
      case 'partial':
        return { bg: 'var(--caution-bg)', color: 'var(--caution)', code: 'Part' };
      case 'not_today':
        return { bg: 'var(--muted-bg)', color: 'var(--text)', code: 'Skip' };
      default:
        return { bg: 'var(--muted-bg)', color: 'var(--text-light)', code: '—' };
    }
  };

  const isCurrentMonth = (date: Date) => {
    return date.getMonth() === currentMonth.getMonth() && date.getFullYear() === currentMonth.getFullYear();
  };

  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const activeHabit = habits.find(habit => habit.id === selectedHabit) ?? (compact ? habits[0] : null);
  const displayHabits = activeHabit ? [activeHabit] : habits;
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
            const colors = getStatusColor(status);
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
                  const colors = getStatusColor(status);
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

      <div className="habit-calendar-help">
        <span>Select a scheduled date to check in.</span>
        <ShortHelp term="calendar statuses">Yes = completed, No = not completed, Part = partially complete, Skip = skipped, — = not logged. Plain dates have no scheduled check-in.</ShortHelp>
      </div>
    </div>
  );
};

// Habit Card Component with Status Selection
const focusHabit = (element: HTMLHeadingElement | null) => element?.focus();
const HabitCard = ({
  habit,
  onLog,
  onEdit,
  onDelete,
  isDeleting,
  isLogging,
  selected,
  year,
  canCheckIn,
}: {
  habit: Habit;
  onLog: (status: string) => void;
  onEdit: () => void;
  onDelete: () => void;
  isDeleting: boolean;
  isLogging: boolean;
  selected: boolean;
  year: number | null;
  canCheckIn: boolean;
}) => {
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const logs = (habit.calendarDataWithStatus ?? []).filter(log => year === null || log.date.startsWith(`${year}-`));
  const completedCount = logs.filter(log => log.status === 'completed').length;
  const missedCount = logs.filter(log => log.status === 'not_completed').length;

  return (
    <div className="habit-card">
      <div className="habit-header">
        <h3 tabIndex={selected ? -1 : undefined} ref={selected ? focusHabit : undefined}>{habit.name}</h3>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className="habit-frequency">{habitGroup(habit).label}</span>
          <button type="button" onClick={onEdit} className="btn-secondary" aria-label={`Edit ${habit.name}`}>Edit</button>
          <ConfirmButton
            aria-label={`Delete ${habit.name}`}
            confirmationTitle={`Delete "${habit.name}"?`}
            consequence="This habit and its check-in history will be removed."
            confirmLabel="Delete habit"
            onConfirm={onDelete}
            disabled={isDeleting}
            className="habit-delete-btn"
            title="Delete habit"
          >
            🗑️
          </ConfirmButton>
        </div>
      </div>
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
                <div className="habit-stats">
                  <div className="stat-item">
                    <span className="stat-label">{year ?? 'All time'}:</span>
                    <span className="stat-value">{logs.length ? `${logs.length} logged` : 'Not logged'}</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">Completed:</span>
                    <span className="stat-value">{logs.length ? completedCount : '—'}</span>
                  </div>
                  <div className="stat-item">
                    <span className="stat-label">Not Completed:</span>
                    <span className="stat-value">{logs.length ? missedCount : '—'}</span>
                  </div>
                </div>
      <div className="habit-log-section">
        {!canCheckIn ? <p>No check-in due today.</p> : showStatusMenu ? (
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
            className="btn-log"
            disabled={isLogging}
          >
            Log Today
          </button>
        )}
      </div>
    </div>
  );
};

export default Habits;
