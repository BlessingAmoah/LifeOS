import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { plannerOverlapsLink } from '../utils/planner';
import ErrorMessage from './ErrorMessage';
import ShortHelp from './ShortHelp';
import { mergeKeys, MergePages, refreshActivities, taskLabel, useMergeDecision, usePendingMerges } from './PlannerMergeState';

export default function PlannerAutoOverlaps({ review }: { review: boolean }) {
  const client = useQueryClient();
  const userId = useAuthStore(auth => auth.user?.id);
  const [scanError, setScanError] = useState(false);
  const [scanRequest, setScanRequest] = useState(0);
  const [page, setPage] = useState(1);
  const pending = usePendingMerges(review ? page : 1);
  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    const scan = async () => {
      if (stopped || running) return;
      running = true;
      try {
        const { data } = await api.post<{ merged: number }>('/planner-activities/auto-overlaps');
        if (stopped) return;
        setScanError(false);
        if (data.merged) {
          await refreshActivities(client);
          await client.invalidateQueries({ queryKey: mergeKeys(userId) });
        }
      } catch {
        if (!stopped) setScanError(true);
      } finally { running = false; }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void scan(); }, 300);
    };
    schedule();
    const unsubscribe = client.getQueryCache().subscribe(event => {
      if (!running && event.type === 'updated' && event.action.type === 'invalidate'
        && ['planner-tasks', 'habits'].includes(String(event.query.queryKey[0]))) schedule();
    });
    return () => { stopped = true; clearTimeout(timer); unsubscribe(); };
  }, [client, userId, scanRequest]);

  const decide = useMergeDecision();
  const rows = pending.data?.rows ?? [];
  if (!review) return rows.length > 0 ? <p role="status">
    Planner combined high-confidence overlaps. <Link to={plannerOverlapsLink()}>Review automatic merges</Link>
  </p> : null;

  const tools = <>
    <ShortHelp term="automatic merges">Planner keeps a matching recurring Habit, or keeps the Task when both records are one-time. It leaves records with conflicting history or links for review. Undo restores the archived record.</ShortHelp>
    <button type="button" className="btn-secondary" onClick={() => setScanRequest(value => value + 1)}>Check for automatic merges</button>
    {scanError && <p role="alert">Could not check for automatic merges. Try again.</p>}
  </>;
  const empty = pending.isSuccess && !rows.length;
  return <section aria-labelledby="planner-auto-overlap-title">
    <h2 id="planner-auto-overlap-title">Automatic merges to review</h2>
    {pending.isError && <ErrorMessage message="Could not load automatic merges." onRetry={() => void pending.refetch()} />}
    {decide.isError && <p role="alert">Could not save this merge decision. Refresh before trying again.</p>}
    {decide.isSuccess && <p role="status">{decide.variables.decision === 'undo'
      ? 'Undo complete. Both records are active again.' : 'Merge confirmed.'}</p>}
    {empty ? <details className="planner-empty-merges">
      <summary>No automatic merges to review on this page.</summary>
      {tools}
    </details> : <div className="planner-add-actions">{tools}</div>}
    {rows.length > 0 && <ul className="planner-rows planner-auto-merge-list" role="list">{rows.map(row => {
      const kind = row.kept_kind === 'habit' ? 'Habit' : 'Task';
      return <li key={row.id}>
        <strong>{kind} kept: {row.kept_kind === 'habit' ? row.habit_title : row.task_title}</strong>
        <small>{row.kept_kind === 'habit' ? taskLabel(row) : 'Habit'} archived: {row.kept_kind === 'habit' ? row.task_title : row.habit_title}</small>
        <div className="planner-add-actions">
          <button type="button" className="btn-secondary" disabled={decide.isPending}
            onClick={() => decide.mutate({ id: row.id, decision: 'confirm' })}>Yes, keep as {kind.toLowerCase()}</button>
          <button type="button" className="btn-secondary" disabled={decide.isPending}
            onClick={() => decide.mutate({ id: row.id, decision: 'undo' })}>No, undo merge</button>
        </div>
      </li>;
    })}</ul>}
    <MergePages page={page} more={pending.data?.more} setPage={setPage} />
  </section>;
}
