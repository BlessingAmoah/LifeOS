import { useEffect, useId, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useForm, useWatch } from 'react-hook-form';
import { format, parseISO } from 'date-fns';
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
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import HistoryYearPicker from '../components/HistoryYearPicker';
import { fetchHistory } from '../utils/history';
import HealthInsights from '../components/HealthInsights';
import { HealthRecentCheckIns, HealthTodaySummary, healthMoods } from './HealthToday';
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

export type HealthLog = {
  [Field in keyof HealthLogForm]: Field extends 'logged_on' ? string
    : Exclude<HealthLogForm[Field], undefined> extends number ? number | string | null
    : string | null;
} & { id: string; updated_at?: string | null };
const logNumber = (value: number | string | null | undefined) => value == null ? undefined : Number(value);
const normalizedLogField = (value: string | number | undefined): LogValue => typeof value === 'string' ? value.trim() || null
  : typeof value === 'number' && Number.isFinite(value) ? value : null;
type HealthField = Exclude<keyof HealthLogForm, 'logged_on'>;
const healthFieldLabels: Record<HealthField, string> = {
  exercise: 'Exercise', sleep_hours: 'Sleep (hours)', energy_level: 'Energy (1–10)', notes: 'Notes',
  nutrition_notes: 'Nutrition notes', weight: 'Weight', blood_pressure_systolic: 'Systolic blood pressure (mmHg)',
  blood_pressure_diastolic: 'Diastolic blood pressure (mmHg)', heart_rate: 'Heart rate (bpm)',
  mental_health_score: 'Mental health score (1–10)', mental_health_notes: 'Mental health notes',
  mood: 'Mood', stress_level: 'Stress level (1–10)',
};
type LogValue = string | number | null;
type LogChanges = Partial<Record<HealthField, { before: LogValue; after: LogValue }>>;
type LogSave = { date: string; log_id?: string; changes: LogChanges };
type LogConflict = { field: HealthField; saved: LogValue; draft: LogValue };
type LogConflictResponse = { log_id: string; conflicts: LogConflict[] };
type LogResolution = 'saved' | 'draft';
const primaryHealthViews = [
  { id: 'today', label: 'Today' }, { id: 'logs', label: 'History' }, { id: 'goals', label: 'Goals' }, { id: 'insights', label: 'Insights' },
] as const;
const healthViews = [...primaryHealthViews, { id: 'trends' }, { id: 'summary' }] as const;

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
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [formView, setFormView] = useState<'today' | 'logs' | null>(null);
  const [editingLog, setEditingLog] = useState<string>();
  const [conflict, setConflict] = useState<(LogConflictResponse & { request: LogSave })>();
  const [choices, setChoices] = useState<Partial<Record<HealthField, LogResolution>>>({});
  const conflictTitle = useRef<HTMLHeadingElement>(null);
  const todayFormTitle = useRef<HTMLHeadingElement>(null);
  const todayAction = useRef<HTMLButtonElement>(null);
  const wasEditingToday = useRef(false);
  const [savedLog, setSavedLog] = useState(false);
  const [showGoals, setShowGoals] = useState(false);
  const [requestedView, setViewMode] = useUrlView(healthViews, 'today');
  const viewMode = requestedView === 'trends' || requestedView === 'summary' ? 'insights' : requestedView;
  const queryClient = useQueryClient();
  const today = useLocalCalendarDate();

  const year = useHistoryYear()?.year ?? null;
  const logYear = viewMode === 'logs' ? year : null;
  const { data: healthLogs, isLoading, error } = useQuery({
    queryKey: logYear === null ? ['health'] : ['health', logYear],
    queryFn: ({ signal }) => fetchHistory<HealthLog>('/health', logYear, signal),
    enabled: viewMode === 'today' || viewMode === 'logs',
  });

  const { data: healthGoals, isLoading: goalsLoading, error: goalsError } = useQuery({
    queryKey: ['health-goals'],
    queryFn: () => api.get<HealthGoal[]>('/health-goals').then(res => res.data),
    enabled: viewMode === 'goals',
  });

  const todayLog = healthLogs?.find(log => log.logged_on.slice(0, 10) === today);
  const showForm = formView === viewMode;
  const isToday = viewMode === 'today';
  const editingToday = isToday && showForm;
  const todayReady = isToday && !isLoading && !error;
  useEffect(() => {
    if (editingToday) todayFormTitle.current?.focus();
    else if (isToday && wasEditingToday.current) todayAction.current?.focus();
    wasEditingToday.current = editingToday;
  }, [editingToday, isToday]);
  const { register, handleSubmit, reset, control } = useForm<HealthLogForm>();
  const initialLog = useRef<HealthLogForm>();
  const editedLog = useWatch({ control });
  const logWarning = showForm && initialLog.current && (Object.keys(initialLog.current) as (keyof HealthLogForm)[]).some(key =>
    normalizedLogField(editedLog[key]) !== normalizedLogField(initialLog.current?.[key])) ? 'Discard unsaved health log changes?' : null;
  const discardLog = () => { reset(); setConflict(undefined); setFormView(null); };
  const confirmDraftDiscard = useConfirmDraftDiscard();
  useDraftNavigationWarning(logWarning, discardLog);

  const saveMutation = useMutation({
    mutationFn: async ({ date, ...body }: LogSave) =>
      (await api.patch<HealthLog>(`/health/by-date/${date}`, body)).data,
    onError: (error, request) => {
      if (isAxiosError<LogConflictResponse>(error) && error.response?.status === 409 && error.response.data.conflicts?.length) {
        setChoices({});
        setConflict({ ...error.response.data, request });
      }
    },
    onSuccess: saved => {
      queryClient.setQueryData<HealthLog[]>(['health'], previous => [
        saved, ...(previous ?? []).filter(log => log.id !== saved.id),
      ].sort((a, b) => b.logged_on.localeCompare(a.logged_on)).slice(0, 50));
      queryClient.invalidateQueries({ queryKey: ['health'] });
      reset();
      setConflict(undefined);
      setSavedLog(true);
      setFormView(null);
    },
  });
  useEffect(() => { if (conflict) conflictTitle.current?.focus(); }, [conflict]);

  const saveDraft = handleSubmit(data => {
    const changes: LogChanges = {};
    for (const field of Object.keys(healthFieldLabels) as HealthField[]) {
      const before = normalizedLogField(initialLog.current?.[field]);
      const after = normalizedLogField(data[field]);
      if (before !== after) changes[field] = { before, after };
    }
    saveMutation.mutate({ date: data.logged_on, log_id: editingLog, changes });
  });
  const allConflictsResolved = conflict?.conflicts.every(({ field }) => choices[field]);
  const saveResolvedDraft = () => {
    if (!conflict || !allConflictsResolved) return;
    const changes = { ...conflict.request.changes };
    for (const { field, saved, draft } of conflict.conflicts) {
      changes[field] = { before: saved, after: choices[field] === 'saved' ? saved : draft };
    }
    saveMutation.mutate({ date: conflict.request.date, log_id: conflict.log_id, changes });
  };
  const openLog = (view: 'today' | 'logs', log?: HealthLog) => {
    saveMutation.reset();
    setSavedLog(false);
    setConflict(undefined);
    setEditingLog(log?.id);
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
  useEffect(() => {
    if (hash !== '#log-today' || viewMode !== 'today' || !healthLogs || error || isLoading) return;
    navigate({ pathname, search }, { replace: true });
    if (!showForm) openLog('today', todayLog);
  });

  const moodField = <div className="form-group">
    <label htmlFor="health-log-mood">Mood</label>
    <select id="health-log-mood" {...register('mood')}>
      <option value="">Select mood</option>
      {healthMoods.map(([value, name]) => <option key={value} value={value}>{value} {name}</option>)}
    </select>
  </div>;

  return (
    <div className={isToday ? 'health health-today-page' : 'health'}>
      <div className="page-header history-heading">
        <div><h1>Health</h1>
          {isToday && <p>Check in, review what you recorded, and keep track of your goals.</p>}
        </div>
        {viewMode === 'logs' && <HistoryYearPicker />}
      </div>
      <nav className="daily-views health-views" aria-label="Health views">
        {primaryHealthViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          disabled={saveMutation.isPending} onClick={() => setViewMode(view.id)}>{view.label}</button>)}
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
            <button type="button" onClick={() => setShowGoals(true)} className="btn-primary">Add goal</button>}
      </div>

      {logView && isLoading && <LoadingSpinner message="Loading health logs..." />}
      {logView && error && <ErrorMessage message="Could not load health logs." onRetry={() => queryClient.invalidateQueries({ queryKey: ['health'] })} />}
      {viewMode === 'insights' && <HealthInsights today={today} />}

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
                <div key={goal.id} id={`health-goal-${goal.id}`} tabIndex={params.get('goal') === goal.id ? -1 : undefined}
                  ref={element => { if (params.get('goal') === goal.id) element?.focus(); }}><HealthGoalCard
                  key={goal.id}
                  goal={goal}
                  onUpdate={() => queryClient.invalidateQueries({ queryKey: ['health-goals'] })}
                  onDelete={() => queryClient.invalidateQueries({ queryKey: ['health-goals'] })}
                /></div>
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
            />
          )}
        </div>
      )}

      <div className={isToday ? 'health-today-workspace' : undefined}>
      {todayReady && !showForm && <HealthTodaySummary today={today} log={todayLog} saved={savedLog}
        actionRef={todayAction} onOpen={() => openLog('today', todayLog)} />}
      {logView && showForm && (
        <form onSubmit={event => {
          if (saveMutation.isPending || conflict) {
            event.preventDefault();
            if (!saveMutation.isPending) saveResolvedDraft();
          } else void saveDraft(event);
        }} className="health-form">
          <h2 ref={editingToday ? todayFormTitle : undefined} tabIndex={editingToday ? -1 : undefined}>
            {editingToday ? (editingLog ? 'Edit today’s log' : 'Log today') : (editingLog ? 'Edit health log' : 'Add past log')}
          </h2>
          {editingToday && <p className="health-log-hint">Log only what you want to track.</p>}
          <fieldset className="health-log-fields" disabled={saveMutation.isPending || !!conflict} hidden={!!conflict}>
          <div className="form-group">
            <label htmlFor="health-log-date">Date</label>
            <input
              id="health-log-date"
              type="date"
              max={today}
              required
              readOnly={formView === 'today' || !!editingLog}
              {...register('logged_on', { required: true })}
            />
          </div>
          {!editingToday && <div className="form-group">
            <label htmlFor="health-log-exercise">Exercise</label>
            <textarea
              id="health-log-exercise"
              rows={2}
              placeholder="What exercise did you do?"
              {...register('exercise')}
            />
          </div>}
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
            {editingToday && moodField}
          </div>
          {editingToday && <div className="form-group">
            <label htmlFor="health-log-exercise">Exercise</label>
            <textarea id="health-log-exercise" rows={2} placeholder="What exercise did you do?" {...register('exercise')} />
          </div>}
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
            <summary>{editingToday ? 'Nutrition, vitals, and wellbeing' : 'Nutrition, vitals, and mood'}</summary>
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
              {!editingToday && moodField}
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
          </fieldset>
          {conflict && (
            <section aria-labelledby="health-conflict-title" className="health-log-conflict">
              <h3 id="health-conflict-title" tabIndex={-1} ref={conflictTitle}>Which values do you want to keep?</h3>
              <p>This log changed since you opened it. Nothing from this save was applied. Choose a value for each field below.</p>
              {conflict.conflicts.map(({ field, saved, draft }) => (
                <fieldset key={field} disabled={saveMutation.isPending}>
                  <legend>{healthFieldLabels[field]}</legend>
                  {([['saved', 'Keep saved value', saved], ['draft', 'Keep my value', draft]] as const).map(([choice, label, value]) => (
                    <label key={choice}>
                      <input type="radio" name={`health-conflict-${field}`} checked={choices[field] === choice}
                        onChange={() => setChoices(current => ({ ...current, [field]: choice }))} />
                      <span>{label}: <strong>{value ?? 'Not logged'}</strong></span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </section>
          )}
          {saveMutation.isError && !(isAxiosError(saveMutation.error) && saveMutation.error.response?.status === 409 && conflict) &&
            <ErrorMessage message={isAxiosError(saveMutation.error) && saveMutation.error.response?.status === 404
              ? 'This health log no longer exists. Your entries are still here.'
              : 'Could not save your health log. Your entries are still here; try again.'} />}
          <div className="daily-actions">
            <button type="submit" className="btn-primary" disabled={saveMutation.isPending || (!!conflict && !allConflictsResolved)}>
              {saveMutation.isPending ? 'Saving...' : conflict ? 'Save choices' : editingLog ? 'Update log' : 'Save log'}
            </button>
            {conflict && <button type="button" className="btn-secondary" disabled={saveMutation.isPending}
              onClick={() => { setConflict(undefined); saveMutation.reset(); }}>Back to editing</button>}
            <button type="button" className="btn-secondary" disabled={saveMutation.isPending}
              onClick={() => confirmDraftDiscard(logWarning, discardLog)}>Cancel</button>
          </div>
        </form>
      )}
      {todayReady && <HealthRecentCheckIns today={today} logs={healthLogs ?? []} />}
      </div>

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
