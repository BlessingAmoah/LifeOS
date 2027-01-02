import type { Task } from '../hooks/usePlannerTasks';
import { isOverdue, seriesOf } from './planner';

/** Open overdue to-dos, oldest first, with each repeat's missed occurrences folded into its latest one. */
export function overdueTasks<T extends Task>(tasks: T[] | undefined, today: string) {
  const rows = new Map<string, { task: T; earlier: T[] }>();
  for (const task of (tasks ?? []).filter(item => isOverdue(item, today)).sort((a, b) => a.due_on!.localeCompare(b.due_on!))) {
    const key = seriesOf(task), row = rows.get(key);
    rows.set(key, { task, earlier: row ? [...row.earlier, row.task] : [] });
  }
  return [...rows.values()];
}

/** Keeps only the first listed occurrence of each repeating task. */
export function firstOccurrences<T extends Task>(tasks: T[]) {
  const seen = new Set<string>();
  return tasks.filter(task => !seen.has(seriesOf(task)) && Boolean(seen.add(seriesOf(task))));
}
