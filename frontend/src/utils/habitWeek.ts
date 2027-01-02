import { habitTarget, type HabitSchedule } from './habitSchedule';

/** A once-a-week habit with no set day can be done any day that week. */
export const flexibleWeek = (habit: HabitSchedule) =>
  habit.recurring !== false && habit.frequency === 'weekly' && !habit.scheduled_on && habitTarget(habit) < 2;
