import { addDays, addMonths, addWeeks, addYears, format, parseISO, startOfMonth, startOfQuarter, startOfWeek, startOfYear } from 'date-fns';
import type { Habit } from '../hooks/useHabits';
import { habitStartDate } from './habitConsistency';
import { habitOccurrence, habitOccurrenceLog, habitTarget, habitWeekDone, type HabitLog } from './habitSchedule';
import { isPlannerCalendarDate, plannerPaths } from './planner';

export const reviewPeriods = { daily: 'Day', weekly: 'Week', monthly: 'Month', quarterly: 'Quarter', yearly: 'Year' } as const;
export type ReviewPeriod = keyof typeof reviewPeriods;
export type LongerReviewPeriod = Exclude<ReviewPeriod, 'daily'>;
export const reviewPeriod = (value: string | null): ReviewPeriod =>
  Object.prototype.hasOwnProperty.call(reviewPeriods, value ?? '') ? value as ReviewPeriod : 'daily';
export const reviewDateKey = (date: Date) => format(date, 'yyyy-MM-dd');
const limit = '9998-12-31';

export function reviewStart(period: ReviewPeriod, date: string) {
  const day = parseISO(date);
  return reviewDateKey(period === 'weekly' ? startOfWeek(day, { weekStartsOn: 1 })
    : period === 'monthly' ? startOfMonth(day) : period === 'quarterly' ? startOfQuarter(day)
      : period === 'yearly' ? startOfYear(day) : day);
}

export function shiftReview(period: ReviewPeriod, date: string, amount: number) {
  const day = parseISO(date);
  return reviewDateKey(period === 'weekly' ? addWeeks(day, amount) : period === 'monthly' ? addMonths(day, amount)
    : period === 'quarterly' ? addMonths(day, amount * 3) : period === 'yearly' ? addYears(day, amount) : addDays(day, amount));
}

export function reviewEnd(period: ReviewPeriod, start: string) {
  const end = reviewDateKey(addDays(parseISO(shiftReview(period, start, 1)), -1));
  return end > limit ? limit : end;
}

export function reviewLink(period: ReviewPeriod, date?: string, writeup?: boolean) {
  const search = new URLSearchParams({ view: 'review', period });
  if (date && isPlannerCalendarDate(date)) search.set('date', date);
  if (writeup) search.set('writeup', '1');
  return { pathname: plannerPaths.today, search: search.toString() };
}

export function habitReviewProgress(habits: Habit[], start: string, end: string, today: string) {
  const through = today < end ? today : end;
  const days: [string, Date][] = [];
  for (let day = parseISO(start); reviewDateKey(day) <= end; day = addDays(day, 1)) days.push([reviewDateKey(day), day]);
  const rows = [...new Map(habits.map(item => [item.id, item])).values()].flatMap(habit => {
    let total = 0, completed = 0, skipped = 0;
    const target = habitTarget(habit);
    // Occurrences before the habit started are not owed, unless a check-in was saved for them anyway.
    const started = habitStartDate(habit, habit.calendarDataWithStatus ?? []);
    const logsByDate = new Map<string, HabitLog[]>();
    for (const log of habit.calendarDataWithStatus ?? []) {
      if (log.date < start || log.date > through) continue;
      const occurrence = habitOccurrence(habit, parseISO(log.date));
      if (!occurrence) continue;
      const logs = logsByDate.get(occurrence.dueOn) ?? [];
      logs.push(log);
      logsByDate.set(occurrence.dueOn, logs);
    }
    for (const [date, day] of days) {
      const occurrence = habitOccurrence(habit, day);
      // A times-per-week habit counts its target once, in the period where its week starts, with the whole week's check-ins.
      if (target > 1) {
        if (occurrence?.from !== date || (started && occurrence.until <= started)) continue;
        total += target;
        completed += Math.min(habitWeekDone(habit.calendarDataWithStatus ?? [], occurrence, today), target);
        continue;
      }
      if (occurrence?.dueOn !== date || (started && date < started && !logsByDate.has(date))) continue;
      total++;
      const status = habitOccurrenceLog(logsByDate.get(date) ?? [], occurrence, through)?.status;
      if (status === 'completed') completed++;
      else if (status === 'not_today') skipped++;
    }
    return total ? [{ habit, total, completed, skipped }] : [];
  });
  return { rows, ...rows.reduce((counts, row) => ({
    total: counts.total + row.total,
    completed: counts.completed + row.completed,
    skipped: counts.skipped + row.skipped,
  }), { total: 0, completed: 0, skipped: 0 }) };
}
