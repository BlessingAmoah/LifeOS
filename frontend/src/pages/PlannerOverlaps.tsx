import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const same = params.get('group') === 'same';
  const dismissed = params.get('dismissed') === 'true';
  const requested = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(requested) && requested >= 1 && requested <= 10000 ? requested : 1;
  const overlaps = useQuery({ queryKey: ['planner-overlaps', userId, page, same, dismissed],
    queryFn: async ({ signal }) => (await api.get<{ rows: Pair[]; more: boolean }>('/planner-activities/overlaps',
      { signal, params: { page, group: same ? 'same' : 'cross', dismissed } })).data,
  });
  const decision = useMutation({
    mutationFn: ({ task, habit, keepBoth }: Pair & { keepBoth: boolean }) => api.put('/planner-activities/overlap-decision',
      { first: { kind: task.kind, id: task.id }, second: { kind: habit.kind, id: habit.id }, dismissed: keepBoth }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['planner-overlaps', userId] }),
  });
  const filters = (group: boolean, saved: boolean, targetPage = 1) => {
    const next = new URLSearchParams(plannerOverlapsLink(targetPage).search);
    if (group) next.set('group', 'same');
    if (saved) next.set('dismissed', 'true');
    return next;
  };
  const pageLink = (targetPage: number) => ({ ...plannerOverlapsLink(targetPage), search: filters(same, dismissed, targetPage).toString() });
  const detail = (entry: Activity) => <small>{entry.kind === 'habit' ? 'Habit' : entry.kind === 'series' ? 'Recurring task' : 'Task'}
    {entry.frequency && ` · ${entry.frequency}`}{entry.done && ' · Completed'}
    {entry.day && <> · <time dateTime={entry.day}>{entry.day}</time></>}</small>;
  return <section aria-labelledby="planner-overlaps">
    <h2 id="planner-overlaps">Review overlaps</h2>
    <p>Matching names are suggestions only. Compare schedules and history before choosing which record to keep.</p>
    <div className="planner-add-actions">
      <label>Match type <select value={same ? 'same' : 'cross'} onChange={event => setParams(filters(event.target.value === 'same', dismissed))}>
        <option value="cross">Tasks and habits</option><option value="same">Same type</option>
      </select></label>
      <button type="button" className={dismissed ? 'btn-primary' : 'btn-secondary'} aria-pressed={dismissed}
        onClick={() => setParams(filters(same, !dismissed))}>Show kept pairs</button>
    </div>
    {decision.isError && <ErrorMessage message="Could not save the overlap decision. Try again." />}
    {decision.isSuccess && <p role="status">{decision.variables.keepBoth ? 'Both records kept.' : 'Pair returned to review.'}</p>}
    {overlaps.isPending && <p role="status">Looking for overlaps…</p>}
    {overlaps.isError && <ErrorMessage message="Could not check for overlaps." onRetry={() => void overlaps.refetch()} />}
    {overlaps.isSuccess && (!overlaps.data.rows.length ? <p>No overlaps found on this page.</p> :
      <ul className="planner-rows planner-conversion-history" role="list">
        {overlaps.data.rows.map(({ task, habit }) => <li key={`${task.kind}:${task.id}:${habit.kind}:${habit.id}`}>
          <strong>{task.title}</strong>
          {detail(task)}
          <strong>{habit.title}</strong>
          {detail(habit)}
          <div className="planner-add-actions">
            {!dismissed && <>
              <PlannerConversionButton kind={habit.kind} id={habit.id} keep={task} choice={same ? 'Keep first record' : undefined} />
              <PlannerConversionButton kind={task.kind} id={task.id} keep={habit} choice={same ? 'Keep second record' : undefined} />
            </>}
            <button type="button" className="btn-secondary" disabled={decision.isPending}
              onClick={() => decision.mutate({ task, habit, keepBoth: !dismissed })}>{dismissed ? 'Return to review' : 'Keep both'}</button>
          </div>
        </li>)}
      </ul>)}
    {(page > 1 || overlaps.data?.more) && <nav aria-label="Overlap review pages" className="planner-tabs">
      {page > 1 && <Link to={pageLink(page - 1)}>Previous page</Link>}
      {overlaps.data?.more && page < 10000 && <Link to={pageLink(page + 1)}>Next page</Link>}
    </nav>}
  </section>;
}
