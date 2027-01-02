export const healthGoalPeriods = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
} as const;

export type HealthGoalPeriod = keyof typeof healthGoalPeriods;

type GoalNumber = number | string | null | undefined;

// Progress toward a health goal; lower-is-better goals count down from their starting value.
export function healthGoalProgress(goal: { current_value?: GoalNumber; target_value?: GoalNumber; lower_is_better?: boolean | null; start_value?: GoalNumber }) {
  const current = goal.current_value == null ? undefined : Number(goal.current_value);
  const target = goal.target_value == null ? undefined : Number(goal.target_value);
  if (current === undefined || target === undefined) return undefined;
  if (goal.lower_is_better) {
    const start = Number(goal.start_value ?? current);
    const span = start - target;
    const ratio = current <= target ? 1 : span > 0 ? Math.max(0, Math.min(1, (start - current) / span)) : 0;
    return { ratio, done: current <= target, remaining: Number(Math.max(0, current - target).toFixed(2)) };
  }
  if (target <= 0) return undefined;
  return { ratio: Math.max(0, current / target), done: current >= target, remaining: Number(Math.max(0, target - current).toFixed(2)) };
}
