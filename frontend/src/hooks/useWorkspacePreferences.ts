import { createContext, useContext, useEffect } from 'react';

export type WorkspaceLink = { path: string; label: string };
export type WorkspacePreferences = { density: 'compact' | 'comfortable'; recoverDrafts: boolean; hideHomeBalances: boolean };
export const defaultWorkspacePreferences: WorkspacePreferences = { density: 'comfortable', recoverDrafts: false, hideHomeBalances: false };
export const WorkspaceContext = createContext<{
  preferences: WorkspacePreferences;
  savePreferences: (value: WorkspacePreferences) => void;
  remember: (link: WorkspaceLink) => void;
  pin: (link: WorkspaceLink) => void;
  isPinned: (path: string) => boolean;
  pinnedFolders: WorkspaceLink[];
}>({
  preferences: defaultWorkspacePreferences, savePreferences: () => {},
  remember: () => {}, pin: () => {}, isPinned: () => false, pinnedFolders: [],
});
export const useWorkspacePreferences = () => useContext(WorkspaceContext);

export function useRecentRecord(path: string | undefined, label: string | undefined) {
  const { remember } = useWorkspacePreferences();
  useEffect(() => { if (path && label) remember({ path, label }); }, [path, label, remember]);
}

export const validWorkspacePath = (path: string) => /^\/dashboard\/(?:planner|finance|journal|health|documents|employment|immigration|identity|personal|christian-life|evidence-of-grace|quarterly-audit)(?:[/?#]|$)/.test(path)
  && !/[\x00-\x20\\]/.test(path);

export function readLocalWorkspace<T>(key: string | null, fallback: T): T {
  try { return key ? JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback : fallback; }
  catch { return fallback; }
}

export function writeLocalWorkspace(key: string | null, value: unknown): boolean {
  if (!key) return false;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}
