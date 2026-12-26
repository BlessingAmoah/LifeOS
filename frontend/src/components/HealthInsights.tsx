import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { differenceInCalendarDays, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear, subDays } from 'date-fns';
import { Link } from 'react-router-dom';
import type { HealthLog } from '../pages/Health';
import { activityDurationFields } from '../utils/healthActivityDuration';
import { healthGoalPeriods, type HealthGoalPeriod } from '../utils/healthGoalPeriods';
import api from '../services/api';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

const dateKey = (date: Date) => format(date, 'yyyy-MM-dd');
const label = (date: string, short = false) => format(parseISO(date), short ? 'MMM d' : 'MMM d, yyyy');
const daysBetween = (start: string, end: string) => differenceInCalendarDays(parseISO(end), parseISO(start));
type Dates = { start: string; end: string };
const measurements = {
  sleep_hours: { title: 'Sleep', unit: ' h', min: 0, max: 24 },
  energy_level: { title: 'Energy', unit: ' / 10', min: 1, max: 10 },
  steps: { title: 'Steps', unit: ' steps', min: 0, max: 0 },
  active_energy_kcal: { title: 'Move (active energy)', unit: ' kcal', min: 0, max: 0 },
  exercise_minutes: { title: 'Exercise minutes', unit: ' min', min: 0, max: 0 },
  stand_hours: { title: 'Stand hours', unit: ' h', min: 0, max: 0 },
  water_liters: { title: 'Water intake', unit: ' L', min: 0, max: 0 },
  healthy_meals_rating: { title: 'Healthy meals', unit: '/5', min: 1, max: 5 },
  weight: { title: 'Weight', unit: '', min: 0, max: 0 },
};
type Measurement = keyof typeof measurements;
const activities = { walked: 'Walking days', gym: 'Gym days', mobility: 'Stretch or mobility days' };
type Activity = keyof typeof activities;
type Metric = 'overview' | Measurement | Activity;
const isActivity = (metric: Metric): metric is Activity => metric in activities;
type InsightGoal = { id: string; title: string; period: HealthGoalPeriod; metric: Metric | null;
  target_value: number | string; current_value: number | string | null; unit: string;
  minimum_minutes?: number | null; minimum_meals_rating?: number | null };
const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
type RecordDay = [day: string, log: HealthLog];
const ranges = [{ value: 7, label: 'Last 7 days' }, { value: 30, label: 'Last 30 days' }] as const;
const reading = (log: HealthLog, field: Measurement) => log[field] == null ? null : Number(log[field]);
const timed = (field: Metric): field is 'walked' | 'gym' => field === 'walked' || field === 'gym';
const trendReading = (log: HealthLog, field: Measurement | Activity) => timed(field)
  ? log[field] && log[activityDurationFields[field]] != null ? Number(log[activityDurationFields[field]]) : null
  : field === 'mobility' ? log.mobility ? 1 : null : reading(log, field);
const metricLabel = (metric: Measurement | Activity) => isActivity(metric) ? activities[metric] : measurements[metric].title;
const supportsGoal = (metric: Metric) => metric !== 'energy_level';
const selectable = [...Object.keys(measurements), ...Object.keys(activities)] as (Measurement | Activity)[];
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

function Trend({ title, field, min, max, unit = '', records, start, end }: Dates & {
  title: string; field: Measurement | Activity; min: number; max: number; unit?: string; records: RecordDay[];
}) {
  const span = daysBetween(start, end);
  const segments: { day: string; x: number; y: number }[][] = [];
  let previous: string | undefined;
  let measurements = 0;
  for (const [day, log] of records) {
    const value = trendReading(log, field);
    if (value === null) continue;
    if (!previous || daysBetween(previous, day) !== 1) segments.push([]);
    segments[segments.length - 1].push({ day, x: span === 0 ? 300 : 5 + 590 * daysBetween(start, day) / span,
      y: 5 + 90 * (max - value) / (max - min) });
    measurements++;
    previous = day;
  }
  return <figure className="health-insights-trend">
    <figcaption><h3>{title}</h3><span>{count(measurements, 'measurement')}</span></figcaption>
    {!measurements ? <p>No {title.toLowerCase()} measurements logged.</p> :
      <div className="health-insights-chart" aria-hidden="true">
        <div className="health-insights-axis"><span>{max}{unit}</span><span>{min}{unit}</span></div>
        <svg viewBox="0 0 600 100" preserveAspectRatio="none" focusable="false">
          {[5, 50, 95].map(y => <line key={y} className="health-insights-gridline" x1={0} x2={600} y1={y} y2={y} vectorEffect="non-scaling-stroke" />)}
          {segments.map(segment => <g key={segment[0].day}>
            {segment.length > 1 && <polyline points={segment.map(({ x, y }) => `${x},${y}`).join(' ')}
              fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
            {segment.map(({ day, x, y }) => <line key={day} x1={x} x2={x + 0.01} y1={y} y2={y}
              stroke="currentColor" strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
          </g>)}
        </svg>
        <div className="health-insights-date-axis"><span>{label(start, true)}</span>{start !== end && <span>{label(end, true)}</span>}</div>
      </div>}
  </figure>;
}

function MetricTrend({ metric, records, start, end }: Dates & { metric: Measurement | Activity; records: RecordDay[] }) {
  const scale = isActivity(metric) ? { min: 0, max: timed(metric) ? 0 : 1, unit: timed(metric) ? ' min' : '' } : measurements[metric];
  const max = scale.max || records.reduce((limit, [, log]) => Math.max(limit, trendReading(log, metric) ?? 0), 1);
  return <Trend title={metric === 'gym' ? 'Gym minutes' : metric === 'walked' ? 'Walking minutes' : metricLabel(metric)}
    field={metric} min={scale.min} max={max} unit={metric === 'healthy_meals_rating' ? '' : scale.unit}
    records={records} start={start} end={end} />;
}

function breakdownReading(log: HealthLog, metric: Measurement | Activity) {
  const value = trendReading(log, metric);
  if (isActivity(metric)) return log[metric]
    ? timed(metric) && value !== null ? `${fmt.format(value)} min` : 'Checked'
    : 'Not checked';
  return value == null ? metric === 'healthy_meals_rating' ? 'Not rated' : 'Not logged' : `${fmt.format(value)}${measurements[metric].unit}`;
}

function breakdownStatus(log: HealthLog, metric: Measurement | Activity, goal: InsightGoal) {
  const value = trendReading(log, metric);
  if (goal.minimum_meals_rating != null) return value == null ? '—'
    : value >= goal.minimum_meals_rating ? 'Counts toward goal' : 'Below target';
  if (goal.minimum_minutes != null && isActivity(metric)) return !log[metric] ? 'Not checked'
    : value == null ? 'Duration needed' : value >= goal.minimum_minutes ? 'Counts toward goal' : 'Below target';
  if (isActivity(metric)) return log[metric] ? 'Counts toward goal' : 'Not checked';
  if (metric === 'weight') return value == null ? '—' : 'Counts toward goal';
  return value == null ? '—' : value >= Number(goal.target_value) ? 'Target reached' : 'Below target';
}

export default function HealthInsights({ today }: { today: string }) {
  const [range, setRange] = useState<7 | 30 | Dates>(7);
  const [calendar, setCalendar] = useState<HealthGoalPeriod | ''>('');
  const [metric, setMetric] = useState<Metric>('overview');
  const [breakdownMetric, setBreakdownMetric] = useState<'sleep-energy' | Measurement | Activity>('sleep-energy');
  const [customOpen, setCustomOpen] = useState(false);
  const [draft, setDraft] = useState<Dates>({ start: dateKey(subDays(parseISO(today), 6)), end: today });
  const [rangeError, setRangeError] = useState('');
  const from = useRef<HTMLInputElement>(null);
  useEffect(() => { if (customOpen) from.current?.focus(); }, [customOpen]);
  const isCustom = typeof range !== 'number';
  const now = parseISO(today);
  const starts = { daily: now, weekly: startOfWeek(now, { weekStartsOn: 1 }), monthly: startOfMonth(now),
    quarterly: startOfQuarter(now), yearly: startOfYear(now) };
  const { start, end } = calendar ? { start: dateKey(starts[calendar]), end: today }
    : isCustom ? range : { start: dateKey(subDays(now, range - 1)), end: today };
  const total = daysBetween(start, end) + 1;
  const logs = useQuery({
    queryKey: ['health', 'insights', start, end],
    queryFn: async ({ signal }) => {
      const results: HealthLog[] = [];
      const limit = 100;
      for (let offset = 0; ; offset += limit) {
        const { data } = await api.get<HealthLog[]>('/health', { params: { start_date: start, end_date: end, limit, offset }, signal });
        results.push(...data);
        if (data.length < limit) return results;
      }
    },
  });
  const byDay = new Map((logs.data ?? []).map(log => [log.logged_on.slice(0, 10), log]));
  const records = [...byDay].sort(([a], [b]) => a.localeCompare(b));
  const recent = [...records].reverse();
  const notes = recent.filter(([, log]) => log.notes?.trim() || (metric === 'healthy_meals_rating' && log.nutrition_notes?.trim()));
  const metrics = metric === 'overview' || isActivity(metric) ? null : measurements[metric];
  const values = metrics ? records.flatMap(([, log]) => {
    const value = reading(log, metric as Measurement);
    return value === null ? [] : [value];
  }) : [];
  const sum = values.reduce((total, value) => total + value, 0);
  const isActivityTotal = metric === 'active_energy_kcal' || metric === 'exercise_minutes' || metric === 'stand_hours';
  const isSum = isActivityTotal || metric === 'water_liters' || metric === 'steps';
  const activityCount = isActivity(metric) ? records.filter(([, log]) => log[metric]).length : null;
  const durations = timed(metric) ? records.flatMap(([, log]) => trendReading(log, metric) ?? []) : [];
  const progress = useQuery({
    queryKey: ['health', 'insight-goal', today],
    enabled: supportsGoal(metric) && metric !== 'water_liters',
    queryFn: async ({ signal }) => {
      const limit = 100;
      const goals: InsightGoal[] = [];
      for (let offset = 0; ; offset += limit) {
        const { data } = await api.get<InsightGoal[]>('/health-goals', { params: { status: 'active', date: today, limit, offset }, signal });
        goals.push(...data.filter(goal => goal.metric));
        if (data.length < limit) return goals;
      }
    },
  });
  const waterProgress = useQuery({
    queryKey: ['health', 'insight-goal', 'water', today],
    enabled: metric === 'overview' || metric === 'water_liters',
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ period: HealthGoalPeriod; target_liters: number | string | null; logged_liters: number | string | null }[]>(
        '/health/water-goals', { params: { date: today }, signal });
      return data.flatMap(({ period, target_liters, logged_liters }): InsightGoal[] => target_liters == null ? [] : [{
        id: `water-${period}`, title: 'Water intake', period, metric: 'water_liters', target_value: target_liters,
        current_value: logged_liters, unit: 'L',
      }]);
    },
  });
  const allGoals = [...(progress.data ?? []), ...(waterProgress.data ?? [])];
  const matchingGoals = allGoals.filter(goal => (metric === 'overview' || goal.metric === metric) && (!calendar || goal.period === calendar));
  const breakdown = metric === 'overview' ? breakdownMetric : metric;
  const breakdownGoal = breakdown === 'sleep-energy' ? undefined : allGoals.find(goal =>
    goal.metric === breakdown && (calendar ? goal.period === calendar : goal.period === 'daily'))
    ?? allGoals.find(goal => goal.metric === breakdown && (!calendar || goal.period === calendar)
      && (goal.minimum_minutes != null || goal.minimum_meals_rating != null || goal.unit === 'days'));
  const goalError = (metric !== 'water_liters' && progress.isError) || ((metric === 'overview' || metric === 'water_liters') && waterProgress.isError);
  const goalProgress = supportsGoal(metric) && <section className="health-insights-card" aria-labelledby="health-insights-goal-progress">
    <h2 id="health-insights-goal-progress">Goal progress</h2>
    {!calendar && <p>Current calendar-period progress, separate from the selected trend dates.</p>}
    {matchingGoals.map(goal => <p key={goal.id}><strong>{goal.title}:</strong>{' '}
      {goal.current_value == null ? 'Not logged' : fmt.format(Number(goal.current_value))} of {fmt.format(Number(goal.target_value))} {goal.unit}
      {goal.minimum_minutes != null && ` · At least ${goal.minimum_minutes} min per day`}
      {goal.minimum_meals_rating != null && ` · At least ${goal.minimum_meals_rating}/5 per day`}
      {goal.current_value != null && Number(goal.current_value) >= Number(goal.target_value) && ' · Target reached'}
      {!calendar && ` · ${healthGoalPeriods[goal.period]}`}</p>)}
    {goalError && <p>Could not load all matching goals.</p>}
    <Link to="/dashboard/health?view=goals">View health goals</Link>
  </section>;
  const average = (title: string, field: Measurement, suffix: string) => {
    const values = records.map(([, log]) => reading(log, field)).filter(value => value !== null);
    return { title, value: values.length ? `${(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)}${suffix}` : 'Not logged',
      caption: count(values.length, 'measurement') };
  };
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.start || !draft.end || draft.start > draft.end || draft.end > today) {
      setRangeError('Choose a start date on or before the end date, and an end date no later than today.');
      return;
    }
    setRangeError('');
    setCalendar('');
    setRange(draft);
  };
  return <div className="health-insights">
    <section className="health-insights-card" aria-labelledby="health-insights-range">
      <div className="health-insights-range">
        <h2 id="health-insights-range">Date range</h2>
        <div className="health-insights-options" role="group" aria-labelledby="health-insights-range">
          {ranges.map(option => <button key={option.value} type="button" className="btn-secondary" aria-pressed={!calendar && range === option.value}
            onClick={() => { setRange(option.value); setCalendar(''); setCustomOpen(false); setRangeError(''); }}>{option.label}</button>)}
          <button type="button" className="btn-secondary" aria-expanded={customOpen} aria-pressed={!calendar && isCustom}
            aria-controls="health-insights-custom" onClick={() => {
              if (!customOpen && !isCustom) setDraft({ start, end });
              setCustomOpen(!customOpen);
              setRangeError('');
            }}>Custom</button>
        </div>
      </div>
      <div className="health-insights-options health-insights-selectors">
        <label><span id="health-insights-metric-label">Metric</span> <select aria-labelledby="health-insights-metric-label"
          value={metric} onChange={event => setMetric(event.target.value as Metric)}>
          <option value="overview">All metrics</option>
          {Object.entries(measurements).map(([field, item]) => <option key={field} value={field}>{item.title}</option>)}
          {Object.entries(activities).map(([field, title]) => <option key={field} value={field}>{title}</option>)}
        </select></label>
        <label><span id="health-insights-calendar-label">Calendar period</span> <select aria-labelledby="health-insights-calendar-label"
          value={calendar} onChange={event => {
          setCalendar(event.target.value as typeof calendar);
          setCustomOpen(false);
          setRangeError('');
        }}>
          <option value="">Rolling or custom range</option>
          {Object.entries(healthGoalPeriods).map(([field, title]) => <option key={field} value={field}>{title}</option>)}
        </select></label>
      </div>
      <form id="health-insights-custom" hidden={!customOpen} noValidate onSubmit={apply}>
        <fieldset className="health-insights-options health-log-fields" aria-label="Custom dates">
          <label>From <input ref={from} type="date" required max={today} value={draft.start}
            onChange={event => { setDraft({ ...draft, start: event.target.value }); setRangeError(''); }} /></label>
          <label>To <input type="date" required max={today} value={draft.end}
            onChange={event => { setDraft({ ...draft, end: event.target.value }); setRangeError(''); }} /></label>
          <button type="submit" className="btn-primary">Apply range</button>
        </fieldset>
        {rangeError && <p className="health-insights-range-error" role="alert">{rangeError}</p>}
      </form>
      <p role="status">{label(start)}{start === end ? '' : ` – ${label(end)}`}
        {logs.isSuccess && ` · ${records.length} of ${count(total, 'day')} logged`}</p>
    </section>
    {logs.isPending ? <LoadingSpinner message="Loading health logs..." /> : logs.isError ?
      <ErrorMessage message="Could not load health insights." onRetry={() => void logs.refetch()} retrying={logs.isFetching} /> :
      !records.length ? <>
        <section className="health-insights-card"><h2>No health logs in this date range.</h2>
          <p>Try another date range to see recorded entries.</p></section>
        {matchingGoals.length > 0 && goalProgress}
      </> : <>
        {metric === 'overview' ? <><section className="health-insights-card" aria-labelledby="health-insights-metrics">
          <h2 id="health-insights-metrics">At a glance</h2>
          <dl className="health-insights-metrics">
            {[average('Average sleep', 'sleep_hours', ' h'), average('Average energy', 'energy_level', ' / 10'),
              { title: 'Exercise days', value: records.filter(([, log]) =>
                log.exercise_minutes == null ? log.exercise?.trim() : Number(log.exercise_minutes) > 0).length,
              caption: `Of ${count(total, 'day')} in range` },
              { title: 'Days logged', value: `${records.length} / ${total}`, caption: 'In the selected range' }]
              .map(({ title, value, caption }) => <div key={title}><dt>{title}</dt><dd><strong>{value}</strong><span>{caption}</span></dd></div>)}
          </dl>
        </section>
        <section className="health-insights-card" aria-labelledby="health-insights-trends">
          <div><h2 id="health-insights-trends">Health trends</h2>
            <p>Gaps mean no measurement. Exact values are in Daily breakdown.</p></div>
          <div className="health-insights-trends">
            {selectable.map(field => <MetricTrend key={field} metric={field} records={records} start={start} end={end} />)}
          </div>
        </section>
        </> : <section className="health-insights-card" aria-labelledby="health-selected-metric">
          <h2 id="health-selected-metric">{metrics?.title ?? (isActivity(metric) ? activities[metric] : '')}</h2>
          <dl className="health-insights-metrics">
            {isActivity(metric) ? <>
              <div><dt>Days checked</dt><dd><strong>{activityCount} of {total}</strong><span>Each date counts once</span></dd></div>
              {timed(metric) && <div><dt>Total time logged</dt><dd><strong>{durations.length
                ? `${fmt.format(durations.reduce((total, minutes) => total + minutes, 0))} min` : 'Not logged'}</strong></dd></div>}
            </> : <>
              <div><dt>{isSum ? 'Total' : 'Latest measurement'}</dt><dd><strong>{values.length ? `${fmt.format(isSum ? sum : values[values.length - 1])}${metrics?.unit}` : 'Not logged'}</strong></dd></div>
              <div><dt>Average per logged day</dt><dd><strong>{values.length ? `${fmt.format(sum / values.length)}${metrics?.unit}` : 'Not logged'}</strong></dd></div>
              <div><dt>Days with a measurement</dt><dd><strong>{values.length} of {total}</strong></dd></div>
            </>}
          </dl>
          {metric === 'weight' && <p>Weight values use the unit you logged. LifeOS does not store a weight unit.</p>}
          <p>Gaps mean no measurement. Exact values are in Daily breakdown.</p>
          <MetricTrend metric={metric} records={records} start={start} end={end} />
        </section>}
        {goalProgress}
        <section className="health-insights-card health-insights-details" aria-label="Daily breakdown and observations">
          <details>
            <summary>Daily breakdown</summary>
            <p>Logged days in the selected range. Missing readings are not counted as zero.</p>
            {metric === 'overview' && <label className="health-insights-selectors" htmlFor="health-breakdown-metric">Breakdown metric
              <select id="health-breakdown-metric" value={breakdownMetric}
                onChange={event => setBreakdownMetric(event.target.value as typeof breakdownMetric)}>
                <option value="sleep-energy">Sleep and energy</option>
                {selectable.map(field => <option key={field} value={field}>{metricLabel(field)}</option>)}
              </select>
            </label>}
            <table className="health-trend-table" aria-label={breakdown === 'sleep-energy' ? 'Daily sleep and energy' : 'Daily metric breakdown'}>
              <thead><tr><th scope="col">Date</th>{breakdown === 'sleep-energy' ? <><th scope="col">Sleep</th><th scope="col">Energy</th></>
                : <><th scope="col">{metricLabel(breakdown)}</th>{breakdownGoal && <th scope="col">Goal status</th>}</>}</tr></thead>
              <tbody>{recent.map(([day, log]) => <tr key={day}>
                <th scope="row"><time dateTime={day}>{label(day)}</time></th>
                {breakdown === 'sleep-energy' ? <><td>{breakdownReading(log, 'sleep_hours')}</td><td>{breakdownReading(log, 'energy_level')}</td></>
                  : <><td>{breakdownReading(log, breakdown)}</td>
                    {breakdownGoal && <td>{breakdownStatus(log, breakdown, breakdownGoal)}</td>}</>}
              </tr>)}</tbody>
            </table>
          </details>
          <details><summary>Notes and observations ({notes.length})</summary>
            {notes.length ? <ul>{notes.map(([day, log]) => <li key={day}>
              <time dateTime={day}>{label(day)}</time>
              {log.notes?.trim() && <p>{log.notes}</p>}
              {metric === 'healthy_meals_rating' && log.nutrition_notes?.trim() && <p>Food notes: {log.nutrition_notes}</p>}
            </li>)}</ul> : <p>No notes logged in this date range.</p>}
          </details>
        </section>
      </>}
  </div>;
}
