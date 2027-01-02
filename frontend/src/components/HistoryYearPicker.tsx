import { useId } from 'react';
import { useHistoryYear } from '../hooks/useHistoryYear';
import { useLocalCalendarDate } from '../hooks/useLocalCalendarDate';

export default function HistoryYearPicker({ label = 'Year', allYears = 'All years', hideLabel }: {
  label?: string;
  allYears?: string;
  /** Sits among unlabelled filter selects; the name stays available to screen readers. */
  hideLabel?: boolean;
}) {
  const scope = useHistoryYear();
  const labelId = useId();
  const currentYear = Number(useLocalCalendarDate().slice(0, 4));
  if (!scope) return null;
  const maxYear = Math.max(currentYear + 1, scope.year ?? 0);

  return <label className="history-year-picker">
    <span id={labelId} className={hideLabel ? 'visually-hidden' : undefined}>{label}</span>
    <select aria-labelledby={labelId} value={scope.year ?? ''}
      onChange={event => scope.selectYear(event.target.value ? Number(event.target.value) : null)}>
      <option value="">{allYears}</option>
      {Array.from({ length: maxYear - 1899 }, (_, index) => maxYear - index)
        .map(year => <option key={year} value={year}>{year}</option>)}
    </select>
  </label>;
}
