import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuthStore } from '../context/AuthContext';

export type Merge = { id: string; task_kind: 'task' | 'series'; task_title: string; habit_title: string; kept_kind: 'task' | 'habit' };
export const mergeKeys = (userId?: string) => ['planner-auto-overlaps', userId];
export const taskLabel = (row: Merge) => row.task_kind === 'series' ? 'Recurring task' : 'Task';
const activityKeys = ['planner-tasks', 'habits', 'planner-overlaps', 'planner-conversions', 'global-search'];
export const refreshActivities = (client: QueryClient) => Promise.all(activityKeys.map(key => client.invalidateQueries({ queryKey: [key] })));

export function usePendingMerges(page: number) {
  const userId = useAuthStore(auth => auth.user?.id);
  return useQuery({
    queryKey: [...mergeKeys(userId), page],
    enabled: !!userId,
    queryFn: async ({ signal }) => {
      const { data } = await api.get<{ rows: Merge[]; more: boolean }>('/planner-activities/auto-overlaps',
        { signal, params: { page } });
      return data;
    },
  });
}

export function useMergeDecision() {
  const client = useQueryClient();
  const userId = useAuthStore(auth => auth.user?.id);
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'confirm' | 'undo' }) =>
      api.put(`/planner-activities/auto-overlaps/${id}`, { decision }),
    onSuccess: async () => {
      await Promise.all([refreshActivities(client), client.invalidateQueries({ queryKey: mergeKeys(userId) })]);
    },
  });
}

export function MergePages({ page, more, setPage }: { page: number; more?: boolean; setPage: (page: number) => void }) {
  return (page > 1 || more) && <nav aria-label="Automatic merge pages" className="planner-add-actions">
    {page > 1 && <button type="button" className="btn-secondary" onClick={() => setPage(page - 1)}>Previous merges</button>}
    {more && page < 10000 && <button type="button" className="btn-secondary" onClick={() => setPage(page + 1)}>Next merges</button>}
  </nav>;
}
