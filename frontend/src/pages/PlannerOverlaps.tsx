import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import PlannerConversionButton, { type ActivityRef } from '../components/PlannerConversionButton';
import ErrorMessage from '../components/ErrorMessage';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { plannerOverlapsLink } from '../utils/planner';

type Activity = ActivityRef & { title: string; day: string | null; frequency: string | null; done?: boolean };
type Pair = { task: Activity; habit: Activity };

export default function PlannerOverlaps() {
  const userId = useAuthStore(auth => auth.user?.id);
  const [params] = useSearchParams();
  const requested = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(requested) && requested >= 1 && requested <= 10000 ? requested : 1;
  const overlaps = useQuery({ queryKey: ['planner-overlaps', userId, page],
    queryFn: async ({ signal }) => (await api.get<{ rows: Pair[]; more: boolean }>('/planner-activities/overlaps',
      { signal, params: { page } })).data,
  });
  return <section aria-labelledby="planner-overlaps">
    <h2 id="planner-overlaps">Review overlaps</h2>
    <p>Tasks and habits with the same name may be duplicates. Keep the one you want to use. Nothing changes until you confirm.</p>
    {overlaps.isPending && <p role="status">Looking for overlaps…</p>}
    {overlaps.isError && <ErrorMessage message="Could not check for overlaps." onRetry={() => void overlaps.refetch()} />}
    {overlaps.isSuccess && (!overlaps.data.rows.length ? <p>No overlaps found on this page.</p> :
      <ul className="planner-rows planner-conversion-history" role="list">
        {overlaps.data.rows.map(({ task, habit }) => <li key={`${task.id}:${habit.id}`}>
          <strong>{task.title}</strong>
          <small>Task{task.frequency && ` · Repeats ${task.frequency}`}{task.done && ' · Completed'}{task.day && <> · <time dateTime={task.day}>{task.day}</time></>}</small>
          <strong>{habit.title}</strong>
          <small>Habit{habit.frequency && ` · ${habit.frequency}`}{habit.day && <> · <time dateTime={habit.day}>{habit.day}</time></>}</small>
          <div className="planner-add-actions">
            <PlannerConversionButton kind="habit" id={habit.id} keep={task} />
            <PlannerConversionButton kind={task.kind} id={task.id} keep={habit} />
          </div>
        </li>)}
      </ul>)}
    {(page > 1 || overlaps.data?.more) && <nav aria-label="Overlap review pages" className="planner-tabs">
      {page > 1 && <Link to={plannerOverlapsLink(page - 1)}>Previous page</Link>}
      {overlaps.data?.more && page < 10000 && <Link to={plannerOverlapsLink(page + 1)}>Next page</Link>}
    </nav>}
  </section>;
}
