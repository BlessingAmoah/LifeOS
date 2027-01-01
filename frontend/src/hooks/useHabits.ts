import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import type { HabitLog, HabitSchedule } from '../utils/habitSchedule';

export type Habit = HabitSchedule & {
  id: string;
  name: string;
  category: string;
  identity_link: string;
  review_version?: string;
  created_at?: string;
  calendarDataWithStatus: HabitLog[];
};

export function useHabits(identity = '', enabled = true) {
  const userId = useAuthStore(auth => auth.user?.id);
  return useQuery({
    queryKey: ['habits', identity, userId],
    enabled,
    queryFn: async ({ signal }) => (await api.get<Habit[]>('/habits', {
      signal, params: { identity_link: identity || undefined },
    })).data,
  });
}
