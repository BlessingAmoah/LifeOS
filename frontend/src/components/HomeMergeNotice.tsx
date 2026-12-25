import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { plannerAutomaticMergesLink } from '../utils/planner';
import ErrorMessage from './ErrorMessage';
import { MergePages, taskLabel, useMergeDecision, usePendingMerges, type Merge } from './PlannerMergeState';

export default function HomeMergeNotice() {
  const [page, setPage] = useState(1);
  const pending = usePendingMerges(page);
  const decide = useMergeDecision();
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (decide.isSuccess && document.activeElement === document.body) result.current?.focus();
  }, [decide.isSuccess]);
  const rows = pending.data?.rows ?? [];
  const undo = (merge: Merge) => decide.mutate({ id: merge.id, decision: 'undo' });
  if (!rows.length && page === 1 && !decide.isSuccess && !decide.isError) return null;
  const multiple = rows.length > 1 || pending.data?.more || page > 1;
  return <section className="dashboard-merge-notice" aria-label="Automatic Planner merges">
    {(rows.length > 0 || page > 1) && <div>
      <strong>{multiple ? 'Automatic merges to review' : '2 activities combined'}</strong>
      <Link to={plannerAutomaticMergesLink()} aria-label="Review automatic merges in Planner">Review</Link>
      {multiple ? <details>
        <summary>Choose a merge to undo</summary>
        {pending.isPending && <p role="status">Loading merges...</p>}
        {pending.isError && <ErrorMessage message="Could not load merges." onRetry={() => void pending.refetch()} />}
        {pending.isSuccess && !rows.length && <p>No merges on this page.</p>}
        {rows.map(row => <div key={row.id} className="dashboard-merge-pair">
          <span>{row.task_title} ({taskLabel(row)}) + {row.habit_title} (Habit)</span>
          <button type="button" className="btn-secondary" disabled={decide.isPending}
            aria-label={`Undo merge of ${row.task_title} and ${row.habit_title}`} onClick={() => undo(row)}>Undo</button>
        </div>)}
        <MergePages page={page} more={pending.data?.more} setPage={setPage} />
      </details> : <button type="button" className="btn-secondary" disabled={decide.isPending}
        onClick={() => undo(rows[0])}>Undo</button>}
    </div>}
    {decide.isError && <p role="alert">Could not undo this merge. Try again.</p>}
    {decide.isSuccess && <p ref={result} tabIndex={-1} role="status">Undo complete. Both records are active again.</p>}
  </section>;
}
