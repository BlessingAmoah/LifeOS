import { addDays, format, parseISO, startOfWeek } from 'date-fns';
import { habitOccurrence, habitTarget, type HabitLog, type HabitSchedule } from './habitSchedule';

export type ConsistencyState = 'done' | 'partial' | 'missed' | 'skipped' | 'pending' | 'future' | 'off';
export type ConsistencyTally = { score: number; eligible: number; rate: number | null };
// met counts whole weeks only; partial weeks add to score and rate.
export type WeeksMetTally = ConsistencyTally & { met: number };
export type HabitConsistency =
  | { kind: 'daily'; week: { date: string; state: ConsistencyState }[]; thisWeek: ConsistencyTally; lastFourWeeks: ConsistencyTally }
  | { kind: 'weekly'; target: number; thisWeek: { score: number; state: ConsistencyState }; weeksMet: WeeksMetTally };

type ConsistencyHabit = HabitSchedule & { created_at?: string | null };

const counted = (state: ConsistencyState) => state === 'done' || state === 'partial' || state === 'missed';
const value = (state: ConsistencyState) => state === 'done' ? 1 : state === 'partial' ? .5 : 0;
const dateKey = (day: Date) => format(day, 'yyyy-MM-dd');

function tally(states: ConsistencyState[]): ConsistencyTally {
  const eligible = states.filter(counted).length;
  const score = states.reduce((sum, state) => sum + value(state), 0);
  return { score, eligible, rate: eligible ? score / eligible : null };
}

const weeksTally = (states: ConsistencyState[]): WeeksMetTally =>
  ({ ...tally(states), met: states.filter(state => state === 'done').length });

// A habit starts on its schedule date, else the local day it was created, else its first check-in.
export function habitStartDate(habit: ConsistencyHabit, logs: HabitLog[]) {
  if (habit.scheduled_on) return habit.scheduled_on;
  const created = habit.created_at ? new Date(habit.created_at) : null;
  if (created && !Number.isNaN(created.getTime())) return dateKey(created);
  return logs.map(log => log.date).sort()[0] ?? null;
}

function occurrenceState(habit: HabitSchedule, logs: HabitLog[], day: Date, start: string | null, through: string): ConsistencyState {
  const occurrence = habitOccurrence(habit, day);
  if (!occurrence || (habit.frequency !== 'weekly' && occurrence.dueOn !== dateKey(day))) return 'off';
  if (occurrence.dueOn > through) return 'future';
  const window = logs.filter(log => log.date >= occurrence.dueOn && log.date >= occurrence.from
    && log.date < occurrence.until && log.date <= through);
  const has = (status: HabitLog['status']) => window.some(log => log.status === status);
  if (has('completed')) return 'done';
  if (has('partial')) return 'partial';
  if (has('not_today')) return 'skipped';
  if (has('not_completed')) return 'missed';
  if (start && occurrence.dueOn < start) return 'off';
  if (occurrence.until <= through) return 'missed';
  return 'pending';
}

// A times-per-week habit is met once enough days in the week are completed; partial days count half toward the score only.
function targetWeek(habit: HabitSchedule, logs: HabitLog[], day: Date, start: string | null, through: string, target: number) {
  const occurrence = habitOccurrence(habit, day);
  if (!occurrence) return { state: 'off' as const, credit: 0 };
  if (occurrence.from > through) return { state: 'future' as const, credit: 0 };
  const window = logs.filter(log => log.date >= occurrence.from && log.date < occurrence.until && log.date <= through);
  const count = (status: HabitLog['status']) => window.filter(log => log.status === status).length;
  const done = count('completed');
  const credit = done + count('partial') / 2;
  const state: ConsistencyState = done >= target ? 'done'
    : occurrence.until > through ? 'pending'
      : credit ? 'partial'
        : count('not_today') ? 'skipped'
          : count('not_completed') || !start || occurrence.from >= start ? 'missed' : 'off';
  return { state, credit: Math.min(credit, target) };
}

export function habitConsistency(habit: ConsistencyHabit, logs: HabitLog[] | undefined, through: string): HabitConsistency | null {
  if (habit.recurring === false) return null;
  const frequency = habit.frequency ?? 'daily';
  const checkIns = logs ?? [];
  const start = habitStartDate(habit, checkIns);
  const end = parseISO(through);
  const monday = startOfWeek(end, { weekStartsOn: 1 });

  if (frequency === 'daily' || frequency === 'weekdays') {
    const stateOn = (day: Date) => occurrenceState(habit, checkIns, day, start, through);
    const week = Array.from({ length: 7 }, (_, index) => {
      const day = addDays(monday, index);
      return { date: dateKey(day), state: stateOn(day) };
    });
    const lastFourWeeks = Array.from({ length: 28 }, (_, index) => stateOn(addDays(end, index - 27)));
    return { kind: 'daily', week, thisWeek: tally(week.map(day => day.state)), lastFourWeeks: tally(lastFourWeeks) };
  }

  const target = habitTarget(habit);
  if (target > 1) {
    const week = (weeksAgo: number) => targetWeek(habit, checkIns, addDays(monday, 6 - weeksAgo * 7), start, through, target);
    const current = week(0);
    return {
      kind: 'weekly',
      target,
      thisWeek: { score: current.credit / target, state: current.state },
      weeksMet: weeksTally(Array.from({ length: 8 }, (_, weeksAgo) => week(weeksAgo).state)),
    };
  }

  if (frequency === 'weekly') {
    const weekState = (weeksAgo: number) => occurrenceState(habit, checkIns, addDays(monday, 6 - weeksAgo * 7), start, through);
    const current = weekState(0);
    return {
      kind: 'weekly',
      target: 1,
      thisWeek: { score: value(current), state: current },
      weeksMet: weeksTally(Array.from({ length: 8 }, (_, weeksAgo) => weekState(weeksAgo))),
    };
  }
  return null;
}
