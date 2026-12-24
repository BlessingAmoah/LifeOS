import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';

export type TaskPeriod = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'resolution' | 'todo';
export type Task = { id: string; title: string; notes: string; completed_at: string | null; due_on?: string | null };
export type OverviewTask = Task & { period: TaskPeriod; starts_on: string | null };
export const plannerTasksPath = '/planner-tasks';
export const openTodosDueOn = (tasks: Task[] | undefined, date: string) =>
  tasks?.filter(task => !task.completed_at && task.due_on === date) ?? [];

export function usePlannerTasks(period: TaskPeriod, date: string, enabled = true) {
  const userId = useAuthStore(auth => auth.user?.id);
  return useQuery({
    queryKey: ['planner-tasks', period, period === 'resolution' || period === 'todo' ? null : date, userId],
    enabled,
    queryFn: async ({ signal }) => (await api.get<Task[]>(plannerTasksPath, { signal, params: { period, date } })).data,
  });
}

export function useTaskOverview() {
  const userId = useAuthStore(auth => auth.user?.id);
  return useQuery({
    queryKey: ['planner-tasks', 'overview', userId],
    queryFn: async ({ signal }) => (await api.get<OverviewTask[]>(`${plannerTasksPath}/overview`, { signal })).data,
  });
}

export function useCalendarTasks(from: string, to: string, enabled: boolean) {
  const userId = useAuthStore(auth => auth.user?.id);
  return useQuery({
    queryKey: ['planner-tasks', 'calendar', from, to, userId],
    enabled,
    queryFn: async ({ signal }) =>
      (await api.get<OverviewTask[]>(`${plannerTasksPath}/calendar`, { signal, params: { from, to } })).data,
  });
}

export function useTaskCompletion() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      api.patch(`${plannerTasksPath}/${id}/completion`, { completed }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['planner-tasks'] }),
  });
}
