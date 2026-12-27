import { useState } from 'react';
import { useAuthStore } from '../context/AuthContext';
import { readLocalWorkspace, writeLocalWorkspace } from './useWorkspacePreferences';

export type PlannerLayout = 'list' | 'grid';

export function usePlannerLayout(view: 'today' | 'tasks' | 'task-plan' | 'habits' | 'standalone-tasks' | 'standalone-habits' | 'calendar-agenda' | 'calendar-day' | 'calendar-history',
  fallback: PlannerLayout = 'list') {
  const userId = useAuthStore(auth => auth.user?.id);
  const key = userId ? `lifeos-planner-${view}-layout:${userId}` : null;
  const [layout, setLayout] = useState<PlannerLayout>(() =>
    readLocalWorkspace<string>(key, fallback) === 'grid' ? 'grid' : 'list');
  return {
    layout,
    changeLayout(next: PlannerLayout) {
      setLayout(next);
      writeLocalWorkspace(key, next);
    },
  };
}
