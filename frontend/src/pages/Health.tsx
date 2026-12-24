import { useId, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useForm, useWatch } from 'react-hook-form';
import { format, parseISO, subDays } from 'date-fns';
import { isAxiosError } from 'axios';
import ConfirmButton from '../components/ConfirmButton';
import CardActions from '../components/CardActions';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import ExportButtons from '../components/ExportButtons';
import EmptyState from '../components/EmptyState';
import { exportHealthLogsToCSV, exportToPDF } from '../utils/exportUtils';
import { useUrlView } from '../hooks/useUrlView';
import { useHistoryYear } from '../hooks/useHistoryYear';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { fetchHistory } from '../utils/history';
import './Health.css';
import './DailyCheckIn.css';

interface HealthLogForm {
  exercise: string;
  sleep_hours?: number;
  energy_level?: number;
  notes: string;
  logged_on: string;
  nutrition_notes?: string;
  weight?: number;
  blood_pressure_systolic?: number;
  blood_pressure_diastolic?: number;
  heart_rate?: number;
  mental_health_score?: number;
  mental_health_notes?: string;
  mood?: string;
  stress_level?: number;
}

type HealthLog = {
  [Field in keyof HealthLogForm]: Field extends 'logged_on' ? string
    : Exclude<HealthLogForm[Field], undefined> extends number ? number | string | null
    : string | null;
} & { id: string };
const logNumber = (value: number | string | null | undefined) => value == null ? undefined : Number(value);
const normalizedLogField = (value: string | number | undefined) => typeof value === 'string' ? value.trim()
  : Number.isFinite(value) ? value : '';
const primaryHealthViews = [
  { id: 'today', label: 'Today' }, { id: 'logs', label: 'History' }, { id: 'goals', label: 'Goals' },
] as const;
const healthReports = [
  { id: 'trends', label: 'Trends' }, { id: 'summary', label: 'Weekly Summary' },
] as const;
const healthViews = [...primaryHealthViews, ...healthReports] as const;

interface HealthGoalForm {
  title: string;
  description?: string;
  target_value?: number;
  current_value?: number;
  unit?: string;
  target_date?: string;
  status: 'active' | 'completed' | 'paused';
}

function HealthGoalForm({ onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void }) {
    const formId = useId();
    const { register, handleSubmit, reset, formState: { isDirty } } = useForm<HealthGoalForm>({
      defaultValues: { status: 'active', current_value: 0 },
    });
    const warning = isDirty ? 'Discard unsaved health goal changes?' : null;
    const confirmDraftDiscard = useConfirmDraftDiscard();
    useDraftNavigationWarning(warning, onCancel);

    const createGoalMutation = useMutation({
      mutationFn: (data: HealthGoalForm) => api.post('/health-goals', data),
      onSuccess: () => {
        reset();
        onSuccess();
      },
    });

    return (
      <form onSubmit={handleSubmit((data) => createGoalMutation.mutate(data))} className="health-form" style={{ marginBottom: '2rem' }}>
        <h3>Create Health Goal</h3>
        <div className="form-group">
          <label htmlFor="create-health-goal-title">Title *</label>
          <input id="create-health-goal-title" type="text" {...register('title', { required: true })} placeholder="e.g., Walk regularly" />
        </div>
        <div className="form-group">
          <label htmlFor="create-health-goal-description">Description</label>
          <textarea id="create-health-goal-description" rows={3} {...register('description')} placeholder="Optional description..." />
        </div>
        <div className="form-row">
          <div className="form-group">
            <label htmlFor={`${formId}-current`}>Current Value</label>
            <input id={`${formId}-current`} type="number" step="0.1" {...register('current_value', { valueAsNumber: true })} placeholder="0" />
          </div>
          <div className="form-group">
            <label htmlFor={`${formId}-target`}>Target Value</label>
            <input id={`${formId}-target`} type="number" step="0.1" {...register('target_value', { valueAsNumber: true })} placeholder="e.g., 10" />
          </div>
          <div className="form-group">
            <label htmlFor={`${formId}-unit`}>Unit</label>
            <input id={`${formId}-unit`} type="text" {...register('unit')} placeholder="e.g., lbs, kg, hours" />
          </div>
        </div>
        <div className="form-row">
          <div className="form-group">
            <label htmlFor={`${formId}-date`}>Target Date</label>
            <input id={`${formId}-date`} type="date" {...register('target_date')} />
          </div>
          <div className="form-group">
            <label htmlFor={`${formId}-status`}>Status</label>
            <select id={`${formId}-status`} {...register('status')}>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="completed">Completed</option>
            </select>
          </div>
        </div>
        {createGoalMutation.isError && <ErrorMessage message="Could not create the health goal. Your changes are still here." />}
        <div className="daily-actions">
          <button type="submit" className="btn-primary" disabled={createGoalMutation.isPending}>
            Create Goal
          </button>
          <button type="button" onClick={() => confirmDraftDiscard(warning, onCancel)} className="btn-secondary"
            disabled={createGoalMutation.isPending}>
            Cancel
          </button>
        </div>
      </form>
    );
}

type HealthGoal = Omit<HealthGoalForm, 'target_value' | 'current_value'> & {
  id: string; target_value?: number | string | null; current_value?: number | string | null;
};

const goalFormValues = (goal: HealthGoal): HealthGoalForm => ({
  title: goal.title,
  description: goal.description ?? '',
  target_value: logNumber(goal.target_value),
  current_value: logNumber(goal.current_value),
  unit: goal.unit ?? '',
  target_date: goal.target_date?.slice(0, 10) ?? '',
  status: goal.status,
});

function HealthGoalCard({ goal, onUpdate, onDelete }: { goal: HealthGoal; onUpdate: () => void; onDelete: () => void }) {
    const formId = useId();
    const [isEditing, setIsEditing] = useState(false);
    const { register, handleSubmit, reset, formState: { isDirty } } = useForm<HealthGoalForm>({
      defaultValues: goalFormValues(goal),
    });
    const warning = isEditing && isDirty ? 'Discard unsaved health goal changes?' : null;
    const discard = () => { setIsEditing(false); reset(); };
    const confirmDraftDiscard = useConfirmDraftDiscard();
    useDraftNavigationWarning(warning, discard);

    const updateMutation = useMutation({
      mutationFn: (data: Partial<HealthGoalForm>) => api.put(`/health-goals/${goal.id}`, data),
      onSuccess: () => {
        setIsEditing(false);
        onUpdate();
      },
    });

    const deleteMutation = useMutation({
      mutationFn: () => api.delete(`/health-goals/${goal.id}`),
      onSuccess: () => {
        onDelete();
      },
    });
    const renderDelete = (close?: () => void) => (
      <ConfirmButton confirmationTitle={`Delete "${goal.title}"?`}
        consequence="This goal will be permanently removed." confirmLabel="Delete goal"
        onConfirm={() => { close?.(); deleteMutation.mutate(); }} className="btn-danger"
        aria-label={`Delete ${goal.title}`} disabled={deleteMutation.isPending || updateMutation.isPending}>
        Delete
      </ConfirmButton>
    );

    if (isEditing) {
      return (
        <form onSubmit={handleSubmit((data) => updateMutation.mutate(data))} className="health-form" style={{ marginBottom: '1rem' }}>
          <div className="form-group">
            <label htmlFor={`goal-title-${goal.id}`}>Title *</label>
            <input id={`goal-title-${goal.id}`} type="text" {...register('title', { required: true })} />
          </div>
          <div className="form-group">
            <label htmlFor={`${formId}-description`}>Description</label>
            <textarea id={`${formId}-description`} rows={2} {...register('description')} />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor={`${formId}-current`}>Current Value</label>
              <input id={`${formId}-current`} type="number" step="0.1" {...register('current_value', { valueAsNumber: true })} />
            </div>
            <div className="form-group">
              <label htmlFor={`${formId}-target`}>Target Value</label>
              <input id={`${formId}-target`} type="number" step="0.1" {...register('target_value', { valueAsNumber: true })} />
            </div>
            <div className="form-group">
              <label htmlFor={`${formId}-unit`}>Unit</label>
              <input id={`${formId}-unit`} type="text" {...register('unit')} />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor={`${formId}-date`}>Target Date</label>
              <input id={`${formId}-date`} type="date" {...register('target_date')} />
            </div>
            <div className="form-group">
              <label htmlFor={`${formId}-status`}>Status</label>
              <select id={`${formId}-status`} {...register('status')}>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
              </select>
            </div>
          </div>
          {updateMutation.isError && <ErrorMessage message="Could not save your health goal. Your changes are still here." />}
          {deleteMutation.isError && <ErrorMessage message="Could not delete the health goal." />}
          <div className="daily-actions">
            <button type="submit" className="btn-primary" disabled={updateMutation.isPending}>
              Update
            </button>
            <button type="button" onClick={() => confirmDraftDiscard(warning, discard)} className="btn-secondary"
              disabled={updateMutation.isPending}>
              Cancel
            </button>
            {renderDelete()}
          </div>
        </form>
      );
    }

    return (
      <div className="goal-card" style={{ padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', marginBottom: '1rem', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
          <h3>{goal.title}</h3>
          <CardActions name={goal.title}>{close => <>
            <button type="button" className="btn-secondary" disabled={deleteMutation.isPending}
              onClick={() => { close(); reset(goalFormValues(goal)); setIsEditing(true); }}>Edit</button>
            {renderDelete(close)}
          </>}</CardActions>
        </div>
        {goal.description && <p style={{ marginBottom: '1rem', color: 'var(--text-light)' }}>{goal.description}</p>}
        {deleteMutation.isError && <ErrorMessage message="Could not delete the health goal." />}
        {Number(goal.target_value) > 0 && (
          <div style={{ marginTop: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
              <span>Progress:</span>
              <span><strong>{goal.current_value ?? 'Not logged'} / {goal.target_value} {goal.unit || ''}</strong></span>
            </div>
            {goal.current_value != null && <div style={{ width: '100%', height: '8px', background: 'var(--border)', borderRadius: '4px', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.min(Number(goal.current_value) / Number(goal.target_value) * 100, 100)}%`,
                  height: '100%',
                  background: goal.status === 'completed' ? 'var(--positive)' : 'var(--link)',
                  transition: 'width 0.3s'
                }}
              />
            </div>}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem' }}>
          {goal.target_date && (
            <p style={{ fontSize: '0.875rem', color: 'var(--text-light)', margin: 0 }}>
              Target: {format(parseISO(goal.target_date.slice(0, 10)), 'P')}
            </p>
          )}
          <span style={{
            display: 'inline-block',
            padding: '0.25rem 0.75rem',
            background: goal.status === 'completed' ? 'var(--success)' : goal.status === 'paused' ? 'var(--warning)' : 'var(--primary)',
            color: 'white',
            borderRadius: '1rem',
            fontSize: '0.875rem',
            textTransform: 'capitalize'
          }}>
            {goal.status}
          </span>
        </div>
      </div>
    );
}

const Health = () => {
  const [formView, setFormView] = useState<'today' | 'logs' | null>(null);
  const [editingLog, setEditingLog] = useState(false);
  const [dateConflict, setDateConflict] = useState(false);
  const [savedLog, setSavedLog] = useState(false);
  const [showGoals, setShowGoals] = useState(false);
  const [viewMode, setViewMode] = useUrlView(healthViews, 'today');
  const reportDisclosure = useRef<HTMLDetailsElement>(null);
  const reportsToggle = useRef<HTMLElement>(null);
  const closeReports = () => {
    if (reportDisclosure.current) reportDisclosure.current.open = false;
    reportsToggle.current?.focus();
  };
  const queryClient = useQueryClient();
  const today = format(new Date(), 'yyyy-MM-dd');

  const year = useHistoryYear()?.year ?? null;
  const logYear = viewMode === 'logs' ? year : null;
  const { data: healthLogs, isLoading, error } = useQuery({
    queryKey: logYear === null ? ['health'] : ['health', logYear],
    queryFn: ({ signal }) => fetchHistory<HealthLog>('/health', logYear, signal),
    enabled: viewMode !== 'goals',
  });

  const { data: healthGoals, isLoading: goalsLoading, error: goalsError } = useQuery({
    queryKey: ['health-goals'],
    queryFn: () => api.get<HealthGoal[]>('/health-goals').then(res => res.data),
    enabled: viewMode === 'goals',
  });

  const todayLog = healthLogs?.find(log => log.logged_on.slice(0, 10) === today);
  const showForm = formView === viewMode;
  const { register, handleSubmit, reset, control } = useForm<HealthLogForm>();
  const initialLog = useRef<HealthLogForm>();
  const editedLog = useWatch({ control });
  const logWarning = showForm && initialLog.current && (Object.keys(initialLog.current) as (keyof HealthLogForm)[]).some(key =>
    normalizedLogField(editedLog[key]) !== normalizedLogField(initialLog.current?.[key])) ? 'Discard unsaved health log changes?' : null;
  const discardLog = () => { reset(); setFormView(null); };
  const confirmDraftDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(logWarning, discardLog);

  const createMutation = useMutation({
    mutationFn: (data: HealthLogForm) => api.post<HealthLog>('/health', {
      ...Object.fromEntries(Object.entries(data).filter(([, value]) =>
        typeof value !== 'number' || Number.isFinite(value))),
      create_only: !editingLog,
    }).then(response => response.data),
    onSuccess: saved => {
      queryClient.setQueryData<HealthLog[]>(['health'], previous => [
        saved, ...(previous ?? []).filter(log => log.id !== saved.id),
      ].sort((a, b) => b.logged_on.localeCompare(a.logged_on)).slice(0, 50));
      queryClient.invalidateQueries({ queryKey: ['health'] });
      reset();
      setSavedLog(true);
      setFormView(null);
    },
  });
  const openLog = (view: 'today' | 'logs', log?: HealthLog) => {
    createMutation.reset();
    setSavedLog(false);
    setDateConflict(false);
    setEditingLog(!!log);
    initialLog.current = {
      logged_on: log?.logged_on.slice(0, 10) ?? (view === 'today' ? today : ''),
      exercise: log?.exercise ?? '', sleep_hours: logNumber(log?.sleep_hours),
      energy_level: logNumber(log?.energy_level), notes: log?.notes ?? '',
      nutrition_notes: log?.nutrition_notes ?? '', weight: logNumber(log?.weight),
      blood_pressure_systolic: logNumber(log?.blood_pressure_systolic),
      blood_pressure_diastolic: logNumber(log?.blood_pressure_diastolic),
      heart_rate: logNumber(log?.heart_rate), mental_health_score: logNumber(log?.mental_health_score),
      mental_health_notes: log?.mental_health_notes ?? '', mood: log?.mood ?? '',
      stress_level: logNumber(log?.stress_level),
    };
    reset(initialLog.current);
    setFormView(view);
  };

  const logView = viewMode === 'today' || viewMode === 'logs';
  const firstDay = format(subDays(parseISO(today), 6), 'yyyy-MM-dd');
  const weekLabel = `${format(parseISO(firstDay), 'MMM d, yyyy')} – ${format(parseISO(today), 'MMM d, yyyy')}`;
  const weekLogs = (healthLogs ?? []).filter(log => {
    const date = log.logged_on.slice(0, 10);
    return date >= firstDay && date <= today;
  });
  const activeReport = healthReports.find(report => report.id === viewMode);
  const statsView = !!activeReport;

  return (
    <div className="health">
      <div className="page-header history-heading">
        <h1>Health</h1>
        {viewMode === 'logs' && <HistoryYearPicker />}
      </div>
      <nav className="daily-views health-views" aria-label="Health views">
        {primaryHealthViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          disabled={createMutation.isPending} onClick={() => setViewMode(view.id)}>{view.label}</button>)}
        <details ref={reportDisclosure} className="daily-view-disclosure" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={event => {
          if (event.key === 'Escape' && event.currentTarget.open) {
            event.preventDefault();
            closeReports();
          }
        }}>
          <summary ref={reportsToggle} data-active={statsView || undefined}
            aria-label={activeReport ? `Reports: ${activeReport.label}` : 'Reports'}>
            Reports <span aria-hidden="true">▾</span>
          </summary>
          <div className="daily-view-menu">
            {healthReports.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
              disabled={createMutation.isPending} onClick={() => { closeReports(); setViewMode(view.id); }}>{view.label}</button>)}
          </div>
        </details>
      </nav>
      <div className="daily-actions">
          {viewMode === 'logs' && (
            <>
              <button onClick={() => openLog('logs')} className="btn-primary" disabled={isLoading || !!error || showForm}>
                Add past log
              </button>
              {!isLoading && !error && !showForm && healthLogs?.length === 0 &&
                <p className="health-history-empty">{logYear === null ? 'No health logs yet' : `No health logs for ${logYear}.`}</p>}
              {healthLogs && healthLogs.length > 0 && (
                <ExportButtons key={year} onCsv={() => exportHealthLogsToCSV(healthLogs)}
                  onPdf={() => exportToPDF('Health Logs', healthLogs, [
                    { key: 'logged_on', label: 'Date' },
                    { key: 'sleep_hours', label: 'Sleep' },
                    { key: 'energy_level', label: 'Energy' },
                    { key: 'weight', label: 'Weight' },
                  ], 'health-logs-export')} />
              )}
            </>
          )}
          {viewMode === 'goals' && !showGoals &&
            <button type="button" onClick={() => setShowGoals(true)} className="btn-primary">New Goal</button>}
      </div>

      {logView && isLoading && <LoadingSpinner message="Loading health logs..." />}
      {logView && error && <ErrorMessage message="Could not load health logs." onRetry={() => queryClient.invalidateQueries({ queryKey: ['health'] })} />}
      {viewMode === 'today' && !isLoading && !error && !showForm && (
        <section className="daily-panel" aria-labelledby="health-today-title">
          <h2 id="health-today-title">Today’s check-in</h2>
          <p><time dateTime={today}>{format(parseISO(today), 'EEEE, MMMM d')}</time></p>
          {todayLog ? (
            <p>{todayLog.sleep_hours != null && <>Sleep: {todayLog.sleep_hours} h. </>}
              {todayLog.energy_level != null && <>Energy: {todayLog.energy_level}/10. </>}
              {todayLog.sleep_hours == null && todayLog.energy_level == null && 'Log recorded.'}</p>
          ) : <p>No log yet. Start with sleep, energy, or how you’re feeling.</p>}
          <div className="daily-actions">
            <button type="button" className="btn-primary" onClick={() => openLog('today', todayLog)}>
              {todayLog ? 'Edit today’s log' : 'Log today'}
            </button>
          </div>
        </section>
      )}

      {statsView && isLoading && <LoadingSpinner message="Loading health logs..." />}
      {statsView && error && <ErrorMessage message="Could not load health logs." onRetry={() => queryClient.invalidateQueries({ queryKey: ['health'] })} />}
      {viewMode === 'trends' && !isLoading && !error && (
        <div className="trends-view" style={{ marginBottom: '2rem', padding: '1.5rem', background: 'var(--background)', borderRadius: '8px' }}>
          <h2>Health Trends</h2>
          <p>Last 7 calendar days: {weekLabel}</p>
          {weekLogs.length ? (
            <table className="health-trend-table" aria-label="Daily sleep and energy">
              <thead><tr><th scope="col">Date</th><th scope="col">Sleep (hours)</th><th scope="col">Energy (1–10)</th></tr></thead>
              <tbody>{Array.from({ length: 7 }, (_, index) => {
                const date = format(subDays(parseISO(today), 6 - index), 'yyyy-MM-dd');
                const log = weekLogs.find(entry => entry.logged_on.slice(0, 10) === date);
                const metrics = [[log?.sleep_hours, 0, 24], [log?.energy_level, 1, 10]] as const;
                return <tr key={date}>
                  <th scope="row"><time dateTime={date}>{format(parseISO(date), 'MMM d')}</time></th>
                  {metrics.map(([value, min, max]) => <td key={max}>
                    {value == null ? 'Not logged' : <>{value}<meter min={min} max={max} value={Number(value)} aria-hidden="true" /></>}
                  </td>)}
                </tr>;
              })}</tbody>
            </table>
          ) : <p>No health logs in this date range.</p>}
        </div>
      )}

      {viewMode === 'summary' && !isLoading && !error && (
        <div className="weekly-summary-view" style={{ marginBottom: '2rem', padding: '1.5rem', background: 'var(--background)', borderRadius: '8px' }}>
          <h2>Weekly Health Summary</h2>
          <p>Last 7 calendar days: {weekLabel}</p>
          {weekLogs.length > 0 ? (
            (() => {
              const average = (field: 'sleep_hours' | 'energy_level') => {
                const values = weekLogs.flatMap(log => log[field] == null ? [] : [Number(log[field])]);
                return values.length ? (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1) : null;
              };
              const avgSleep = average('sleep_hours');
              const avgEnergy = average('energy_level');
              const exerciseDays = weekLogs.filter(log => log.exercise?.trim()).length;
              const notes = weekLogs.filter(log => log.notes?.trim());
              
              return (
                <div className="health-week-grid">
                  <div style={{ padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--link)' }}>Average Sleep</h3>
                    <div style={{ fontSize: '2rem', fontWeight: 'bold', color: 'var(--text)' }}>
                      {avgSleep === null ? 'Not logged' : `${avgSleep} hours`}
                    </div>
                    <div style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginTop: '0.5rem' }}>
                      From days with sleep logged
                    </div>
                  </div>
                  
                  <div style={{ padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--link)' }}>Average Energy</h3>
                    <div style={{ fontSize: '2rem', fontWeight: 'bold', color: 'var(--text)' }}>
                      {avgEnergy === null ? 'Not logged' : `${avgEnergy}/10`}
                    </div>
                    <div style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginTop: '0.5rem' }}>
                      From days with energy logged
                    </div>
                  </div>
                  
                  <div style={{ padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--link)' }}>Exercise Days</h3>
                    <div style={{ fontSize: '2rem', fontWeight: 'bold', color: 'var(--text)' }}>
                      {exerciseDays}/7
                    </div>
                    <div style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginTop: '0.5rem' }}>
                      Days with exercise logged
                    </div>
                  </div>
                  
                  <div style={{ padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--link)' }}>Days Logged</h3>
                    <div style={{ fontSize: '2rem', fontWeight: 'bold', color: 'var(--text)' }}>
                      {weekLogs.length}/7
                    </div>
                    <div style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginTop: '0.5rem' }}>
                      Days with health logs
                    </div>
                  </div>
                  
                  <div style={{ gridColumn: '1 / -1', padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                    <h3 style={{ marginTop: 0, color: 'var(--link)' }}>Recent Notes</h3>
                    {notes.length > 0 ? (
                      <div style={{ marginTop: '1rem' }}>
                        {notes.map(log => (
                          <div key={log.id} style={{ marginBottom: '1rem', padding: '1rem', background: 'var(--background)', borderRadius: '4px' }}>
                            <div style={{ fontSize: '0.875rem', color: 'var(--text-light)', marginBottom: '0.5rem' }}>
                              {format(parseISO(log.logged_on.slice(0, 10)), 'P')}
                            </div>
                            <div>{log.notes}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p style={{ color: 'var(--text-light)', fontStyle: 'italic' }}>No notes logged this week</p>
                    )}
                  </div>
                </div>
              );
            })()
          ) : (
            <p style={{ color: 'var(--text-light)', textAlign: 'center', padding: '2rem' }}>No health data available for weekly summary</p>
          )}
        </div>
      )}

      {viewMode === 'goals' && (
        <div className="goals-view">
          {showGoals && (
            <HealthGoalForm
              onSuccess={() => {
                setShowGoals(false);
                queryClient.invalidateQueries({ queryKey: ['health-goals'] });
              }}
              onCancel={() => setShowGoals(false)}
            />
          )}
          {goalsLoading ? (
            <LoadingSpinner message="Loading goals..." size="medium" />
          ) : healthGoals && healthGoals.length > 0 ? (
            <div className="goals-list">
              {healthGoals.map(goal => (
                <HealthGoalCard
                  key={goal.id}
                  goal={goal}
                  onUpdate={() => queryClient.invalidateQueries({ queryKey: ['health-goals'] })}
                  onDelete={() => queryClient.invalidateQueries({ queryKey: ['health-goals'] })}
                />
              ))}
            </div>
          ) : goalsError ? (
            <ErrorMessage
              message={goalsError instanceof Error ? goalsError.message : 'Failed to load health goals'}
              onRetry={() => queryClient.invalidateQueries({ queryKey: ['health-goals'] })}
            />
          ) : (
            <EmptyState
              icon="🎯"
              title="No health goals"
              message="Set your first health goal to start tracking your progress."
              actionLabel="Create Goal"
              onAction={() => setShowGoals(true)}
            />
          )}
        </div>
      )}

      {logView && showForm && (
        <form onSubmit={handleSubmit(data => {
          if (!editingLog && formView === 'logs' && healthLogs?.some(log => log.logged_on.slice(0, 10) === data.logged_on)) {
            setDateConflict(true);
            return;
          }
          setDateConflict(false);
          createMutation.mutate(data);
        })} className="health-form">
          <h2>{formView === 'today' ? (editingLog ? 'Edit today’s log' : 'Log today') : (editingLog ? 'Edit health log' : 'Add past log')}</h2>
          <div className="form-group">
            <label htmlFor="health-log-date">Date</label>
            <input
              id="health-log-date"
              type="date"
              max={today}
              required
              readOnly={formView === 'today' || editingLog}
              {...register('logged_on', { required: true })}
            />
          </div>
          <div className="form-group">
            <label htmlFor="health-log-exercise">Exercise</label>
            <textarea
              id="health-log-exercise"
              rows={2}
              placeholder="What exercise did you do?"
              {...register('exercise')}
            />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="health-log-sleep">Sleep (hours)</label>
              <input
                id="health-log-sleep"
                type="number"
                step="0.5"
                min="0"
                max="24"
                placeholder="Hours"
                {...register('sleep_hours', { valueAsNumber: true })}
              />
            </div>
            <div className="form-group">
              <label htmlFor="health-log-energy">Energy (1–10)</label>
              <input
                id="health-log-energy"
                type="number"
                min="1"
                max="10"
                {...register('energy_level', { valueAsNumber: true })}
              />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="health-log-notes">Notes</label>
            <textarea
              id="health-log-notes"
              rows={2}
              placeholder="Additional notes..."
              {...register('notes')}
            />
          </div>
          
          <details className="daily-health-details">
            <summary>Nutrition, vitals, and mood</summary>
          {/* Nutrition Notes */}
          <div className="form-group">
            <label htmlFor="health-log-nutrition">Nutrition notes</label>
            <textarea
              id="health-log-nutrition"
              rows={4}
              placeholder="Track meals, calories, macros, dietary notes..."
              {...register('nutrition_notes')}
            />
          </div>

          {/* Weight & Vitals */}
          <div style={{ borderTop: '2px solid var(--border)', paddingTop: '1rem', marginTop: '1rem' }}>
            <h4 style={{ marginBottom: '1rem', color: 'var(--link)' }}>Weight & Vitals</h4>
            <div className="form-row">
              <div className="form-group">
                <label htmlFor="health-log-weight">Weight</label>
                <input
                  id="health-log-weight"
                  type="number"
                  step="0.1"
                  min="0"
                  aria-describedby="health-weight-unit"
                  {...register('weight', { valueAsNumber: true })}
                />
                <small id="health-weight-unit">Use the same unit each time. This log does not store a weight unit.</small>
              </div>
              <div className="form-group">
                <label htmlFor="health-log-systolic">Systolic blood pressure (mmHg)</label>
                <input
                  id="health-log-systolic"
                  type="number"
                  min="0"
                  max="300"
                  placeholder="mmHg"
                  {...register('blood_pressure_systolic', { valueAsNumber: true })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="health-log-diastolic">Diastolic blood pressure (mmHg)</label>
                <input
                  id="health-log-diastolic"
                  type="number"
                  min="0"
                  max="200"
                  placeholder="mmHg"
                  {...register('blood_pressure_diastolic', { valueAsNumber: true })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="health-log-heart-rate">Heart Rate (bpm)</label>
                <input
                  id="health-log-heart-rate"
                  type="number"
                  min="0"
                  max="300"
                  placeholder="bpm"
                  {...register('heart_rate', { valueAsNumber: true })}
                />
              </div>
            </div>
          </div>

          {/* Mental Health */}
          <div style={{ borderTop: '2px solid var(--border)', paddingTop: '1rem', marginTop: '1rem' }}>
            <h4 style={{ marginBottom: '1rem', color: 'var(--link)' }}>Mental Health Check-in</h4>
            <div className="form-row">
              <div className="form-group">
                <label htmlFor="health-log-mental-score">Mental Health Score (1-10)</label>
                <input
                  id="health-log-mental-score"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="1-10"
                  {...register('mental_health_score', { valueAsNumber: true })}
                />
              </div>
              <div className="form-group">
                <label htmlFor="health-log-mood">Mood</label>
                <select id="health-log-mood" {...register('mood')}>
                  <option value="">Select mood</option>
                  <option value="😊">😊 Happy</option>
                  <option value="😌">😌 Calm</option>
                  <option value="😔">😔 Sad</option>
                  <option value="😰">😰 Anxious</option>
                  <option value="😴">😴 Tired</option>
                  <option value="😤">😤 Frustrated</option>
                  <option value="😃">😃 Excited</option>
                  <option value="😑">😑 Neutral</option>
                </select>
              </div>
              <div className="form-group">
                <label htmlFor="health-log-stress">Stress Level (1-10)</label>
                <input
                  id="health-log-stress"
                  type="number"
                  min="1"
                  max="10"
                  placeholder="1-10"
                  {...register('stress_level', { valueAsNumber: true })}
                />
              </div>
            </div>
            <div className="form-group">
              <label htmlFor="health-log-mental-notes">Mental Health Notes</label>
              <textarea
                id="health-log-mental-notes"
                rows={3}
                placeholder="How are you feeling? Any concerns or positive thoughts..."
                {...register('mental_health_notes')}
              />
            </div>
          </div>

          </details>
          {dateConflict && <ErrorMessage message="A log already exists for that date. Cancel and open that entry from History to edit it." />}
          {createMutation.isError && <ErrorMessage message={
            isAxiosError(createMutation.error) && createMutation.error.response?.status === 409
              ? 'A log already exists for that date. Your changes were not applied.'
              : 'Could not save your health log. Your entries are still here; try again.'
          } />}
          <div className="daily-actions">
            <button type="submit" className="btn-primary" disabled={createMutation.isPending}>{createMutation.isPending ? 'Saving...' : 'Save log'}</button>
            <button type="button" className="btn-secondary" disabled={createMutation.isPending}
              onClick={() => confirmDraftDiscard(logWarning, discardLog)}>Cancel</button>
          </div>
        </form>
      )}

      {viewMode === 'logs' && !showForm && !isLoading && !error && (
        <div className="health-logs">
          {healthLogs?.map(log => (
              <div key={log.id} className="health-card">
                <div className="health-header">
                  <h3>{format(parseISO(log.logged_on.slice(0, 10)), 'P')}</h3>
                  <span className="health-sleep">Sleep: {log.sleep_hours == null ? 'Not logged' : `${log.sleep_hours} h`}</span>
                  <span className="health-energy">Energy: {log.energy_level == null ? 'Not logged' : `${log.energy_level}/10`}</span>
                  <CardActions name={`health log ${format(parseISO(log.logged_on.slice(0, 10)), 'P')}`}>{close =>
                    <button type="button" className="btn-secondary" onClick={() => { close(); openLog('logs', log); }}>Edit log</button>
                  }</CardActions>
                </div>
                {log.exercise && (
                  <div className="health-section">
                    <strong>Exercise:</strong> {log.exercise}
                  </div>
                )}
                {log.notes && (
                  <div className="health-section">
                    <strong>Notes:</strong> {log.notes}
                  </div>
                )}
                {log.nutrition_notes && (
                  <div className="health-section" style={{ background: 'var(--positive-bg)', padding: '0.75rem', borderRadius: '4px', marginTop: '0.5rem' }}>
                    <strong>🍎 Nutrition:</strong> {log.nutrition_notes}
                  </div>
                )}
                {(log.weight != null || log.blood_pressure_systolic != null || log.blood_pressure_diastolic != null || log.heart_rate != null) && (
                  <div className="health-section" style={{ background: 'var(--info-bg)', padding: '0.75rem', borderRadius: '4px', marginTop: '0.5rem' }}>
                    <strong>📊 Vitals:</strong>
                    {log.weight != null && <span style={{ marginLeft: '0.5rem' }}>Weight: {log.weight} (unit not stored)</span>}
                    {(log.blood_pressure_systolic != null || log.blood_pressure_diastolic != null) && (
                      <span style={{ marginLeft: '0.5rem' }}>
                        BP: {log.blood_pressure_systolic ?? 'not logged'}/{log.blood_pressure_diastolic ?? 'not logged'} mmHg
                      </span>
                    )}
                    {log.heart_rate != null && <span style={{ marginLeft: '0.5rem' }}>HR: {log.heart_rate} bpm</span>}
                  </div>
                )}
                {(log.mental_health_score || log.mood || log.stress_level || log.mental_health_notes) && (
                  <div className="health-section" style={{ background: 'var(--background)', padding: '0.75rem', borderRadius: '4px', marginTop: '0.5rem' }}>
                    <strong>🧠 Mental Health:</strong>
                    {log.mental_health_score && <span style={{ marginLeft: '0.5rem' }}>Score: {log.mental_health_score}/10</span>}
                    {log.mood && <span style={{ marginLeft: '0.5rem' }}>Mood: {log.mood}</span>}
                    {log.stress_level && <span style={{ marginLeft: '0.5rem' }}>Stress: {log.stress_level}/10</span>}
                    {log.mental_health_notes && (
                      <div style={{ marginTop: '0.5rem', fontSize: '0.9rem' }}>{log.mental_health_notes}</div>
                    )}
                  </div>
                )}
              </div>
          ))}
          <div role="status">{logView && savedLog && 'Health log saved.'}</div>
        </div>
      )}
    </div>
  );
};

export default Health;
