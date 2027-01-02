import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import ErrorMessage from '../components/ErrorMessage';
import DetailPanel from '../components/DetailPanel';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import { conversionLogStatus, type ConversionKind, type ConversionLog } from '../components/PlannerConversionButton';
import { plannerConversionHistoryLink, plannerOverlapsLink, plannerPaths } from '../utils/planner';

type Entry = {
  id: string; kind: ConversionKind; title: string; notes: string; day: string | null;
  completed_at: string | null; converted_at: string; category: string | null; identity_link: string | null;
  logs: ConversionLog[]; destination: string | null; destination_archived: boolean;
  destination_kind?: ConversionKind; destination_period?: string; destination_day?: string; frequency?: string;
  occurrences?: { day: string; scheduled: string; completed_at: string | null; title: string; notes: string; deleted: boolean }[];
};

function destinationLink(entry: Entry, id: string) {
  if (entry.destination_archived) return plannerConversionHistoryLink(id);
  if (entry.destination_kind === 'habit' || (!entry.destination_kind && entry.kind !== 'habit')) {
    return { pathname: plannerPaths.habits, search: `record=${id}` };
  }
  if (entry.destination_kind === 'series' && !entry.destination_day) {
    return { pathname: plannerPaths.tasks, search: 'view=scheduled' };
  }
  return { pathname: plannerPaths.tasks, search: new URLSearchParams({
    view: entry.destination_period ?? 'todo',
    task: entry.destination_kind === 'series' ? `${id}.${entry.destination_day}` : id,
    ...(entry.destination_day ? { date: entry.destination_day } : {}),
  }).toString() };
}

export default function PlannerConversions() {
  const userId = useAuthStore(auth => auth.user?.id);
  const [params] = useSearchParams();
  const source = params.get('source') ?? undefined;
  const requested = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(requested) && requested >= 1 && requested <= 10000 ? requested : 1;
  const state = useLocation().state;
  const history = useQuery({ queryKey: ['planner-conversions', userId, source, page],
    queryFn: async ({ signal }) => (await api.get<{ rows: Entry[]; more: boolean }>('/planner-activities/conversions',
      { signal, params: { source, page } })).data,
  });
  return <section className="planner-view-stack" aria-labelledby="planner-conversion-history">
    <header className="planner-panel">
      <h2 id="planner-conversion-history">Conversion history</h2>
      <p>See what moved, where it went, and which original records were kept.</p>
    </header>
    {state?.converted && <p role="status">Moved. The original and its history were kept.</p>}
    {state?.combined && <p role="status">Combined. The record you chose stays active; the other is saved here.</p>}
    {source && <div className="planner-add-actions">
      <Link className="habit-list-link" to={plannerConversionHistoryLink()}>All conversions</Link>
      {state?.combined && <Link className="habit-list-link" to={plannerOverlapsLink()}>Review remaining overlaps</Link>}
    </div>}
    {history.isPending && <p role="status">Loading conversions…</p>}
    {history.isError && <ErrorMessage message="Could not load conversion history." onRetry={() => void history.refetch()} />}
    {history.isSuccess && (!history.data.rows.length ? <p>{source ? 'This conversion is not available.' : 'No conversions on this page.'}</p> :
      <ul className="planner-conversion-list" role="list">
        {history.data.rows.map(entry => <li key={`${entry.kind}:${entry.id}`}>
          <div className="planner-panel-heading">
            <h3>{entry.title}</h3>
            <span className="planner-count">Converted <time dateTime={entry.converted_at}>
              {format(new Date(entry.converted_at), 'MMM d, yyyy')}</time></span>
          </div>
          <p>{entry.kind === 'habit' ? 'Habit' : entry.kind === 'series' ? 'Recurring task' : 'Task'}
            {' → '}{entry.destination_kind === 'habit' || (!entry.destination_kind && entry.kind !== 'habit') ? 'Habit' : 'Task'}</p>
          {entry.destination ? <Link className="planner-detail planner-task-link" to={destinationLink(entry, entry.destination)}>
            {entry.destination_archived ? 'View next conversion'
              : entry.destination_kind === 'habit' || (!entry.destination_kind && entry.kind !== 'habit') ? 'Open habit'
              : entry.destination_kind === 'series' && !entry.destination_day ? 'Open scheduled tasks' : 'Open task'}
          </Link> : <p>The destination was deleted.</p>}
          {entry.day && <p>Original date: <time dateTime={entry.day}>{entry.day}</time></p>}
          {entry.frequency && <p>Original repeat: {entry.frequency}</p>}
          {entry.completed_at && <p>Task completed on <time dateTime={entry.completed_at}>
            {format(new Date(entry.completed_at), 'MMM d, yyyy')}</time></p>}
          {entry.notes && <p>{entry.notes}</p>}
          {entry.category && <p>Category: {entry.category}</p>}
          {entry.identity_link && <p>{entry.identity_link}</p>}
          {entry.kind === 'habit' && (entry.logs.length ? <details className="planner-disclosure">
            <summary>Original check-ins ({entry.logs.length})</summary>
            <ul className="planner-conversion-logs" aria-label="Original check-ins" role="list">
            {entry.logs.map(log => <li key={log.day}><span><time dateTime={log.day}>{log.day}</time> · {conversionLogStatus[log.status]}</span>
              <DetailPanel title={`${entry.title} · ${log.day}`} trigger="Linked record"
                triggerLabel={`Linked record for ${entry.title} on ${log.day}`} centered>
                {() => <PlannerCheckInLink habitId={entry.id} day={log.day} readOnly />}
              </DetailPanel>
            </li>)}
            </ul>
          </details> : <p>No original check-ins.</p>)}
          {entry.kind === 'series' && (entry.occurrences?.length ? <details className="planner-disclosure">
            <summary>Saved task occurrences ({entry.occurrences.length})</summary>
            <ul>{entry.occurrences.map(occurrence => <li key={occurrence.scheduled}>
              {occurrence.title} · <time dateTime={occurrence.day}>{occurrence.day}</time>
              {occurrence.day !== occurrence.scheduled && ` (originally ${occurrence.scheduled})`}
              {occurrence.deleted ? ' · Deleted' : occurrence.completed_at ? <> · Completed on <time dateTime={occurrence.completed_at}>
                {format(new Date(occurrence.completed_at), 'MMM d, yyyy')}</time></> : ' · Not completed'}
              {occurrence.notes && <p>{occurrence.notes}</p>}
            </li>)}</ul>
          </details> : <p>No saved task occurrences.</p>)}
        </li>)}
      </ul>)}
    {!source && (page > 1 || history.data?.more) && <nav aria-label="Conversion history pages" className="planner-tabs">
      {page > 1 && <Link to={plannerConversionHistoryLink(undefined, page - 1)}>Previous page</Link>}
      {history.data?.more && page < 10000 && <Link to={plannerConversionHistoryLink(undefined, page + 1)}>Next page</Link>}
    </nav>}
  </section>;
}
