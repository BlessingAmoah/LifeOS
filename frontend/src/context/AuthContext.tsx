import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface User {
  id: string;
  email: string;
  is_verified: boolean;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  lastActivityAt: number | null;
  setAuth: (user: User, token: string) => void;
  recordActivity: (at: number) => void;
  logout: () => void;
}

export const authStorageKey = 'lifeos-auth';

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      lastActivityAt: null,
      setAuth: (user, token) =>
        set({ user, token, isAuthenticated: true, lastActivityAt: Date.now() }),
      recordActivity: (at) => set({ lastActivityAt: at }),
      logout: () => set({ user: null, token: null, isAuthenticated: false, lastActivityAt: null }),
    }),
    {
      name: authStorageKey,
    }
  )
);
