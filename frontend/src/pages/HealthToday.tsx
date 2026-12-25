import { format, parseISO } from 'date-fns';
import type { Ref } from 'react';
import DetailPanel from '../components/DetailPanel';
import type { HealthLog } from './Health';

export const healthMoods = [
  ['😊', 'Happy'], ['😌', 'Calm'], ['😔', 'Sad'], ['😰', 'Anxious'],
  ['😴', 'Tired'], ['😤', 'Frustrated'], ['😃', 'Excited'], ['😑', 'Neutral'],
] as const;

const moodLabel = (mood: HealthLog['mood']) => healthMoods.find(([value]) => value === mood)?.[1] ?? mood;
const healthDate = (log: HealthLog) => log.logged_on.slice(0, 10);
const metrics = (log: HealthLog) => [
  { label: 'Sleep', value: log.sleep_hours == null ? null : `${log.sleep_hours} h` },
  { label: 'Energy', value: log.energy_level == null ? null : `${log.energy_level}/10` },
  { label: 'Mood', value: moodLabel(log.mood) || null },
];

function HealthMetrics({ log }: { log: HealthLog }) {
  return <dl className="health-today-metrics">
    {metrics(log).map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? 'Not recorded'}</dd>
    </div>)}
  </dl>;
}

export function HealthTodaySummary({ today, log, onOpen, actionRef, saved }: {
  today: string;
  log?: HealthLog;
  onOpen: () => void;
  actionRef: Ref<HTMLButtonElement>;
  saved: boolean;
}) {
  return <section className="health-today-panel" aria-labelledby="health-today-title">
    <div className="health-today-heading">
      <div>
        <h2 id="health-today-title">Today’s check-in</h2>
        <p><time dateTime={today}>{format(parseISO(today), 'EEEE, MMMM d')}</time></p>
      </div>
      <span className="health-today-status" data-logged={!!log}>{log ? 'Logged today' : 'Not logged yet'}</span>
    </div>
    {log ? <HealthMetrics log={log} />
      : <p>Start with sleep, energy, or how you feel. Log only what you want to track.</p>}
    {log?.updated_at && <p>Last saved <time dateTime={log.updated_at}>
      {format(parseISO(log.updated_at), 'MMM d, p')}
    </time></p>}
    <button ref={actionRef} type="button" className="btn-primary" onClick={onOpen}>
      {log ? 'Update today’s log' : 'Log today'}
    </button>
    <div role="status">{saved && 'Health log saved.'}</div>
  </section>;
}

export function HealthRecentCheckIns({ today, logs }: { today: string; logs: HealthLog[] }) {
  const recent = logs.filter(log => healthDate(log) < today)
    .sort((a, b) => healthDate(b).localeCompare(healthDate(a))).slice(0, 3);
  return <section className="health-today-panel health-recent-checkins" aria-labelledby="health-recent-title">
    <div>
      <h2 id="health-recent-title">Recent check-ins</h2>
      <p>A quick look at your previous logs.</p>
    </div>
    {recent.length > 0 ? <ul>
      {recent.map(log => {
        const date = healthDate(log);
        const label = format(parseISO(date), 'EEEE, MMMM d, yyyy');
        const summary = metrics(log).filter(item => item.value).map(item => `${item.label}: ${item.value}`).join(' · ');
        return <li key={log.id}>
          <DetailPanel title={label} triggerLabel={`View check-in for ${label}`} centered
            triggerClassName="btn-secondary health-recent-row" trigger={<>
              <time dateTime={date}>{label}</time><span>{summary || 'Log recorded'}</span>
            </>}>
            {() => <>
              <HealthMetrics log={log} />
              {log.exercise && <p><strong>Exercise:</strong> {log.exercise}</p>}
              {log.notes && <p><strong>Notes:</strong> {log.notes}</p>}
            </>}
          </DetailPanel>
        </li>;
      })}
    </ul> : <p>No previous check-ins yet.</p>}
  </section>;
}
