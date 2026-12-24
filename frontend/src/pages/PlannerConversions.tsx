import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import ErrorMessage from '../components/ErrorMessage';
import DetailPanel from '../components/DetailPanel';
import PlannerCheckInLink from '../components/PlannerCheckInLink';
import { conversionLogStatus, type ConversionKind, type ConversionLog } from '../components/PlannerConversionButton';
import { plannerConversionHistoryLink, plannerPaths } from '../utils/planner';

type Entry = {
  id: string; kind: ConversionKind; title: string; notes: string; day: string | null;
  completed_at: string | null; converted_at: string; category: string | null; identity_link: string | null;
  logs: ConversionLog[]; destination: string | null; destination_archived: boolean;
};

function destinationLink(entry: Entry, id: string) {
  if (entry.destination_archived) return plannerConversionHistoryLink(id);
  return entry.kind === 'task' ? { pathname: plannerPaths.habits, search: `record=${id}` }
    : { pathname: plannerPaths.tasks, search: `view=todo&task=${id}` };
}

export default function PlannerConversions() {
  const userId = useAuthStore(auth => auth.user?.id);
  const [params] = useSearchParams();
  const source = params.get('source') ?? undefined;
  const requested = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(requested) && requested >= 1 && requested <= 10000 ? requested : 1;
  const converted = useLocation().state?.converted === true;
  const history = useQuery({ queryKey: ['planner-conversions', userId, source, page],
    queryFn: async ({ signal }) => (await api.get<{ rows: Entry[]; more: boolean }>('/planner-activities/conversions',
      { signal, params: { source, page } })).data,
  });
  return <section aria-labelledby="planner-conversion-history">
    <h2 id="planner-conversion-history">Conversion history</h2>
    {converted && <p role="status">Converted. The original and its history were kept.</p>}
    {source && <Link className="habit-list-link" to={plannerConversionHistoryLink()}>All conversions</Link>}
    {history.isPending && <p role="status">Loading conversions…</p>}
    {history.isError && <ErrorMessage message="Could not load conversion history." onRetry={() => void history.refetch()} />}
    {history.isSuccess && (!history.data.rows.length ? <p>{source ? 'This conversion is not available.' : 'No conversions on this page.'}</p> :
      <ul className="planner-rows planner-conversion-history" role="list">
        {history.data.rows.map(entry => <li key={`${entry.kind}:${entry.id}`}>
          <strong>{entry.title}</strong>
          <small>{entry.kind === 'task' ? 'Task → Habit' : 'Habit → Task'} · Converted on <time dateTime={entry.converted_at}>
            {new Date(entry.converted_at).toLocaleDateString()}</time></small>
          {entry.day && <p>Original date: <time dateTime={entry.day}>{entry.day}</time></p>}
          {entry.completed_at && <p>Task completed on <time dateTime={entry.completed_at}>
            {new Date(entry.completed_at).toLocaleDateString()}</time></p>}
          {entry.notes && <p>{entry.notes}</p>}
          {entry.category && <p>Category: {entry.category}</p>}
          {entry.identity_link && <p>{entry.identity_link}</p>}
          {entry.kind === 'habit' && (entry.logs.length ? <ul aria-label="Original check-ins">
            {entry.logs.map(log => <li key={log.day}><time dateTime={log.day}>{log.day}</time> · {conversionLogStatus[log.status]}
              {' '}<DetailPanel title={`${entry.title} · ${log.day}`} trigger="Linked record"
                triggerLabel={`Linked record for ${entry.title} on ${log.day}`} centered>
                {() => <PlannerCheckInLink habitId={entry.id} day={log.day} readOnly />}
              </DetailPanel>
            </li>)}
          </ul> : <p>No original check-ins.</p>)}
          {entry.destination ? <Link className="planner-detail planner-task-link" to={destinationLink(entry, entry.destination)}>
            {entry.destination_archived ? 'View next conversion' : entry.kind === 'task' ? 'Open new habit' : 'Open new task'}
          </Link> : <p>The destination was deleted.</p>}
        </li>)}
      </ul>)}
    {!source && (page > 1 || history.data?.more) && <nav aria-label="Conversion history pages" className="planner-tabs">
      {page > 1 && <Link to={plannerConversionHistoryLink(undefined, page - 1)}>Previous page</Link>}
      {history.data?.more && page < 10000 && <Link to={plannerConversionHistoryLink(undefined, page + 1)}>Next page</Link>}
    </nav>}
  </section>;
}
