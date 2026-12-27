import { format, parseISO } from 'date-fns';
import type { Ref } from 'react';
import DetailPanel from '../components/DetailPanel';
import type { HealthLog } from './Health';
import { healthDate, healthMetrics, HealthLogDetails, HealthMetrics, quickCheckInLabels, RecordedHealthMetrics } from './HealthLogDetails';

export function HealthTodaySummary({ today, log, onOpen, actionRef, saved }: {
  today: string;
  log?: HealthLog;
  onOpen: () => void;
  actionRef: Ref<HTMLButtonElement>;
  saved: boolean;
}) {
  const metrics = log ? healthMetrics(log) : [];
  const quick = quickCheckInLabels.flatMap(label => {
    const metric = metrics.find(item => item.label === label);
    return metric && metric.value !== null ? [metric] : [];
  });
  return <section className="health-today-panel" aria-labelledby="health-today-title">
    <div className="health-today-heading">
      <div>
        <h2 id="health-today-title">Today’s check-in</h2>
        <p><time dateTime={today}>{format(parseISO(today), 'EEEE, MMMM d')}</time></p>
      </div>
      <span className="health-today-status" data-logged={!!log}>{log ? 'Logged today' : 'Not logged yet'}</span>
    </div>
    {log ? <>
      <RecordedHealthMetrics items={quick} />
      <HealthLogDetails log={log} additionalOnly expand={quick.length === 0} />
    </> : <p>Start with whatever you want to record.</p>}
    <button ref={actionRef} type="button" className="btn-primary" onClick={onOpen}>
      {log ? 'Update today’s log' : 'Log today'}
    </button>
    {log?.updated_at && <p>Last saved <time dateTime={log.updated_at}>
      {format(parseISO(log.updated_at), 'MMM d, p')}
    </time></p>}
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
        const summary = healthMetrics(log).filter(item => item.value).map(item => `${item.label}: ${item.value}`).join(' · ');
        return <li key={log.id}>
          <DetailPanel title={label} triggerLabel={`View check-in for ${label}`} centered
            triggerClassName="btn-secondary health-recent-row" trigger={<>
              <time dateTime={date}>{label}</time><span>{summary || 'Log recorded'}</span>
            </>}>
            {() => <>
              <HealthMetrics log={log} />
              {log.exercise && <p><strong>Exercise notes:</strong> {log.exercise}</p>}
              {log.notes && <p><strong>Notes:</strong> {log.notes}</p>}
            </>}
          </DetailPanel>
        </li>;
      })}
    </ul> : <p>No previous check-ins yet.</p>}
  </section>;
}
