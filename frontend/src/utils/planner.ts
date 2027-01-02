import { isValid, parseISO } from 'date-fns';
import type { Habit } from '../hooks/useHabits';
import type { Task } from '../hooks/usePlannerTasks';
import { habitCheckIn } from './habitSchedule';

export const plannerPaths = {
  today: '/dashboard/planner',
  tasks: '/dashboard/planner/tasks',
  habits: '/dashboard/planner/habits',
  calendar: '/dashboard/planner/calendar',
  shopping: '/dashboard/planner/shopping',
} as const;

export const seriesOf = (task: Task) => task.repeat_rule ? task.id.split('.')[0] : task.id;
export const isOverdue = (task: Task, today: string) => !task.completed_at && !!task.due_on && task.due_on < today;
/** The number of overdue rows: each repeating task counts once however many times it was missed. */
export const overdueCount = (tasks: Task[] | undefined, today: string) =>
  new Set(tasks?.filter(task => isOverdue(task, today)).map(seriesOf)).size;

export function dueHabitCheckIns(habits: Habit[] | undefined, date: string) {
  return (habits ?? []).flatMap(habit => {
    const state = habitCheckIn(habit, habit.calendarDataWithStatus ?? [], date);
    return state ? [{ habit, ...state }] : [];
  });
}

export function todayTodoTasks(tasks: Task[] | undefined, date: string) {
  return (tasks ?? []).filter(task => task.due_on === date);
}

export function plannerTaskLink(task: Task, period: 'daily' | 'todo', date: string) {
  return {
    pathname: plannerPaths.tasks,
    search: new URLSearchParams({ view: period, ...(period === 'daily' ? { date } : {}), task: task.id }).toString(),
  };
}

const habitFrequencies = ['weekly', 'monthly', 'quarterly', 'yearly'];

export function legacyHabitsLink(params: URLSearchParams) {
  const view = params.get('view');
  if (view === 'calendar') {
    const next = new URLSearchParams(params);
    next.set('view', 'check-ins');
    return { pathname: plannerPaths.habits, search: next.toString() };
  }
  if (view === 'today' || view === null) return { pathname: plannerPaths.today, search: 'filter=habits' };
  const next = new URLSearchParams(params);
  next.delete('view');
  if (view && habitFrequencies.includes(view)) next.set('frequency', view);
  return { pathname: plannerPaths.habits, search: next.toString() };
}

export function plannerHabitCheckInsLink(params: Record<string, string>) {
  return { pathname: plannerPaths.habits, search: new URLSearchParams({ view: 'check-ins', ...params }).toString() };
}

export function plannerHabitHistoryLink(record?: string, date?: string) {
  return {
    pathname: plannerPaths.calendar,
    search: new URLSearchParams({ mode: 'history', ...(record ? { record } : {}), ...(date ? { date } : {}) }).toString(),
  };
}

export function plannerOverlapsLink(page = 1) {
  return { pathname: plannerPaths.today, search: page > 1 ? `view=overlaps&page=${page}` : 'view=overlaps' };
}

export function plannerAutomaticMergesLink() {
  return { pathname: plannerPaths.today, search: 'view=overlaps&automatic=1' };
}

export function plannerConversionHistoryLink(source?: string, page?: number) {
  return {
    pathname: plannerPaths.today,
    search: new URLSearchParams({ view: 'conversions', ...(source ? { source } : {}), ...(page && page > 1 ? { page: String(page) } : {}) }).toString(),
  };
}

export function isPlannerCalendarDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' && date <= '9998-12-31' && isValid(parseISO(date));
}
