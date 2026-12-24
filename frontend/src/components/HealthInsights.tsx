import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { eachDayOfInterval, format, parseISO, subDays } from 'date-fns';
import type { HealthLog } from '../pages/Health';
import api from '../services/api';
import ErrorMessage from './ErrorMessage';
import LoadingSpinner from './LoadingSpinner';

const dateKey = (date: Date) => format(date, 'yyyy-MM-dd');
const label = (date: string) => format(parseISO(date), 'MMM d, yyyy');

export default function HealthInsights({ today }: { today: string }) {
  const [range, setRange] = useState('7');
  const [custom, setCustom] = useState({ start: dateKey(subDays(parseISO(today), 6)), end: today });
  const start = range === 'custom' ? custom.start : dateKey(subDays(parseISO(today), Number(range) - 1));
  const end = range === 'custom' ? custom.end : today;
  const valid = start !== '' && end !== '' && start <= end && end <= today;
  const logs = useQuery({
    queryKey: ['health', 'insights', start, end],
    enabled: valid,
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
  const days = logs.data?.length ? eachDayOfInterval({ start: parseISO(start), end: parseISO(end) }).map(dateKey) : [];
  const records = [...byDay.values()];
  const average = (field: 'sleep_hours' | 'energy_level', suffix: string) => {
    const values = records.flatMap(log => log[field] == null ? [] : [Number(log[field])]);
    return values.length ? `${(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)}${suffix}` : 'Not logged';
  };
  const notes = records.filter(log => log.notes?.trim());
  return <section className="daily-panel" aria-labelledby="health-insights-title">
    <h2 id="health-insights-title">Health Insights</h2>
    <div className="daily-actions">
      <label>Date range <select value={range} onChange={event => setRange(event.target.value)}>
        <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="custom">Custom</option>
      </select></label>
      {range === 'custom' && <>
        <label>From <input type="date" value={custom.start} max={custom.end || today}
          onChange={event => setCustom({ ...custom, start: event.target.value })} /></label>
        <label>To <input type="date" value={custom.end} min={custom.start} max={today}
          onChange={event => setCustom({ ...custom, end: event.target.value })} /></label>
      </>}
    </div>
    {!valid ? <p>Choose a valid date range ending today or earlier.</p> : <>
      <p>{label(start)} – {label(end)}</p>
      {logs.isPending ? <LoadingSpinner message="Loading health logs..." /> : logs.isError ?
        <ErrorMessage message="Could not load health insights." onRetry={() => void logs.refetch()} /> :
        !records.length ? <p>No health logs in this date range.</p> : <>
          <dl className="health-week-grid">
            <div><dt>Average sleep</dt><dd>{average('sleep_hours', ' h')}</dd></div>
            <div><dt>Average energy</dt><dd>{average('energy_level', '/10')}</dd></div>
            <div><dt>Exercise days</dt><dd>{records.filter(log => log.exercise?.trim()).length}/{days.length}</dd></div>
            <div><dt>Days logged</dt><dd>{records.length}/{days.length}</dd></div>
          </dl>
          <details open={range === '7'}>
            <summary>Daily breakdown</summary>
            <table className="health-trend-table" aria-label="Daily sleep and energy">
              <thead><tr><th scope="col">Date</th><th scope="col">Sleep (hours)</th><th scope="col">Energy (1–10)</th></tr></thead>
              <tbody>{days.map(date => {
                const log = byDay.get(date);
                return <tr key={date}>
                  <th scope="row"><time dateTime={date}>{format(parseISO(date), 'MMM d')}</time></th>
                  {([[log?.sleep_hours, 0, 24], [log?.energy_level, 1, 10]] as const).map(([value, min, max]) =>
                    <td key={max}>{value == null ? 'Not logged' : <>{value}<meter min={min} max={max} value={Number(value)} aria-hidden="true" /></>}</td>)}
                </tr>;
              })}</tbody>
            </table>
          </details>
          <details><summary>Notes and observations</summary>
            {notes.length ? <ul>{notes.map(log => <li key={log.id}><time dateTime={log.logged_on.slice(0, 10)}>
              {label(log.logged_on.slice(0, 10))}</time><p>{log.notes}</p></li>)}</ul> : <p>No notes logged in this date range.</p>}
          </details>
        </>}
    </>}
  </section>;
}
