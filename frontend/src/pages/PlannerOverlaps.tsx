import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ShortHelp from '../components/ShortHelp';
import { Link, useSearchParams } from 'react-router-dom';
import PlannerConversionButton, { type ActivityRef } from '../components/PlannerConversionButton';
import ErrorMessage from '../components/ErrorMessage';
import PlannerAutoOverlaps, { type useAutoOverlapScan } from '../components/PlannerAutoOverlaps';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { plannerOverlapsLink } from '../utils/planner';

type Activity = ActivityRef & { title: string; day: string | null; frequency: string | null; done?: boolean };
type Pair = { task: Activity; habit: Activity; match?: 'exact' | 'similar'; overlap?: 'date' | 'schedule'; day?: string };
type MatchGroup = 'all' | 'cross' | 'same';
const activityKey = (entry: ActivityRef) => `${entry.kind}:${entry.id}`;

function ManualComparison({ userId }: { userId: string | undefined }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState({ q: '', page: 1 });
  const [selected, setSelected] = useState<Activity[]>([]);
  const heading = useRef<HTMLElement>(null);
  const clearSelection = () => { setSelected([]); heading.current?.focus(); };
  const results = useQuery({ queryKey: ['planner-overlaps', userId, 'manual', search], enabled: Boolean(search.q),
    queryFn: async ({ signal }) => (await api.get<{ rows: Activity[]; more: boolean }>('/planner-activities/compare-candidates',
      { signal, params: search })).data,
  });
  const [first, second] = selected;
  return <details className="planner-panel planner-disclosure">
    <summary ref={heading}>Compare two activities by name</summary>
    <form className="planner-add-actions" onSubmit={event => {
      event.preventDefault();
      if (input.trim()) setSearch({ q: input.trim(), page: 1 });
    }}>
      <label>Activity name <input value={input} maxLength={160} required onChange={event => setInput(event.target.value)} /></label>
      <button type="submit" className="btn-secondary">Find activities</button>
    </form>
    {search.q && results.isPending && <p role="status">Finding activities…</p>}
    {results.isError && <ErrorMessage message="Could not find activities." onRetry={() => void results.refetch()} />}
    {results.data && (results.data.rows.length ? <ul>{results.data.rows.map(entry => <li key={activityKey(entry)}>
      <button type="button" className="btn-secondary" disabled={selected.length >= 2 || selected.some(item => activityKey(item) === activityKey(entry))}
        onClick={() => setSelected(current => [...current, entry])}>
        Select {entry.title} · {entry.kind}{entry.day && ` · ${entry.day}`}
      </button>
    </li>)}</ul> : <p>No matching activities.</p>)}
    {search.page > 1 && <button type="button" className="btn-secondary" onClick={() => setSearch(current => ({ ...current, page: current.page - 1 }))}>Previous results</button>}
    {results.data?.more && search.page < 10000 && <button type="button" className="btn-secondary"
      onClick={() => setSearch(current => ({ ...current, page: current.page + 1 }))}>Next results</button>}
    {selected.length > 0 && <ul aria-label="Selected activities">{selected.map(entry => <li key={activityKey(entry)}>
      {entry.title} · {entry.kind} <button type="button" className="btn-secondary"
        onClick={() => setSelected(current => current.filter(item => activityKey(item) !== activityKey(entry)))}>Remove {entry.title} from comparison</button>
    </li>)}</ul>}
    {first && second && <div className="planner-add-actions">
      <PlannerConversionButton key={`${activityKey(first)}:${activityKey(second)}`} {...first} keep={second} manual onWritten={clearSelection} choice="Compare selected activities" />
      <PlannerConversionButton {...first} onWritten={clearSelection} choice={`Preview moving ${first.title}`} />
      <PlannerConversionButton {...second} onWritten={clearSelection} choice={`Preview moving ${second.title}`} />
    </div>}
  </details>;
}

export default function PlannerOverlaps({ scan }: { scan: ReturnType<typeof useAutoOverlapScan> }) {
  const userId = useAuthStore(auth => auth.user?.id);
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const requestedGroup = params.get('group');
  const group = requestedGroup === 'same' || requestedGroup === 'cross' ? requestedGroup : 'all';
  const dismissed = params.get('dismissed') === 'true';
  const requested = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(requested) && requested >= 1 && requested <= 10000 ? requested : 1;
  const overlaps = useQuery({ queryKey: ['planner-overlaps', userId, page, group, dismissed],
    queryFn: async ({ signal }) => (await api.get<{ rows: Pair[]; more: boolean }>('/planner-activities/overlaps',
      { signal, params: { page, group, dismissed } })).data,
  });
  const decision = useMutation({
    mutationFn: ({ task, habit, keepBoth }: Pair & { keepBoth: boolean }) => api.put('/planner-activities/overlap-decision',
      { first: { kind: task.kind, id: task.id }, second: { kind: habit.kind, id: habit.id }, dismissed: keepBoth }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['planner-overlaps', userId] }),
  });
  const filters = (group: MatchGroup, saved: boolean, targetPage = 1) => {
    const next = new URLSearchParams(plannerOverlapsLink(targetPage).search);
    if (group !== 'all') next.set('group', group);
    if (saved) next.set('dismissed', 'true');
    if (params.get('automatic') === '1') next.set('automatic', '1');
    return next;
  };
  const pageLink = (targetPage: number) => ({ ...plannerOverlapsLink(targetPage), search: filters(group, dismissed, targetPage).toString() });
  const detail = (entry: Activity) => <small>{entry.kind === 'habit' ? 'Habit' : entry.kind === 'series' ? 'Recurring task' : 'Task'}
    {entry.frequency && ` · ${entry.frequency}`}{entry.done && ' · Completed'}
    {' · '}{entry.day ? <time dateTime={entry.day}>{entry.day}</time> : 'No scheduled date'}</small>;
  return <section className="planner-view-stack" aria-labelledby="planner-overlaps">
    <header className="planner-panel">
    <div className="planner-review-heading">
      <h2 id="planner-overlaps">Review overlaps</h2>
      <ShortHelp term="overlap suggestions">Suggestions have similar names and share a date or repeat schedule. Safe Task–Habit duplicates appear under Automatic merges. Compare any remaining pair before choosing which record to keep.</ShortHelp>
    </div>
    <p>Compare two records before deciding what to keep. Opening a comparison does not change either record.</p>
    </header>
    <section className="planner-panel planner-panel-accent" aria-labelledby="planner-overlap-pairs">
    <h3 id="planner-overlap-pairs">{dismissed ? 'Kept pairs' : 'Needs review'}{overlaps.data && ` (${overlaps.data.rows.length})`}</h3>
    <div className="planner-add-actions">
      <label>Match type <select value={group} onChange={event => setParams(filters(event.target.value as MatchGroup, dismissed))}>
        <option value="all">All activities</option><option value="cross">Tasks and habits</option><option value="same">Same type</option>
      </select></label>
      <button type="button" className={dismissed ? 'btn-primary' : 'btn-secondary'} aria-pressed={dismissed}
        onClick={() => setParams(filters(group, !dismissed))}>Show kept pairs</button>
    </div>
    {decision.isError && <ErrorMessage message="Could not save the overlap decision. Try again." />}
    {decision.isSuccess && <p role="status">{decision.variables.keepBoth ? 'Both records kept.' : 'Pair returned to review.'}</p>}
    {overlaps.isPending && <p role="status">Looking for overlaps…</p>}
    {overlaps.isError && <ErrorMessage message="Could not check for overlaps." onRetry={() => void overlaps.refetch()} />}
    {overlaps.isSuccess && (!overlaps.data.rows.length ? <p>No overlaps found on this page.</p> :
      <ul className="planner-rows planner-overlap-pairs" role="list">
        {overlaps.data.rows.map(({ task, habit, match, overlap, day }) => <li key={`${task.kind}:${task.id}:${habit.kind}:${habit.id}`}>
          <div className="planner-overlap-label">
            <strong data-similar={match === 'similar' || undefined}>{match === 'similar' ? 'Similar names' : 'Exact name match'}</strong>
            {overlap === 'schedule' ? <small>Same repeat schedule</small>
              : day && <small>Same day: <time dateTime={day}>{day}</time></small>}
          </div>
          <div className="planner-overlap-records">
            {[task, habit].map((entry, index) => <div key={`${entry.kind}:${entry.id}`}>
              <small className="planner-overlap-position">{index === 0 ? 'First activity' : 'Second activity'}</small>
              <strong>{entry.title}</strong>{detail(entry)}
            </div>)}
          </div>
          <div className="planner-add-actions">
            {dismissed ? <button type="button" className="btn-secondary" disabled={decision.isPending}
              onClick={() => decision.mutate({ task, habit, keepBoth: false })}>Return to review</button>
              : <>
                <PlannerConversionButton {...task} keep={habit} choice="Compare suggested overlap"
                  keepBoth={() => decision.mutateAsync({ task, habit, keepBoth: true })} />
                <button type="button" className="btn-secondary" disabled={decision.isPending}
                  onClick={() => decision.mutate({ task, habit, keepBoth: true })}>Keep both</button>
              </>}
          </div>
        </li>)}
      </ul>)}
    {(page > 1 || overlaps.data?.more) && <nav aria-label="Overlap review pages" className="planner-tabs">
      {page > 1 && <Link to={pageLink(page - 1)}>Previous page</Link>}
      {overlaps.data?.more && page < 10000 && <Link to={pageLink(page + 1)}>Next page</Link>}
    </nav>}
    </section>
    <PlannerAutoOverlaps {...scan} />
    <ManualComparison key={userId} userId={userId} />
  </section>;
}
