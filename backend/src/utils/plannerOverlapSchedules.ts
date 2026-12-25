export type OverlapSchedule = {
  kind: string;
  day: string | null;
  frequency?: string | null;
};

function occurs({ day: anchor, frequency }: OverlapSchedule, day: string) {
  if (anchor && day < anchor) return false;
  if (frequency === 'daily') return true;
  const date = new Date(`${day}T00:00:00Z`);
  if (frequency === 'weekdays') return date.getUTCDay() >= 1 && date.getUTCDay() <= 5;
  if (!anchor) return false;
  if (frequency === 'weekly') return (date.getTime() - Date.parse(anchor)) % 604800000 === 0;
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const [firstYear, firstMonth, firstDay] = anchor.split('-').map(Number);
  const interval = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : frequency === 'yearly' ? 12 : 0;
  if (!interval || ((year - firstYear) * 12 + month - firstMonth) % interval !== 0) return false;
  date.setUTCDate(1);
  date.setUTCMonth(month, 0);
  return dayOfMonth === Math.min(firstDay, date.getUTCDate());
}

export function overlapScheduleMatch(a: OverlapSchedule, b: OverlapSchedule): 'date' | 'schedule' | undefined {
  if (a.frequency && b.frequency) {
    return a.day && a.day === b.day && a.frequency === b.frequency ? 'schedule' : undefined;
  }
  if (!a.frequency && !b.frequency) return a.day && a.day === b.day ? 'date' : undefined;
  const [once, repeating] = a.frequency ? [b, a] : [a, b];
  // A single task can be a duplicate check-in for an existing recurring habit.
  return once.kind === 'task' && repeating.kind === 'habit' && once.day && occurs(repeating, once.day) ? 'date' : undefined;
}

export function overlapScheduleKeys({ kind, frequency, day }: OverlapSchedule, lookup = false) {
  if (frequency) {
    return [...(day ? [`schedule:${frequency}:${day}`] : []), ...(kind === 'habit' ? [lookup ? 'task-date' : 'habit-occurrence'] : [])];
  }
  return day ? [`date:${day}`, ...(kind === 'task' ? [lookup ? 'habit-occurrence' : 'task-date'] : [])] : [];
}
