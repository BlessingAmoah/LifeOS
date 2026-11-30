import { daysFromReportingDate } from './reportingPeriod';

type TimelineDates = {
  id: string;
  case_type: string;
  current_status: string;
  start_date: string;
  end_date: string | null;
};

export const statusExpirationWindow = 60;
export const statusDate = (date: string) => date.slice(0, 10);

export function getImmigrationStatus<T extends TimelineDates>(timeline: readonly T[], today: string) {
  const active = timeline.filter(status => status.current_status.trim().toLowerCase() === 'active' &&
    statusDate(status.start_date) <= today && (!status.end_date || statusDate(status.end_date) >= today));
  const pending = timeline.filter(status => /^(?:pending\b|in progress\b|under review\b|filed\b|submitted\b|received\b)/i
    .test(status.current_status.trim()));
  const expirations = active.flatMap(status => {
    if (!status.end_date) return [];
    const date = statusDate(status.end_date);
    const days = daysFromReportingDate(date, today);
    return days >= 0 && days <= statusExpirationWindow
      ? [{ id: `status-expiration-${status.id}`, date, title: `${status.case_type} status expires`, status }]
      : [];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return { active, pending, expirations };
}
