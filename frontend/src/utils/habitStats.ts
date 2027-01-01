import { addDays, format, isWeekend, parseISO, startOfWeek, subBusinessDays } from 'date-fns';
import { habitOccurrence, habitOccurrenceLog, habitTarget, habitWeekDone, type HabitLog, type HabitSchedule } from './habitSchedule';

// Check-in history helpers for Planner and Habits pages; kept apart from habitSchedule so the Dashboard bundle stays small.

// A weekly habit with a target above one can be checked in on any day of its week, one check-in per day.
export function habitDay(habit: HabitSchedule, day: Date) {
  const occurrence = habitOccurrence(habit, day);
  if (!occurrence || habitTarget(habit) < 2) return occurrence;
  const date = format(day, 'yyyy-MM-dd');
  return { dueOn: date, from: date, until: format(addDays(day, 1), 'yyyy-MM-dd') };
}

export function habitReviewVersion(habit: HabitSchedule & { review_version?: string; calendarDataWithStatus: HabitLog[] }, date: string) {
  const occurrence = habitDay(habit, parseISO(date));
  if (!habit.review_version || !occurrence || occurrence.dueOn !== date) return;
  const logs = habit.calendarDataWithStatus.filter(log => log.date >= date && log.date < occurrence.until);
  if (logs.some(log => !log.version)) return;
  return `${habit.review_version}|${logs.map(log => `${log.date}:${log.version}`).sort().join(',')}`;
}

// Periods whose target was met; a times-per-week habit needs that many completed days in the week.
function completedHabitOccurrences(habit: HabitSchedule, logs: HabitLog[], through: string) {
  const target = habitTarget(habit);
  const counts = new Map<string, number>();
  for (const log of logs) {
    if (log.status !== 'completed' || log.date > through) continue;
    const occurrence = habitOccurrence(habit, parseISO(log.date));
    if (occurrence && (target > 1 || occurrence.dueOn <= log.date)) counts.set(occurrence.from, (counts.get(occurrence.from) ?? 0) + 1);
  }
  return new Set([...counts].flatMap(([from, count]) => count >= target ? [from] : []));
}

export function habitExportStats(habit: HabitSchedule, logs: HabitLog[] | undefined, through: string) {
  if (!Array.isArray(logs)) return { weeklySuccessRate: 'Unavailable', totalCompletions: 'Unavailable' };

  const end = parseISO(through);
  const target = habitTarget(habit);
  if (target > 1) {
    const week = habitOccurrence(habit, end);
    return {
      weeklySuccessRate: week ? `${Math.round(Math.min(habitWeekDone(logs, week, through), target) / target * 100)}%` : 'N/A',
      totalCompletions: logs.filter(log => log.status === 'completed' && log.date <= through).length,
    };
  }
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
