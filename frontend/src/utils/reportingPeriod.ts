export const getReportingDate = (date = new Date()): string => date.toISOString().slice(0, 10);

export const reminderWindowDays = 7;

export const daysFromReportingDate = (date: string, reportingDate: string): number =>
  (Date.parse(date) - Date.parse(reportingDate)) / 86_400_000;

export const subscribeToReportingDate = (onChange: (date: string) => void): (() => void) => {
  let timer: number | undefined;
  let previousDate: string | undefined;

  const refresh = () => {
    window.clearTimeout(timer);
    const now = new Date();
    const date = getReportingDate(now);
    if (date !== previousDate) {
      previousDate = date;
      onChange(date);
    }
    const nextDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    timer = window.setTimeout(refresh, nextDay - now.getTime());
  };
  const onVisible = () => {
    if (!document.hidden) refresh();
  };

  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', onVisible);
  refresh();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', onVisible);
  };
};
