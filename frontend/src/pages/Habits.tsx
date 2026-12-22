import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { format } from 'date-fns';
import api from '../services/api';
import { PREDEFINED_HABITS, HABIT_CATEGORIES, HABIT_STATUS_OPTIONS } from '../data/predefinedHabits';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import EmptyState from '../components/EmptyState';
import { exportHabitsToCSV, exportToPDF } from '../utils/exportUtils';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import './Habits.css';
import './DailyCheckIn.css';

interface HabitForm {
  name: string;
  category: string;
  frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
  identity_link: string;
}

type HabitStatus = 'completed' | 'not_completed' | 'partial' | 'not_today';
type Habit = HabitForm & {
  id: string;
  calendarDataWithStatus: { date: string; status: HabitStatus }[];
};
const habitViews = [
  { id: 'today', label: 'Today' }, { id: 'list', label: 'All habits' }, { id: 'calendar', label: 'Calendar' },
] as const;

const Habits = () => {
  const [params] = useSearchParams();
  const resultId = params.get('record');
  const year = useHistoryYear()?.year ?? null;
  const [showForm, setShowForm] = useState(false);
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

  const { register, handleSubmit, reset, setValue } = useForm<HabitForm>();

  const createMutation = useMutation({
    mutationFn: (data: HabitForm) => api.post('/habits', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      reset();
      setShowForm(false);
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to create habit';
      alert(errorMessage);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (habitId: string) => api.delete(`/habits/${habitId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['habits'] });
      alert('Habit deleted successfully!');
    },
    onError: (err: any) => {
      const errorMessage = err?.response?.data?.error || 'Failed to delete habit';
      alert(errorMessage);
    },
  });

  const logMutation = useMutation({
    mutationFn: ({ habitId, status, completedOn }: { habitId: string; status: string; completedOn?: string }) =>
      api.post(`/habits/${habitId}/logs`, { status, completed_on: completedOn }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['habits'] }),
  });
  const today = format(new Date(), 'yyyy-MM-dd');
  const todayHabits = (habits ?? []).map(habit => ({
    habit, status: habit.calendarDataWithStatus?.find(log => log.date === today)?.status,
  }));
  const completed = todayHabits.filter(({ status }) => status === 'completed');
  const daily = todayHabits.filter(({ habit, status }) => habit.frequency === 'daily' && status !== 'completed' && status !== 'not_today');
  const other = todayHabits.filter(({ habit, status }) => status !== 'completed' && (habit.frequency !== 'daily' || status === 'not_today'));
  const renderTodayRow = ({ habit, status }: typeof todayHabits[number]) => (
    <li key={habit.id} className="daily-row">
      <div>
        <strong>{habit.name}</strong>
        <small>{status ? HABIT_STATUS_OPTIONS.find(option => option.value === status)?.label : `Not logged · ${habit.frequency}`}</small>
      </div>
      {status !== 'completed' && <button type="button" className="btn-secondary"
        aria-label={`Mark ${habit.name} done`} disabled={logMutation.isPending}
        onClick={() => logMutation.mutate({ habitId: habit.id, status: 'completed', completedOn: today })}>
        {logMutation.isPending && logMutation.variables.habitId === habit.id ? 'Saving...' : 'Mark done'}
      </button>}
    </li>
  );

  return (
    <div className="habits">
      <div className="page-header">
        <h1>Habits</h1>
      </div>
      <nav className="daily-views" aria-label="Habit views">
        {habitViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          onClick={() => setViewMode(view.id)}>{view.label}</button>)}
      </nav>
          <div className="daily-actions">
            <button onClick={() => setShowForm(!showForm)} className="btn-primary">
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
        <div style={{ marginBottom: '1.5rem', padding: '1rem', background: 'var(--background)', borderRadius: '8px' }}>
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
                border: '1px solid #ddd',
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
        <form onSubmit={handleSubmit((data) => createMutation.mutate(data))} className="habit-form">
          <div className="form-group">
            <label>Select from predefined habits or type custom:</label>
            <select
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
              placeholder="Or type custom habit name"
              {...register('name', { required: true })}
            />
          </div>
          <div className="form-group">
            <label>Frequency *</label>
            <select {...register('frequency', { required: true })}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
          <div className="form-group">
            <label>Category</label>
            <select {...register('category')}>
              <option value="">Select category (optional)</option>
              {HABIT_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label>Identity Link (optional)</label>
            <textarea
              rows={3}
              placeholder="How does this habit connect to your identity?"
              {...register('identity_link')}
            />
          </div>
          <div style={{ display: 'flex', gap: '1rem' }}>
            <button type="submit" className="btn-primary">Create Habit</button>
            <button type="button" onClick={() => { setShowForm(false); reset(); }} className="btn-secondary">
              Cancel
            </button>
          </div>
        </form>
      )}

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
            <p>{daily.length ? `${daily.length} daily ${daily.length === 1 ? 'habit' : 'habits'} to check in` : 'No daily habits left to check in.'}</p>
            {daily.length > 0 && <ul className="daily-list dashboard-card-list" role="list">{daily.map(renderTodayRow)}</ul>}
            {completed.length > 0 && <details>
              <summary>Done today ({completed.length})</summary>
              <ul className="daily-list dashboard-card-list" role="list">{completed.map(renderTodayRow)}</ul>
            </details>}
            {other.length > 0 && <details>
              <summary>Other habits ({other.length})</summary>
              <ul className="daily-list dashboard-card-list" role="list">{other.map(renderTodayRow)}</ul>
            </details>}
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
                onLog={(status: string) => logMutation.mutate({ habitId: habit.id, status, completedOn: today })}
                onDelete={() => {
                  if (confirm(`Are you sure you want to delete "${habit.name}"?`)) {
                    deleteMutation.mutate(habit.id);
                  }
                }}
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
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedHabitForLog, setSelectedHabitForLog] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = !!(selectedDate && selectedHabitForLog);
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

  const getCompletionStatus = (habitId: string, date: Date) => {
    const habit = habits.find(h => h.id === habitId);
    if (!habit || !habit.calendarDataWithStatus) return null;
    // Format date as YYYY-MM-DD in local timezone (not UTC)
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    const log = habit.calendarDataWithStatus.find(item => item.date === dateStr);
    return log ? log.status : null;
  };

  const getStatusColor = (status: string | null) => {
    switch (status) {
      case 'completed':
        return { bg: '#dcfce7', color: 'var(--positive)', code: 'Yes' };
      case 'not_completed':
        return { bg: '#fee2e2', color: 'var(--negative)', code: 'No' };
      case 'partial':
        return { bg: '#fef3c7', color: 'var(--caution)', code: 'Part' };
      case 'not_today':
        return { bg: '#e5e7eb', color: 'var(--text)', code: 'Skip' };
      default:
        return { bg: '#f8fafc', color: 'var(--text-light)', code: '—' };
    }
  };

  const isCurrentMonth = (date: Date) => {
    return date.getMonth() === currentMonth.getMonth() && date.getFullYear() === currentMonth.getFullYear();
  };

  const isToday = (date: Date) => {
    const today = new Date();
    // Compare year, month, and day in local timezone
    return date.getFullYear() === today.getFullYear() &&
           date.getMonth() === today.getMonth() &&
           date.getDate() === today.getDate();
  };

  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const prevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const nextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  return (
    <div className="habits-calendar">
      <div className="calendar-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <button onClick={prevMonth} disabled={year !== null && currentMonth.getMonth() === 0} className="btn-secondary" style={{ padding: '0.5rem 1rem' }}>← Prev</button>
        <h2 style={{ margin: 0 }}>{monthNames[currentMonth.getMonth()]} {currentMonth.getFullYear()}</h2>
        <button onClick={nextMonth} disabled={year !== null && currentMonth.getMonth() === 11} className="btn-secondary" style={{ padding: '0.5rem 1rem' }}>Next →</button>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="calendar-habit" style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 600 }}>Select Habit:</label>
        <select
          id="calendar-habit"
          value={selectedHabit || ''}
          onChange={(e) => onSelectHabit(e.target.value || null)}
          style={{ padding: '0.75rem', borderRadius: '8px', border: '1px solid #ddd', width: '100%', maxWidth: '300px' }}
        >
          <option value="">All Habits</option>
          {habits.map(habit => (
            <option key={habit.id} value={habit.id}>{habit.name}</option>
          ))}
        </select>
      </div>

      <div className="habit-calendar-scroll" role="region" aria-label="Habit calendar dates" tabIndex={0}>
      <div className="calendar-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '0.5rem' }}>
        {dayNames.map(day => (
          <div key={day} style={{ textAlign: 'center', fontWeight: 600, padding: '0.5rem', color: 'var(--text-light)' }}>
            {day}
          </div>
        ))}
        {days.map((date, idx) => {
          const displayHabits = selectedHabit ? habits.filter(h => h.id === selectedHabit) : habits;
          const isCurrentMonthDay = isCurrentMonth(date);
          const isTodayDate = isToday(date);

          return (
            <div
              key={idx}
              style={{
                minHeight: '80px',
                padding: '0.5rem',
                border: '1px solid #e2e8f0',
                borderRadius: '4px',
                background: isCurrentMonthDay ? 'white' : '#f8f9fa',
                opacity: isCurrentMonthDay ? 1 : 0.5,
                position: 'relative',
                borderWidth: isTodayDate ? '2px' : '1px',
                borderColor: isTodayDate ? '#667eea' : '#e2e8f0',
              }}
            >
              <div style={{ fontSize: '0.875rem', fontWeight: isTodayDate ? 600 : 400, marginBottom: '0.25rem' }}>
                {date.getDate()}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                {displayHabits.map(habit => {
                  const status = getCompletionStatus(habit.id, date);
                  const colors = getStatusColor(status);
                  const label = `${habit.name}, ${format(date, 'MMMM d, yyyy')}: ${HABIT_STATUS_OPTIONS.find(option => option.value === status)?.label ?? 'Not logged'}`;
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
                      onClick={() => {
                        // Format date as YYYY-MM-DD in local timezone
                        const year = date.getFullYear();
                        const month = String(date.getMonth() + 1).padStart(2, '0');
                        const day = String(date.getDate()).padStart(2, '0');
                        setSelectedDate(`${year}-${month}-${day}`);
                        setSelectedHabitForLog(habit.id);
                      }}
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
      {selectedDate && selectedHabitForLog && (
        <dialog ref={dialog} className="status-modal" aria-labelledby="habit-status-title"
          onClose={() => { setSelectedDate(null); setSelectedHabitForLog(null); }}>
            <div className="status-modal-header">
              <h3 id="habit-status-title">Log Habit Status</h3>
              <button type="button" onClick={() => dialog.current?.close()} className="btn-secondary">Close</button>
            </div>
            <div className="status-options">
              {HABIT_STATUS_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  onClick={() => {
                    onLogHabit(selectedHabitForLog, option.value, selectedDate || undefined);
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

      <div style={{ marginTop: '1.5rem', padding: '1rem', background: 'var(--background)', borderRadius: '8px', fontSize: '0.875rem' }}>
        <p style={{ margin: 0, color: 'var(--text-light)' }}>
          <strong>Legend:</strong> Yes = completed, No = not completed, Part = partially complete, Skip = not scheduled, — = not logged. Select an entry to log it.
        </p>
      </div>
    </div>
  );
};

// Habit Card Component with Status Selection
const focusHabit = (element: HTMLHeadingElement | null) => element?.focus();
const HabitCard = ({
  habit,
  onLog,
  onDelete,
  isLogging,
  selected,
  year,
}: {
  habit: Habit;
  onLog: (status: string) => void;
  onDelete: () => void;
  isLogging: boolean;
  selected: boolean;
  year: number | null;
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
          <span className="habit-frequency">{habit.frequency}</span>
          <button
            onClick={onDelete}
            className="habit-delete-btn"
            title="Delete habit"
          >
            🗑️
          </button>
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
        {showStatusMenu ? (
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
