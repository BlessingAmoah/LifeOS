import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { differenceInCalendarDays, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear, subDays } from 'date-fns';
import { Link } from 'react-router-dom';
import type { HealthLog } from '../pages/Health';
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
  water_liters: { title: 'Water intake', unit: ' L', min: 0, max: 0 },
  weight: { title: 'Weight', unit: '', min: 0, max: 0 },
};
type Measurement = keyof typeof measurements;
const activities = { walked: 'Walking days', gym: 'Gym days', mobility: 'Stretch or mobility days' };
type Activity = keyof typeof activities;
type Metric = 'overview' | Measurement | Activity;
const isActivity = (metric: Metric): metric is Activity => metric in activities;
type InsightGoal = { id: string; title: string; period: HealthGoalPeriod; metric: string | null; target_value: number | string; unit: string };
const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
type RecordDay = [day: string, log: HealthLog];
const ranges = [{ value: 7, label: 'Last 7 days' }, { value: 30, label: 'Last 30 days' }] as const;
const reading = (log: HealthLog, field: Measurement) => log[field] == null ? null : Number(log[field]);
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

function Trend({ title, field, min, max, unit = '', records, start, end }: Dates & {
  title: string; field: Measurement; min: number; max: number; unit?: string; records: RecordDay[];
}) {
  const span = daysBetween(start, end);
  const segments: { day: string; x: number; y: number }[][] = [];
  let previous: string | undefined;
  let measurements = 0;
  for (const [day, log] of records) {
    const value = reading(log, field);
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

export default function HealthInsights({ today }: { today: string }) {
  const [range, setRange] = useState<7 | 30 | Dates>(7);
  const [calendar, setCalendar] = useState<HealthGoalPeriod | ''>('');
  const [metric, setMetric] = useState<Metric>('overview');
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
  const notes = recent.filter(([, log]) => log.notes?.trim());
  const metrics = metric === 'overview' || isActivity(metric) ? null : measurements[metric];
  const values = metrics ? records.flatMap(([, log]) => {
    const value = reading(log, metric as Measurement);
    return value === null ? [] : [value];
  }) : [];
  const sum = values.reduce((total, value) => total + value, 0);
  const isSum = metric === 'water_liters' || metric === 'steps';
  const activityCount = isActivity(metric) ? records.filter(([, log]) => log[metric]).length : null;
  const progress = useQuery({
    queryKey: ['health', 'insight-goal', metric, calendar, today],
    enabled: !!calendar && metric !== 'overview' && metric !== 'sleep_hours' && metric !== 'energy_level',
    queryFn: async ({ signal }) => {
      if (metric === 'water_liters') {
        const { data } = await api.get<{ period: HealthGoalPeriod; target_liters: number | string | null }[]>('/health/water-goals', { params: { date: today }, signal });
        const goal = data.find(item => item.period === calendar);
        return goal?.target_liters == null ? null : { title: 'Water intake', target: Number(goal.target_liters), unit: 'L' };
      }
      const limit = 100;
      for (let offset = 0; ; offset += limit) {
        const { data } = await api.get<InsightGoal[]>('/health-goals', { params: { status: 'active', date: today, limit, offset }, signal });
        const goal = data.find(item => item.metric === metric && item.period === calendar);
        if (goal) return { title: goal.title, target: Number(goal.target_value), unit: goal.unit };
        if (data.length < limit) return null;
      }
    },
  });
  const measuredProgress = activityCount ?? (metric === 'weight' ? values.length : values.length ? sum : null);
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
          <option value="overview">Overview</option>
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
      !records.length ? <section className="health-insights-card"><h2>No health logs in this date range.</h2>
        {calendar && progress.data && <p>{progress.data.title}: no logs yet · Target {fmt.format(progress.data.target)} {progress.data.unit}</p>}
        <p>Try another date range to see recorded entries.</p></section> : <>
        {metric === 'overview' ? <><section className="health-insights-card" aria-labelledby="health-insights-metrics">
          <h2 id="health-insights-metrics">At a glance</h2>
          <dl className="health-insights-metrics">
            {[average('Average sleep', 'sleep_hours', ' h'), average('Average energy', 'energy_level', ' / 10'),
              { title: 'Exercise days', value: records.filter(([, log]) => log.exercise?.trim()).length, caption: `Of ${count(total, 'day')} in range` },
              { title: 'Days logged', value: `${records.length} / ${total}`, caption: 'In the selected range' }]
              .map(({ title, value, caption }) => <div key={title}><dt>{title}</dt><dd><strong>{value}</strong><span>{caption}</span></dd></div>)}
          </dl>
        </section>
        <section className="health-insights-card" aria-labelledby="health-insights-trends">
          <div><h2 id="health-insights-trends">Sleep and energy trends</h2>
            <p>Gaps mean no measurement. Exact values are in Daily breakdown.</p></div>
          <div className="health-insights-trends">
            <Trend title="Sleep" field="sleep_hours" min={0} max={24} unit=" h" records={records} start={start} end={end} />
            <Trend title="Energy" field="energy_level" min={1} max={10} records={records} start={start} end={end} />
          </div>
        </section>
        </> : <section className="health-insights-card" aria-labelledby="health-selected-metric">
          <h2 id="health-selected-metric">{metrics?.title ?? (isActivity(metric) ? activities[metric] : '')}</h2>
          <dl className="health-insights-metrics">
            {isActivity(metric) ? <div><dt>Days checked</dt><dd><strong>{activityCount} of {total}</strong><span>Each date counts once</span></dd></div> : <>
              <div><dt>{isSum ? 'Total' : 'Latest measurement'}</dt><dd><strong>{values.length ? `${fmt.format(isSum ? sum : values[values.length - 1])}${metrics?.unit}` : 'Not logged'}</strong></dd></div>
              <div><dt>Average per logged day</dt><dd><strong>{values.length ? `${fmt.format(sum / values.length)}${metrics?.unit}` : 'Not logged'}</strong></dd></div>
              <div><dt>Days with a measurement</dt><dd><strong>{values.length} of {total}</strong></dd></div>
            </>}
          </dl>
          {metric === 'weight' && <p>Weight values use the unit you logged. LifeOS does not store a weight unit.</p>}
          {calendar && <div>
            {progress.data && <p><strong>{progress.data.title}:</strong>{' '}
              {measuredProgress == null ? 'Not logged' : fmt.format(measuredProgress)} of {fmt.format(progress.data.target)} {progress.data.unit}
              {measuredProgress != null && measuredProgress >= progress.data.target && ' · Target reached'}</p>}
            {progress.isError && <p>Could not load the matching goal.</p>}
            <Link to="/dashboard/health?view=goals">View health goals</Link>
          </div>}
          {metrics && <Trend title={metrics.title} field={metric as Measurement} min={metrics.min}
            max={metrics.max || Math.max(1, ...values)} unit={metrics.unit} records={records} start={start} end={end} />}
        </section>}
        <section className="health-insights-card health-insights-details" aria-label="Daily breakdown and observations">
          <details>
            <summary>Daily breakdown</summary>
            <p>Logged days in the selected range. Missing measurements are marked Not logged.</p>
            <table className="health-trend-table" aria-label={metric === 'overview' ? 'Daily sleep and energy' : 'Daily metric breakdown'}>
              <thead><tr><th scope="col">Date</th>{metric === 'overview' ? <><th scope="col">Sleep</th><th scope="col">Energy</th></>
                : <th scope="col">{metrics?.title ?? (isActivity(metric) ? activities[metric] : '')}</th>}</tr></thead>
              <tbody>{recent.map(([day, log]) => <tr key={day}>
                <th scope="row"><time dateTime={day}>{label(day)}</time></th>
                {metric === 'overview' ? <><td>{log.sleep_hours == null ? 'Not logged' : `${Number(log.sleep_hours)} h`}</td>
                  <td>{log.energy_level == null ? 'Not logged' : `${log.energy_level} / 10`}</td></>
                  : <td>{isActivity(metric) ? log[metric] ? 'Checked' : 'Not checked'
                    : log[metric] == null ? 'Not logged' : `${fmt.format(Number(log[metric]))}${metrics?.unit}`}</td>}
              </tr>)}</tbody>
            </table>
          </details>
          <details><summary>Notes and observations ({notes.length})</summary>
            {notes.length ? <ul>{notes.map(([day, log]) => <li key={day}>
              <time dateTime={day}>{label(day)}</time><p>{log.notes}</p>
            </li>)}</ul> : <p>No notes logged in this date range.</p>}
          </details>
        </section>
      </>}
  </div>;
}
