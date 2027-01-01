import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { isPlannerCalendarDate } from '../utils/planner';
import { useLocalCalendarDate } from './useLocalCalendarDate';
import type { LifeArea } from '../utils/lifeAreas';

export type TaskPeriod = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'resolution' | 'todo';
export const taskRepeatRules = { daily: 'Daily', weekdays: 'Weekdays (Mon–Fri)', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' } as const;
export type TaskRepeat = keyof typeof taskRepeatRules;
export type { LifeArea };
export type GoalOutcome = 'in_progress' | 'partial' | 'completed' | 'not_completed';
// Only a goal, not a quarterly milestone, can be released.
export type GoalResult = GoalOutcome | 'released';
export type GoalQuarter = 1 | 2 | 3 | 4;
// Finance, Employment, and Health milestones may hold only a quarter target or a manual status override.
export type GoalMilestone = { quarter: GoalQuarter; title: string | null; status: GoalOutcome; target?: number | null; status_manual?: boolean };
export type Task = {
  id: string; title: string; notes: string; completed_at: string | null; due_on?: string | null;
  repeat_rule?: TaskRepeat; scheduled_on?: string; repeat_ended?: boolean; review_version?: string;
  goal_status?: 'partial' | 'not_completed' | 'released' | null;
  life_area?: LifeArea | null; goal_year?: number | null; annual_target?: string | null; milestones?: GoalMilestone[];
};
export type OverviewTask = Task & { period: TaskPeriod; starts_on: string | null };
export const plannerTasksPath = '/planner-tasks';
export const openTodosDueOn = (tasks: Task[] | undefined, date: string) =>
  tasks?.filter(task => !task.completed_at && task.due_on === date) ?? [];

export function usePlannerTasks(period: TaskPeriod, date: string, enabled = true, selection?: string | null) {
  const userId = useAuthStore(auth => auth.user?.id);
  const occurrence = period === 'todo' && selection && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.\d{4}-\d{2}-\d{2}$/i.test(selection)
    && isPlannerCalendarDate(selection.slice(-10))
    ? selection : undefined;
  return useQuery({
    queryKey: ['planner-tasks', period, period === 'resolution' ? null : date, userId, ...(occurrence ? [occurrence] : [])],
    enabled,
    queryFn: async ({ signal }) => (await api.get<Task[]>(plannerTasksPath, { signal, params: { period, date, occurrence } })).data,
  });
}

export function useTaskOverview() {
  const userId = useAuthStore(auth => auth.user?.id);
  const date = useLocalCalendarDate();
  return useQuery({
    queryKey: ['planner-tasks', 'overview', userId, date],
    queryFn: async ({ signal }) => (await api.get<OverviewTask[]>(`${plannerTasksPath}/overview`, { signal, params: { date } })).data,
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
