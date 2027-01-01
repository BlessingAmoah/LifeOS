import { addDays, addMonths, format, getDaysInMonth, isWeekend, parseISO, setDate, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';

export type HabitFrequency = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type HabitSchedule = { frequency: HabitFrequency | null; recurring?: boolean; scheduled_on?: string | null; weekly_target?: number };
export type HabitLog = { date: string; status: 'completed' | 'not_completed' | 'partial' | 'not_today'; version?: string };

// Check-ins per Monday-to-Sunday week; only recurring weekly habits can ask for more than one.
export const habitTarget = (habit: HabitSchedule) =>
  habit.recurring !== false && habit.frequency === 'weekly' ? habit.weekly_target ?? 1 : 1;

export const habitWeekDone = (logs: HabitLog[], { from, until }: { from: string; until: string }, through: string) =>
  logs.filter(log => log.status === 'completed' && log.date >= from && log.date < until && log.date <= through).length;

export function habitOccurrence(habit: HabitSchedule, day: Date) {
  const date = format(day, 'yyyy-MM-dd');
  const anchorKey = habit.scheduled_on;
  const frequency = habit.frequency ?? 'daily';
  if (anchorKey && date < anchorKey) return null;
  if (habit.recurring === false && date !== anchorKey) return null;
  if (habit.recurring === false || frequency === 'daily' || frequency === 'weekdays') {
    if (habit.recurring !== false && frequency === 'weekdays' && isWeekend(day)) return null;
    return { dueOn: date, from: date, until: format(addDays(day, 1), 'yyyy-MM-dd') };
  }

  const anchor = anchorKey ? parseISO(anchorKey) : undefined;
  let start: Date;
  let end: Date;
  let due: Date;
  if (frequency === 'weekly') {
    start = startOfWeek(day, { weekStartsOn: 1 });
    end = addDays(start, 7);
    due = addDays(start, anchor ? (anchor.getDay() + 6) % 7 : 0);
  } else {
    start = frequency === 'monthly' ? startOfMonth(day)
      : frequency === 'quarterly' ? startOfQuarter(day) : startOfYear(day);
    end = addMonths(start, frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12);
    const offset = !anchor || frequency === 'monthly' ? 0
      : frequency === 'quarterly' ? anchor.getMonth() % 3 : anchor.getMonth();
    const month = addMonths(start, offset);
    due = setDate(month, Math.min(anchor?.getDate() ?? 1, getDaysInMonth(month)));
  }

  const from = format(start, 'yyyy-MM-dd');
  return {
    dueOn: format(due, 'yyyy-MM-dd'),
    from: anchorKey && anchorKey > from ? anchorKey : from,
    until: format(end, 'yyyy-MM-dd'),
  };
}

export function habitOccurrenceLog(logs: HabitLog[], occurrence: NonNullable<ReturnType<typeof habitOccurrence>>, through?: string) {
  return logs.reduce<HabitLog | undefined>((latest, log) => {
    if (log.date < occurrence.dueOn || log.date < occurrence.from || log.date >= occurrence.until || (through && log.date > through)) return latest;
    if (!latest || (log.status === 'completed' && latest.status !== 'completed')
      || ((log.status === 'completed') === (latest.status === 'completed') && log.date > latest.date)) return log;
    return latest;
  }, undefined);
}

export function habitCheckIn(habit: HabitSchedule, logs: HabitLog[], today: string) {
  const occurrence = habitOccurrence(habit, parseISO(today));
  const target = habitTarget(habit);
  if (!occurrence || (target < 2 && occurrence.dueOn > today)) return null;
  // Until the target is met, each day offers its own check-in; once met, the week's latest check-in stands for it.
  const week = target > 1 ? { done: habitWeekDone(logs, occurrence, today), target } : undefined;
  const log = habitOccurrenceLog(logs, week ? { ...occurrence, dueOn: week.done < target ? today : occurrence.from } : occurrence, today);
  const done = log?.status === 'completed';
  return { dueOn: week ? today : occurrence.dueOn, log, done, skipped: log?.status === 'not_today', week };
}
