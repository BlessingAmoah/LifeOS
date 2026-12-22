import { createContext, useContext } from 'react';

type HistoryYear = {
  year: number | null;
  selectedYear: number | null;
  selectYear: (year: number | null) => void;
};

export const HistoryYearContext = createContext<HistoryYear | null>(null);

export const useHistoryYear = () => useContext(HistoryYearContext);
