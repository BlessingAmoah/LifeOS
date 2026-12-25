import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';
import type { HealthLog } from '../pages/Health';
import api from '../services/api';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

const dateKey = (date: Date) => format(date, 'yyyy-MM-dd');
const label = (date: string, short = false) => format(parseISO(date), short ? 'MMM d' : 'MMM d, yyyy');
const daysBetween = (start: string, end: string) => differenceInCalendarDays(parseISO(end), parseISO(start));
type Dates = { start: string; end: string };
type Measurement = 'sleep_hours' | 'energy_level';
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
  const [customOpen, setCustomOpen] = useState(false);
  const [draft, setDraft] = useState<Dates>({ start: dateKey(subDays(parseISO(today), 6)), end: today });
  const [rangeError, setRangeError] = useState('');
  const from = useRef<HTMLInputElement>(null);
  useEffect(() => { if (customOpen) from.current?.focus(); }, [customOpen]);
  const isCustom = typeof range !== 'number';
  const { start, end } = isCustom ? range : { start: dateKey(subDays(parseISO(today), range - 1)), end: today };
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
    setRange(draft);
  };
  return <div className="health-insights">
    <section className="health-insights-card" aria-labelledby="health-insights-range">
      <div className="health-insights-range">
        <h2 id="health-insights-range">Date range</h2>
        <div className="health-insights-options" role="group" aria-labelledby="health-insights-range">
          {ranges.map(option => <button key={option.value} type="button" className="btn-secondary" aria-pressed={range === option.value}
            onClick={() => { setRange(option.value); setCustomOpen(false); setRangeError(''); }}>{option.label}</button>)}
          <button type="button" className="btn-secondary" aria-expanded={customOpen} aria-pressed={isCustom}
            aria-controls="health-insights-custom" onClick={() => {
              if (!customOpen && !isCustom) setDraft({ start, end });
              setCustomOpen(!customOpen);
              setRangeError('');
            }}>Custom</button>
        </div>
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
        <p>Try another date range to see recorded entries.</p></section> : <>
        <section className="health-insights-card" aria-labelledby="health-insights-metrics">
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
        <section className="health-insights-card health-insights-details" aria-label="Daily breakdown and observations">
          <details>
            <summary>Daily breakdown</summary>
            <p>Logged days in the selected range. Missing measurements are marked Not logged.</p>
            <table className="health-trend-table" aria-label="Daily sleep and energy">
              <thead><tr><th scope="col">Date</th><th scope="col">Sleep</th><th scope="col">Energy</th></tr></thead>
              <tbody>{recent.map(([day, log]) => <tr key={day}>
                <th scope="row"><time dateTime={day}>{label(day)}</time></th>
                <td>{log.sleep_hours == null ? 'Not logged' : `${Number(log.sleep_hours)} h`}</td>
                <td>{log.energy_level == null ? 'Not logged' : `${log.energy_level} / 10`}</td>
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
