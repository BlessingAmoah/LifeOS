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
