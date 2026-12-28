import { useState, useSyncExternalStore } from 'react';

const storageKey = 'lifeos-appearance';
const changeEvent = 'lifeos:appearance-change';
const normalize = (value: string | undefined) => value === 'light' || value === 'dark' ? value : 'system';
const readAppearance = () => normalize(document.documentElement.dataset.appearance);
const serverAppearance = () => 'system' as const;
const subscribe = (listener: () => void) => {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
};

export const useAppearance = () => useSyncExternalStore(subscribe, readAppearance, serverAppearance);

export function useAppearancePreference() {
  const appearance = useAppearance();
  const [storageError, setStorageError] = useState(false);
  const setAppearance = (selection: string) => {
    const value = normalize(selection);
    document.documentElement.dataset.appearance = value;
    try {
      localStorage.setItem(storageKey, value);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
    window.dispatchEvent(new Event(changeEvent));
  };
  return { appearance, setAppearance, storageError };
}
