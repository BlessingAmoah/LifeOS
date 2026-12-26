export const healthGoalPeriods = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
} as const;

export type HealthGoalPeriod = keyof typeof healthGoalPeriods;
