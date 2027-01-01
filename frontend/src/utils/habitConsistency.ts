import { addDays, format, parseISO, startOfWeek } from 'date-fns';
import { habitOccurrence, type HabitLog, type HabitSchedule } from './habitSchedule';

export type ConsistencyState = 'done' | 'partial' | 'missed' | 'skipped' | 'pending' | 'future' | 'off';
export type ConsistencyTally = { score: number; eligible: number; rate: number | null };
export type HabitConsistency =
  | { kind: 'daily'; week: { date: string; state: ConsistencyState }[]; thisWeek: ConsistencyTally; lastFourWeeks: ConsistencyTally }
  | { kind: 'weekly'; target: number; thisWeek: { score: number; state: ConsistencyState }; weeksMet: ConsistencyTally };

type ConsistencyHabit = HabitSchedule & { created_at?: string | null };

const counted = (state: ConsistencyState) => state === 'done' || state === 'partial' || state === 'missed';
const value = (state: ConsistencyState) => state === 'done' ? 1 : state === 'partial' ? .5 : 0;
const dateKey = (day: Date) => format(day, 'yyyy-MM-dd');

function tally(states: ConsistencyState[]): ConsistencyTally {
  const eligible = states.filter(counted).length;
  const score = states.reduce((sum, state) => sum + value(state), 0);
  return { score, eligible, rate: eligible ? score / eligible : null };
}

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

  if (frequency === 'weekly') {
    const weekState = (weeksAgo: number) => occurrenceState(habit, checkIns, addDays(monday, 6 - weeksAgo * 7), start, through);
    const current = weekState(0);
    return {
      kind: 'weekly',
      target: 1,
      thisWeek: { score: value(current), state: current },
      weeksMet: tally(Array.from({ length: 8 }, (_, weeksAgo) => weekState(weeksAgo))),
    };
  }
  return null;
}
