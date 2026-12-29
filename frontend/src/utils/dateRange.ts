const pattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const formats = {
  day: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  date: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
  month: new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }),
  monthYear: new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  longMonth: new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
};

const parse = (value: string) => {
  const match = pattern.exec(value);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value ? date : null;
};
const isMonthEnd = (date: Date) => new Date(date.getTime() + 86_400_000).getUTCDate() === 1;

/** Formats an inclusive YYYY-MM-DD range like "Jan 1 – Dec 22, 2026", "December 2026" or "2026". */
export function formatDateRange(start: string, end: string) {
  const from = parse(start);
  const to = parse(end);
  if (!from || !to || from > to) return `${start} – ${end}`;
  const sameYear = from.getUTCFullYear() === to.getUTCFullYear();
  const sameMonth = sameYear && from.getUTCMonth() === to.getUTCMonth();
  if (from.getUTCDate() === 1 && isMonthEnd(to)) {
    if (sameYear && from.getUTCMonth() === 0 && to.getUTCMonth() === 11) return String(from.getUTCFullYear());
    if (sameMonth) return formats.longMonth.format(from);
    return sameYear ? `${formats.month.format(from)} – ${formats.monthYear.format(to)}`
      : `${formats.monthYear.format(from)} – ${formats.monthYear.format(to)}`;
  }
  if (start === end) return formats.date.format(from);
  if (sameMonth) return `${formats.day.format(from)} – ${to.getUTCDate()}, ${to.getUTCFullYear()}`;
  return sameYear ? `${formats.day.format(from)} – ${formats.date.format(to)}`
    : `${formats.date.format(from)} – ${formats.date.format(to)}`;
}
