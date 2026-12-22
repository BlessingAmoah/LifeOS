import { differenceInCalendarDays, parseISO } from 'date-fns';

/**
 * Quarterly Stewardship Utilities (Frontend)
 * Handles quarter calculation and formatting
 */

export type Quarter = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export interface QuarterInfo {
  quarter: Quarter;
  year: number;
  startDate: Date;
  endDate: Date;
  isCurrent: boolean;
  isLocked?: boolean;
}

/**
 * Get the current quarter and year
 */
export function getCurrentQuarter(now = new Date()): QuarterInfo {
  const month = now.getMonth() + 1; // 1-12
  const year = now.getFullYear();

  let quarter: Quarter;
  let quarterMonth: number;

  if (month >= 1 && month <= 3) {
    quarter = 'Q1';
    quarterMonth = 1;
  } else if (month >= 4 && month <= 6) {
    quarter = 'Q2';
    quarterMonth = 4;
  } else if (month >= 7 && month <= 9) {
    quarter = 'Q3';
    quarterMonth = 7;
  } else {
    quarter = 'Q4';
    quarterMonth = 10;
  }

  const startDate = new Date(year, quarterMonth - 1, 1);
  const endDate = new Date(year, quarterMonth + 2, 0, 23, 59, 59, 999); // Last day of quarter

  return {
    quarter,
    year,
    startDate,
    endDate,
    isCurrent: true,
  };
}

/**
 * Format quarter string for display
 */
export function formatQuarter(quarter: Quarter, year: number): string {
  return `${quarter} ${year}`;
}

export function getCalendarQuarter(date: string) {
  const today = parseISO(date);
  const { quarter, year, startDate, endDate } = getCurrentQuarter(today);
  const daysUntilEnd = differenceInCalendarDays(endDate, today);
  const quarterDays = differenceInCalendarDays(endDate, startDate) + 1;
  return { quarter, year, daysUntilEnd, progress: Math.round(100 * (quarterDays - daysUntilEnd) / quarterDays) };
}
