import { useEffect, useState } from 'react';
import { getLocalCalendarDate, subscribeToLocalCalendarDate } from '../utils/reportingPeriod';

export function useLocalCalendarDate() {
  const [date, setDate] = useState(getLocalCalendarDate);
  useEffect(() => subscribeToLocalCalendarDate(setDate), []);
  return date;
}
