import { addMonths, format, parseISO, subDays } from 'date-fns';

export const FISCAL_YEAR_START_MONTH = 9;

export type VestingSchedule = { start: string; amount: string; firstMonths: number; everyMonths: number; count: number };
export type Vest = { date: string; amount: number };
export type SavedVest = { date: string; amount: string };

// Splits the grant evenly in cents; the final vest takes any rounding remainder so the vests add up to the grant.
export function vestEvents({ start, amount, firstMonths, everyMonths, count }: VestingSchedule): Vest[] {
  const totalCents = Math.round(Number(amount) * 100);
  const share = Math.floor(totalCents / count);
  const startDate = parseISO(start);
  return Array.from({ length: count }, (_, index) => ({
    date: format(addMonths(startDate, firstMonths + index * everyMonths), 'yyyy-MM-dd'),
    amount: (index === count - 1 ? totalCents - share * (count - 1) : share) / 100,
  }));
}

// Saved vests (actual dates and values) replace the even schedule.
export const scheduledVests = (schedule: VestingSchedule, saved?: SavedVest[] | null): Vest[] => saved?.length
  ? saved.map(vest => ({ date: vest.date, amount: Number(vest.amount) }))
  : vestEvents(schedule);

export const vestProgress = (vests: Vest[], today: string) => {
  const vested = vests.filter(vest => vest.date <= today);
  return { vestedCount: vested.length, vested: vested.reduce((sum, vest) => sum + vest.amount, 0),
    left: vests.filter(vest => vest.date > today).reduce((sum, vest) => sum + vest.amount, 0), next: vests.find(vest => vest.date > today) };
};

// Fiscal years are named by the calendar year they end in (FY2027 = Sep 1, 2026 – Aug 31, 2027).
export function fiscalYear(today: string, startMonth = FISCAL_YEAR_START_MONTH) {
  const [year, month] = today.split('-').map(Number);
  const endYear = startMonth === 1 ? year : month >= startMonth ? year + 1 : year;
  const startYear = startMonth === 1 ? year : endYear - 1;
  const start = `${startYear}-${String(startMonth).padStart(2, '0')}-01`;
  const end = format(subDays(addMonths(parseISO(start), 12), 1), 'yyyy-MM-dd');
  return { label: `FY${endYear}`, start, end };
}

export const vestedBetween = (vests: Vest[], start: string, end: string) =>
  vests.filter(vest => vest.date >= start && vest.date <= end).reduce((sum, vest) => sum + vest.amount, 0);
