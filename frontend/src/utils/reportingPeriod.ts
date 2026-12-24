import { format } from 'date-fns';

export const getReportingDate = (date = new Date()): string => date.toISOString().slice(0, 10);
export const getLocalCalendarDate = (date = new Date()): string => format(date, 'yyyy-MM-dd');

export const reminderWindowDays = 7;

export const daysBetweenCalendarDates = (date: string, reference: string): number =>
  (Date.parse(date) - Date.parse(reference)) / 86_400_000;

export const daysFromReportingDate = daysBetweenCalendarDates;

const subscribeToDate = (onChange: (date: string) => void, local: boolean): (() => void) => {
  let timer: number | undefined;
  let previousDate: string | undefined;

  const refresh = () => {
    window.clearTimeout(timer);
    const now = new Date();
    const date = local ? getLocalCalendarDate(now) : getReportingDate(now);
    if (date !== previousDate) {
      previousDate = date;
      onChange(date);
    }
    const nextDay = local ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
      : Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    timer = window.setTimeout(refresh, nextDay - now.getTime());
  };

  const onVisible = () => {
    if (!document.hidden) refresh();
  };

  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', onVisible);
  refresh();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pageshow', refresh);
    document.removeEventListener('visibilitychange', onVisible);
  };
};

export const subscribeToReportingDate = (onChange: (date: string) => void) => subscribeToDate(onChange, false);
export const subscribeToLocalCalendarDate = (onChange: (date: string) => void) => subscribeToDate(onChange, true);
