import api from '../services/api';

export function isInHistoryYear(year: number | null, date: string | null | undefined) {
  return year === null || date?.slice(0, 4) === String(year);
}

export function historyDateRange(year: number | null) {
  return year === null ? undefined : { start_date: `${year}-01-01`, end_date: `${year}-12-31` };
}

export async function fetchHistory<T>(endpoint: string, year: number | null, signal: AbortSignal, { paginateAll = false } = {}) {
  const range = historyDateRange(year);
  if (!range && !paginateAll) return (await api.get<T[]>(endpoint, { signal })).data;

  const records: T[] = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const { data } = await api.get<T[]>(endpoint, { params: { ...range, limit, offset }, signal });
    records.push(...data);
    if (data.length < limit) return records;
  }
}
