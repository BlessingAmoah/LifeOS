import { query } from 'express-validator';
import { isCalendarDate } from './financeValidation';

export const healthGoalPeriods = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'] as const;
export type HealthGoalPeriod = typeof healthGoalPeriods[number];

export const healthGoalDate = query('date').optional().custom(isCalendarDate);
export const goalDate = (date: unknown) => typeof date === 'string' ? date : new Date().toISOString().slice(0, 10);

export const periodStart = (period: string, date: string) => `date_trunc(
  CASE ${period} WHEN 'daily' THEN 'day' WHEN 'weekly' THEN 'week' WHEN 'monthly' THEN 'month'
    WHEN 'quarterly' THEN 'quarter' WHEN 'yearly' THEN 'year' END, ${date}::date::timestamp
)::date`;

// Aggregates health_logs rows (alias log) for an activity goal (alias g) over one period.
export const healthMetricValue = `CASE g.metric
      WHEN 'steps' THEN SUM(log.steps)
      WHEN 'active_energy_kcal' THEN SUM(log.active_energy_kcal)
      WHEN 'exercise_minutes' THEN SUM(log.exercise_minutes)
      WHEN 'stand_hours' THEN MAX(log.stand_hours)
      WHEN 'sleep_hours' THEN MAX(log.sleep_hours)
      WHEN 'healthy_meals_rating' THEN COUNT(*) FILTER (WHERE log.healthy_meals_rating >= g.minimum_meals_rating)
      WHEN 'gym' THEN COUNT(*) FILTER (WHERE log.gym IS TRUE AND (g.minimum_minutes IS NULL OR log.gym_minutes >= g.minimum_minutes))
      WHEN 'walked' THEN COUNT(*) FILTER (WHERE log.walked IS TRUE AND (g.minimum_minutes IS NULL OR log.walking_minutes >= g.minimum_minutes))
      WHEN 'mobility' THEN COUNT(*) FILTER (WHERE log.mobility IS TRUE)
      WHEN 'weight' THEN COUNT(log.weight)
END`;
