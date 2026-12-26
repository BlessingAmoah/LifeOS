import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useConfirmDraftDiscard, useDraftNavigationWarning } from '../components/DraftNavigationGuard';
import { useForm, useWatch } from 'react-hook-form';
import { isAxiosError } from 'axios';
import api from '../services/api';
import LoadingSpinner from '../components/LoadingSpinner';
import ErrorMessage from '../components/ErrorMessage';
import { useUrlView } from '../hooks/useUrlView';
import { useLocation, useNavigate } from 'react-router-dom';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';
import { fetchHistory } from '../utils/history';
import HealthInsights from '../components/HealthInsights';
import { HealthRecentCheckIns, HealthTodaySummary } from './HealthToday';
import HealthHistory, { healthHistoryAddId, healthHistoryTriggerId } from './HealthHistory';
import { healthMoods } from './HealthLogDetails';
import HealthGoals from './HealthGoals';
import './Health.css';
import './DailyCheckIn.css';

interface HealthLogForm {
  exercise: string;
  sleep_hours?: number;
  water_liters?: number;
  steps?: number;
  walked?: boolean;
  gym?: boolean;
  mobility?: boolean;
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
    : Exclude<HealthLogForm[Field], undefined> extends boolean ? boolean | null
    : string | null;
} & { id: string; updated_at?: string | null };
const logNumber = (value: number | string | null | undefined) => value == null ? undefined : Number(value);
const normalizedLogField = (value: string | number | boolean | undefined): LogValue => typeof value === 'string' ? value.trim() || null
  : value === true || (typeof value === 'number' && Number.isFinite(value)) ? value : null;
type HealthField = Exclude<keyof HealthLogForm, 'logged_on'>;
const healthFieldLabels: Record<HealthField, string> = {
  exercise: 'Exercise', sleep_hours: 'Sleep (hours)', water_liters: 'Water intake (L)', energy_level: 'Energy (1–10)', notes: 'Notes',
  steps: 'Steps for the day', walked: 'Walk', gym: 'Gym', mobility: 'Stretch or mobility',
  nutrition_notes: 'Nutrition notes', weight: 'Weight', blood_pressure_systolic: 'Systolic blood pressure (mmHg)',
  blood_pressure_diastolic: 'Diastolic blood pressure (mmHg)', heart_rate: 'Heart rate (bpm)',
  mental_health_score: 'Mental health score (1–10)', mental_health_notes: 'Mental health notes',
  mood: 'Mood', stress_level: 'Stress level (1–10)',
};
type LogValue = string | number | boolean | null;
const activityFields = ['walked', 'gym', 'mobility'] as const;
const conflictValue = (field: HealthField, value: LogValue) =>
  field === 'walked' || field === 'gym' || field === 'mobility' ? value === true ? 'Checked' : 'Not checked' : value ?? 'Not logged';
type LogChanges = Partial<Record<HealthField, { before: LogValue; after: LogValue }>>;
type LogSave = { date: string; log_id?: string; changes: LogChanges };
type LogConflict = { field: HealthField; saved: LogValue; draft: LogValue };
type LogConflictResponse = { log_id: string; conflicts: LogConflict[] };
type LogResolution = 'saved' | 'draft';
const primaryHealthViews = [
  { id: 'today', label: 'Today' }, { id: 'logs', label: 'History' }, { id: 'goals', label: 'Goals' }, { id: 'insights', label: 'Insights' },
] as const;
const healthViews = [...primaryHealthViews, { id: 'trends' }, { id: 'summary' }] as const;

const Health = () => {
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const [formView, setFormView] = useState<'today' | 'logs' | null>(null);
  const [editingLog, setEditingLog] = useState<string>();
  const [conflict, setConflict] = useState<(LogConflictResponse & { request: LogSave })>();
  const [choices, setChoices] = useState<Partial<Record<HealthField, LogResolution>>>({});
  const conflictTitle = useRef<HTMLHeadingElement>(null);
  const formTitle = useRef<HTMLHeadingElement>(null);
  const todayAction = useRef<HTMLButtonElement>(null);
  const previousFormView = useRef<typeof formView>(null);
  const [savedLog, setSavedLog] = useState(false);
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

  const todayLog = healthLogs?.find(log => log.logged_on.slice(0, 10) === today);
  const showForm = formView === viewMode;
  const isToday = viewMode === 'today';
  const isHistory = viewMode === 'logs';
  const editingToday = isToday && showForm;
  const todayReady = isToday && !isLoading && !error;
  useEffect(() => {
    if (showForm) formTitle.current?.focus();
    else if (isToday && previousFormView.current === 'today') todayAction.current?.focus();
    else if (isHistory && previousFormView.current === 'logs') {
      const logLink = editingLog ? document.getElementById(healthHistoryTriggerId(editingLog)) : null;
      (logLink ?? document.getElementById(healthHistoryAddId))?.focus();
    }
    previousFormView.current = showForm ? formView : null;
  }, [showForm, formView, isToday, isHistory, editingLog]);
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
      queryClient.invalidateQueries({ queryKey: ['health-water-goals'] });
      queryClient.invalidateQueries({ queryKey: ['health-goals'] });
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
      water_liters: logNumber(log?.water_liters), steps: logNumber(log?.steps),
      walked: !!log?.walked, gym: !!log?.gym, mobility: !!log?.mobility,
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
    <div className={`health${isToday ? ' health-today-page' : isHistory ? ' health-history-page' : ` health-${viewMode}-page`}`}>
      <div className="page-header history-heading">
        <div><h1>{viewMode === 'insights' ? 'Health Insights' : 'Health'}</h1>
          {isToday && <p>Check in, review what you recorded, and keep track of your goals.</p>}
          {isHistory && <p>Review past check-ins or fill in a day you missed.</p>}
          {viewMode === 'goals' && <p>Set goals and keep track of your progress at your own pace.</p>}
          {viewMode === 'insights' && <p>Review measurements and activity check-ins from your daily logs.</p>}
        </div>
      </div>
      <nav className="daily-views health-views" aria-label="Health views">
        {primaryHealthViews.map(view => <button key={view.id} type="button" aria-pressed={viewMode === view.id}
          disabled={saveMutation.isPending} onClick={() => setViewMode(view.id)}>{view.label}</button>)}
      </nav>
      {logView && <div className="daily-actions" />}
      {isHistory && <HealthHistory logs={healthLogs ?? []} year={year} ready={!isLoading && !error}
        editing={showForm} saved={savedLog} onOpen={log => openLog('logs', log)} />}
      {logView && isLoading && <LoadingSpinner message="Loading health logs..." />}
      {logView && error && <ErrorMessage message="Could not load health logs." onRetry={() => queryClient.invalidateQueries({ queryKey: ['health'] })} />}
      {viewMode === 'insights' && <HealthInsights today={today} />}

      {viewMode === 'goals' && <HealthGoals />}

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
          <h2 ref={formTitle} tabIndex={-1}>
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
            <div className="form-group">
              <label htmlFor="health-log-water">Water intake (L)</label>
              <input id="health-log-water" type="number" step="0.01" min="0" max="99.99" inputMode="decimal"
                placeholder="Daily total, e.g. 1.5" {...register('water_liters', { valueAsNumber: true })} />
            </div>
            <div className="form-group">
              <label htmlFor="health-log-steps">Steps for the day</label>
              <input id="health-log-steps" type="number" step="1" min="0" max="999999999" inputMode="numeric"
                placeholder="Daily total, e.g. 6500" {...register('steps', { valueAsNumber: true })} />
            </div>
            <div className="form-group">
              <label htmlFor="health-log-weight">Weight</label>
              <input id="health-log-weight" type="number" step="0.01" min="0" max="999.99" inputMode="decimal"
                aria-describedby="health-weight-unit" {...register('weight', { valueAsNumber: true })} />
              <small id="health-weight-unit">Use the same unit each time. This log does not store a weight unit.</small>
            </div>
            {editingToday && moodField}
          </div>
          <fieldset className="health-activity-checks" aria-describedby="health-activity-help">
            <legend>Movement check-ins</legend>
            <div>{activityFields.map(field => <label key={field}>
              <input type="checkbox" {...register(field)} />{healthFieldLabels[field]}
            </label>)}</div>
            <p id="health-activity-help">Check what you did that day. Each activity counts at most once per date.</p>
          </fieldset>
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

          <div style={{ borderTop: '2px solid var(--border)', paddingTop: '1rem', marginTop: '1rem' }}>
            <h4 style={{ marginBottom: '1rem', color: 'var(--link)' }}>Vitals</h4>
            <div className="form-row">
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
                      <span>{label}: <strong>{conflictValue(field, value)}</strong></span>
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

    </div>
  );
};

export default Health;
