import { useCallback, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import type { Habit } from './useHabits';
import { useHabits } from './useHabits';
import { usePlannerTasks, type Task } from './usePlannerTasks';
import type { HabitLog } from '../utils/habitSchedule';
import { dueHabitCheckIns, todayTodoTasks } from '../utils/planner';

type HabitChange = { kind: 'habit'; habit: Habit; date: string; status: HabitLog['status'] };
type TaskChange = { kind: 'task'; task: Task; completed: boolean };
type Change = HabitChange | TaskChange;
type Undo = { key: string; title: string; reverse: () => Promise<unknown> };
const habitUndoKey = (id: string, date: string) => `habit:${id}:${date}`;

export function useDailyActivity(today: string) {
  const tasks = usePlannerTasks('daily', today);
  const todos = usePlannerTasks('todo', today);
  const habits = useHabits();
  const taskRows = [
    ...todayTodoTasks(todos.data, today).map(task => ({ task, period: 'todo' as const })),
    ...(tasks.data ?? []).map(task => ({ task, period: 'daily' as const })),
  ];
  const todayTasks = [...new Map(taskRows.map(row => [`${row.task.id}:${today}`, row])).values()];
  const due = [...new Map(dueHabitCheckIns(habits.data, today).map(row => [`${row.habit.id}:${row.dueOn}`, row])).values()];
  const checkIns = due.filter(row => row.dueOn === today);
  const catchUp = due.filter(row => row.dueOn < today && ((!row.done && !row.skipped) || row.log?.date === today));
  return {
    tasks, todos, habits, todayTasks, checkIns, catchUp,
    ready: tasks.isSuccess && todos.isSuccess && habits.isSuccess,
    tasksDone: todayTasks.filter(({ task }) => task.completed_at).length,
    habitsDone: checkIns.filter(item => item.done).length,
    habitsDue: checkIns.filter(item => !item.skipped).length,
  };
}

export function useDailyActivityController() {
  const client = useQueryClient();
  const busy = useRef(false);
  const [undoable, setUndoable] = useState<Record<string, Undo>>({});
  const [notice, setNotice] = useState<Undo>();
  const [error, setError] = useState('');
  const refresh = (kind: Change['kind']) =>
    client.invalidateQueries({ queryKey: [kind === 'task' ? 'planner-tasks' : 'habits'] });
  const taskPatch = (id: string, completed: boolean) => api.patch(`/planner-tasks/${id}/completion`, { completed });
  const habitPost = (id: string, date: string, status: HabitLog['status'], version?: string) =>
    api.post<{ id: string; version?: string }>(`/habits/${id}/logs`, {
      status, completed_on: date, expected_version: version,
    });
  const keyOf = (change: Change) => change.kind === 'task' ? `task:${change.task.id}` : habitUndoKey(change.habit.id, change.date);
  const mutation = useMutation({
    mutationFn: async (action: { change: Change } | { undo: Undo }) => {
      if ('undo' in action) {
        await action.undo.reverse();
        await refresh(action.undo.key.startsWith('task:') ? 'task' : 'habit');
        return { remove: action.undo.key };
      }
      const { change } = action;
      const key = keyOf(change);
      let entry: Undo | undefined;
      if (change.kind === 'task') {
        await taskPatch(change.task.id, change.completed);
        if (change.completed) entry = { key, title: change.task.title, reverse: () => taskPatch(change.task.id, false) };
      } else {
        const { habit, date, status } = change;
        const previous = habit.calendarDataWithStatus?.find(log => log.date === date);
        const { data } = await habitPost(habit.id, date, status);
        if (status !== 'not_completed' && (previous || data?.id)) {
          entry = { key, title: habit.name, reverse: () => previous
            ? habitPost(habit.id, date, previous.status, data?.version)
            : api.delete(`/habits/${habit.id}/logs/${data.id}`, { params: { expected_version: data.version } }) };
        }
      }
      await refresh(change.kind);
      return { remove: key, entry };
    },
    onSuccess: ({ remove, entry }) => {
      setUndoable(current => {
        const next = { ...current };
        delete next[remove];
        if (entry) next[entry.key] = entry;
        return next;
      });
      setNotice(entry);
    },
    onError: (failure, action) => {
      if ('undo' in action && isAxiosError(failure) && failure.response?.status === 409) {
        const { key } = action.undo;
        setUndoable(({ [key]: _entry, ...remaining }) => remaining);
        setNotice(undefined);
        setError('This activity changed after it was saved. Undo did not overwrite the newer change.');
        void refresh(key.startsWith('task:') ? 'task' : 'habit');
      } else setError('undo' in action ? 'Could not undo the change. Try Undo again.' : 'Could not save the change. Try again.');
    },
    onSettled: () => { busy.current = false; },
  });
  const run = (action: { change: Change } | { undo: Undo }) => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    mutation.mutate(action);
  };
  const dismiss = useCallback(() => setNotice(undefined), []);
  return {
    busy: mutation.isPending, error, notice, dismiss,
    undo: (key: string) => { const entry = undoable[key]; if (entry) run({ undo: entry }); },
    changeTask: (task: Task, completed: boolean) => run({ change: { kind: 'task', task, completed } }),
    changeHabit: (habit: Habit, date: string, status: HabitLog['status'], replaceStatus = false) => {
      const entry = undoable[habitUndoKey(habit.id, date)];
      if (status === 'not_completed' && entry && !replaceStatus) run({ undo: entry });
      else run({ change: { kind: 'habit', habit, date, status } });
    },
  };
}
