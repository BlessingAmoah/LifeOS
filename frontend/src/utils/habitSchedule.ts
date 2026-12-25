import { addDays, addMonths, format, getDaysInMonth, isWeekend, parseISO, setDate, startOfMonth, startOfQuarter, startOfWeek, startOfYear, subBusinessDays } from 'date-fns';

export type HabitFrequency = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export type HabitSchedule = { frequency: HabitFrequency | null; recurring?: boolean; scheduled_on?: string | null };
export type HabitLog = { date: string; status: 'completed' | 'not_completed' | 'partial' | 'not_today'; version?: string };

export function habitReviewVersion(habit: HabitSchedule & { review_version?: string; calendarDataWithStatus: HabitLog[] }, date: string) {
  const occurrence = habitOccurrence(habit, parseISO(date));
  if (!habit.review_version || !occurrence || occurrence.dueOn !== date) return;
  const logs = habit.calendarDataWithStatus.filter(log => log.date >= date && log.date < occurrence.until);
  if (logs.some(log => !log.version)) return;
  return `${habit.review_version}|${logs.map(log => `${log.date}:${log.version}`).sort().join(',')}`;
}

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
  if (!occurrence || occurrence.dueOn > today) return null;
  const log = habitOccurrenceLog(logs, occurrence, today);
  return { dueOn: occurrence.dueOn, log, done: log?.status === 'completed', skipped: log?.status === 'not_today' };
}

function completedHabitOccurrences(habit: HabitSchedule, logs: HabitLog[], through: string) {
  return new Set(logs.flatMap(log => {
    if (log.status !== 'completed' || log.date > through) return [];
    const occurrence = habitOccurrence(habit, parseISO(log.date));
    return occurrence && occurrence.dueOn <= log.date ? [occurrence.from] : [];
  }));
}

export function habitExportStats(habit: HabitSchedule, logs: HabitLog[] | undefined, through: string) {
  if (!Array.isArray(logs)) return { weeklySuccessRate: 'Unavailable', totalCompletions: 'Unavailable' };

  const end = parseISO(through);
  let eligible = 0;
  let done = 0;
  for (let day = startOfWeek(end, { weekStartsOn: 1 }); day <= end; day = addDays(day, 1)) {
    const occurrence = habitOccurrence(habit, day);
    if (!occurrence || occurrence.dueOn !== format(day, 'yyyy-MM-dd')) continue;
    const status = habitOccurrenceLog(logs, occurrence, through)?.status;
    if (status === 'not_today') continue;
    eligible++;
    if (status === 'completed') done++;
  }
  return {
    weeklySuccessRate: eligible ? `${Math.round(done / eligible * 100)}%` : 'N/A',
    totalCompletions: completedHabitOccurrences(habit, logs, through).size,
  };
}

export function habitStreak(habit: HabitSchedule, logs: HabitLog[], through: string) {
  const completed = completedHabitOccurrences(habit, logs, through);
  const weekdaysOnly = habit.recurring !== false && habit.frequency === 'weekdays';
  const previousDate = (day: Date) => weekdaysOnly ? subBusinessDays(day, 1) : addDays(day, -1);
  const end = parseISO(through);
  const weekend = weekdaysOnly && isWeekend(end);
  let occurrence = habitOccurrence(habit, weekend ? previousDate(end) : end);
  // An unfinished current period is still open for check-in.
  if (!weekend && occurrence && !completed.has(occurrence.from)) {
    occurrence = habitOccurrence(habit, previousDate(parseISO(occurrence.from)));
  }
  let streak = 0;
  while (occurrence && completed.has(occurrence.from)) {
    streak++;
    occurrence = habitOccurrence(habit, previousDate(parseISO(occurrence.from)));
  }
  return streak;
}
