import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';
import { plannerOverlapsLink } from '../utils/planner';
import ErrorMessage from './ErrorMessage';

type Merge = { id: string; task_title: string; habit_title: string; kept_kind: 'task' | 'habit' };
const mergeKeys = (userId?: string) => ['planner-auto-overlaps', userId];
const activityKeys = ['planner-tasks', 'habits', 'planner-overlaps', 'planner-conversions', 'global-search'];
const refreshActivities = (client: QueryClient) => Promise.all(activityKeys.map(key => client.invalidateQueries({ queryKey: [key] })));

export default function PlannerAutoOverlaps({ review }: { review: boolean }) {
  const client = useQueryClient();
  const userId = useAuthStore(auth => auth.user?.id);
  const [scanError, setScanError] = useState(false);
  const [scanRequest, setScanRequest] = useState(0);
  const [page, setPage] = useState(1);
  const currentPage = review ? page : 1;
  const pending = useQuery({
    queryKey: [...mergeKeys(userId), currentPage],
    enabled: !!userId,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ rows: Merge[]; more: boolean }>('/planner-activities/auto-overlaps',
        { signal, params: { page: currentPage } });
      return data;
    },
  });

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

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'confirm' | 'undo' }) =>
      api.put(`/planner-activities/auto-overlaps/${id}`, { decision }),
    onSuccess: async (_response, { decision }) => {
      if (decision === 'undo') await refreshActivities(client);
      await client.invalidateQueries({ queryKey: mergeKeys(userId) });
    },
  });
  const rows = pending.data?.rows ?? [];
  if (!review) return rows.length > 0 ? <p role="status">
    Planner combined high-confidence overlaps. <Link to={plannerOverlapsLink()}>Review automatic merges</Link>
  </p> : null;

  return <section aria-labelledby="planner-auto-overlap-title">
    <h2 id="planner-auto-overlap-title">Automatic merges to review</h2>
    <p>Planner keeps the Habit for equivalent recurring schedules and the Task for matching one-time items. Undo restores the archived record without changing the one that stayed active.</p>
    <button type="button" className="btn-secondary" onClick={() => setScanRequest(value => value + 1)}>Check for automatic merges</button>
    {scanError && <p role="alert">Could not check for automatic merges. Try again.</p>}
    {pending.isError && <ErrorMessage message="Could not load automatic merges." onRetry={() => void pending.refetch()} />}
    {decide.isError && <p role="alert">Could not save this merge decision. Refresh before trying again.</p>}
    {decide.isSuccess && <p role="status">{decide.variables.decision === 'undo'
      ? 'Undo complete. Both records are active again.' : 'Merge confirmed.'}</p>}
    {pending.isSuccess && (rows.length ? <ul className="planner-rows" role="list">{rows.map(row => {
      const kind = row.kept_kind === 'habit' ? 'Habit' : 'Task';
      return <li key={row.id}>
        <strong>{kind} kept: {row.kept_kind === 'habit' ? row.habit_title : row.task_title}</strong>
        <small>{row.kept_kind === 'habit' ? 'Recurring task' : 'Habit'} archived: {row.kept_kind === 'habit' ? row.task_title : row.habit_title}</small>
        <div className="planner-add-actions">
          <button type="button" className="btn-secondary" disabled={decide.isPending}
            onClick={() => decide.mutate({ id: row.id, decision: 'confirm' })}>Yes, keep as {kind.toLowerCase()}</button>
          <button type="button" className="btn-secondary" disabled={decide.isPending}
            onClick={() => decide.mutate({ id: row.id, decision: 'undo' })}>No, undo merge</button>
        </div>
      </li>;
    })}</ul> : <p>No automatic merges to review on this page.</p>)}
    {(page > 1 || pending.data?.more) && <nav aria-label="Automatic merge pages" className="planner-add-actions">
      {page > 1 && <button type="button" className="btn-secondary" onClick={() => setPage(page - 1)}>Previous merges</button>}
      {pending.data?.more && page < 10000 && <button type="button" className="btn-secondary" onClick={() => setPage(page + 1)}>Next merges</button>}
    </nav>}
  </section>;
}
